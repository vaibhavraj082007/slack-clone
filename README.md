# Slackly: realtime team chat

A Slack-style full-stack app built with **React 18 + Vite**, **Supabase** (Auth, Postgres + RLS, Realtime, Storage) and hosted on **Cloudflare Pages**. AI channel summaries run in a separate **Cloudflare Worker** that calls the Anthropic Messages API.

Live demo: `https://your-app.pages.dev` _(replace with your deployed Cloudflare Pages URL)_

## Features

- Email/password sign-in (and optional Google sign-in behind `VITE_ENABLE_GOOGLE=true`)
- Public channels, private channels with member invites (any member can invite, even if the creator leaves), direct messages
- Realtime messaging with optimistic UI, threads, reactions, and message editing with an `(edited)` label
- Online presence, typing indicators, unread badges, full-text search
- File/image uploads (`attachments`) and profile avatars (`avatars`, deleting previous avatar files automatically)
- Profile settings modal: change display name or upload an avatar
- Non-blocking toast error notifications and retryable load error states
- AI channel summary: 5 bullets with `Name: message` attribution from the last 100 messages, 10 per user per hour
- `Ctrl/Cmd + K` quick switcher, dark/light theme, responsive layout

## Architecture

![Slackly architecture](docs/architecture.svg)

The browser only ever holds the Supabase **publishable** key. The Worker verifies the user's own access token with Supabase Auth, then reads messages as that user through the REST API so **Postgres RLS** enforces channel membership. The Anthropic API key exists only as a Worker secret.

## Security

- RLS is enabled on every table; reads/writes are gated by `is_channel_member()`.
- Private channels are visible only to members. Invites go through `add_channel_member(cid, uid)`, which any current member of that private channel can call; DMs use `add_dm_member(cid, uid)` and cannot be self-joined by non-participants.
- Avatars are publicly readable, but writes/deletes are restricted to `/<user id>/` in the `avatars` bucket.
- `.env` is git-ignored. Never use a Supabase secret/service-role key in frontend code or in the Worker config.

## Run locally

```bash
npm install
cp .env.example .env   # fill in your Supabase URL, publishable key and Worker URL
npm run dev
```

### Frontend env vars (`.env` / Cloudflare Pages)

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | `.env`, Pages | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `.env`, Pages | Publishable/anon key (safe in browser) |
| `VITE_WORKER_URL` | `.env`, Pages | Deployed Worker base URL, e.g. `https://slackly-summarizer.<subdomain>.workers.dev` |
| `VITE_ENABLE_GOOGLE` | `.env`, Pages | Optional; set to `true` to show the **Continue with Google** button |

For local Worker testing set `VITE_WORKER_URL=http://localhost:8787`, run `npx wrangler dev` from `worker/`, and temporarily set `ALLOWED_ORIGIN` to `http://localhost:5173` (the Vite dev origin) so CORS allows it. Remember to set it back to your Pages origin before deploying.

## Database setup — run in this order

1. Your existing **main schema** (`setup.sql`, already deployed).
2. `supabase_extra.sql` (already deployed) — DM helper and publication tweaks.
3. **`supabase_v2.sql`** — paste into the Supabase SQL Editor and run it. It adds `messages.edited_at`, the `v2_fill_oauth_username` trigger and `v2_sync_oauth_profile()` RPC, publication + replica identity updates, and the `avatars` bucket with storage policies.
4. **`supabase_v3.sql`** — paste into the Supabase SQL Editor and run it after `supabase_v2.sql`. It updates `add_channel_member()` so any member of a private channel can invite others (even if the creator leaves), drops overlapping legacy/v2 policies on `messages`, `channel_members`, and `profiles` to leave one clear policy per action, and prevents non-participants from self-joining DMs or rejoining private channels without an invite.
5. **`verify.sql`** — optional read-only checks to confirm tables, RLS policies, functions, triggers, buckets, and realtime publication settings.

After running them, enable email (and optionally Google) under **Authentication → Providers**.

## Google sign-in setup (optional)

The **Continue with Google** button stays hidden unless `VITE_ENABLE_GOOGLE=true` is set in `.env` (locally) and in Cloudflare Pages environment variables.

1. **Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth client ID.**
   - Application type: **Web application**.
   - Name: e.g. `Slackly`.
   - **Authorized JavaScript origins**: `https://<ref>.supabase.co` (your Supabase project URL).
   - **Authorized redirect URIs**: `https://<ref>.supabase.co/auth/v1/callback` (this is the callback URL shown in Supabase → Authentication → Providers → Google).
