# Slackly QA & Verification Report

Generated: 2026-12-15

## Part A: Automated Build, Unit Tests & Config Checks

### `npm test` (`vitest run`)

```text
> slack-clone@1.0.0 test
> vitest run


 RUN  v2.1.9 /Users/vaibhavtripathi/Desktop/slack-clone

 · tests/worker.test.js (6)
 ✓ tests/channels.test.js (5)
 ✓ tests/renderText.test.js (2)
 ✓ tests/worker.test.js (6)

 Test Files  3 passed (3)
      Tests  13 passed (13)
   Start at  18:55:36
   Duration  495ms (transform 80ms, setup 0ms, collect 127ms, tests 32ms, environment 1ms, prepare 254ms)
```

*(Note: The `worker.test.js` suite includes an intentional `KV down` fallback test that logs `KV rate limit failed, using memory fallback` to stderr while passing.)*

### `npm run build` (`vite build`)

```text
> slack-clone@1.0.0 build
> vite build

vite v5.4.21 building for production...
transforming (1) index.htmltransforming (21) src/utils/channels.jstransforming (50) node_modules/iceberg-js/dist/index.mjs✓ 83 modules transformed.
rendering chunks (1)...computing gzip size (0)...computing gzip size (1)...computing gzip size (2)...computing gzip size (3)...dist/index.html                   0.58 kB │ gzip:   0.39 kB
dist/assets/index-BZgQ0S0F.css   10.96 kB │ gzip:   2.93 kB
dist/assets/index-BVPyN0eV.js   406.38 kB │ gzip: 115.78 kB
✓ built in 980ms
```

### `node worker/check-config.mjs`

Confirmed failure when `worker/wrangler.toml` contains `your-` placeholders:

```text
Worker configuration check failed:
  - SUPABASE_URL still contains a placeholder ("https://your-project-ref.supabase.co"). Replace it with your real value.
  - SUPABASE_PUBLISHABLE_KEY still contains a placeholder ("sb_publishable_your-key"). Replace it with your real value.
  - ALLOWED_ORIGIN still contains a placeholder ("https://your-app.pages.dev"). Replace it with your real value.

Edit worker/wrangler.toml before running `npx wrangler deploy`.
```

---

## Part B: Pre-Flight Database Verification

Checked against the live Supabase URL in `.env` using `VITE_SUPABASE_PUBLISHABLE_KEY`:
- `GET /storage/v1/object/public/avatars/nonexistent-check` returned `HTTP 400`: `{"statusCode":"404","error":"Bucket not found","message":"Bucket not found","code":"NoSuchBucket"}`.
- `GET /rest/v1/` returned `HTTP 401` (OpenAPI schema introspection requires an authenticated JWT with `sb_publishable_` keys).
- Conclusion: **`supabase_v2.sql` has NOT been run yet** (the `avatars` bucket does not exist), and **`supabase_v3.sql` was just created and has NOT been run yet**.
- Per instructions, live browser QA (Part B items 1–15, 17) and DB-dependent Worker tests (Part B item 16 auth/RLS cases) are **STOPPED** until the user runs `supabase_v2.sql` and `supabase_v3.sql` in the Supabase SQL Editor (and optionally `verify.sql` to confirm).

---

## Part B: Live Test Details

### 1–15, 17. Live Browser & Supabase E2E Tests
- **Status:** `NOT TESTED`
- **Reason:** Blocked waiting for `supabase_v2.sql` and `supabase_v3.sql` to be applied in the Supabase SQL Editor (`avatars` bucket returned `NoSuchBucket`).

### 16. Worker (`npx wrangler dev` + `curl`)
- **Partially tested (`npx wrangler dev --port 8787 --local` with `--var` from `.env`, `ALLOWED_ORIGIN=http://localhost:5173`):**
  - `OPTIONS` with allowed Origin (`http://localhost:5173`) -> `HTTP 204`
  - `POST /summarize` with disallowed Origin (`https://evil.example.com`) -> `HTTP 403 {"error":"Origin not allowed"}`
  - `POST /summarize` with no `Authorization` token -> `HTTP 401 {"error":"Missing access token"}`
  - `POST /summarize` with invalid token (checked live against Supabase Auth `/auth/v1/user`) -> `HTTP 401 {"error":"Invalid or expired session"}`
