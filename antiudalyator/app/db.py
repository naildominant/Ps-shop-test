"""SQLite: сообщения, подключения, события (удаления/изменения), настройки."""
import time
from pathlib import Path

import aiosqlite

SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
    chat_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    connection_id TEXT,
    sender_id INTEGER,
    sender_name TEXT,
    sender_username TEXT,
    chat_title TEXT,
    date INTEGER,
    text TEXT,
    media_type TEXT,
    file_id TEXT,
    file_unique_id TEXT,
    file_path TEXT,
    stored_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_stored ON messages (stored_at);
CREATE TABLE IF NOT EXISTS connections (
    id TEXT PRIMARY KEY,
    user_id INTEGER,
    user_chat_id INTEGER,
    enabled INTEGER,
    date INTEGER
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events (ts);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
"""

MSG_FIELDS = (
    "chat_id", "message_id", "connection_id", "sender_id", "sender_name", "sender_username",
    "chat_title", "date", "text", "media_type", "file_id", "file_unique_id", "file_path",
)


class DB:
    def __init__(self) -> None:
        self.conn: aiosqlite.Connection | None = None

    async def open(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = await aiosqlite.connect(path)
        self.conn.row_factory = aiosqlite.Row
        await self.conn.execute("PRAGMA journal_mode=WAL")
        await self.conn.executescript(SCHEMA)
        await self.conn.commit()

    async def close(self) -> None:
        if self.conn:
            await self.conn.close()

    # --- сообщения ---
    async def save_message(self, rec: dict) -> None:
        """Вставить или обновить (при обновлении stored_at не меняется)."""
        cols = ", ".join(MSG_FIELDS)
        marks = ", ".join("?" for _ in MSG_FIELDS)
        upd = ", ".join(f"{f}=excluded.{f}" for f in MSG_FIELDS[2:])
        await self.conn.execute(
            f"INSERT INTO messages ({cols}, stored_at) VALUES ({marks}, ?) "
            f"ON CONFLICT(chat_id, message_id) DO UPDATE SET {upd}",
            [rec.get(f) for f in MSG_FIELDS] + [int(time.time())],
        )
        await self.conn.commit()

    async def get_message(self, chat_id: int, message_id: int) -> dict | None:
        cur = await self.conn.execute(
            "SELECT * FROM messages WHERE chat_id=? AND message_id=?", (chat_id, message_id)
        )
        row = await cur.fetchone()
        return dict(row) if row else None

    async def count_messages(self) -> int:
        cur = await self.conn.execute("SELECT COUNT(*) FROM messages")
        return (await cur.fetchone())[0]

    async def cleanup(self, before_ts: int) -> list[str]:
        """Удалить записи старше before_ts, вернуть пути файлов для удаления."""
        cur = await self.conn.execute(
            "SELECT file_path FROM messages WHERE stored_at < ? AND file_path IS NOT NULL", (before_ts,)
        )
        paths = [r[0] for r in await cur.fetchall()]
        await self.conn.execute("DELETE FROM messages WHERE stored_at < ?", (before_ts,))
        await self.conn.execute("DELETE FROM events WHERE ts < ?", (before_ts,))
        await self.conn.commit()
        return paths

    async def file_in_use(self, path: str) -> bool:
        cur = await self.conn.execute("SELECT 1 FROM messages WHERE file_path=? LIMIT 1", (path,))
        return await cur.fetchone() is not None

    # --- подключения ---
    async def save_connection(self, cid: str, user_id: int, user_chat_id: int, enabled: bool, date: int) -> None:
        await self.conn.execute(
            "INSERT OR REPLACE INTO connections (id, user_id, user_chat_id, enabled, date) VALUES (?,?,?,?,?)",
            (cid, user_id, user_chat_id, int(enabled), date),
        )
        await self.conn.commit()

    async def get_connection(self, cid: str) -> dict | None:
        cur = await self.conn.execute("SELECT * FROM connections WHERE id=?", (cid,))
        row = await cur.fetchone()
        return dict(row) if row else None

    async def last_connection(self, user_id: int) -> dict | None:
        cur = await self.conn.execute(
            "SELECT * FROM connections WHERE user_id=? ORDER BY date DESC LIMIT 1", (user_id,)
        )
        row = await cur.fetchone()
        return dict(row) if row else None

    # --- события и настройки ---
    async def add_event(self, kind: str) -> None:
        await self.conn.execute("INSERT INTO events (kind, ts) VALUES (?, ?)", (kind, int(time.time())))
        await self.conn.commit()

    async def count_events(self, kind: str, since_ts: int) -> int:
        cur = await self.conn.execute("SELECT COUNT(*) FROM events WHERE kind=? AND ts>=?", (kind, since_ts))
        return (await cur.fetchone())[0]

    async def get_setting(self, key: str, default: str = "") -> str:
        cur = await self.conn.execute("SELECT value FROM settings WHERE key=?", (key,))
        row = await cur.fetchone()
        return row[0] if row else default

    async def set_setting(self, key: str, value: str) -> None:
        await self.conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (key, value))
        await self.conn.commit()


db = DB()
