# Hospital Network Prototype (React + FastAPI + MongoDB + WebSockets)

Real-time hospital discovery prototype: patients see nearby hospitals on a map with crowd level, bed availability and a transparent recommendation; hospital staff publish status updates that reach every open patient tab instantly over WebSockets.

> All hospitals are **simulated** (five fictional hospitals around Pune). This is an operational availability aid, not a medical triage or diagnosis tool.

## Structure
```
backend/   main.py, database.py, models.py, websocket_manager.py, ranking.py, seed_data.py, tests/
frontend/  src/pages, src/components, src/services (api.js, websocket.js), src/hooks
.env.example   requirements.txt
```

## Prerequisites
Python 3.10+, Node.js 18+, and MongoDB (local `mongod` on port 27017, Docker, or a free Atlas cluster).
Quick local MongoDB with Docker: `docker run -d --name mongo -p 27017:27017 mongo:7`

## Setup and run

**1. Configure** (repo root)
```bash
cp .env.example .env          # then set JWT_SECRET (and MONGODB_URI if not local)
python -c "import secrets; print(secrets.token_urlsafe(48))"   # use as JWT_SECRET
```

**2. Backend** (Phases 1-2: database, seed, API)
```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cd backend
python seed_data.py            # creates collections, indexes, 5 simulated hospitals, 5 staff accounts
uvicorn main:app --reload --port 8000
```
Check: http://localhost:8000/api/health and http://localhost:8000/docs

**3. Frontend** (Phases 3-7)
```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```
- Patient dashboard: http://localhost:5173/
- Staff dashboard:   http://localhost:5173/staff

The Vite dev server proxies `/api` and `/ws` to `http://localhost:8000` (override with `VITE_BACKEND_URL`).
GPS needs `localhost` or HTTPS.

## Demo staff accounts
Password is `DEMO_STAFF_PASSWORD` from `.env` (default `Demo@12345`).

| Email | Hospital |
|---|---|
| staff.a@example.com | H001 Sancheti Hospital (Shivajinagar, low crowd) |
| staff.b@example.com | H002 Deenanath Mangeshkar Hospital (Erandwane, moderate) |
| staff.c@example.com | H003 Jehangir Hospital (Bund Garden Road, high, ER beds full) |
| staff.d@example.com | H004 Manipal Hospital Kharadi (Mundhwa, emergency service off) |
| staff.e@example.com | H005 Jupiter Hospital (Baner, outdated, grey) |

Seeded data is fresh for `STALE_AFTER_MINUTES` (default 30), then turns grey "outdated" until staff publish again. Re-run `python seed_data.py` before a demo (it resets the demo data). Hospital E is deliberately seeded as outdated.

## How it works
- **Crowd Index** = current emergency patients / staffed ED capacity x 100. Low < 40, moderate 40-75, high > 75, unknown if capacity is 0/missing. Bed occupancy is tracked separately.
- **Freshness**: data older than `STALE_AFTER_MINUTES` is grey, labelled outdated, and excluded from recommendations. If the WebSocket drops, the UI shows a warning banner.
- **Recommendation** (`backend/ranking.py`): filter first (outdated, outside radius, no emergency service / no free beds for the chosen need), then rank by weighted, normalised scores. Emergency need: distance 0.30, free emergency beds 0.25, crowd 0.30, freshness 0.15. General need: distance 0.30, free general beds 0.35, crowd 0.10, freshness 0.15, emergency service 0.10. Each result carries a plain-language explanation; excluded hospitals list their reason.
- **WebSocket** `/ws/hospitals`: full snapshot on every (re)connect, then `hospital_update` messages. The client reconnects with exponential backoff and sends heartbeats.
- **Security**: bcrypt password hashes, JWT auth, hospital-specific authorization (staff can only update their own hospital, enforced server-side), all inputs validated, DB credentials only in backend `.env`, internal errors never returned to the client.

## REST API
`GET /api/health` · `POST /api/auth/login` · `GET /api/hospitals` · `GET /api/hospitals/nearby?lat&lng&radius_km` · `GET /api/hospitals/{id}` · `PATCH /api/hospitals/{id}/status` (auth) · `GET /api/recommendations?lat&lng&need=emergency|general` · `WS /ws/hospitals`

## Automated tests (no MongoDB needed)
```bash
pip install pytest mongomock httpx
cd backend && pytest -q
```
Covers crowd thresholds, validation, ranking filters, auth (401/403), 422 on overfull beds, persistence, WebSocket broadcast and re-publish of outdated data.

## Manual testing checklist
- [ ] `python seed_data.py` succeeds; `/api/health` shows `database: connected`
- [ ] Patient page opens straight to the map; 5 markers at the right Pune locations; no product name anywhere
- [ ] Enable Location: browser asks permission; blue "Real GPS location" strip appears
- [ ] Deny permission: clear message, demo location selectable, amber dashed "Demo location" strip + amber marker
- [ ] Marker colours: A blue, B yellow, C red, E grey; legend visible; popup shows all required fields + Navigate
- [ ] Open two patient tabs + one `/staff` tab. Sign in as staff.a, set current emergency patients to 35, Publish
- [ ] Both patient tabs update without refresh: marker turns red, crowd %, beds, "updated just now", ranking changes
- [ ] Set occupied general beds above total: blocked in the form and rejected by the API (422)
- [ ] In staff tab pick another hospital and publish: rejected (403, "not authorized")
- [ ] Call `PATCH /api/hospitals/H001/status` with no token: 401
- [ ] Stop the backend: status badge goes Reconnecting + warning banner; restart: badge returns to Live and data re-syncs
- [ ] Stop MongoDB: API returns 503 with a generic message (no credentials/stack traces)
- [ ] Hospital E (outdated) is grey, labelled "Outdated", and not recommended; publishing from staff.e makes it live
- [ ] Emergency need with location far from Pune: "No suitable hospital" message shown
- [ ] Empty database: clear "run the seed script" message
