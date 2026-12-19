"""FastAPI application: REST API + WebSocket broadcast for the hospital network prototype."""
import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

import bcrypt
import jwt
from fastapi import Depends, FastAPI, HTTPException, Path, Query, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pymongo.errors import PyMongoError

from database import DatabaseUnavailable, ensure_indexes, get_db, ping
from models import (DERIVED_FIELDS, STATUS_FIELDS, LoginRequest, StatusUpdate, derive, iso,
                    serialize_hospital, validate_status)
from ranking import haversine_km, rank_hospitals
from websocket_manager import manager

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("hospital-api")
DB_DOWN_MSG = "Database is temporarily unavailable. Please try again shortly."


@asynccontextmanager
async def lifespan(_app):
    try:
        await run_in_threadpool(ensure_indexes)
        log.info("Database indexes ready")
    except Exception as exc:  # noqa: BLE001
        log.error("Database not ready at startup (%s). API will return 503 until it recovers.", type(exc).__name__)
    if not os.getenv("JWT_SECRET"):
        log.error("JWT_SECRET is not set; login will fail")
    yield


app = FastAPI(title="Hospital Availability API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()],
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(PyMongoError)
async def _mongo_error(_req, exc):
    log.error("MongoDB error: %s", type(exc).__name__)
    return JSONResponse(status_code=503, content={"detail": DB_DOWN_MSG})


@app.exception_handler(DatabaseUnavailable)
async def _db_unavailable(_req, exc):
    log.error("Database unavailable: %s", exc)
    return JSONResponse(status_code=503, content={"detail": DB_DOWN_MSG})


@app.exception_handler(Exception)
async def _unexpected(_req, exc):
    log.exception("Unhandled error: %s", type(exc).__name__)
    return JSONResponse(status_code=500, content={"detail": "Something went wrong on the server."})


# ---------- helpers ----------
def _now_iso() -> str:
    return iso(datetime.now(timezone.utc))


def _secret() -> str:
    secret = os.getenv("JWT_SECRET")
    if not secret:
        raise RuntimeError("JWT_SECRET is not configured")
    return secret


def load_hospitals() -> list:
    docs = get_db().hospitals.find({}, {"_id": 0}).sort("hospital_id", 1)
    return [serialize_hospital(d) for d in docs]


def with_distance(h: dict, lat: float, lng: float) -> dict:
    return {**h, "distance_km": round(haversine_km(lat, lng, h["lat"], h["lng"]), 2)}


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode(), hashed.encode())
    except Exception:  # noqa: BLE001
        return False


bearer = HTTPBearer(auto_error=False)


