"""Пауза и продолжение: прогресс и состояние FSM переживают перезапуск."""
from aiogram.fsm.storage.base import StorageKey

from db import Database
from fsm_storage import SQLiteStorage
from survey import advance, start


async def test_pause_and_resume_after_restart(tmp_path):
    path = str(tmp_path / "bot.db")
    db = Database(path)
    await db.connect()
    sid = await db.create_survey(42, start().current)
    await db.save_answer(sid, "name", text="Иван")
    p = advance(start(), None, {"name"})
    await db.save_progress(sid, p.current, p.history, p.edit_mode)
    await db.set_status(sid, "paused")
    key = StorageKey(bot_id=1, chat_id=42, user_id=42)
    storage = SQLiteStorage(db)
    await storage.set_state(key, "Survey:question")
    await storage.set_data(key, {"sid": sid, "tok": 7})
    await db.close()

    db2 = Database(path)             # «перезапуск»
    await db2.connect()
    sv = await db2.get_open_survey(42)
    assert sv["id"] == sid and sv["status"] == "paused"
    assert sv["current"] == "phone" and sv["history"] == ["name"]
    assert (await db2.get_answer(sid, "name"))["text"] == "Иван"
    storage2 = SQLiteStorage(db2)
    assert await storage2.get_state(key) == "Survey:question"
    assert await storage2.get_data(key) == {"sid": sid, "tok": 7}
    await db2.save_progress(sid, "phone", ["name"], False)   # продолжил
    assert (await db2.get_survey(sid))["status"] == "active"
    await db2.close()


async def test_search_cyrillic_and_phone(tmp_path):
    db = Database(str(tmp_path / "b.db"))
    await db.connect()
    sid = await db.create_survey(1, "name")
    await db.set_fields(sid, name="Иван", phone="+998901234567", company="Ромашка")
    await db.save_answer(sid, "name", text="Иван")
    assert [s["id"] for s in await db.search("иван")] == [sid]
    assert [s["id"] for s in await db.search("РОМАШ")] == [sid]
    assert [s["id"] for s in await db.search("90 123")] == [sid]
    assert await db.search("Пётр") == []
    await db.close()


async def test_abandoned_detection(tmp_path):
    db = Database(str(tmp_path / "c.db"))
    await db.connect()
    sid = await db.create_survey(1, "name")
    await db.save_answer(sid, "name", text="Иван")
    assert await db.find_abandoned(30) == []
    await db._exec("UPDATE surveys SET updated_at='2000-01-01 00:00:00' WHERE id=?", (sid,))
    assert [s["id"] for s in await db.find_abandoned(30)] == [sid]
    await db.set_fields(sid, abandon_notified=1)
    assert await db.find_abandoned(30) == []
    await db.close()
