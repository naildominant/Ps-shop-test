"""Клиенты (платная подписка): кто, до какого срока, оплаты — в основной базе; копии переписок — в отдельной clients.db.

Папка clients лежит вне data: ночная копия баз (backup-bots.py) её не берёт, поэтому копии переписок живут ровно 7 дней.
"""
import shutil
import time
from pathlib import Path

import aiosqlite

from .config import settings
from .db import MSG_FIELDS, db

DAY = 86400
TRIAL_DAYS, PAID_DAYS, PRICE = 7, 30, 50_000
MIN_FREE = 3 * 1024 ** 3  # меньше 3 ГБ на диске — медиа клиентов не скачиваем

MAIN_SCHEMA = """
CREATE TABLE IF NOT EXISTS clients (
    user_id INTEGER PRIMARY KEY,
    name TEXT,
    username TEXT,
    created INTEGER NOT NULL,
    consent_at INTEGER,
    trial_at INTEGER,
    until INTEGER NOT NULL DEFAULT 0,
    paused INTEGER NOT NULL DEFAULT 0,
    await_pay INTEGER NOT NULL DEFAULT 0,
    warned TEXT NOT NULL DEFAULT '',
    deletes INTEGER NOT NULL DEFAULT 0,
    edits INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    ts INTEGER NOT NULL,
    decided INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_new ON payments (user_id) WHERE status='new';
"""
COPY_SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
    owner_id INTEGER NOT NULL,
    chat_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    connection_id TEXT, sender_id INTEGER, sender_name TEXT, sender_username TEXT, chat_title TEXT,
    date INTEGER, text TEXT, media_type TEXT, file_id TEXT, file_unique_id TEXT, file_path TEXT,
    stored_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_stored ON messages (stored_at);
