import json
import os
import time
import uuid
import mimetypes
import psutil
from flask import make_response, Blueprint, current_app, render_template, request, redirect, url_for, session, jsonify, send_from_directory, abort
from werkzeug.utils import secure_filename
from .auth_store import verify_user, change_password, reset_password_local, user_exists
from .db import connect
from .providers import (
    ollama_models, ollama_models_detailed, ollama_show, ollama_ps,
    ollama_pull, ollama_delete, ollama_unload, ollama_pin, ollama_benchmark,
    ollama_chat, openai_chat, probe_endpoint, ProviderError,
)
from .profiles_store import (
    list_profiles, get_active_url, set_active, add_profile, update_profile, delete_profile,
)

bp = Blueprint("main", __name__)
ALLOWED_EXT = {"txt","md","pdf","docx","xlsx","xls","csv","json","png","jpg","jpeg","webp","gif","wav","mp3","m4a","mp4"}

def db():
    return connect(current_app.config["DATABASE"])

def login_required(fn):
    from functools import wraps
    @wraps(fn)
    def wrapped(*args, **kwargs):
        if not session.get("username"):
            if request.path.startswith("/api/"):
                return jsonify(error="Authentication required"), 401
            return redirect(url_for("main.login"))
        return fn(*args, **kwargs)
    return wrapped

def owned_conversation(conn, cid, username):
    return conn.execute("SELECT * FROM conversations WHERE id=? AND user=?", (cid, username)).fetchone()

@bp.route("/login", methods=["GET","POST"])
def login():
    if session.get("username"):
        return redirect(url_for("main.index"))
    error = None
    if request.method == "POST":
        username = request.form.get("username","").strip()
        password = request.form.get("password","")
        if verify_user(username, password):
            session.clear()
            session["username"] = username
            session.permanent = True
            return redirect(url_for("main.index"))
        error = "نام کاربری یا گذرواژه نادرست است."
    return render_template("login.html", error=error)

@bp.route("/reset-password", methods=["GET","POST"])
def reset_password():
    if session.get("username"):
        return redirect(url_for("main.index"))
    error = None
    message = None
    if request.method == "POST":
        username = request.form.get("username","").strip()
        new_password = request.form.get("new_password","")
        confirm = request.form.get("confirm_password","")
        if len(new_password) < 12:
            error = "گذرواژه باید حداقل ۱۲ نویسه باشد. / Password must be at least 12 characters."
        elif new_password != confirm:
            error = "گذرواژه‌ها یکسان نیستند. / Passwords do not match."
        elif not user_exists(username):
            error = "کاربر یافت نشد. / User not found."
        elif reset_password_local(username, new_password):
            message = "گذرواژه با موفقیت تغییر کرد. اکنون می‌توانید وارد شوید. / Password updated. You can sign in now."
        else:
            error = "عملیات ناموفق بود. / Operation failed."
    return render_template("reset_password.html", error=error, message=message)

@bp.route("/logout", methods=["POST"])
@login_required
def logout():
    session.clear()
    return redirect(url_for("main.login"))

@bp.route("/")
@login_required
def index():
    return render_template("index.html")

@bp.get("/settings")
@login_required
def account_settings():
    return render_template("settings.html")

@bp.get("/api/conversations")
@login_required
def conversations():
    with db() as conn:
        rows = conn.execute("SELECT c.id,c.title,c.model,c.provider,c.updated_at,c.group_id,g.name AS group_name FROM conversations c LEFT JOIN conversation_groups g ON g.id=c.group_id WHERE c.user=? ORDER BY c.updated_at DESC", (session["username"],)).fetchall()
    return jsonify([dict(r) for r in rows])


