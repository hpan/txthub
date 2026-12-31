import os
import re
import time
from contextvars import ContextVar
import psycopg2
import bcrypt
from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List, Optional
from jose import jwt, JWTError
from mangum import Mangum

SECRET_KEY = os.environ.get("SECRET_KEY")
if not SECRET_KEY:
    if os.environ.get("VERCEL"):
        # Fail closed in production: never run with a publicly-known key
        raise RuntimeError("SECRET_KEY environment variable must be set in production")
    SECRET_KEY = "dev-only-secret-key"  # local development fallback only
ALGORITHM = "HS256"
TOKEN_TTL_SECONDS = 30 * 24 * 3600  # 30 days

CORS_ORIGINS = [
    "http://localhost:3000", "http://127.0.0.1:3000",
    "http://localhost:4173", "http://localhost:5173",
]

app = FastAPI()
# Frontend and API are same-origin in production (Vercel rewrite); CORS only
# exists for local cross-origin dev usage.
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS,
                   allow_methods=["GET", "POST", "PUT", "DELETE"],
                   allow_headers=["Authorization", "Content-Type"],
                   expose_headers=["X-Server-Ms", "X-Query-Count"])

class _Perf:
    def __init__(self):
        self.queries = 0

_perf = ContextVar("perf", default=None)

class _CountingCursor:
    def __init__(self, cur):
        self._cur = cur

    def execute(self, query, *args, **kwargs):
        p = _perf.get()
        if p is not None:
            p.queries += 1
        return self._cur.execute(query, *args, **kwargs)

    def executemany(self, query, *args, **kwargs):
        p = _perf.get()
        if p is not None:
            p.queries += 1
        return self._cur.executemany(query, *args, **kwargs)

    def __getattr__(self, name):
        return getattr(self._cur, name)

class _CountingConnection:
    def __init__(self, conn):
        object.__setattr__(self, "_conn", conn)

    def cursor(self):
        return _CountingCursor(self._conn.cursor())

    def __setattr__(self, name, value):
        setattr(self._conn, name, value)

    def __getattr__(self, name):
        return getattr(self._conn, name)

@app.middleware("http")
async def perf_middleware(request, call_next):
    p = _Perf()
    _perf.set(p)
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Server-Ms"] = f"{(time.perf_counter() - start) * 1000:.1f}"
    response.headers["X-Query-Count"] = str(p.queries)
    return response

_db_initialized = False

def get_db_url():
    urls = []
    for key in ["DATABASE_URL", "POSTGRES_URL", "POSTGRES_PRISMA_URL", "POSTGRES_URL_NON_POOLING"]:
        url = os.environ.get(key)
        if url:
            if url.startswith("postgres://"):
                url = url.replace("postgres://", "postgresql://", 1)
            urls.append(url)
    if not urls:
        raise RuntimeError("No database URL found")
    # Prefer Neon's pooled endpoint for serverless traffic
    for url in urls:
        if "-pooler." in url:
            return url
    return urls[0]

def init_db():
    conn = psycopg2.connect(get_db_url())
    conn.autocommit = True
    c = conn.cursor()
    c.execute('CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at DOUBLE PRECISION NOT NULL)')
    c.execute('CREATE TABLE IF NOT EXISTS messages (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), content TEXT NOT NULL, created_at DOUBLE PRECISION NOT NULL, is_processed BOOLEAN NOT NULL DEFAULT FALSE)')
    c.execute('CREATE TABLE IF NOT EXISTS tags (id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL)')
    c.execute('CREATE TABLE IF NOT EXISTS message_tags (message_id INTEGER NOT NULL REFERENCES messages(id), tag_id INTEGER NOT NULL REFERENCES tags(id), PRIMARY KEY (message_id, tag_id))')
    c.execute('CREATE INDEX IF NOT EXISTS idx_messages_user_created ON messages (user_id, created_at DESC, id DESC)')
    c.execute('CREATE INDEX IF NOT EXISTS idx_message_tags_tag ON message_tags (tag_id)')
    # Migration: only alter when the column is actually missing or has the old type
    c.execute("SELECT data_type FROM information_schema.columns WHERE table_name = 'messages' AND column_name = 'created_at'")
    row = c.fetchone()
    if row and row[0] != 'double precision':
        c.execute('ALTER TABLE messages ALTER COLUMN created_at TYPE DOUBLE PRECISION')
    c.execute("SELECT 1 FROM information_schema.columns WHERE table_name = 'messages' AND column_name = 'is_edited'")
    if not c.fetchone():
        c.execute('ALTER TABLE messages ADD COLUMN is_edited BOOLEAN NOT NULL DEFAULT FALSE')
    conn.close()