2. Copy the **Client ID** and **Client secret**.
3. **Supabase Dashboard → Authentication → Providers → Google**: enable it, paste the client ID and secret, and save.
4. **Authentication → URL Configuration**: set **Site URL** to your Pages URL (e.g. `https://<app>.pages.dev`) and add these to **Redirect URLs**: `https://<app>.pages.dev/**` and, for local dev, `http://localhost:5173/**`.
5. Set `VITE_ENABLE_GOOGLE=true` in `.env` / Cloudflare Pages and rebuild.
6. On first Google login, the `v2_fill_oauth_username` trigger fills `username` from Google's `full_name`/`name` metadata before the existing signup trigger creates the profile, and `v2_sync_oauth_profile()` fills/repairs the profile on first load (also joining public channels). A missing name falls back to the email prefix; a name the user later changes in Profile settings is never overwritten.

## Deploy the AI summary Worker

The Worker lives in `worker/`. Rate limiting is **10 summaries per user per hour**. It uses a Workers KV binding when `RATE_LIMIT_KV` is configured (shared across isolates, recommended); otherwise it falls back to an in-memory `Map`, which is per-isolate and resets on deploy/eviction. CORS accepts only `ALLOWED_ORIGIN`.

```bash
cd worker
npm install

# 1. Edit wrangler.toml: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, ALLOWED_ORIGIN
# 2. Verify no placeholder values remain:
node check-config.mjs   # or: npm run check

# 3. Optional but recommended for reliable rate limiting:
npx wrangler kv namespace create RATE_LIMIT_KV
#    uncomment the [[kv_namespaces]] block in wrangler.toml and paste the id

# 4. Store the Anthropic key as a secret (never in wrangler.toml):
npx wrangler secret put ANTHROPIC_API_KEY

# 5. Local test then deploy
npx wrangler dev
npx wrangler deploy
```

Copy the deployed URL into `VITE_WORKER_URL` in both your local `.env` and the Cloudflare Pages environment variables, then rebuild/redeploy the Pages site.

Worker config:

| Setting | Kind | Value |
| --- | --- | --- |
| `SUPABASE_URL` | var | Your Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | var | Publishable/anon key |
| `ALLOWED_ORIGIN` | var | Exact Pages origin (or comma-separated origins), no trailing slash |
| `ANTHROPIC_MODEL` | var | Optional; defaults to `claude-haiku-5-5` |
| `ANTHROPIC_API_KEY` | secret | `wrangler secret put ANTHROPIC_API_KEY` |
| `RATE_LIMIT_KV` | KV binding | Optional namespace id for shared limits |

## Deploy the frontend (Cloudflare Pages)

1. Push the repo to GitHub.
2. Cloudflare → Workers & Pages → Create → Pages → Connect to Git.
3. Build command `npm run build`, output directory `dist`.
4. Add the three `VITE_*` environment variables above, then deploy.
5. Update Supabase **Site URL** / **Redirect URLs** and the Worker's `ALLOWED_ORIGIN` to match the final Pages domain.

## Verification

Checks executed and recorded with outputs in `TEST_REPORT.md`:

- **Unit tests** (`npm test`, 13 tests passing across 3 files):
  - `renderText` markdown parsing (`**bold**`, `` `code` ``, links, `@mentions`)
  - Channel name normalization, DM/channel label formatting, and `extractOwnAvatarPath` folder scoping
  - Worker `bulletsFrom` parsing, `allowRequest` 10/hour rate limiter (in-memory + KV + KV error fallback), `ALLOWED_ORIGIN` CORS matching, and `POST /summarize` profile username attribution (`Name: message`) with mocked `fetch`
- **Production bundle & config checks**:
  - `npm run build` (`vite build` to `dist/`)
  - `node worker/check-config.mjs` placeholder verification
  - Security grep scan across repository and `dist/` for leaked `sb_secret`, `service_role`, `sk-ant`, or JWT tokens
- **Local Worker (`npx wrangler dev --local`)**:
  - Verified `OPTIONS` preflight (`204`), wrong `Origin` rejection (`403`), missing token (`401`), and invalid token against live Supabase Auth (`401`)
- **Remaining live browser & authenticated Worker QA**: tracked in `TEST_REPORT.md` as `NOT TESTED` until `supabase_v2.sql` and `supabase_v3.sql` are applied in Supabase (and `ANTHROPIC_API_KEY` is provided for the live Anthropic call).

## Recording

See `DEMO_SCRIPT.md` for a 90-second walkthrough script.