@bp.get("/api/conversations/search")
@login_required
def search_conversations():
    """Search conversation titles and message bodies for the current user."""
    q = (request.args.get("q") or "").strip()
    limit = min(int(request.args.get("limit") or 40), 100)
    if len(q) < 1:
        return jsonify(results=[], query=q)
    like = f"%{q}%"
    username = session["username"]
    with db() as conn:
        # Title matches
        title_rows = conn.execute(
            """
            SELECT c.id, c.title, c.model, c.provider, c.updated_at, c.group_id,
                   g.name AS group_name, NULL AS snippet, 'title' AS match_type
            FROM conversations c
            LEFT JOIN conversation_groups g ON g.id = c.group_id
            WHERE c.user = ? AND c.title LIKE ?
            ORDER BY c.updated_at DESC
            LIMIT ?
            """,
            (username, like, limit),
        ).fetchall()
        # Message content matches (one best snippet per conversation)
        msg_rows = conn.execute(
            """
            SELECT c.id, c.title, c.model, c.provider, c.updated_at, c.group_id,
                   g.name AS group_name,
                   m.content AS snippet,
                   'message' AS match_type,
                   m.role AS match_role
            FROM messages m
            JOIN conversations c ON c.id = m.conversation_id
            LEFT JOIN conversation_groups g ON g.id = c.group_id
            WHERE c.user = ? AND m.content LIKE ?
            ORDER BY m.id DESC
            LIMIT ?
            """,
            (username, like, limit * 3),
        ).fetchall()

    seen = set()
    results = []
    for r in title_rows:
        d = dict(r)
        d["snippet"] = d.get("title") or ""
        results.append(d)
        seen.add(d["id"])
    for r in msg_rows:
        d = dict(r)
        cid = d["id"]
        if cid in seen and d.get("match_type") == "message":
            # keep title match preferred; skip duplicate unless we want multiple snippets
            continue
        if cid in seen:
            continue
        seen.add(cid)
        snippet = d.get("snippet") or ""
        # trim snippet around query
        low = snippet.lower()
        qi = low.find(q.lower())
        if qi >= 0:
            start = max(0, qi - 40)
            end = min(len(snippet), qi + len(q) + 60)
            snippet = (("…" if start > 0 else "") + snippet[start:end] + ("…" if end < len(snippet) else ""))
        else:
            snippet = snippet[:120] + ("…" if len(snippet) > 120 else "")
        d["snippet"] = snippet
        results.append(d)
        if len(results) >= limit:
            break
    return jsonify(results=results, query=q, count=len(results))


@bp.post("/api/conversations")
@login_required
def create_conversation():
    payload = request.get_json(silent=True) or {}
    title = (payload.get("title") or "New conversation")[:120]
    model = (payload.get("model") or "")[:200]
    provider = payload.get("provider") if payload.get("provider") in ("ollama","openai") else "ollama"
    with db() as conn:
        cur = conn.execute("INSERT INTO conversations(user,title,model,provider,system_prompt) VALUES(?,?,?,?,?)",
                           (session["username"], title, model, provider, payload.get("system_prompt","")[:10000]))
        cid = cur.lastrowid
    return jsonify(id=cid, title=title)

@bp.patch("/api/conversations/<int:cid>/settings")
@login_required
def update_conversation_settings(cid):
    payload = request.get_json(silent=True) or {}
    with db() as conn:
        if not owned_conversation(conn, cid, session["username"]): abort(404)
        conn.execute(
            "UPDATE conversations SET system_prompt=?, model=?, provider=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
            ((payload.get("system_prompt") or "")[:10000], (payload.get("model") or "")[:200],
             payload.get("provider") if payload.get("provider") in ("ollama", "openai") else "ollama", cid)
        )
    return jsonify(ok=True)

@bp.get("/api/conversations/<int:cid>")
@login_required
def get_conversation(cid):
    with db() as conn:
        conv = owned_conversation(conn, cid, session["username"])
        if not conv: abort(404)
        messages = conn.execute("SELECT id,role,content,model,metrics_json,created_at FROM messages WHERE conversation_id=? ORDER BY id", (cid,)).fetchall()
        attachments = conn.execute("SELECT id,message_id,original_name,mime_type,size FROM attachments WHERE conversation_id=? AND user=?", (cid,session["username"])).fetchall()
    return jsonify(conversation=dict(conv), messages=[dict(m) for m in messages], attachments=[dict(a) for a in attachments])

@bp.delete("/api/conversations/<int:cid>")
@login_required
def delete_conversation(cid):
    with db() as conn:
        if not owned_conversation(conn,cid,session["username"]): abort(404)
        rows=conn.execute("SELECT stored_name FROM attachments WHERE conversation_id=?",(cid,)).fetchall()
        conn.execute("DELETE FROM conversations WHERE id=?",(cid,))
    for row in rows:
        try: os.remove(os.path.join(current_app.config["UPLOAD_FOLDER"],row["stored_name"]))
        except OSError: pass
    return jsonify(ok=True)

@bp.get("/api/groups")
@login_required
def list_groups():
    with db() as conn:
        rows = conn.execute("SELECT id,name FROM conversation_groups WHERE user=? ORDER BY name COLLATE NOCASE", (session["username"],)).fetchall()
    return jsonify([dict(r) for r in rows])