def get_db():
    global _db_initialized
    if not _db_initialized:
        init_db()
        _db_initialized = True
    conn = psycopg2.connect(get_db_url())
    conn.autocommit = True
    return _CountingConnection(conn)

CLOUD_DRIVE_PATTERNS = [r'pan\.baidu\.com', r'quark\.cn', r'www\.alipan\.com', r'aliyundrive\.com', r'pan\.xunlei\.com', r'cloud\.189\.cn']

CODE_PATTERNS = [
    r'#!/',                           # shebang
    r'^\s*(def|class|import|from)\s', # Python
    r'^\s*(function|const|let|var|export)\s', # JS
    r'^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER)\s', # SQL
    r'\\\s*$',                       # shell line continuation
    r'^\s*(echo|grep|awk|sed|curl|wget|chmod|mkdir|cd|ls|cat|pip|npm|git|docker|ssh)\s', # shell commands
    r'^\s*\$\s',                     # shell prompt
    r'^\s*(if|for|while|switch|try|catch)\s*[({]', # control structures
    r'^\s*[{};]\s*$',                # code block markers
    r'=>|->|\?\.|===|!==',           # code operators
    r'^\s*//|^\s*#\s|^\s*/\*',    # comments
    r'<[a-zA-Z][^>]*>',               # HTML tags
    r'\w+\(.*\);',                  # function calls
]

def is_code(content):
    lines = content.strip().split('\n')
    if len(lines) >= 3:
        score = 0
        for line in lines:
            for p in CODE_PATTERNS:
                if re.search(p, line):
                    score += 1
                    break
        if score >= len(lines) * 0.4:
            return True
    single_line_patterns = [
        r'\\\s*$',
        r'#!/',
        r'^\s*(def|class|function|import)\s',
        r'\{.*\}',
        r'\|',
        r'>>|<<',
        r'\$\(',
        r'`[^`]+`',
        r'^\s*(find|grep|awk|sed|xargs|curl|wget|rsync|scp|ssh|tar|unzip|pip|npm|yarn|cargo|go|make|cmake|docker|kubectl|terraform|ansible)\b',
        r'^\s*(git|brew|apt|yum|dnf|pacman|snap)\b',
        r'^\s*(python|node|ruby|perl|php|java|gcc|g\+\+|rustc)\b',
        r'\-\w+\s+\S',
        r'\.\/',
        r'^\s*sudo\b',
    ]
    for p in single_line_patterns:
        if re.search(p, content):
            return True
    return False

def detect_tags(content):
    tags = []
    for p in CLOUD_DRIVE_PATTERNS:
        if re.search(p, content, re.IGNORECASE):
            tags.append("网盘")
            break
    if not tags and is_code(content):
        tags.append("代码")
    if not tags:
        tags.append("日记")
    return tags

def hash_password(password):
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

def verify_password(password, hashed):
    return bcrypt.checkpw(password.encode(), hashed.encode())

def make_token(user_id):
    return jwt.encode({"sub": str(user_id), "exp": time.time() + TOKEN_TTL_SECONDS},
                      SECRET_KEY, algorithm=ALGORITHM)

def get_current_user(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="未登录")
    token = authorization.split(" ", 1)[1]
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        user_id = payload.get("sub")
        if user_id is None:
            raise HTTPException(status_code=401, detail="无效的token")
        if payload.get("exp") is None:
            # Reject legacy tokens issued without expiry
            raise HTTPException(status_code=401, detail="token已失效，请重新登录")
        return int(user_id)
    except JWTError:
        raise HTTPException(status_code=401, detail="token已失效，请重新登录")

