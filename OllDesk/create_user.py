#!/usr/bin/env python3
import getpass
from app.auth_store import add_user, user_exists

def main():
    username = input("Username: ").strip()
    if not username or len(username) > 64:
        raise SystemExit("Username must be 1-64 characters.")
    if user_exists(username):
        raise SystemExit("That username already exists.")
    password = getpass.getpass("Password (minimum 12 characters): ")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise SystemExit("Passwords do not match.")
    if len(password) < 12:
        raise SystemExit("Use at least 12 characters.")
    add_user(username, password)
    print(f"User '{username}' created.")

if __name__ == "__main__":
    main()
