"""Connection profiles for multiple Ollama endpoints (local + LAN)."""
import json
import os
import threading
import uuid
from copy import deepcopy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PROFILES_FILE = os.path.join(ROOT, "data", "connection_profiles.json")
_LOCK = threading.Lock()

DEFAULT_PROFILES = {
    "active_id": "local",
    "profiles": [
        {
            "id": "local",
            "name": "Local Ollama",
            "url": "http://127.0.0.1:11434",
            "type": "ollama",
            "notes": "Default local instance",
        }
    ],
}


def _ensure():
    os.makedirs(os.path.dirname(PROFILES_FILE), exist_ok=True)
    if not os.path.exists(PROFILES_FILE):
        _write(DEFAULT_PROFILES)


def _read():
    _ensure()
    try:
        with open(PROFILES_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict) or not isinstance(data.get("profiles"), list):
            return deepcopy(DEFAULT_PROFILES)
        return data
    except (json.JSONDecodeError, OSError):
        return deepcopy(DEFAULT_PROFILES)


def _write(data):
    os.makedirs(os.path.dirname(PROFILES_FILE), exist_ok=True)
    tmp = PROFILES_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, PROFILES_FILE)


def list_profiles():
    with _LOCK:
        data = _read()
        return {
            "active_id": data.get("active_id"),
            "profiles": data.get("profiles") or [],
        }


def get_active_url():
    with _LOCK:
        data = _read()
        active = data.get("active_id")
        for p in data.get("profiles") or []:
            if p.get("id") == active:
                return p.get("url") or "http://127.0.0.1:11434"
        if data.get("profiles"):
            return data["profiles"][0].get("url") or "http://127.0.0.1:11434"
        return "http://127.0.0.1:11434"


def set_active(profile_id):
    with _LOCK:
        data = _read()
        ids = {p.get("id") for p in data.get("profiles") or []}
        if profile_id not in ids:
            return False
        data["active_id"] = profile_id
        _write(data)
        return True


def add_profile(name, url, notes=""):
    with _LOCK:
        data = _read()
        pid = "p-" + uuid.uuid4().hex[:10]
        profile = {
            "id": pid,
            "name": (name or "Server")[:80],
            "url": (url or "").strip().rstrip("/")[:300],
            "type": "ollama",
            "notes": (notes or "")[:200],
        }
        if not profile["url"]:
            raise ValueError("URL is required")
        data.setdefault("profiles", []).append(profile)
        _write(data)
        return profile


def update_profile(profile_id, name=None, url=None, notes=None):
    with _LOCK:
        data = _read()
        for p in data.get("profiles") or []:
            if p.get("id") == profile_id:
                if name is not None:
                    p["name"] = str(name)[:80]
                if url is not None:
                    p["url"] = str(url).strip().rstrip("/")[:300]
                if notes is not None:
                    p["notes"] = str(notes)[:200]
                _write(data)
                return p
        return None


def delete_profile(profile_id):
    with _LOCK:
        data = _read()
        profiles = data.get("profiles") or []
        if len(profiles) <= 1:
            raise ValueError("Cannot delete the last profile")
        data["profiles"] = [p for p in profiles if p.get("id") != profile_id]
        if data.get("active_id") == profile_id:
            data["active_id"] = data["profiles"][0]["id"]
        _write(data)
        return True
