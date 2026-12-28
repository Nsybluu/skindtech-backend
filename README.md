# SKINDTECH Backend

Express API connecting the Expo app, PostgreSQL, and the private FastAPI inference service.

```bash
npm install
cp .env.example .env
npm run dev
```

Set the least-privilege `DATABASE_URL` in `.env` before starting the server. Local
environment files are ignored by Git.

## Database migrations

Provision the two application roles once using the database bootstrap/admin account:

```bash
npm run db:provision:roles
```

This command reads `DATABASE_ADMIN_URL`, `SKINDTECH_MIGRATOR_PASSWORD`, and
`SKINDTECH_APP_PASSWORD` from the environment. It never prints passwords. Remove
the admin URL from the runtime environment afterwards. Use distinct, randomly
generated passwords for `skindtech_migrator` and `skindtech_app`.

The running server reads only `DATABASE_URL` and must connect as `skindtech_app`.
Migration commands read only `DATABASE_MIGRATION_URL` and connect as
`skindtech_migrator`. Confirm the runtime role cannot perform DDL:

```bash
npm run db:verify:runtime-role
```

Apply pending migrations before starting a new backend version:

```bash
npm run db:migrate
```

Inspect migration status without applying pending files:

```bash
npm run db:migrate:status
```

The migration runner uses a PostgreSQL advisory lock so two backend instances cannot
migrate the database at the same time. It also stores a SHA-256 checksum for every
applied SQL file. Never edit a migration after it has been applied; create the next
numbered migration instead.

Migration `001` matches the original ten-table schema. On the existing local database,
the runner verifies those tables and columns before recording `001` as the baseline.
On a new empty database, the same file builds the complete schema from scratch.

## Health endpoints

- `GET /health` — minimal public backend status
- `GET /health/db` — minimal public PostgreSQL status
- `GET /health/ai` — minimal public FastAPI/YOLO status

Set `HEALTH_DETAILS_TOKEN` and send it only from private operator tooling in the
`X-Health-Details-Token` header to include database latency/version or AI model
details. Configure `TRUST_PROXY_HOPS` to the exact reverse-proxy count in
production; keep it at `0` when the Backend is directly reachable.

## Production container

Build the Backend image without copying local environment files or signing
secrets into it:

```bash
docker build -t skindtech-backend:local .
```

The production image runs as non-root UID/GID `10001`, includes a minimal
`/health` container check, and contains compiled JavaScript only. Run migrations
as a one-off command with `DATABASE_MIGRATION_URL` before starting the server:

```bash
docker run --rm --env-file /path/to/migration.env \
  skindtech-backend:local node dist/db/migrate.js
```

The long-running Backend container must receive only `DATABASE_URL`, not the
admin or migration connection strings.

Set `AI_SERVICE_TOKEN` to the same strong random value as the AI service's
`AI_INTERNAL_TOKEN`. The backend sends it on health and inference requests;
never expose either value to the mobile app or commit it.

## Authentication

Google is the only way to sign in; there are no password routes. Sessions use
short-lived JWT access tokens and rotating, opaque refresh tokens. Refresh-token hashes and revocation state are stored in
PostgreSQL; plaintext refresh tokens are returned only to the mobile client.
Short grace windows make a lost refresh response or a parallel refresh retryable
without weakening immediate family-wide revocation on logout or detected reuse.
Sessions expired for more than 30 days are removed at startup and periodically;
`SESSION_PURGE_INTERVAL_MS` controls that maintenance interval.

- `POST /auth/google` — exchanges a verified Google ID token for an app session
- `POST /auth/refresh`
- `POST /auth/logout`
- `POST /auth/logout-all` — requires an access token
- `GET /auth/me` — requires an access token

Create the ignored local signing secret once before starting the backend:

```bash
openssl rand -base64 48 -out .jwt-access-secret
```

Protected endpoints expect `Authorization: Bearer <access-token>`.

`REFRESH_REUSE_GRACE_SECONDS` controls retry tolerance for a recently rotated
refresh token, while `ACCESS_ROTATION_GRACE_SECONDS` lets already in-flight API
requests finish briefly after rotation. Set either value to `0` to disable that
grace without lengthening either token's configured lifetime.

Google Sign-In accepts `{ idToken, device? }` and returns `{ user, accessToken,
refreshToken, accessTokenExpiresIn }`. Set `GOOGLE_OAUTH_CLIENT_IDS` to the
comma-separated allowlist of OAuth client IDs used by the app. The backend verifies Google's signature,
issuer, expiry, audience, authorized party, subject, and verified email before
creating a session. Google `sub` is the stable provider identifier; email is not.

If a Google identity collides with an existing non-Gmail/non-Workspace email,
the endpoint returns `409 ACCOUNT_LINK_REQUIRED` instead of silently joining two
accounts. Gmail and Workspace addresses can be linked automatically because
Google is authoritative for those addresses.

Run the non-mutating test command with `npm test`. Auth integration tests require
the local development database and create only temporary `probe-node-*` users,
which are deleted automatically:

```bash
npm run test:integration
npm run test:integration:strict
```

## Scan endpoint

- `POST /scans` with one multipart field named `image`

The endpoint accepts JPEG/PNG files based on their magic bytes, not the
client-declared MIME type. It is limited to 20 requests per authenticated user
per 10 minutes and returns `Retry-After` with `429 TOO_MANY_REQUESTS`.
Rejected images return `422 AI_REJECTED_IMAGE` with an optional
`error.details.reason`; AI outages return `503 AI_UNAVAILABLE`, and timeouts
return `504 AI_TIMEOUT`.