def current_user(creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer)) -> dict:
    if creds is None:
        raise HTTPException(401, "Authentication required.", headers={"WWW-Authenticate": "Bearer"})
    try:
        claims = jwt.decode(creds.credentials, _secret(), algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid or expired session. Please sign in again.")
    user = get_db().users.find_one({"user_id": claims.get("sub")}, {"_id": 0, "password_hash": 0})
    if not user:
        raise HTTPException(401, "Invalid or expired session. Please sign in again.")
    return user


def apply_status_update(hospital_id: str, patch: dict, user: dict) -> dict:
    db = get_db()
    doc = db.hospitals.find_one({"hospital_id": hospital_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Hospital not found.")
    merged = {k: doc.get(k) for k in STATUS_FIELDS}
    merged.update(patch)
    errors = validate_status(merged)
    if errors:
        raise HTTPException(422, errors)
    now = datetime.now(timezone.utc)
    new_fields = {**merged, **derive(merged), "last_updated": now}
    db.hospitals.update_one({"hospital_id": hospital_id}, {"$set": new_fields})
    snapshot_keys = STATUS_FIELDS + DERIVED_FIELDS + ("last_updated",)
    db.status_history.insert_one({
        "hospital_id": hospital_id,
        "previous_status": {k: doc.get(k) for k in snapshot_keys},
        "updated_status": {k: new_fields.get(k) for k in snapshot_keys},
        "updated_at": now,
        "updated_by": user["user_id"],
    })
    return serialize_hospital({**doc, **new_fields}, now)


# ---------- REST ----------
@app.get("/api/health")
def health():
    db_ok = ping()
    return {
        "status": "ok" if db_ok else "degraded",
        "database": "connected" if db_ok else "unavailable",
        "websocket_clients": manager.count,
        "server_time": _now_iso(),
    }


@app.post("/api/auth/login")
def login(body: LoginRequest):
    user = get_db().users.find_one({"email": body.email.strip().lower()})
    if not user or not verify_password(body.password, user.get("password_hash", "")):
        raise HTTPException(401, "Invalid email or password.")
    expires = datetime.now(timezone.utc) + timedelta(minutes=int(os.getenv("JWT_EXPIRE_MINUTES", "480")))
    token = jwt.encode({"sub": user["user_id"], "exp": expires}, _secret(), algorithm="HS256")
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"name": user["name"], "role": user["role"], "authorized_hospital_id": user["authorized_hospital_id"]},
    }


@app.get("/api/hospitals")
def list_hospitals(lat: Optional[float] = Query(None, ge=-90, le=90), lng: Optional[float] = Query(None, ge=-180, le=180)):
    if (lat is None) != (lng is None):
        raise HTTPException(422, "Provide both lat and lng, or neither.")
    hospitals = load_hospitals()
    if lat is not None:
        hospitals = sorted((with_distance(h, lat, lng) for h in hospitals), key=lambda h: h["distance_km"])
    out = {"hospitals": hospitals, "count": len(hospitals), "server_time": _now_iso()}
    if not hospitals:
        out["message"] = "No hospital records found. Run the seed script (python seed_data.py)."
    return out


@app.get("/api/hospitals/nearby")
def nearby_hospitals(
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    radius_km: float = Query(25, gt=0, le=200),
    limit: int = Query(20, ge=1, le=50),
):
    query = {"location": {"$nearSphere": {
        "$geometry": {"type": "Point", "coordinates": [lng, lat]},
        "$maxDistance": radius_km * 1000,
    }}}
    docs = get_db().hospitals.find(query, {"_id": 0}).limit(limit)
    hospitals = [with_distance(serialize_hospital(d), lat, lng) for d in docs]
    return {"hospitals": hospitals, "count": len(hospitals), "radius_km": radius_km, "server_time": _now_iso()}


@app.get("/api/hospitals/{hospital_id}")
def get_hospital(hospital_id: str = Path(pattern=r"^[A-Za-z0-9_-]{1,32}$")):
    doc = get_db().hospitals.find_one({"hospital_id": hospital_id}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Hospital not found.")
    return {"hospital": serialize_hospital(doc)}


@app.patch("/api/hospitals/{hospital_id}/status")
async def update_status(
    body: StatusUpdate,
    hospital_id: str = Path(pattern=r"^[A-Za-z0-9_-]{1,32}$"),
    user: dict = Depends(current_user),
):
    if user.get("authorized_hospital_id") != hospital_id:
        raise HTTPException(403, "You are not authorized to update this hospital.")
    patch = body.model_dump(exclude_none=True)
    hospital = await run_in_threadpool(apply_status_update, hospital_id, patch, user)
    await manager.broadcast({"type": "hospital_update", "hospital": hospital, "server_time": _now_iso()})
    return {"hospital": hospital}


@app.get("/api/recommendations")
def recommendations(
    lat: float = Query(..., ge=-90, le=90),
    lng: float = Query(..., ge=-180, le=180),
    need: Literal["emergency", "general"] = "emergency",
    radius_km: float = Query(25, gt=0, le=200),
):
    result = rank_hospitals(load_hospitals(), lat, lng, need, radius_km)
    result["server_time"] = _now_iso()
    return result


# ---------- WebSocket ----------
async def send_snapshot(ws: WebSocket) -> None:
    try:
        hospitals = await run_in_threadpool(load_hospitals)
        await ws.send_json({"type": "snapshot", "hospitals": hospitals, "server_time": _now_iso()})
    except WebSocketDisconnect:
        raise
    except Exception as exc:  # noqa: BLE001
        log.error("Snapshot failed: %s", type(exc).__name__)
        await ws.send_json({"type": "error", "message": "Live hospital data is temporarily unavailable."})


@app.websocket("/ws/hospitals")
async def ws_hospitals(ws: WebSocket):
    await manager.connect(ws)
    try:
        await send_snapshot(ws)  # latest data on every (re)connection
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_json({"type": "pong"})
            elif msg == "snapshot":
                await send_snapshot(ws)
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(ws)