"""


class Clients:
    def __init__(self) -> None:
        self.conn: aiosqlite.Connection | None = None

    async def open(self) -> None:
        await db.conn.executescript(MAIN_SCHEMA)
        await db.conn.commit()
        settings.clients_dir.mkdir(parents=True, exist_ok=True)
        self.conn = await aiosqlite.connect(settings.clients_dir / "clients.db")
        self.conn.row_factory = aiosqlite.Row
        await self.conn.execute("PRAGMA journal_mode=WAL")
        await self.conn.execute("PRAGMA secure_delete=ON")  # удалённое затирается, а не остаётся в файле
        await self.conn.executescript(COPY_SCHEMA)
        await self.conn.commit()

    async def close(self) -> None:
        if self.conn:
            await self.conn.close()

    # --- клиент ---
    async def get(self, uid: int) -> dict | None:
        cur = await db.conn.execute("SELECT * FROM clients WHERE user_id=?", (uid,))
        row = await cur.fetchone()
        return dict(row) if row else None

    async def all(self) -> list[dict]:
        cur = await db.conn.execute("SELECT * FROM clients ORDER BY until DESC, created DESC")
        return [dict(r) for r in await cur.fetchall()]

    async def touch(self, user) -> dict:
        await db.conn.execute(
            "INSERT INTO clients (user_id, name, username, created) VALUES (?,?,?,?) "
            "ON CONFLICT(user_id) DO UPDATE SET name=excluded.name, username=excluded.username",
            (user.id, user.full_name, user.username, int(time.time())),
        )
        await db.conn.commit()
        return await self.get(user.id)

    async def _run(self, sql: str, args: tuple) -> int:
        cur = await db.conn.execute(sql, args)
        await db.conn.commit()
        return cur.rowcount

    async def consent(self, uid: int, yes: bool) -> None:
        await self._run("UPDATE clients SET consent_at=? WHERE user_id=?", (int(time.time()) if yes else None, uid))

    async def start_trial(self, uid: int) -> bool:
        """Проба — один раз на человека (trial_at уже стоит — второй раз не дадим)."""
        now = int(time.time())
        return await self._run(
            "UPDATE clients SET trial_at=?, until=MAX(until, ?)+? "
            "WHERE user_id=? AND trial_at IS NULL AND consent_at IS NOT NULL",
            (now, now, TRIAL_DAYS * DAY, uid)) == 1

    async def set_paused(self, uid: int, on: bool) -> None:
        await self._run("UPDATE clients SET paused=? WHERE user_id=?", (int(on), uid))

    async def set_await_pay(self, uid: int, on: bool) -> None:
        await self._run("UPDATE clients SET await_pay=? WHERE user_id=?", (int(on), uid))

    async def set_warned(self, uid: int, mark: str) -> None:
        await self._run("UPDATE clients SET warned=? WHERE user_id=?", (mark, uid))

    async def count(self, uid: int, kind: str) -> None:
        col = {"delete": "deletes", "edit": "edits"}[kind]
        await self._run(f"UPDATE clients SET {col}={col}+1 WHERE user_id=?", (uid,))

    async def active(self, uid: int) -> bool:
        c = await self.get(uid)
        return bool(c and c["consent_at"] and c["until"] > time.time())

    # --- оплаты ---
    async def pay_new(self, uid: int) -> int | None:
        """Новая заявка на оплату; None — прошлый чек ещё не проверен."""
        cur = await db.conn.execute(
            "INSERT OR IGNORE INTO payments (user_id, amount, ts) VALUES (?,?,?)", (uid, PRICE, int(time.time())))
        await db.conn.commit()
        return cur.lastrowid if cur.rowcount == 1 else None

    async def pay_drop(self, pid: int) -> None:
        await self._run("UPDATE payments SET status='failed' WHERE id=? AND status='new'", (pid,))

    async def pay_decide(self, pid: int, ok: bool) -> dict | None:
        """Решение по чеку; None — уже решено. При «да» +30 дней от конца срока (или от сейчас)."""
        now = int(time.time())
        if await self._run("UPDATE payments SET status=?, decided=? WHERE id=? AND status='new'",
                           ("ok" if ok else "no", now, pid)) != 1:
            return None
        cur = await db.conn.execute("SELECT user_id FROM payments WHERE id=?", (pid,))
        uid = (await cur.fetchone())[0]
        if ok:
            await self._run("UPDATE clients SET until=MAX(until, ?)+?, await_pay=0 WHERE user_id=?",
                            (now, PAID_DAYS * DAY, uid))
        return await self.get(uid)

    async def paid(self) -> dict[int, int]:
        cur = await db.conn.execute("SELECT user_id, SUM(amount) FROM payments WHERE status='ok' GROUP BY user_id")
        return {r[0]: r[1] for r in await cur.fetchall()}

    # --- копии переписок ---
    async def save_message(self, uid: int, rec: dict) -> None:
        cols = ", ".join(MSG_FIELDS)
        marks = ", ".join("?" for _ in MSG_FIELDS)
        upd = ", ".join(f"{f}=excluded.{f}" for f in MSG_FIELDS[2:])
        await self.conn.execute(
            f"INSERT INTO messages (owner_id, {cols}, stored_at) VALUES (?, {marks}, ?) "
            f"ON CONFLICT(owner_id, chat_id, message_id) DO UPDATE SET {upd}",
            [uid] + [rec.get(f) for f in MSG_FIELDS] + [int(time.time())],
        )
        await self.conn.commit()

    async def get_message(self, uid: int, chat_id: int, message_id: int) -> dict | None:
        cur = await self.conn.execute(
            "SELECT * FROM messages WHERE owner_id=? AND chat_id=? AND message_id=?", (uid, chat_id, message_id))
        row = await cur.fetchone()
        return dict(row) if row else None

    async def count_messages(self, uid: int) -> int:
        cur = await self.conn.execute("SELECT COUNT(*) FROM messages WHERE owner_id=?", (uid,))
        return (await cur.fetchone())[0]

    def media_dir(self, uid: int) -> Path:
        return settings.clients_dir / "media" / str(uid)

    async def wipe(self, uid: int) -> int:
        """Стереть все копии клиента: записи и файлы."""
        cur = await self.conn.execute("DELETE FROM messages WHERE owner_id=?", (uid,))
        await self.conn.commit()
        await self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        shutil.rmtree(self.media_dir(uid), ignore_errors=True)
        return cur.rowcount

    async def cleanup(self, before_ts: int) -> None:
        cur = await self.conn.execute(
            "SELECT file_path FROM messages WHERE stored_at < ? AND file_path IS NOT NULL", (before_ts,))
        for r in await cur.fetchall():
            Path(r[0]).unlink(missing_ok=True)
        await self.conn.execute("DELETE FROM messages WHERE stored_at < ?", (before_ts,))
        await self.conn.commit()
        await self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        for p in (settings.clients_dir / "media").glob("*/*"):  # любые файлы старше срока
            if p.is_file() and p.stat().st_mtime < before_ts:
                p.unlink(missing_ok=True)


clients = Clients()


class OwnerAccount:
    """Аккаунт Наиля: его база и папка, как раньше."""

    uid = settings.owner_id
    media_dir = settings.media_dir
    min_free = 0

    async def save(self, rec): await db.save_message(rec)
    async def get(self, chat_id, mid): return await db.get_message(chat_id, mid)
    async def event(self, kind): await db.add_event(kind)
    async def paused(self): return await db.get_setting("paused", "0") == "1"
    async def alive(self): return True


class ClientAccount:
    min_free = MIN_FREE

    def __init__(self, uid: int) -> None:
        self.uid = uid
        self.media_dir = clients.media_dir(uid)

    async def save(self, rec): await clients.save_message(self.uid, rec)
    async def get(self, chat_id, mid): return await clients.get_message(self.uid, chat_id, mid)
    async def event(self, kind): await clients.count(self.uid, kind)
    async def alive(self): return await clients.active(self.uid)

    async def paused(self):
        c = await clients.get(self.uid)
        return not c or bool(c["paused"])
