"""Seeds MongoDB with FIVE Pune hospitals (real OpenStreetMap coordinates) and matching staff accounts.

Usage (from backend/):  python seed_data.py
WARNING: clears the hospitals, users and status_history collections first.
Coordinates and addresses are from OpenStreetMap; bed/crowd capacity figures are prototype demo data.
"""
import os
from datetime import datetime, timedelta, timezone

import bcrypt

from database import ensure_indexes, get_db
from models import derive

# id, name, address, (lng, lat), facility_type, departments, capacity, ED patients, gen total/occ, ER total/occ, emergency?, mins ago
SIMULATED = [
    (
        "H001", "Sancheti Hospital", "11/12 Thube Park Road, Shivajinagar, Pune 411005",
        (73.852894, 18.529923), "Multi-speciality & Trauma", ["Trauma", "Orthopaedics", "ICU"],
        40, 12, 120, 78, 20, 6, True, 2,
    ),  # low crowd (30%)
    (
        "H002", "Deenanath Mangeshkar Hospital", "Maai Mangeshkar Path, Erandwane, Pune 411004",
        (73.832798, 18.501854), "Tertiary Care Hospital", ["Emergency", "Cardiology", "Neurology"],
        50, 30, 200, 185, 30, 22, True, 4,
    ),  # moderate (60%)
    (
        "H003", "Jehangir Hospital", "Bund Garden Road, Sangamwadi, Pune 411001",
        (73.876650, 18.530344), "Multi-speciality Hospital", ["Critical Care", "Cardiology", "Trauma"],
        30, 29, 80, 52, 15, 15, True, 1,
    ),  # high (96.7%), ER beds full
    (
        "H004", "Manipal Hospital Kharadi", "Mundhwa - Kharadi Road, Mundhwa, Pune 411001",
        (73.935563, 18.541182), "Multi-speciality Hospital", ["General Medicine", "Surgery", "Diagnostics"],
        60, 20, 150, 60, 25, 4, False, 3,
    ),  # emergency service off
    (
        "H005", "Jupiter Hospital", "Pimple Nilakh Road, Baner, Pune 411001",
        (73.786009, 18.565664), "Quaternary Care Hospital", ["Emergency", "ICU", "Cardiology"],
        25, 15, 60, 30, 10, 5, True, 180,
    ),  # outdated -> grey
]
STAFF_EMAIL = "staff.{n}@example.com"


def build_hospital(row, now):
    hid, name, address, (lng, lat), facility_type, departments, cap, pts, gt, go, et, eo, em, mins = row
    status = {
        "staffed_patient_capacity": cap, "current_emergency_patients": pts,
        "total_general_beds": gt, "occupied_general_beds": go,
        "total_emergency_beds": et, "occupied_emergency_beds": eo,
        "emergency_available": em,
    }
    return {
        "hospital_id": hid,
        "hospital_name": name,
        "address": address,
        "facility_type": facility_type,
        "departments": departments,
        "location": {"type": "Point", "coordinates": [lng, lat]},  # GeoJSON: longitude first
        **status, **derive(status),
        "last_updated": now - timedelta(minutes=mins),
        "is_simulated": True,
    }


def seed(db, create_indexes=True):
    now = datetime.now(timezone.utc)
    password = os.getenv("DEMO_STAFF_PASSWORD", "Demo@12345").encode()
    for coll in ("hospitals", "users", "status_history"):
        db[coll].delete_many({})
    if create_indexes:
        ensure_indexes(db)
    hospitals = [build_hospital(r, now) for r in SIMULATED]
    users = []
    for i, row in enumerate(SIMULATED, 1):
        users.append({
            "user_id": f"U{i:03d}",
            "name": f"{row[1]} Staff",
            "email": STAFF_EMAIL.format(n="abcde"[i - 1]),
            "password_hash": bcrypt.hashpw(password, bcrypt.gensalt()).decode(),
            "role": "hospital_staff",
            "authorized_hospital_id": row[0],
        })
    db.hospitals.insert_many(hospitals)
    db.users.insert_many(users)
    return len(hospitals), users


if __name__ == "__main__":
    n, users = seed(get_db())
    print(f"Seeded {n} simulated hospitals and {len(users)} staff accounts.")
    print("Staff logins (demo only):")
    for u in users:
        print(f"  {u['email']:<24} -> {u['authorized_hospital_id']}")
    print("Password: value of DEMO_STAFF_PASSWORD in .env (default Demo@12345)")
