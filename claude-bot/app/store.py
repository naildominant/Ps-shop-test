"""sessions.db: активная сессия чата, размер контекста, очередь сообщений, лимит."""
from __future__ import annotations

import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path


@dataclass
class ChatState:
    chat_id: int
    session_id: str | None
    number: int
    context_tokens: int
    limit_until: float  # unix-время сброса лимита; 0 — лимита нет


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(path), check_same_thread=False)
        self.db.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions(
                chat_id INTEGER PRIMARY KEY,
                session_id TEXT,
                number INTEGER NOT NULL DEFAULT 1,
                context_tokens INTEGER NOT NULL DEFAULT 0,
                limit_until REAL NOT NULL DEFAULT 0,
                updated_at REAL
            );
            CREATE TABLE IF NOT EXISTS archive(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER, number INTEGER, session_id TEXT,
                archived_at REAL, path TEXT, summary TEXT
            );
            CREATE TABLE IF NOT EXISTS queue(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER, text TEXT, created_at REAL
            );
            """
        )
        self.db.commit()

    def get(self, chat_id: int) -> ChatState:
        row = self.db.execute(
            "SELECT session_id, number, context_tokens, limit_until FROM sessions WHERE chat_id=?",
            (chat_id,),
        ).fetchone()
        if not row:
            return ChatState(chat_id, None, 1, 0, 0)
        return ChatState(chat_id, row[0], row[1], row[2], row[3])

    def _upsert(self, chat_id: int, **kw) -> None:
        st = self.get(chat_id)
        vals = {
            "session_id": st.session_id, "number": st.number,
            "context_tokens": st.context_tokens, "limit_until": st.limit_until, **kw,
        }
        self.db.execute(
            "INSERT INTO sessions(chat_id, session_id, number, context_tokens, limit_until, updated_at)"
            " VALUES(?,?,?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET session_id=excluded.session_id,"
            " number=excluded.number, context_tokens=excluded.context_tokens,"
            " limit_until=excluded.limit_until, updated_at=excluded.updated_at",
            (chat_id, vals["session_id"], vals["number"], vals["context_tokens"],
             vals["limit_until"], time.time()),
        )
        self.db.commit()

    def save_turn(self, chat_id: int, session_id: str, context_tokens: int) -> None:
        self._upsert(chat_id, session_id=session_id, context_tokens=context_tokens)

    def switch_session(self, chat_id: int, archived: dict, new_session_id: str,
                       new_number: int, context_tokens: int) -> None:
        """Атомарно: запись в архив + новая активная сессия (одна транзакция)."""
        with self.db:
            self.db.execute(
                "INSERT INTO archive(chat_id, number, session_id, archived_at, path, summary)"
                " VALUES(?,?,?,?,?,?)",
                (chat_id, archived["number"], archived["session_id"], time.time(),
                 archived["path"], archived["summary"]),
            )
            self.db.execute(
                "INSERT INTO sessions(chat_id, session_id, number, context_tokens, limit_until, updated_at)"
                " VALUES(?,?,?,?,0,?) ON CONFLICT(chat_id) DO UPDATE SET session_id=excluded.session_id,"
                " number=excluded.number, context_tokens=excluded.context_tokens,"
                " updated_at=excluded.updated_at",
                (chat_id, new_session_id, new_number, context_tokens, time.time()),
            )

    def set_limit(self, chat_id: int, until: float) -> None:
        self._upsert(chat_id, limit_until=until)

    def archived(self, chat_id: int, limit: int = 20) -> list[tuple]:
        return self.db.execute(
            "SELECT number, session_id, archived_at, summary FROM archive WHERE chat_id=?"
            " ORDER BY id DESC LIMIT ?", (chat_id, limit),
        ).fetchall()

    # --- очередь сообщений, ждущих сброса лимита ---
    def enqueue(self, chat_id: int, text: str) -> None:
        self.db.execute("INSERT INTO queue(chat_id, text, created_at) VALUES(?,?,?)",
                        (chat_id, text, time.time()))
        self.db.commit()

    def queued(self, chat_id: int | None = None) -> list[tuple[int, int, str]]:
        q = "SELECT id, chat_id, text FROM queue"
        args: tuple = ()
        if chat_id is not None:
            q += " WHERE chat_id=?"
            args = (chat_id,)
        return self.db.execute(q + " ORDER BY id", args).fetchall()

    def dequeue(self, item_id: int) -> None:
        self.db.execute("DELETE FROM queue WHERE id=?", (item_id,))
        self.db.commit()
