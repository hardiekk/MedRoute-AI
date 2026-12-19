"""MongoDB connection (PyMongo). Credentials come only from backend environment variables."""
import logging
import os

from dotenv import load_dotenv
from pymongo import ASCENDING, DESCENDING, GEOSPHERE, MongoClient

load_dotenv()
log = logging.getLogger("hospital-api")


class DatabaseUnavailable(Exception):
    """Raised when the database is not configured."""


_client = None


def get_client() -> MongoClient:
    global _client
    if _client is None:
        uri = os.getenv("MONGODB_URI")
        if not uri:
            raise DatabaseUnavailable("MONGODB_URI is not set")
        _client = MongoClient(
            uri,
            serverSelectionTimeoutMS=int(os.getenv("MONGO_TIMEOUT_MS", "3000")),
            tz_aware=True,
        )
    return _client


def get_db():
    return get_client()[os.getenv("DB_NAME", "medroute_db")]


def ensure_indexes(db=None) -> None:
    db = db if db is not None else get_db()
    db.hospitals.create_index([("hospital_id", ASCENDING)], unique=True)
    db.hospitals.create_index([("location", GEOSPHERE)])
    db.hospitals.create_index([("crowd_level", ASCENDING)])
    db.users.create_index([("email", ASCENDING)], unique=True)
    db.users.create_index([("user_id", ASCENDING)], unique=True)
    db.status_history.create_index([("hospital_id", ASCENDING), ("updated_at", DESCENDING)])


def ping() -> bool:
    try:
        get_client().admin.command("ping")
        return True
    except Exception as exc:  # noqa: BLE001
        log.warning("MongoDB ping failed: %s", type(exc).__name__)
        return False