def ensure_tag(conn, name):
    c = conn.cursor()
    c.execute("SELECT id FROM tags WHERE name = %s", (name,))
    row = c.fetchone()
    if row: return row[0]
    c.execute("INSERT INTO tags (name) VALUES (%s) RETURNING id", (name,))
    return c.fetchone()[0]

def get_tag_counts(c, user_id):
    c.execute('SELECT t.name, COUNT(mt.message_id) as count FROM tags t JOIN message_tags mt ON t.id = mt.tag_id JOIN messages m ON mt.message_id = m.id WHERE m.user_id = %s GROUP BY t.id ORDER BY count DESC', (user_id,))
    return [{"name": r[0], "count": r[1]} for r in c.fetchall()]

class UserCreate(BaseModel):
    username: str
    password: str

class MessageCreate(BaseModel):
    content: str

class Message(BaseModel):
    id: int
    user_id: int
    username: str
    content: str
    created_at: float
    is_processed: bool
    is_edited: bool
    tags: List[str]

class PaginatedMessages(BaseModel):
    items: List[Message]
    tags: List[dict] = []
    total: int
    page: int
    page_size: int
    total_pages: int

@app.get("/api/health")
def health():
    return {"status": "ok"}

@app.post("/api/register")
def register(user: UserCreate):
    if len(user.username) < 2 or len(user.password) < 4:
        raise HTTPException(status_code=400, detail="用户名至少2位，密码至少4位")
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT id FROM users WHERE username = %s", (user.username,))
    if c.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="用户名已存在")
    h = hash_password(user.password)
    c.execute("INSERT INTO users (username, password_hash, created_at) VALUES (%s, %s, %s) RETURNING id",
              (user.username, h, time.time()))
    user_id = c.fetchone()[0]
    conn.close()
    token = make_token(user_id)
    return {"token": token, "username": user.username}

@app.post("/api/login")
def login(user: UserCreate):
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT id, username, password_hash FROM users WHERE username = %s", (user.username,))
    row = c.fetchone()
    conn.close()
    if not row or not verify_password(user.password, row[2]):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    token = make_token(row[0])
    return {"token": token, "username": row[1]}

