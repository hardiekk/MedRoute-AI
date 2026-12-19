"""Transparent rule-based hospital ranking.

Step 1 - filter out unsuitable or unverified hospitals (with a stated reason).
Step 2 - rank the rest with a weighted sum of 0..1 normalised sub-scores.
This is an operational availability aid, NOT a medical triage or diagnosis tool.
"""
import math
from datetime import datetime, timezone
from typing import Optional

WEIGHTS = {
    # Emergency need: emergency service + free emergency beds are hard filters.
    "emergency": {"distance": 0.30, "beds": 0.25, "crowd": 0.30, "freshness": 0.15},
    # General bed need: emergency service is a small bonus.
    "general": {"distance": 0.30, "beds": 0.35, "crowd": 0.10, "freshness": 0.15, "emergency_service": 0.10},
}
DISCLAIMER = (
    "Availability guidance based on hospital-reported figures, not a medical recommendation. "
    "In an emergency call 112."
)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _parse(ts: Optional[str]) -> Optional[datetime]:
    if not ts:
        return None
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _minutes_text(age_s: float) -> str:
    m = int(age_s // 60)
    return "just now" if m < 1 else f"{m} min ago"


def _exclusion_reason(h, dist, need, radius_km, age_s) -> Optional[str]:
    if age_s is None or h.get("data_status") == "outdated":
        return "Status is outdated, so it cannot be verified as current"
    if dist > radius_km:
        return f"Outside the {radius_km:g} km search radius"
    if need == "emergency":
        if not h.get("emergency_available"):
            return "Emergency service currently unavailable"
        if (h.get("available_emergency_beds") or 0) <= 0:
            return "No free emergency beds"
        if h.get("crowd_index") is None:
            return "Emergency crowd level unavailable"
    elif (h.get("available_general_beds") or 0) <= 0:
        return "No free general beds"
    return None


def rank_hospitals(hospitals, lat, lng, need="emergency", radius_km=25.0, now=None) -> dict:
    now = now or datetime.now(timezone.utc)
    weights = WEIGHTS[need]
    candidates, excluded = [], []

    for h in hospitals:
        dist = haversine_km(lat, lng, h["lat"], h["lng"])
        last = _parse(h.get("last_updated"))
        age = (now - last).total_seconds() if last else None
        reason = _exclusion_reason(h, dist, need, radius_km, age)
        if reason:
            excluded.append({"hospital_id": h["hospital_id"], "hospital_name": h["hospital_name"], "reason": reason})
        else:
            candidates.append((h, dist, age))

    ranked = []
    if candidates:
        dists = [c[1] for c in candidates]
        dmin, dmax = min(dists), max(dists)
        for h, dist, age in candidates:
            if need == "emergency":
                avail, total = h["available_emergency_beds"], h["total_emergency_beds"]
            else:
                avail, total = h["available_general_beds"], h["total_general_beds"]
            idx = h.get("crowd_index")
            parts = {
                "distance": 1.0 if dmax - dmin < 1e-9 else 1 - (dist - dmin) / (dmax - dmin),
                "beds": (avail / total) if total > 0 else 0.0,
                "crowd": 0.5 if idx is None else max(0.0, 1 - min(idx, 100) / 100),
                "freshness": max(0.0, 1 - age / max(h["stale_after_seconds"], 1)),
                "emergency_service": 1.0 if h.get("emergency_available") else 0.0,
            }
            score = sum(weights[k] * parts[k] for k in weights)
            facts = [f"{dist:.1f} km away"]
            if idx is not None:
                facts.append(f"{h['crowd_level']} emergency crowd ({idx:.0f}%)")
            facts.append(f"{avail} of {total} {need} beds free")
            facts.append(f"updated {_minutes_text(age)}")
            ranked.append({
                "hospital_id": h["hospital_id"],
                "hospital_name": h["hospital_name"],
                "distance_km": round(dist, 2),
                "score": round(score * 100, 1),
                "breakdown": {k: round(parts[k], 3) for k in weights},
                "explanation": "Highlighted because: " + ", ".join(facts) + ".",
            })
        ranked.sort(key=lambda r: (-r["score"], r["distance_km"]))
        for i, r in enumerate(ranked, 1):
            r["rank"] = i

    message = None
    if not ranked:
        message = (
            f"No suitable hospital with verified current data was found within {radius_km:g} km. "
            "In an emergency call 112."
        )
    return {
        "need": need, "radius_km": radius_km, "weights": weights,
        "ranked": ranked, "excluded": excluded, "message": message, "disclaimer": DISCLAIMER,
    }