- **Remaining sub-items `NOT TESTED`:**
  - `invalid channelId -> 400`, `non-member channel -> 403`, and `11th call in an hour -> 429` require an authenticated Supabase test user JWT (waiting until `supabase_v2.sql` and `supabase_v3.sql` are applied before creating QA accounts).
  - Real Anthropic Messages API call: `ANTHROPIC_API_KEY` is not set locally (`NOT TESTED`). To test it locally, pass or export `ANTHROPIC_API_KEY` (or run `npx wrangler secret put ANTHROPIC_API_KEY` for deployed testing).

### 18. Security Scan (Repo + `dist/`)
- **Steps taken:**
  1. Grepped repository (excluding `node_modules`, `.git`, `dist`, `.env`) for `sb_secret`, `service_role`, `sk-ant`, and 40+ character token-like strings.
  2. Grepped `dist/` for `sb_secret`, `service_role`, `sk-ant`, and key/JWT patterns (`sb_secret_[A-Za-z0-9_-]{8,}`, `sk-ant-[A-Za-z0-9_-]{8,}`, `eyJ[A-Za-z0-9_-]{20,}`).
- **Expected result:** Zero leaked secret keys or JWTs in source files, docs, SQL, or production bundle.
- **Actual result:**
  - Source/docs matches were only documentation/comment references (`README.md:132`, `worker/wrangler.toml:11`) and Markdown dashed lines (`supabase_v2.sql`, `supabase_v3.sql`).
  - `dist/assets/index-BVPyN0eV.js` matched only `@supabase/supabase-js` library validation snippet `("sb_publishable_")||t.startsWith("sb_secret_")` — zero actual secret keys (`sb_secret_*`, `sk-ant-*`, or `eyJ*` JWTs).
- **Status:** `PASS`

---

## Summary Table

| Item | Status | Evidence |
| --- | --- | --- |
| A1–A10 Unit Tests (`npm test`) | PASS | `vitest run`: 3 test files, 13 tests passed |
| A10 Production Build (`npm run build`) | PASS | `vite build` exited 0 (`dist/` built in 980ms) |
| A2 Config Check (`worker/check-config.mjs`) | PASS | Exited 1 listing all 3 `your-` placeholders |
| B1. Sign up A & B, logout/login, wrong password error | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B2. Live message in `#general` | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B3. Typing indicator & presence dot | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B4. Thread reply count & open thread | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B5. Reactions live add/remove/count | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B6. Edit own message live & RLS block for B | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B7. Delete own message live & RLS block for B | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B8. Image & non-image file upload | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B9. Search excludes non-member private channels | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B10. Private channel invite by member, leave, rejoin block | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B11. DM both ways, unread, non-participant RLS block | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B12. Unread badges clear on open | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B13. Avatar upload, old deletion, cross-folder RLS block | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B14. Display name change live | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B15. Ctrl+K switcher, dark/light theme, 390px mobile | NOT TESTED | Waiting for user to run `supabase_v2.sql` & `supabase_v3.sql` |
| B16. Worker `wrangler dev` curl checks + Anthropic | PARTIAL (`401`/`403` PASS; `400`/`403 member`/`429`/Anthropic NOT TESTED) | Local `wrangler dev`: `OPTIONS` `204`, wrong Origin `403`, no token `401`, bad token `401`; remaining cases wait on QA user JWT + `ANTHROPIC_API_KEY` |
| B17. Summarize button in app vs local Worker | NOT TESTED | Waiting for `supabase_v2.sql`, `supabase_v3.sql`, and local Worker |
| B18. Security scan (repo & `dist/`) | PASS | Zero `sb_secret_*`, `service_role`, `sk-ant-*`, or JWTs in repo or `dist/` |