@app.get("/api/me")
def get_me(user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT id, username FROM users WHERE id = %s", (user_id,))
    row = c.fetchone()
    conn.close()
    return {"id": row[0], "username": row[1]}

@app.get("/api/tags")
def list_tags(user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    result = get_tag_counts(c, user_id)
    conn.close()
    return result

@app.post("/api/messages", response_model=Message)
def create_message(msg: MessageCreate, user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    created_at = time.time()
    c.execute("INSERT INTO messages (user_id, content, created_at) VALUES (%s, %s, %s) RETURNING id", (user_id, msg.content, created_at))
    msg_id = c.fetchone()[0]
    tag_names = detect_tags(msg.content)
    for name in tag_names:
        tag_id = ensure_tag(conn, name)
        c.execute("INSERT INTO message_tags (message_id, tag_id) VALUES (%s, %s) ON CONFLICT DO NOTHING", (msg_id, tag_id))
    c.execute("SELECT username FROM users WHERE id = %s", (user_id,))
    username = c.fetchone()[0]
    conn.close()
    return {"id": msg_id, "user_id": user_id, "username": username, "content": msg.content, "created_at": created_at, "is_processed": False, "is_edited": False, "tags": tag_names}

@app.get("/api/messages", response_model=PaginatedMessages)
def list_messages(page: int = 1, page_size: int = 10, tag: Optional[str] = None, user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    if tag:
        c.execute('SELECT COUNT(DISTINCT m.id) FROM messages m JOIN message_tags mt ON m.id = mt.message_id JOIN tags t ON mt.tag_id = t.id WHERE m.user_id = %s AND t.name = %s', (user_id, tag))
    else:
        c.execute("SELECT COUNT(*) FROM messages WHERE user_id = %s", (user_id,))
    total = c.fetchone()[0]
    total_pages = max(1, (total + page_size - 1) // page_size)
    page = max(1, min(page, total_pages))
    offset = (page - 1) * page_size
    if tag:
        c.execute('SELECT DISTINCT m.id, m.user_id, u.username, m.content, m.created_at, m.is_processed, m.is_edited FROM messages m JOIN users u ON m.user_id = u.id JOIN message_tags mt ON m.id = mt.message_id JOIN tags t ON mt.tag_id = t.id WHERE m.user_id = %s AND t.name = %s ORDER BY m.created_at DESC, m.id DESC LIMIT %s OFFSET %s', (user_id, tag, page_size, offset))
    else:
        c.execute('SELECT m.id, m.user_id, u.username, m.content, m.created_at, m.is_processed, m.is_edited FROM messages m JOIN users u ON m.user_id = u.id WHERE m.user_id = %s ORDER BY m.created_at DESC, m.id DESC LIMIT %s OFFSET %s', (user_id, page_size, offset))
    rows = c.fetchall()
    tags_by_msg = {}
    if rows:
        ids = [r[0] for r in rows]
        c.execute('SELECT mt.message_id, t.name FROM message_tags mt JOIN tags t ON mt.tag_id = t.id WHERE mt.message_id = ANY(%s)', (ids,))
        for message_id, name in c.fetchall():
            tags_by_msg.setdefault(message_id, []).append(name)
    items = []
    for r in rows:
        item = {"id": r[0], "user_id": r[1], "username": r[2], "content": r[3], "created_at": r[4], "is_processed": r[5], "is_edited": r[6] if len(r) > 6 else False}
        item["tags"] = tags_by_msg.get(item["id"], [])
        items.append(item)
    tag_counts = get_tag_counts(c, user_id)
    conn.close()
    return {"items": items, "tags": tag_counts, "total": total, "page": page, "page_size": page_size, "total_pages": total_pages}

@app.put("/api/messages/{message_id}/process")
def process_message(message_id: int, user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT is_processed FROM messages WHERE id = %s AND user_id = %s", (message_id, user_id))
    row = c.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="消息不存在")
    new_status = not row[0]
    c.execute("UPDATE messages SET is_processed = %s WHERE id = %s", (new_status, message_id))
    conn.close()
    return {"status": "success", "is_processed": new_status}



class MessageUpdate(BaseModel):
    content: str

@app.put("/api/messages/{message_id}")
def edit_message(message_id: int, msg: MessageUpdate, user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT id FROM messages WHERE id = %s AND user_id = %s", (message_id, user_id))
    if not c.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="消息不存在")
    c.execute("UPDATE messages SET content = %s, is_edited = TRUE WHERE id = %s", (msg.content, message_id))
    # 重新检测标签
    c.execute("DELETE FROM message_tags WHERE message_id = %s", (message_id,))
    tag_names = detect_tags(msg.content)
    for name in tag_names:
        tag_id = ensure_tag(conn, name)
        c.execute("INSERT INTO message_tags (message_id, tag_id) VALUES (%s, %s) ON CONFLICT DO NOTHING", (message_id, tag_id))
    conn.close()
    return {"status": "updated", "is_edited": True, "tags": tag_names}

@app.delete("/api/messages/{message_id}")
def delete_message(message_id: int, user_id: int = Depends(get_current_user)):
    conn = get_db()
    c = conn.cursor()
    c.execute("SELECT id FROM messages WHERE id = %s AND user_id = %s", (message_id, user_id))
    if not c.fetchone():
        conn.close()
        raise HTTPException(status_code=404, detail="消息不存在")
    c.execute("DELETE FROM message_tags WHERE message_id = %s", (message_id,))
    c.execute("DELETE FROM messages WHERE id = %s AND user_id = %s", (message_id, user_id))
    conn.close()
    return {"status": "deleted"}

handler = Mangum(app, lifespan="off")
