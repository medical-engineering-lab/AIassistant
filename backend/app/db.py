"""SQLite 数据访问层：本地文件持久化，无外部数据库依赖。"""
import os
import sqlite3
import threading
from typing import Any, Iterable

from .config import DATA_DIR, DB_PATH

os.makedirs(DATA_DIR, exist_ok=True)

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  name TEXT,
  role TEXT DEFAULT 'user',
  status INTEGER DEFAULT 1,
  language TEXT DEFAULT 'zh-CN',
  avatar TEXT,
  last_login_at TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  hours INTEGER DEFAULT 0,
  order_no INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS knowledge_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL,
  chapter_id INTEGER,
  name TEXT NOT NULL,
  description TEXT,
  master_level TEXT DEFAULT '了解',
  learning_objective TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  course_id INTEGER,
  chapter_id INTEGER,
  knowledge_point_id INTEGER,
  type TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  difficulty_coef REAL,
  ability TEXT,
  question TEXT NOT NULL,
  options TEXT,
  answer TEXT,
  analysis TEXT,
  score INTEGER DEFAULT 2,
  source TEXT DEFAULT 'manual',
  status TEXT DEFAULT 'active',
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS papers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  course_id INTEGER,
  config TEXT,
  total_score INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS paper_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  score INTEGER
);

CREATE TABLE IF NOT EXISTS generation_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  knowledge_point_id INTEGER,
  model TEXT,
  count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS import_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  file_name TEXT,
  course_name TEXT,
  question_count INTEGER DEFAULT 0,
  chapter_count INTEGER DEFAULT 0,
  kp_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  file_name TEXT,
  year INTEGER,
  event_count INTEGER DEFAULT 0,
  events TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS teaching_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  schedule_id INTEGER,
  course TEXT,
  teacher TEXT,
  date TEXT,
  week INTEGER,
  section TEXT,
  start_time TEXT,
  end_time TEXT,
  source_file TEXT,
  docx_path TEXT,
  pdf_path TEXT,
  download_name TEXT,
  matched_by TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS ai_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  provider TEXT NOT NULL,
  model_name TEXT NOT NULL,
  api_key_encrypted TEXT,
  base_url TEXT,
  temperature REAL DEFAULT 0.7,
  max_tokens INTEGER DEFAULT 2048,
  top_p REAL DEFAULT 1.0,
  is_default INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT,
  target TEXT,
  detail TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 教学周历：一次上传一份；明细按周次存理论/实验课时与掌握、了解内容
