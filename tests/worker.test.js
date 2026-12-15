import { afterEach, describe, expect, it, vi } from 'vitest'
import worker, {
  allowedOrigins,
  allowRequest,
  bulletsFrom,
  isOriginAllowed,
} from '../worker/src/index.js'

describe('bulletsFrom', () => {
  it('extracts up to 5 bullets and strips list markers', () => {
    const raw = [
      '- Ada proposed launching on Friday.',
      '* Ben confirmed QA passes.',
      '• Design shared the final icon.',
      '4. Ops updated the DNS record.',
      '5) Team agreed on a freeze at 5pm.',
      '- Sixth bullet should be truncated.',
    ].join('\n')

    expect(bulletsFrom(raw)).toEqual([
      'Ada proposed launching on Friday.',
      'Ben confirmed QA passes.',
      'Design shared the final icon.',
      'Ops updated the DNS record.',
      'Team agreed on a freeze at 5pm.',
    ])
  })

  it('falls back to plain lines when fewer than 2 bullet markers exist', () => {
    expect(bulletsFrom('Line one\nLine two\nLine three')).toEqual([
      'Line one',
      'Line two',
      'Line three',
    ])
  })
})

describe('allowRequest rate limiter', () => {
  it('allows 10 requests per user per hour in memory and blocks the 11th', async () => {
    const uid = `test-mem-${Date.now()}-${Math.random()}`
    for (let i = 0; i < 10; i++) {
      expect(await allowRequest({}, uid)).toBe(true)
    }
    expect(await allowRequest({}, uid)).toBe(false)
    expect(await allowRequest({}, `${uid}-other`)).toBe(true)
  })

  it('uses KV binding when configured and falls back to memory if KV throws', async () => {
    const store = new Map()
    const env = {
      RATE_LIMIT_KV: {
        async get(k) { return store.get(k) ?? null },
        async put(k, v) { store.set(k, v) },
      },
    }
    const uid = `test-kv-${Date.now()}`
    for (let i = 0; i < 10; i++) {
      expect(await allowRequest(env, uid)).toBe(true)
    }
    expect(await allowRequest(env, uid)).toBe(false)

    const failingEnv = {
      RATE_LIMIT_KV: {
        async get() { throw new Error('KV down') },
      },
    }
    expect(await allowRequest(failingEnv, `test-kv-fail-${Date.now()}`)).toBe(true)
  })
})

describe('CORS origin helpers', () => {
  it('parses single and comma-separated origins and normalizes trailing slashes', () => {
    const allowed = allowedOrigins({ ALLOWED_ORIGIN: 'https://app.pages.dev/, http://localhost:5173 ' })
    expect(allowed).toEqual(['https://app.pages.dev', 'http://localhost:5173'])
    expect(isOriginAllowed('https://app.pages.dev', allowed)).toBe(true)
    expect(isOriginAllowed('http://localhost:5173', allowed)).toBe(true)
    expect(isOriginAllowed('https://evil.com', allowed)).toBe(false)
    expect(isOriginAllowed('https://evil.com', ['*'])).toBe(true)
  })
})

describe('worker fetch /summarize', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fetches sender usernames from profiles and formats "Name: message" lines for Anthropic', async () => {
    const u1 = '00000000-0000-4000-8000-0000000000a1'
    const u2 = '00000000-0000-4000-8000-0000000000b2'
    const cid = '00000000-0000-4000-8000-000000000001'
    let anthropicBody = null
    const env = {
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'sb_pub_test',
      ALLOWED_ORIGIN: 'https://app.pages.dev',
      ANTHROPIC_API_KEY: 'sk-test',
    }
    vi.stubGlobal('fetch', async (url, opts) => {
      const s = String(url)
      if (s.endsWith('/auth/v1/user')) return Response.json({ id: u1 })
      if (s.includes('/rest/v1/channel_members')) return Response.json([{ channel_id: cid }])
      if (s.includes('/rest/v1/messages')) {
        expect(s).toContain('user_id')
        return Response.json([
          { user_id: u2, content: 'diagram.png', file_url: 'https://cdn/a.png' },
          { user_id: u1, content: 'Ready for review', file_url: null },
        ])
      }
      if (s.includes('/rest/v1/profiles')) {
        expect(opts.headers.Authorization).toBe('Bearer tok')
        return Response.json([
          { id: u1, username: 'Ada' },
          { id: u2, username: 'Ben' },
        ])
      }
      if (s === 'https://api.anthropic.com/v1/messages') {
        anthropicBody = JSON.parse(opts.body)
        return Response.json({ content: [{ type: 'text', text: '- Ada shared readiness.\n- Ben uploaded diagram.' }] })
      }
      throw new Error(`Unexpected fetch: ${s}`)
    })

    const res = await worker.fetch(new Request('https://w.dev/summarize', {
      method: 'POST',
      headers: {
        Origin: 'https://app.pages.dev',
        Authorization: 'Bearer tok',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ channelId: cid }),
    }), env)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      summary: ['Ada shared readiness.', 'Ben uploaded diagram.'],
    })
    expect(anthropicBody.messages[0].content).toContain('Ada: Ready for review')
    expect(anthropicBody.messages[0].content).toContain('Ben: [attachment: diagram.png]')
  })
})
