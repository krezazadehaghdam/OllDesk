import json
import os
import threading
from werkzeug.security import generate_password_hash, check_password_hash

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
USERS_FILE = os.path.join(ROOT, "users.json")
_LOCK = threading.Lock()

def _read():
    if not os.path.exists(USERS_FILE):
        return {"users": {}}
    try:
        with open(USERS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict) or not isinstance(data.get("users"), dict):
            raise ValueError("Invalid users.json structure")
        return data
    except (json.JSONDecodeError, OSError) as exc:
        raise RuntimeError(f"Cannot read {USERS_FILE}: {exc}") from exc

def _write(data):
    tmp = USERS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, USERS_FILE)
    try:
        os.chmod(USERS_FILE, 0o600)
    except OSError:
        pass

def user_exists(username):
    with _LOCK:
        return username in _read()["users"]

def add_user(username, password):
    with _LOCK:
        data = _read()
        if username in data["users"]:
            raise ValueError("User already exists")
        data["users"][username] = {
            "password_hash": generate_password_hash(password, method="scrypt"),
            "active": True
        }
        _write(data)

def verify_user(username, password):
    with _LOCK:
        record = _read()["users"].get(username)
        if not record or not record.get("active", True):
            return False
        return check_password_hash(record["password_hash"], password)


def change_password(username, current_password, new_password):
    with _LOCK:
        data = _read()
        record = data["users"].get(username)
        if not record or not check_password_hash(record["password_hash"], current_password):
            return False
        record["password_hash"] = generate_password_hash(new_password, method="scrypt")
        _write(data)
        return True


def reset_password_local(username, new_password):
    """Local-only password reset for single-machine deployments (no email)."""
    with _LOCK:
        data = _read()
        record = data["users"].get(username)
        if not record:
            return False
        record["password_hash"] = generate_password_hash(new_password, method="scrypt")
        _write(data)
        return True
