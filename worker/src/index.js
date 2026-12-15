// Slackly AI channel summary Worker.
// POST /summarize { channelId } with the user's Supabase access token.
// The Worker verifies the token, reads messages with that same token (so RLS
// enforces channel membership), then asks Anthropic for five bullets.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LIMIT = 10
const WINDOW_MS = 60 * 60 * 1000

// In-memory fallback. It is per-isolate and resets on deploy / eviction, so
// bind a KV namespace for consistent limits (see wrangler.toml).
const memory = new Map()

function allowedOrigins(env) {
  return (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map(s => s.trim().replace(/\/$/, ''))
    .filter(Boolean)
}

function isOriginAllowed(origin, allowed) {
  return allowed.includes('*') || allowed.includes(origin)
}

function corsHeaders(request, env) {
  const origin = (request.headers.get('Origin') || '').replace(/\/$/, '')
  const allowed = allowedOrigins(env)
  const allow = allowed.includes('*')
    ? '*'
    : (origin && allowed.includes(origin) ? origin : (allowed[0] || ''))
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  }
  if (allow) headers['Access-Control-Allow-Origin'] = allow
  return headers
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  })
}

async function allowRequest(env, userId) {
  const bucket = Math.floor(Date.now() / WINDOW_MS)
  const key = `rate:${userId}:${bucket}`

  if (env.RATE_LIMIT_KV) {
    try {
      const count = Number((await env.RATE_LIMIT_KV.get(key)) || 0)
      if (count >= LIMIT) return false
      await env.RATE_LIMIT_KV.put(key, String(count + 1), { expirationTtl: 3600 })
      return true
    } catch (err) {
      // KV unavailable: fall through to the in-memory limiter.
      console.error('KV rate limit failed, using memory fallback', err)
    }
  }

  const now = Date.now()
  for (const [k, v] of memory) if (v.reset <= now) memory.delete(k)
  const entry = memory.get(key) || { count: 0, reset: now + WINDOW_MS }
  if (entry.count >= LIMIT) return false
  entry.count += 1
  memory.set(key, entry)
  return true
}

function bulletsFrom(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const marked = lines
    .filter(line => /^(?:[-*•]|\d+[.)])\s+/.test(line))
    .map(line => line.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean)
  return (marked.length >= 2 ? marked : lines).slice(0, 5)
}