@bp.post("/api/groups")
@login_required
def create_group():
    payload = request.get_json(silent=True) or {}
    name = (payload.get("name") or "").strip()[:80]
    if not name:
        return jsonify(error="Group name is required"), 400
    try:
        with db() as conn:
            cur = conn.execute("INSERT INTO conversation_groups(user,name) VALUES(?,?)", (session["username"], name))
            gid = cur.lastrowid
    except Exception:
        return jsonify(error="A group with this name already exists"), 409
    return jsonify(id=gid, name=name)

@bp.patch("/api/groups/<int:gid>")
@login_required
def rename_group(gid):
    payload = request.get_json(silent=True) or {}
    name = (payload.get("name") or "").strip()[:80]
    if not name:
        return jsonify(error="Group name is required"), 400
    with db() as conn:
        cur = conn.execute("UPDATE conversation_groups SET name=? WHERE id=? AND user=?", (name, gid, session["username"]))
        if not cur.rowcount: abort(404)
    return jsonify(ok=True, name=name)

@bp.delete("/api/groups/<int:gid>")
@login_required
def delete_group(gid):
    with db() as conn:
        cur = conn.execute("DELETE FROM conversation_groups WHERE id=? AND user=?", (gid, session["username"]))
        if not cur.rowcount: abort(404)
    return jsonify(ok=True)

