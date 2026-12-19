"""Request models, validation rules and crowd / bed calculations."""
import os
from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

LOW_MAX = 40.0    # below 40%  -> low
HIGH_MIN = 75.0   # above 75%  -> high (40-75 inclusive -> moderate)
MAX_COUNT = 100000

COUNT_FIELDS = (
    "staffed_patient_capacity",
    "current_emergency_patients",
    "total_general_beds",
    "occupied_general_beds",
    "total_emergency_beds",
    "occupied_emergency_beds",
)
STATUS_FIELDS = COUNT_FIELDS + ("emergency_available",)
DERIVED_FIELDS = ("available_general_beds", "available_emergency_beds", "crowd_index", "crowd_level")
LABELS = {
    "staffed_patient_capacity": "Staffed patient capacity",
    "current_emergency_patients": "Current emergency patients",
    "total_general_beds": "Total general beds",
    "occupied_general_beds": "Occupied general beds",
    "total_emergency_beds": "Total emergency beds",
    "occupied_emergency_beds": "Occupied emergency beds",
    "emergency_available": "Emergency availability",
}


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=72)


def _count():
    return Field(default=None, ge=0, le=MAX_COUNT, strict=True)


class StatusUpdate(BaseModel):
    """All fields optional: omitted fields keep their stored value (empty body = re-confirm status)."""
    model_config = ConfigDict(extra="forbid")
    staffed_patient_capacity: Optional[int] = _count()
    current_emergency_patients: Optional[int] = _count()
    total_general_beds: Optional[int] = _count()
    occupied_general_beds: Optional[int] = _count()
    total_emergency_beds: Optional[int] = _count()
    occupied_emergency_beds: Optional[int] = _count()
    emergency_available: Optional[bool] = Field(default=None, strict=True)


def stale_after_seconds() -> int:
    return int(float(os.getenv("STALE_AFTER_MINUTES", "30")) * 60)


def as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def iso(dt: Optional[datetime]) -> Optional[str]:
    return as_utc(dt).isoformat().replace("+00:00", "Z") if isinstance(dt, datetime) else None


def validate_status(s: dict) -> list:
    errors = []
    for key in COUNT_FIELDS:
        v = s.get(key)
        if not isinstance(v, int) or isinstance(v, bool) or v < 0 or v > MAX_COUNT:
            errors.append(f"{LABELS[key]} must be a whole number between 0 and {MAX_COUNT}.")
    if not isinstance(s.get("emergency_available"), bool):
        errors.append("Emergency availability must be true or false.")
    if errors:
        return errors
    if s["occupied_general_beds"] > s["total_general_beds"]:
        errors.append("Occupied general beds cannot exceed total general beds.")
    if s["occupied_emergency_beds"] > s["total_emergency_beds"]:
        errors.append("Occupied emergency beds cannot exceed total emergency beds.")
    return errors


def compute_crowd_index(patients, capacity) -> Optional[float]:
    """Crowd Index = current emergency patients / staffed ED capacity x 100. None if not computable."""
    if not isinstance(patients, (int, float)) or not isinstance(capacity, (int, float)):
        return None
    if capacity <= 0 or patients < 0:
        return None
    return round(patients / capacity * 100, 1)


def classify_crowd(index: Optional[float]) -> str:
    if index is None:
        return "unknown"
    if index < LOW_MAX:
        return "low"
    if index <= HIGH_MIN:
        return "moderate"
    return "high"


def derive(s: dict) -> dict:
    """Derived values. Bed occupancy and ED crowd are separate indicators."""
    index = compute_crowd_index(s["current_emergency_patients"], s["staffed_patient_capacity"])
    return {
        "available_general_beds": max(s["total_general_beds"] - s["occupied_general_beds"], 0),
        "available_emergency_beds": max(s["total_emergency_beds"] - s["occupied_emergency_beds"], 0),
        "crowd_index": index,
        "crowd_level": classify_crowd(index),
    }


PUBLIC_FIELDS = (
    "hospital_id", "hospital_name", "address", "facility_type", "departments", "location",
    *STATUS_FIELDS, *DERIVED_FIELDS,
)


def serialize_hospital(doc: dict, now: Optional[datetime] = None) -> dict:
    """JSON-safe hospital. Adds data freshness so clients never show stale data as live."""
    now = now or datetime.now(timezone.utc)
    last = doc.get("last_updated")
    last = as_utc(last) if isinstance(last, datetime) else None
    stale = stale_after_seconds()
    outdated = last is None or (now - last).total_seconds() > stale
    lng, lat = doc["location"]["coordinates"]
    out = {k: doc.get(k) for k in PUBLIC_FIELDS}
    out.update(
        lat=lat,
        lng=lng,
        last_updated=iso(last),
        data_status="outdated" if outdated else "live",
        display_crowd_level="unknown" if outdated else doc.get("crowd_level", "unknown"),
        stale_after_seconds=stale,
        is_simulated=bool(doc.get("is_simulated", True)),
    )
    return out
