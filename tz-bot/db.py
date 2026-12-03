"""SQLite: клиенты, анкеты, ответы, файлы, состояние FSM."""
from __future__ import annotations

import json
import os
import re
from datetime import UTC, datetime, timedelta
from typing import Any

import aiosqlite

SCHEMA = """
CREATE TABLE IF NOT EXISTS clients (
    user_id     INTEGER PRIMARY KEY,
    username    TEXT,
    tg_name     TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS surveys (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id          INTEGER NOT NULL,
    status           TEXT NOT NULL DEFAULT 'active',   -- active / paused / submitted / restarted
    req_status       TEXT NOT NULL DEFAULT 'new',      -- new / work / done / rejected
    current          TEXT NOT NULL,
    history          TEXT NOT NULL DEFAULT '[]',
    edit_mode        INTEGER NOT NULL DEFAULT 0,
    bot_type         TEXT,
    name             TEXT,
    phone            TEXT,
    company          TEXT,
    started_msgs     TEXT NOT NULL DEFAULT '[]',
    abandon_notified INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    submitted_at     TEXT
);
CREATE INDEX IF NOT EXISTS ix_surveys_user ON surveys(user_id, status);
CREATE INDEX IF NOT EXISTS ix_surveys_status ON surveys(status, updated_at);
CREATE TABLE IF NOT EXISTS answers (
    survey_id  INTEGER NOT NULL,
    qid        TEXT NOT NULL,
    choices    TEXT NOT NULL DEFAULT '[]',
    text       TEXT NOT NULL DEFAULT '',
    skipped    INTEGER NOT NULL DEFAULT 0,
    source     TEXT NOT NULL DEFAULT 'text',          -- button / text / voice / contact
    updated_at TEXT NOT NULL,
    PRIMARY KEY (survey_id, qid)
);
CREATE TABLE IF NOT EXISTS attachments (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    survey_id      INTEGER NOT NULL,
    qid            TEXT NOT NULL,
    kind           TEXT NOT NULL,   -- photo / document / video / voice / audio / ...
    file_id        TEXT NOT NULL,
    file_unique_id TEXT,
    file_name      TEXT,
    created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_att_survey ON attachments(survey_id);
CREATE TABLE IF NOT EXISTS fsm (
    key   TEXT PRIMARY KEY,
    state TEXT,
    data  TEXT NOT NULL DEFAULT '{}'
);
"""

OPEN_STATUSES = ("active", "paused")


def now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S")


def ago_iso(minutes: int) -> str:
    return (datetime.now(UTC) - timedelta(minutes=minutes)).strftime("%Y-%m-%d %H:%M:%S")


def _lower(s: Any) -> str | None:
    return s.lower() if isinstance(s, str) else s


def _digits(s: Any) -> str:
    return re.sub(r"\D", "", s) if isinstance(s, str) else ""


def _survey(row: aiosqlite.Row | None) -> dict | None:
    if row is None:
        return None
    d = dict(row)
    d["history"] = json.loads(d.get("history") or "[]")
    d["started_msgs"] = json.loads(d.get("started_msgs") or "[]")
    d["edit_mode"] = bool(d.get("edit_mode"))
    return d


def _answer(row: aiosqlite.Row) -> dict:
    d = dict(row)
    d["choices"] = json.loads(d.get("choices") or "[]")
    d["skipped"] = bool(d.get("skipped"))
    return d