@bp.patch("/api/conversations/<int:cid>/group")
@login_required
def move_conversation_group(cid):
    payload = request.get_json(silent=True) or {}
    gid = payload.get("group_id")
    with db() as conn:
        if not owned_conversation(conn, cid, session["username"]): abort(404)
        if gid is not None:
            group = conn.execute("SELECT id FROM conversation_groups WHERE id=? AND user=?", (gid, session["username"])).fetchone()
            if not group: abort(404)
        conn.execute("UPDATE conversations SET group_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (gid, cid))
    return jsonify(ok=True)

@bp.get("/api/models")
@login_required
def models():
    base = request.args.get("url") or get_active_url() or os.getenv("OLLAMA_DEFAULT_URL", "http://127.0.0.1:11434")
    detailed = request.args.get("detailed") == "1"
    try:
        if detailed:
            items = ollama_models_detailed(base)
            return jsonify(models=items, endpoint=base, detailed=True)
        return jsonify(models=ollama_models(base), endpoint=base)
    except ProviderError as exc:
        return jsonify(models=[], endpoint=base, error=str(exc)), 502


@bp.get("/api/models/running")
@login_required
def models_running():
    base = request.args.get("url") or get_active_url()
    try:
        return jsonify(running=ollama_ps(base), endpoint=base)
    except ProviderError as exc:
        return jsonify(running=[], endpoint=base, error=str(exc)), 502


@bp.get("/api/models/show")
@login_required
def models_show():
    base = request.args.get("url") or get_active_url()
    model = (request.args.get("model") or "").strip()
    if not model:
        return jsonify(error="model is required"), 400
    try:
        return jsonify(info=ollama_show(base, model), endpoint=base)
    except ProviderError as exc:
        return jsonify(error=str(exc)), 502


@bp.post("/api/models/pull")
@login_required
def models_pull():
    payload = request.get_json(silent=True) or {}
    base = (payload.get("url") or get_active_url()).strip()
    model = (payload.get("model") or "").strip()
    if not model:
        return jsonify(error="model name is required"), 400
    try:
        result = ollama_pull(base, model)
        return jsonify(result)
    except ProviderError as exc:
        return jsonify(error=str(exc)), 502


@bp.post("/api/models/delete")
@login_required
def models_delete():
    payload = request.get_json(silent=True) or {}
    base = (payload.get("url") or get_active_url()).strip()
    model = (payload.get("model") or "").strip()
    if not model:
        return jsonify(error="model name is required"), 400
    try:
        return jsonify(ollama_delete(base, model))
    except ProviderError as exc:
        return jsonify(error=str(exc)), 502


@bp.post("/api/models/unload")
@login_required
def models_unload():
    payload = request.get_json(silent=True) or {}
    base = (payload.get("url") or get_active_url()).strip()
    model = (payload.get("model") or "").strip()
    if not model:
        return jsonify(error="model name is required"), 400
    try:
        return jsonify(ollama_unload(base, model))
    except ProviderError as exc:
        return jsonify(error=str(exc)), 502


@bp.post("/api/models/pin")
@login_required
def models_pin():
    payload = request.get_json(silent=True) or {}
    base = (payload.get("url") or get_active_url()).strip()
    model = (payload.get("model") or "").strip()
    if not model:
        return jsonify(error="model name is required"), 400
    try:
        return jsonify(ollama_pin(base, model))
    except ProviderError as exc:
        return jsonify(error=str(exc)), 502


@bp.post("/api/models/benchmark")
@login_required
def models_benchmark():
    payload = request.get_json(silent=True) or {}
    base = (payload.get("url") or get_active_url()).strip()
    model = (payload.get("model") or "").strip()
    if not model:
        return jsonify(error="model name is required"), 400
    try:
        return jsonify(result=ollama_benchmark(base, model, payload.get("prompt")))
    except ProviderError as exc:
        return jsonify(error=str(exc)), 502


@bp.get("/api/profiles")
@login_required
def profiles_list():
    return jsonify(list_profiles())


@bp.post("/api/profiles")
@login_required
def profiles_create():
    payload = request.get_json(silent=True) or {}
    try:
        profile = add_profile(payload.get("name"), payload.get("url"), payload.get("notes") or "")
        return jsonify(profile=profile)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400


@bp.patch("/api/profiles/<pid>")
@login_required
def profiles_update(pid):
    payload = request.get_json(silent=True) or {}
    profile = update_profile(pid, payload.get("name"), payload.get("url"), payload.get("notes"))
    if not profile:
        return jsonify(error="Profile not found"), 404
    return jsonify(profile=profile)


@bp.delete("/api/profiles/<pid>")
@login_required
def profiles_delete(pid):
    try:
        delete_profile(pid)
        return jsonify(ok=True)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400


@bp.post("/api/profiles/<pid>/activate")
@login_required
def profiles_activate(pid):
    if not set_active(pid):
        return jsonify(error="Profile not found"), 404
    return jsonify(ok=True, active_id=pid, url=get_active_url())


@bp.post("/api/profiles/probe")
@login_required
def profiles_probe():
    payload = request.get_json(silent=True) or {}
    url = (payload.get("url") or "").strip()
    if not url:
        return jsonify(error="url is required"), 400
    return jsonify(probe_endpoint(url))

@bp.post("/api/chat")
@login_required
def chat():
    payload=request.get_json(silent=True) or {}
    cid=payload.get("conversation_id")
    prompt=(payload.get("message") or "").strip()
    if not isinstance(cid,int) or not prompt: return jsonify(error="Conversation and message are required."),400
    provider=payload.get("provider","ollama")
    model=(payload.get("model") or "").strip()
    endpoint=(payload.get("endpoint") or get_active_url() or os.getenv("OLLAMA_DEFAULT_URL","http://127.0.0.1:11434")).strip()
    options=payload.get("options") or {}
    with db() as conn:
        conv=owned_conversation(conn,cid,session["username"])
        if not conv: abort(404)
        history_rows=conn.execute("SELECT role,content FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT 30",(cid,)).fetchall()
        # sqlite3.Row is not JSON serializable; providers pass this history to requests.json.
        history=[dict(row) for row in reversed(history_rows)]
        if conv["system_prompt"]:
            history.insert(0,{"role":"system","content":conv["system_prompt"]})
        history.append({"role":"user","content":prompt})
        conn.execute("INSERT INTO messages(conversation_id,role,content,model) VALUES(?,?,?,?)",(cid,"user",prompt,model))
        if conv["title"]=="New conversation":
            conn.execute("UPDATE conversations SET title=?,model=?,provider=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                         (prompt[:55],model,provider,cid))
    start=time.perf_counter()
    try:
        if provider=="openai":
            answer,usage=openai_chat(payload.get("api_key") or "",model,history,payload.get("base_url") or "https://api.openai.com/v1")
        else:
            answer,usage=ollama_chat(endpoint,model,history,options)
    except ProviderError as exc:
        current_app.logger.warning("Chat provider error for user=%s conversation=%s: %s", session.get("username"), cid, exc)
        return jsonify(error=str(exc)),502
    except Exception:
        current_app.logger.exception("Unexpected /api/chat failure for user=%s conversation=%s", session.get("username"), cid)
        return jsonify(error="خطای داخلی هنگام پردازش پیام رخ داد. جزئیات در لاگ سرور ثبت شده است. / Internal chat processing error; see server log."),500
    elapsed=time.perf_counter()-start
    metrics={"elapsed_seconds":round(elapsed,3),"tokens_per_second":round((usage.get("eval_count") or 0)/elapsed,2) if elapsed else None,"usage":usage}
    with db() as conn:
        cur=conn.execute("INSERT INTO messages(conversation_id,role,content,model,metrics_json) VALUES(?,?,?,?,?)",
                         (cid,"assistant",answer,model,json.dumps(metrics)))
        conn.execute("UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?",(cid,))
        mid=cur.lastrowid
    return jsonify(message={"id":mid,"role":"assistant","content":answer,"model":model,"metrics":metrics})

@bp.post("/api/upload/<int:cid>")
@login_required
def upload(cid):
    with db() as conn:
        if not owned_conversation(conn,cid,session["username"]): abort(404)
    f=request.files.get("file")
    if not f or not f.filename: return jsonify(error="No file selected"),400
    original=secure_filename(f.filename)
    ext=original.rsplit(".",1)[-1].lower() if "." in original else ""
    if ext not in ALLOWED_EXT: return jsonify(error="File type is not allowed"),415
    stored=uuid.uuid4().hex+"."+ext
    path=os.path.join(current_app.config["UPLOAD_FOLDER"],stored)
    f.save(path)
    size=os.path.getsize(path)
    with db() as conn:
        cur=conn.execute("INSERT INTO attachments(conversation_id,user,stored_name,original_name,mime_type,size) VALUES(?,?,?,?,?,?)",
                         (cid,session["username"],stored,original,f.mimetype or mimetypes.guess_type(original)[0] or "application/octet-stream",size))
    return jsonify(id=cur.lastrowid,filename=original,size=size)

@bp.delete("/api/attachments/<int:aid>")
@login_required
def delete_attachment(aid):
    with db() as conn:
        row=conn.execute("SELECT * FROM attachments WHERE id=? AND user=?",(aid,session["username"])).fetchone()
        if not row: abort(404)
        conn.execute("DELETE FROM attachments WHERE id=?",(aid,))
    try: os.remove(os.path.join(current_app.config["UPLOAD_FOLDER"],row["stored_name"]))
    except OSError: pass
    return jsonify(ok=True)

@bp.get("/api/attachments/<int:aid>/download")
@login_required
def download_attachment(aid):
    with db() as conn:
        row=conn.execute("SELECT * FROM attachments WHERE id=? AND user=?",(aid,session["username"])).fetchone()
        if not row: abort(404)
    return send_from_directory(current_app.config["UPLOAD_FOLDER"],row["stored_name"],as_attachment=True,download_name=row["original_name"])

@bp.get("/api/metrics")
@login_required
def metrics():
    vm=psutil.virtual_memory()
    disk=psutil.disk_usage("/")
    return jsonify(cpu=psutil.cpu_percent(interval=0.15),ram_percent=vm.percent,ram_used=vm.used,ram_total=vm.total,disk_percent=disk.percent)

@bp.get("/api/health")
@login_required
def health():
    return jsonify(status="ok", app="OllDesk", version="0.5.2", features=[
        "multi-session", "multi-model", "side-by-side", "smart-routing",
        "system-prompt", "prompt-library", "branching", "semantic-history",
        "auto-summarize", "file-attachments", "rag", "knowledge-base",
        "vision", "web-search", "openai-api", "monitoring", "multi-server"
    ])

@bp.get("/api/features")
@login_required
def features_list():
    """Catalog of capabilities exposed to the UI."""
    return jsonify([
        {"id": "multi_session", "title": "Multi-Session", "status": "available"},
        {"id": "multi_model", "title": "Multi-Model Chat", "status": "available"},
        {"id": "side_by_side", "title": "Side-by-Side Compare", "status": "available"},
        {"id": "smart_routing", "title": "Smart Model Routing", "status": "scaffolded"},
        {"id": "system_prompt", "title": "Per-chat System Prompt", "status": "available"},
        {"id": "prompt_library", "title": "Prompt Library", "status": "scaffolded"},
        {"id": "branching", "title": "Conversation Branching", "status": "available"},
        {"id": "semantic_search", "title": "Semantic History Search", "status": "scaffolded"},
        {"id": "auto_summarize", "title": "Auto Summarize Long Chats", "status": "scaffolded"},
        {"id": "file_attach", "title": "File Attach / Remove", "status": "available"},
        {"id": "model_mgmt", "title": "In-app Model Management", "status": "scaffolded"},
        {"id": "vram_ram", "title": "RAM / VRAM Display", "status": "available"},
        {"id": "multi_server", "title": "Multi Ollama Server / LAN", "status": "scaffolded"},
        {"id": "rag", "title": "RAG + Knowledge Bases", "status": "scaffolded"},
        {"id": "ocr", "title": "OCR for Scanned Docs", "status": "scaffolded"},
        {"id": "voice", "title": "Realtime Voice / STT / TTS", "status": "scaffolded"},
        {"id": "vision", "title": "Image Analysis", "status": "partial"},
        {"id": "web_search", "title": "Web Search + Citations", "status": "scaffolded"},
        {"id": "deep_research", "title": "Deep Research Reports", "status": "scaffolded"},
        {"id": "openai", "title": "OpenAI API Connection", "status": "available"},
        {"id": "monitoring", "title": "Live Resource Dashboard", "status": "available"},
        {"id": "offline", "title": "True Offline Mode", "status": "available"},
        {"id": "rtl", "title": "Full RTL + Persian UI", "status": "available"},
    ])


@bp.post("/api/password")
@login_required
def password_change():
    data = request.get_json(silent=True) or {}
    old = data.get("current_password", "")
    new = data.get("new_password", "")
    if len(new) < 12:
        return jsonify(error="New password must be at least 12 characters."), 400
    if not change_password(session["username"], old, new):
        return jsonify(error="Current password is incorrect."), 400
    session.clear()
    return jsonify(ok=True, message="Password changed. Please sign in again.")

@bp.post("/api/conversations/<int:cid>/branch")
@login_required
def branch_conversation(cid):
    with db() as conn:
        source = owned_conversation(conn, cid, session["username"])
        if not source:
            abort(404)
        cur = conn.execute(
            "INSERT INTO conversations(user,title,system_prompt,model,provider) VALUES(?,?,?,?,?)",
            (session["username"], source["title"] + " (branch)", source["system_prompt"], source["model"], source["provider"])
        )
        new_id = cur.lastrowid
        conn.execute(
            "INSERT INTO messages(conversation_id,role,content,model,metrics_json) "
            "SELECT ?,role,content,model,metrics_json FROM messages WHERE conversation_id=?",
            (new_id, cid)
        )
    return jsonify(id=new_id)

@bp.get("/api/conversations/<int:cid>/export.html")
@login_required
def export_conversation_html(cid):
    import html
    from datetime import datetime
    with db() as conn:
        conv = owned_conversation(conn, cid, session["username"])
        if not conv:
            abort(404)
        messages = conn.execute(
            "SELECT role,content,model,created_at FROM messages WHERE conversation_id=? ORDER BY id", (cid,)
        ).fetchall()
    title = html.escape(conv["title"])
    cards = []
    for msg in messages:
        role = "You" if msg["role"] == "user" else "Assistant"
        cards.append(
            '<article class="' + html.escape(msg["role"]) + '"><header>' +
            role + ' · ' + html.escape(msg["model"] or "OllDesk") + ' · ' +
            html.escape(msg["created_at"]) + '</header><pre>' +
            html.escape(msg["content"]) + '</pre></article>'
        )
    document = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>""" + title + """ — OllDesk</title>
<style>
body{margin:0;background:#f3f4fa;color:#252638;font:15px/1.8 Inter,Segoe UI,sans-serif}
main{max-width:900px;margin:48px auto;padding:0 20px}h1{font-size:28px}
.sub{color:#888;margin-bottom:28px}article{background:#fff;border:1px solid #e8e9f0;
border-radius:14px;padding:20px 24px;margin:16px 0;box-shadow:0 8px 28px #2020400a}
article.user{border-right:4px solid #7164d7}article.assistant{border-right:4px solid #43a77b}
header{font-size:11px;color:#888;border-bottom:1px solid #eee;padding-bottom:8px;margin-bottom:12px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0}
footer{text-align:center;color:#aaa;font-size:11px;margin:35px}
</style><main><h1>""" + title + """</h1><div class="sub">Conversation export · OllDesk · """ + datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC") + """</div>""" + "".join(cards) + """<footer>Exported from OllDesk</footer></main></html>"""
    response = make_response(document)
    response.headers["Content-Type"] = "text/html; charset=utf-8"
    response.headers["Content-Disposition"] = 'attachment; filename="olldesk-chat-' + str(cid) + '.html"'
    return response
