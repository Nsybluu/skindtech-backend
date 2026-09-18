# SKINDTECH backend

Express gateway between the Expo app and the private FastAPI inference service.

```bash
npm install
cp .env.example .env
npm run dev
```

Endpoints:

- `GET /health`
- `GET /health/ai`
- `POST /scans` with one multipart field named `image`

The backend currently returns scan results to the app but does not persist
photos or history. The amount/severity labels are display-only count bands
(1–5 mild, 6–15 moderate, 16+ high/severe), not a clinical grading system.
