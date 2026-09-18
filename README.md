# SKINDTECH Backend

Express API connecting the Expo app, PostgreSQL, and the private FastAPI inference service.

```bash
npm install
cp .env.example .env
npm run dev
```

Set `DATABASE_URL` in `.env` before starting the server. Local environment files are ignored by Git.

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