Each detection may carry the part of the face it is on (`scan_detections.region`, from the
AI service). It is null for close-ups and older scans, and is left out of API answers then.
An unknown region name from the AI service is ignored, so it never fails a scan.

The backend persists scan results and detections, but never stores the submitted
photo unless the separate training-consent conditions below are satisfied.
`amount` is a display-only count band, while `severity` uses a display heuristic
that weights inflammatory lesions more heavily. Neither value is a diagnosis or
a validated clinical grading system; the weights require clinical-advisor sign-off.

## AI Chat

All chat routes require an access token:

- `GET/POST /chat/conversations`
- `GET/POST /chat/conversations/:id/messages`
- `DELETE /chat/conversations/:id`

Conversations and messages are scoped to their owner and stored in PostgreSQL.
The chat model receives at most five structured scan summaries, their latest
recommendations, enum-only skin-profile fields, and eight recent messages. It
does not receive face images, user IDs, email addresses, detection confidence,
or free-form ingredients-to-avoid text.

Messages are limited to 1,000 characters and 10 generated replies per user per
10 minutes. Model output must match a strict JSON schema and pass a medical
safety filter before the user/assistant pair is committed atomically. Emergency
signs (for example trouble breathing) are answered by fixed rules
(`chat-emergency.ts`) without the model, also when Ollama is off. The change since
the scan before is counted by the Backend (`scan-comparison.ts`); the model only
repeats it. Keep `LLM_TIMEOUT_MS` (default 60 s) below the app's chat timeout (75 s). If Ollama
is disabled, unavailable, times out, or returns unsafe output, no partial user
message is stored. Chat responses always carry the
`general_information_not_diagnosis` disclaimer and an urgency hint for UI
presentation; they are not diagnosis or treatment.

## Skin profile and training consent

All routes below require an access token:

- `GET /profile/skin` returns `{ data: { profile: SkinProfile | null } }`.
- `PUT /profile/skin` validates and upserts the app's `SkinProfile` shape.
- `GET /consents/ai-training` returns the latest `{ data: { granted } }` decision.
- `PUT /consents/ai-training` appends a new policy-v1 consent decision. Sending
  `granted: false` also deletes the user's stored training photos and answers with
  `storedPhotosDeleted`. The withdrawal counts even when R2 cannot be reached
  (`false`); the server retries those deletions at startup and with the periodic
  session purge. Scans are kept.

Consent history is append-only. A missing consent returns `granted: false`; it
does not authorize image storage.

## Scan persistence and Cloudflare R2

Successful `POST /scans` requests persist the scan, its detections, model
version, and a skin-profile snapshot in PostgreSQL. The returned scan `id` is
the database UUID. Every returned scan object includes
`skinProfileSnapshot: SkinProfile | null`, preserving the profile that was used
for that scan even if the user edits their current profile later.

Original photos are never stored unless the request includes
`allowTrainingStorage=true` and the user's latest `ai-training` consent is
granted. Before upload, the backend applies orientation and strips EXIF. The
private R2 object key, SHA-256 hash, dimensions, consent ID, and retention
purpose are stored in `scan_images`; the image bytes are not stored in
PostgreSQL.

Configure a private Cloudflare R2 bucket with `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_TRAINING_BUCKET`. The
credentials must be scoped to that bucket and must never be shipped to the
mobile app. Leaving all four variables blank disables local image storage
while keeping scan persistence operational.

## History and privacy controls

All routes are scoped to the authenticated user:

- `GET /scans?limit=&cursor=` returns newest-first history, each scan's immutable
  `skinProfileSnapshot`, and an opaque cursor.
- `GET /scans/:id` returns one scan with its immutable
  `skinProfileSnapshot`, or `404 SCAN_NOT_FOUND`.
- `DELETE /scans` deletes history and its private R2 objects, then returns `204`.
- `DELETE /account` returns `204` after cascading all user data. The body
  is empty (`{}`); the access token alone identifies the account.

Deletion fails closed with `503 STORAGE_UNAVAILABLE` if private objects exist
but R2 cannot be reached/configured, preventing database metadata from being
silently discarded while files remain behind.

## Care recommendations

Every completed scan stores a deterministic `rules-v1` care recommendation.
`GET /scans/:id/recommendation` returns it only to the scan owner. Content uses
language-neutral semantic keys so the app can localize the existing morning,
evening, basics, habits, and professional-help UI.

When the scan has a Skin Profile, `content.profileTips` lists extra tip keys chosen
from its skin type, sensitivity and concerns. `check_avoided_ingredients` only says
that the user listed ingredients: the text itself stays out of the content, because
the content is part of the chat context sent to Ollama.

Recommendations are conservative general-care guidance. They never name a
prescription, specify a dose, or claim to diagnose or treat a condition.

Optional Ollama personalization can add a short bilingual summary and tips while
leaving every rules-v1 care step and professional-help decision unchanged. Set
`LLM_PROVIDER=ollama`, `OLLAMA_BASE_URL`, and `OLLAMA_RECOMMENDATION_MODEL`
(default `gemma4:12b`) to enable it. The request contains structured scan counts
and profile enums only: no image, user ID, email, confidence values, or free-form
ingredients text. Output must match a strict JSON schema and pass a safety text
filter. Generation runs after the rules result is stored and never blocks scan
completion; failures keep the deterministic recommendation active.

Do not expose Ollama port 11434 publicly. When Backend and Ollama run on separate
machines, connect them through an authenticated private network and restrict the
Ollama listener/firewall to the Backend host.

## Source layout

- `src/config` — validated environment configuration
- `src/db` — PostgreSQL pool and transaction helper
- `src/domain` — shared domain types
- `src/middleware` — Express middleware
- `src/routes` — HTTP route handlers
- `src/services` — AI integration and domain logic