CREATE TABLE IF NOT EXISTS syllabi (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  file_name TEXT,
  course_name TEXT,
  item_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS syllabus_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  syllabus_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  week INTEGER,
  course TEXT,
  topic TEXT,
  theory_hours INTEGER DEFAULT 0,
  experiment_hours INTEGER DEFAULT 0,
  master_content TEXT,
  understand_content TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_ai_configs_user ON ai_configs(user_id);
CREATE INDEX IF NOT EXISTS idx_questions_user ON questions(user_id);
CREATE INDEX IF NOT EXISTS idx_questions_course ON questions(course_id);
CREATE INDEX IF NOT EXISTS idx_questions_chapter ON questions(chapter_id);
CREATE INDEX IF NOT EXISTS idx_questions_kp ON questions(knowledge_point_id);
CREATE INDEX IF NOT EXISTS idx_kp_course ON knowledge_points(course_id);
CREATE INDEX IF NOT EXISTS idx_chapters_course ON chapters(course_id);
CREATE INDEX IF NOT EXISTS idx_paper_items_paper ON paper_items(paper_id);
"""

_local = threading.local()


def get_conn() -> sqlite3.Connection:
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        _local.conn = conn
    return conn


def _migrate_users(conn: sqlite3.Connection) -> None:
    """为已存在的库补齐用户表新增字段（SQLite 不支持 ADD COLUMN IF NOT EXISTS）。"""
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)")}
    add_cols = {
        "username": "TEXT",
        "phone": "TEXT",
        "role": "TEXT DEFAULT 'user'",
        "status": "INTEGER DEFAULT 1",
        "language": "TEXT DEFAULT 'zh-CN'",
        "avatar": "TEXT",
        "last_login_at": "TEXT",
        "updated_at": "TEXT",
    }
    for col, ddl in add_cols.items():
        if col not in cols:
            conn.execute(f"ALTER TABLE users ADD COLUMN {col} {ddl}")
    # 历史数据：旧角色 teacher 归一化为 user，缺失状态补 1
    conn.execute("UPDATE users SET role = 'user' WHERE role IS NULL OR role IN ('teacher', '')")
    conn.execute("UPDATE users SET status = 1 WHERE status IS NULL")
    conn.execute("UPDATE users SET language = 'zh-CN' WHERE language IS NULL OR language = ''")


def _migrate_papers(conn: sqlite3.Connection) -> None:
    """为已存在的库补齐试卷分值字段（组卷方案按题型配置每题分值）。"""
    item_cols = {r["name"] for r in conn.execute("PRAGMA table_info(paper_items)")}
    if "score" not in item_cols:
        conn.execute("ALTER TABLE paper_items ADD COLUMN score INTEGER")
        # 历史试卷沿用题目自带分值
        conn.execute(
            "UPDATE paper_items SET score = (SELECT score FROM questions WHERE questions.id = paper_items.question_id)"
        )
    paper_cols = {r["name"] for r in conn.execute("PRAGMA table_info(papers)")}
    if "total_score" not in paper_cols:
        conn.execute("ALTER TABLE papers ADD COLUMN total_score INTEGER DEFAULT 0")
        conn.execute(
            """UPDATE papers SET total_score = COALESCE((
                   SELECT SUM(COALESCE(pi.score, 0)) FROM paper_items pi WHERE pi.paper_id = papers.id
               ), 0)"""
        )


def _migrate_chapters(conn: sqlite3.Connection) -> None:
    """为已存在的库补齐章节学时字段（试卷统计里的「考核内容 / 学时」）。

    后期新增：理论学时 / 实验学时，用于承接教学周历里分列的课时，
    回填时 hours = theory_hours + experiment_hours。
    """
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(chapters)")}
    if "hours" not in cols:
        conn.execute("ALTER TABLE chapters ADD COLUMN hours INTEGER DEFAULT 0")
    if "theory_hours" not in cols:
        conn.execute("ALTER TABLE chapters ADD COLUMN theory_hours INTEGER")
    if "experiment_hours" not in cols:
        conn.execute("ALTER TABLE chapters ADD COLUMN experiment_hours INTEGER")
    conn.execute("UPDATE chapters SET hours = 0 WHERE hours IS NULL")


def init_db() -> None:
    conn = get_conn()
    conn.executescript(SCHEMA)
    _migrate_users(conn)
    _migrate_papers(conn)
    _migrate_chapters(conn)
    conn.commit()


def query(sql: str, params: Iterable[Any] = ()) -> list[dict]:
    cur = get_conn().execute(sql, tuple(params))
    rows = [dict(r) for r in cur.fetchall()]
    cur.close()
    return rows


def get(sql: str, params: Iterable[Any] = ()) -> dict | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: Iterable[Any] = ()) -> int:
    """执行写操作，返回 lastrowid。"""
    conn = get_conn()
    cur = conn.execute(sql, tuple(params))
    conn.commit()
    rid = cur.lastrowid
    cur.close()
    return rid


def executemany(sql: str, seq: Iterable[Iterable[Any]]) -> None:
    conn = get_conn()
    conn.executemany(sql, seq)
    conn.commit()


class transaction:
    """简单事务上下文管理器。"""

    def __enter__(self):
        self.conn = get_conn()
        self.conn.execute("BEGIN")
        return self.conn

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            self.conn.commit()
        else:
            self.conn.rollback()
        return False