class Database:
    def __init__(self, path: str):
        self.path = path
        self.conn: aiosqlite.Connection | None = None

    async def connect(self) -> None:
        if self.path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
        self.conn = await aiosqlite.connect(self.path)
        self.conn.row_factory = aiosqlite.Row
        await self.conn.create_function("pylower", 1, _lower, deterministic=True)
        await self.conn.create_function("digits", 1, _digits, deterministic=True)
        await self.conn.execute("PRAGMA journal_mode=WAL")
        await self.conn.executescript(SCHEMA)
        await self.conn.commit()

    async def close(self) -> None:
        if self.conn:
            await self.conn.close()
            self.conn = None

    async def _exec(self, sql: str, params: tuple = ()) -> aiosqlite.Cursor:
        cur = await self.conn.execute(sql, params)
        await self.conn.commit()
        return cur

    async def _one(self, sql: str, params: tuple = ()) -> aiosqlite.Row | None:
        async with self.conn.execute(sql, params) as cur:
            return await cur.fetchone()

    async def _all(self, sql: str, params: tuple = ()) -> list[aiosqlite.Row]:
        async with self.conn.execute(sql, params) as cur:
            return list(await cur.fetchall())

    # ------------------------------------------------------------ clients
    async def upsert_client(self, user_id: int, username: str | None, tg_name: str) -> None:
        ts = now_iso()
        await self._exec(
            "INSERT INTO clients(user_id, username, tg_name, created_at, updated_at) "
            "VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET "
            "username=excluded.username, tg_name=excluded.tg_name, updated_at=excluded.updated_at",
            (user_id, username, tg_name, ts, ts),
        )

    async def get_client(self, user_id: int) -> dict:
        row = await self._one("SELECT * FROM clients WHERE user_id=?", (user_id,))
        return dict(row) if row else {"user_id": user_id, "username": None, "tg_name": ""}

    # ------------------------------------------------------------ surveys
    async def create_survey(self, user_id: int, first_qid: str) -> int:
        ts = now_iso()
        cur = await self._exec(
            "INSERT INTO surveys(user_id, current, created_at, updated_at) VALUES(?,?,?,?)",
            (user_id, first_qid, ts, ts),
        )
        return cur.lastrowid

    async def get_survey(self, sid: int) -> dict | None:
        return _survey(await self._one("SELECT * FROM surveys WHERE id=?", (sid,)))

    async def get_open_survey(self, user_id: int) -> dict | None:
        return _survey(await self._one(
            "SELECT * FROM surveys WHERE user_id=? AND status IN ('active','paused') "
            "ORDER BY id DESC LIMIT 1", (user_id,)))

    async def save_progress(self, sid: int, current: str, history: list[str],
                            edit_mode: bool) -> None:
        await self._exec(
            "UPDATE surveys SET current=?, history=?, edit_mode=?, status='active', "
            "updated_at=?, abandon_notified=0 WHERE id=?",
            (current, json.dumps(history), int(edit_mode), now_iso(), sid),
        )

    async def set_fields(self, sid: int, **fields: Any) -> None:
        if not fields:
            return
        for k in ("history", "started_msgs"):
            if k in fields and not isinstance(fields[k], str):
                fields[k] = json.dumps(fields[k])
        cols = ", ".join(f"{k}=?" for k in fields)
        await self._exec(f"UPDATE surveys SET {cols} WHERE id=?", (*fields.values(), sid))

    async def touch(self, sid: int) -> None:
        await self._exec(
            "UPDATE surveys SET updated_at=?, abandon_notified=0 WHERE id=?", (now_iso(), sid))

    async def set_status(self, sid: int, status: str) -> None:
        extra = ", submitted_at=?" if status == "submitted" else ""
        params: tuple = (status, now_iso())
        if extra:
            params += (now_iso(),)
        await self._exec(f"UPDATE surveys SET status=?, updated_at=?{extra} WHERE id=?",
                         (*params, sid))

    # ------------------------------------------------------------ answers
    async def get_answer(self, sid: int, qid: str) -> dict | None:
        row = await self._one("SELECT * FROM answers WHERE survey_id=? AND qid=?", (sid, qid))
        return _answer(row) if row else None

    async def get_answers(self, sid: int) -> dict[str, dict]:
        rows = await self._all("SELECT * FROM answers WHERE survey_id=?", (sid,))
        return {r["qid"]: _answer(r) for r in rows}

    async def save_answer(self, sid: int, qid: str, *, choices: list[str] | None = None,
                          text: str = "", skipped: bool = False, source: str = "text") -> None:
        await self._exec(
            "INSERT INTO answers(survey_id, qid, choices, text, skipped, source, updated_at) "
            "VALUES(?,?,?,?,?,?,?) ON CONFLICT(survey_id, qid) DO UPDATE SET "
            "choices=excluded.choices, text=excluded.text, skipped=excluded.skipped, "
            "source=excluded.source, updated_at=excluded.updated_at",
            (sid, qid, json.dumps(choices or [], ensure_ascii=False), text, int(skipped),
             source, now_iso()),
        )
        await self.touch(sid)

    async def count_answers(self, sid: int) -> int:
        row = await self._one("SELECT COUNT(*) FROM answers WHERE survey_id=?", (sid,))
        return row[0]

    # -------------------------------------------------------- attachments
    async def add_attachment(self, sid: int, qid: str, kind: str, file_id: str,
                             file_unique_id: str | None = None,
                             file_name: str | None = None) -> None:
        await self._exec(
            "INSERT INTO attachments(survey_id, qid, kind, file_id, file_unique_id, file_name, "
            "created_at) VALUES(?,?,?,?,?,?,?)",
            (sid, qid, kind, file_id, file_unique_id, file_name, now_iso()),
        )
        await self.touch(sid)

    async def list_attachments(self, sid: int) -> list[dict]:
        rows = await self._all("SELECT * FROM attachments WHERE survey_id=? ORDER BY id", (sid,))
        return [dict(r) for r in rows]

    async def count_attachments(self, sid: int, qid: str) -> int:
        row = await self._one(
            "SELECT COUNT(*) FROM attachments WHERE survey_id=? AND qid=?", (sid, qid))
        return row[0]

    # --------------------------------------------------------------- full
    async def get_full(self, sid: int) -> dict | None:
        survey = await self.get_survey(sid)
        if not survey:
            return None
        return {
            "survey": survey,
            "client": await self.get_client(survey["user_id"]),
            "answers": await self.get_answers(sid),
            "attachments": await self.list_attachments(sid),
        }

    # -------------------------------------------------------------- admin
    async def count_submitted(self) -> int:
        row = await self._one("SELECT COUNT(*) FROM surveys WHERE status='submitted'")
        return row[0]

    async def list_submitted(self, offset: int, limit: int) -> list[dict]:
        rows = await self._all(
            "SELECT * FROM surveys WHERE status='submitted' "
            "ORDER BY submitted_at DESC, id DESC LIMIT ? OFFSET ?", (limit, offset))
        return [_survey(r) for r in rows]

    async def all_submitted(self) -> list[dict]:
        rows = await self._all(
            "SELECT * FROM surveys WHERE status='submitted' ORDER BY submitted_at, id")
        return [_survey(r) for r in rows]

    _UNFINISHED = ("FROM surveys s WHERE s.status IN ('active','paused') "
                   "AND EXISTS (SELECT 1 FROM answers a WHERE a.survey_id=s.id)")

    async def count_unfinished(self) -> int:
        row = await self._one(f"SELECT COUNT(*) {self._UNFINISHED}")
        return row[0]

    async def list_unfinished(self, offset: int, limit: int) -> list[dict]:
        rows = await self._all(
            f"SELECT s.* {self._UNFINISHED} ORDER BY s.updated_at DESC LIMIT ? OFFSET ?",
            (limit, offset))
        return [_survey(r) for r in rows]

    async def search(self, query: str, limit: int = 10) -> list[dict]:
        q = query.strip().lower()
        digits = _digits(query)
        params: list[Any] = [f"%{q}%", f"%{q}%"]
        phone_sql = ""
        if len(digits) >= 3:
            phone_sql = " OR digits(phone) LIKE ?"
            params.append(f"%{digits}%")
        rows = await self._all(
            "SELECT * FROM surveys WHERE status IN ('active','paused','submitted') AND "
            f"(pylower(name) LIKE ? OR pylower(company) LIKE ?{phone_sql}) "
            "ORDER BY id DESC LIMIT ?", (*params, limit))
        return [_survey(r) for r in rows]

    async def find_abandoned(self, minutes: int) -> list[dict]:
        rows = await self._all(
            f"SELECT s.* {self._UNFINISHED} AND s.abandon_notified=0 AND s.updated_at < ?",
            (ago_iso(minutes),))
        return [_survey(r) for r in rows]

    async def stats(self, minutes: int) -> dict:
        started_where = "EXISTS (SELECT 1 FROM answers a WHERE a.survey_id=s.id)"
        cutoff = ago_iso(minutes)
        rows = await self._all(
            f"SELECT s.bot_type, s.status, s.updated_at FROM surveys s WHERE {started_where}")
        res = {"started": 0, "finished": 0, "abandoned": 0, "in_progress": 0, "by_type": {}}
        for r in rows:
            res["started"] += 1
            bt = r["bot_type"] or ""
            slot = res["by_type"].setdefault(bt, {"started": 0, "finished": 0})
            slot["started"] += 1
            if r["status"] == "submitted":
                res["finished"] += 1
                slot["finished"] += 1
            elif r["status"] == "restarted" or r["updated_at"] < cutoff:
                res["abandoned"] += 1
            else:
                res["in_progress"] += 1
        return res

    # ---------------------------------------------------------------- fsm
    async def fsm_get(self, key: str) -> tuple[str | None, dict]:
        row = await self._one("SELECT state, data FROM fsm WHERE key=?", (key,))
        if not row:
            return None, {}
        return row["state"], json.loads(row["data"] or "{}")

    async def fsm_set_state(self, key: str, state: str | None) -> None:
        await self._exec(
            "INSERT INTO fsm(key, state) VALUES(?,?) "
            "ON CONFLICT(key) DO UPDATE SET state=excluded.state", (key, state))

    async def fsm_set_data(self, key: str, data: dict) -> None:
        await self._exec(
            "INSERT INTO fsm(key, data) VALUES(?,?) "
            "ON CONFLICT(key) DO UPDATE SET data=excluded.data",
            (key, json.dumps(data, ensure_ascii=False)))
