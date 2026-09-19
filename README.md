# SKINDTECH Backend

Express API connecting the Expo app, PostgreSQL, and the private FastAPI inference service.

```bash
npm install
cp .env.example .env
npm run dev
```

Set `DATABASE_URL` in `.env` before starting the server. Local environment files are ignored by Git.

## Database migrations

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

- `GET /health` — backend process
- `GET /health/db` — PostgreSQL connection
- `GET /health/ai` — FastAPI/YOLO connection

## Scan endpoint

- `POST /scans` with one multipart field named `image`

The backend currently returns scan results to the app but does not persist
photos or history. The amount/severity labels are display-only count bands
(1–5 mild, 6–15 moderate, 16+ high/severe), not a clinical grading system.

## Source layout

- `src/config` — validated environment configuration
- `src/db` — PostgreSQL pool and transaction helper
- `src/domain` — shared domain types
- `src/middleware` — Express middleware
- `src/routes` — HTTP route handlers
- `src/services` — AI integration and domain logic
