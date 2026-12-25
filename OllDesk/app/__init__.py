import os
from flask import Flask, redirect, url_for, session
from .db import init_db
from .routes import bp

def create_app():
    app = Flask(__name__, instance_relative_config=True)
    os.makedirs(app.instance_path, exist_ok=True)
    os.makedirs(os.path.join(app.root_path, "..", "uploads"), exist_ok=True)
    app.config.update(
        SECRET_KEY=os.getenv("OLL_DESK_SECRET_KEY", "development-only-change-me"),
        MAX_CONTENT_LENGTH=int(os.getenv("OLL_DESK_MAX_UPLOAD_MB", "50")) * 1024 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.getenv("OLL_DESK_COOKIE_SECURE", "0") == "1",
        UPLOAD_FOLDER=os.path.abspath(os.path.join(app.root_path, "..", "uploads")),
        DATABASE=os.path.abspath(os.path.join(app.root_path, "..", "data", "olldesk.db")),
    )
    init_db(app.config["DATABASE"])
    app.register_blueprint(bp)
    @app.context_processor
    def inject_user():
        return {"current_user": session.get("username")}
    @app.errorhandler(413)
    def too_large(_):
        return "File too large. Check OLL_DESK_MAX_UPLOAD_MB.", 413
    return app