export { allowedOrigins, allowRequest, bulletsFrom, isOriginAllowed }

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env)
    const origin = (request.headers.get('Origin') || '').replace(/\/$/, '')
    const allowed = allowedOrigins(env)

    // Strictly reject requests coming from another origin (simple requests
    // such as curl, which send no Origin, are still allowed).
    if (origin && !isOriginAllowed(origin, allowed)) {
      return json({ error: 'Origin not allowed' }, 403, headers)
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers })
    }
    if (request.method !== 'POST') {
      return json({ error: 'Method not allowed' }, 405, headers)
    }
    if (new URL(request.url).pathname.replace(/\/+$/, '') !== '/summarize') {
      return json({ error: 'Not found' }, 404, headers)
    }

    try {
      const base = (env.SUPABASE_URL || '').trim().replace(/\/$/, '')
      if (!base || !env.SUPABASE_PUBLISHABLE_KEY || !env.ANTHROPIC_API_KEY) {
        return json({ error: 'Summary worker is missing required configuration.' }, 500, headers)
      }

      const token = (request.headers.get('Authorization') || '')
        .replace(/^Bearer\s+/i, '').trim()
      if (!token) return json({ error: 'Missing access token' }, 401, headers)

      const apiHeaders = {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`,
      }

      // 1. Verify the user through Supabase Auth.
      const userRes = await fetch(`${base}/auth/v1/user`, { headers: apiHeaders })
      if (!userRes.ok) return json({ error: 'Invalid or expired session' }, 401, headers)
      const user = await userRes.json()
      if (!user || !user.id) return json({ error: 'Invalid session' }, 401, headers)

      // 2. Validate input before consuming the user's rate limit.
      let body
      try { body = await request.json() } catch { body = null }
      const channelId = body && body.channelId
      if (!UUID_RE.test(channelId || '')) {
        return json({ error: 'Invalid channelId' }, 400, headers)
      }

      // 3. Simple per-user rate limit: 10 summaries / hour.
      if (!(await allowRequest(env, user.id))) {
        return json({ error: 'Rate limit reached. Try again in an hour.' }, 429, headers)
      }

      // 4. Verify channel membership and read the last 100 messages with the
      //    user's own token so RLS enforces membership.
      const memberQuery = new URLSearchParams({
        select: 'channel_id',
        channel_id: `eq.${channelId}`,
        user_id: `eq.${user.id}`,
        limit: '1',
      })
      const msgQuery = new URLSearchParams({
        select: 'user_id,content,file_url',
        channel_id: `eq.${channelId}`,
        order: 'created_at.desc',
        limit: '100',
      })
      const [memberRes, msgRes] = await Promise.all([
        fetch(`${base}/rest/v1/channel_members?${memberQuery}`, { headers: apiHeaders }),
        fetch(`${base}/rest/v1/messages?${msgQuery}`, { headers: apiHeaders }),
      ])
      if (!memberRes.ok || !msgRes.ok) {
        return json({ error: 'Could not read this channel. Are you a member?' }, 403, headers)
      }
      const [memberRows, rows] = await Promise.all([memberRes.json(), msgRes.json()])
      if (!Array.isArray(memberRows) || memberRows.length === 0) {
        return json({ error: 'You need to be a member of this channel.' }, 403, headers)
      }
      if (!Array.isArray(rows) || rows.length === 0) {
        return json({ summary: ['This channel has no messages to summarize yet.'] }, 200, headers)
      }

      // Fetch sender display names using the user's own token so RLS applies.
      const names = new Map()
      const userIds = [...new Set(rows.map(r => r.user_id).filter(id => UUID_RE.test(id || '')))]
      if (userIds.length > 0) {
        const profQuery = new URLSearchParams({
          select: 'id,username',
          id: `in.(${userIds.join(',')})`,
        })
        const profRes = await fetch(`${base}/rest/v1/profiles?${profQuery}`, { headers: apiHeaders })
        if (profRes.ok) {
          const profRows = await profRes.json().catch(() => [])
          if (Array.isArray(profRows)) {
            for (const p of profRows) {
              if (p?.id && p?.username) names.set(p.id, p.username)
            }
          }
        }
      }

      const transcript = rows.reverse()
        .map(r => {
          const who = names.get(r.user_id) || 'Unknown'
          const text = (r.content || '').replace(/\s+/g, ' ').trim()
          if (r.file_url) return `${who}: [attachment${text ? `: ${text}` : ''}]`
          return `${who}: ${text || '(empty)'}`
        })
        .join('\n')
        .slice(0, 24000)

      // 5. Ask Anthropic for exactly five bullets.
      const anthropicRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: env.ANTHROPIC_MODEL || 'claude-haiku-5-5',
          max_tokens: 1200,
          messages: [{
            role: 'user',
            content: `Summarize the following team chat channel for someone catching up. Mention who said or decided what when clear from the names. Return exactly five short bullet points, one per line, starting each line with "- ". Be concrete and neutral.\n\n${transcript}`,
          }],
        }),
      })
      if (!anthropicRes.ok) {
        console.error('Anthropic error', await anthropicRes.text())
        return json({ error: 'The summary service is unavailable right now.' }, 502, headers)
      }
      const ai = await anthropicRes.json()
      const text = (ai.content || [])
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('\n')
      const summary = bulletsFrom(text)

      return json(
        { summary: summary.length ? summary : ['No summary could be generated.'] },
        200,
        headers,
      )
    } catch (err) {
      console.error(err)
      return json({ error: 'Unexpected server error.' }, 500, headers)
    }
  },
}
