"""Проверка на подделках, без сети и живых данных: python tests/test_clients.py"""
import asyncio, os, shutil, sys, tempfile, time
from collections import namedtuple
from pathlib import Path

D = tempfile.mkdtemp()
os.environ.update(BOT_TOKEN="1:x", OWNER_ID="1", DATA_DIR=D + "/data", CLIENTS_DIR=D + "/clients", PREMIUM_EMOJI="0")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.client.session.base import BaseSession
from aiogram.types import BusinessConnection, Message, Update, User

import bot as botmod
from app import clients as cl
from app.db import db
from app.store import DAY, clients

OUT, N = [], [0]


class Fake(BaseSession):
    async def close(self): pass
    async def stream_content(self, *a, **k): yield b"file"

    async def make_request(self, bot, method, timeout=None):
        name = type(method).__name__
        if name == "GetMe":
            return User(id=9, is_bot=True, first_name="b", username="thebot")
        if name == "GetFile":
            from aiogram.types import File
            return File(file_id="f", file_unique_id="u", file_path="p")
        if name in ("AnswerCallbackQuery", "EditMessageCaption", "EditMessageReplyMarkup"):
            return True
        OUT.append((method.chat_id, getattr(method, "text", None) or getattr(method, "caption", None) or "", method.reply_markup, name))
        return Message(message_id=999, date=int(time.time()), chat={"id": method.chat_id, "type": "private"})


bot = Bot("1:x", session=Fake(), default=DefaultBotProperties(parse_mode="HTML"))
dp = Dispatcher()


def usr(i): return {"id": i, "is_bot": False, "first_name": f"Имя{i}", "username": f"u{i}"}


async def up(**k):
    N[0] += 1
    OUT.clear()
    await dp.feed_update(bot, Update.model_validate({"update_id": N[0], **k}, context={"bot": bot}))
    return list(OUT)


def base(uid, chat, mid, **k):
    return {"message_id": mid, "date": int(time.time()), "chat": {"id": chat, "type": "private", "first_name": "Чат"}, "from": usr(uid), **k}


async def say(uid, text=None, **k): return await up(message=base(uid, uid, 1, **({"text": text} if text else {}), **k))
async def tap(uid, data): return await up(callback_query={"id": "q", "from": usr(uid), "chat_instance": "x", "data": data, "message": base(9, uid, 5, text="t")})
async def conn(uid, on=True): return await up(business_connection={"id": f"c{uid}", "user": usr(uid), "user_chat_id": uid, "date": int(time.time()), "is_enabled": on, "can_reply": True})
async def biz(acc, frm, mid, text=None, chat=77, **k): return await up(business_message=base(frm, chat, mid, business_connection_id=f"c{acc}", **({"text": text} if text else {}), **k))
async def edit(acc, frm, mid, text): return await up(edited_business_message=base(frm, 77, mid, text=text, edit_date=int(time.time()), business_connection_id=f"c{acc}"))
async def dele(acc, *mids): return await up(deleted_business_messages={"business_connection_id": f"c{acc}", "chat": {"id": 77, "type": "private", "first_name": "Чат"}, "message_ids": list(mids)})
async def until(uid, v): await db.conn.execute("UPDATE clients SET until=? WHERE user_id=?", (int(v), uid)); await db.conn.commit()


PHOTO = dict(photo=[{"file_id": "F", "file_unique_id": "U", "width": 1, "height": 1, "file_size": 4}])


async def main():
    from app.handlers import business, owner
    await db.open(Path(D) / "data/m.db"); await clients.open()
    dp.include_routers(cl.admin, owner, business, cl.client)

    # Наиль: как раньше
    await conn(1); await biz(1, 77, 1, "секрет Наиля"); await biz(1, 1, 2, "своё")
    o = await dele(1, 1); assert [x[0] for x in o] == [1] and "секрет Наиля" in o[0][1]
    assert not await dele(1, 2) and not await edit(1, 1, 2, "своё2")
    assert "Было" in (await (edit(1, 77, 1, "новое")))[0][1]
    assert "Статистика за 7" in (await say(1, "📊 Статистика"))[0][1]
    assert "выключены" in (await say(1, "⏸ Пауза"))[0][1] and not await dele(1, 1); await say(1, "▶️ Включить")
    assert "Клиенты" in (await say(1, "👥 Клиенты"))[0][1] and "Подключён" in (await say(1, "/start"))[0][1]

    # чужой без согласия: ничего не хранится
    await conn(2); await biz(2, 77, 1, "рано")
    assert await clients.count_messages(2) == 0 and not await clients.active(2) and not await dele(2, 1)
    assert "Согласны" in (await say(2, "/start"))[0][1]
    # согласие при уже подключённом боте → проба и сообщение Наилю
    o = await tap(2, "c:yes"); assert [x[0] for x in o] == [2, 1], o
    u = (await clients.get(2))["until"]; assert abs(u - time.time() - 7 * DAY) < 5
    # проба один раз
    await conn(2, False); await conn(2); await tap(2, "c:yes"); assert (await clients.get(2))["until"] == u
    # третий: согласие → инструкция → подключение
    await say(3, "/start"); assert "@thebot" in (await tap(3, "c:yes"))[0][1] and not await clients.active(3)
    assert "Клиент" not in (await say(3, "👥 Клиенты"))[0][1] and "Карт" not in (await say(3, "/card 8600111122223333"))[0][1]
    assert await db.get_setting("card") == ""
    assert [x[0] for x in await conn(3)] == [3, 1]

    # изоляция: одинаковые chat_id и message_id у троих
    await biz(1, 77, 10, "Н"); await biz(2, 77, 10, "второй"); await biz(3, 77, 10, "третий", )
    for acc, t in ((2, "второй"), (3, "третий"), (1, "Н")):
        o = await dele(acc, 10); assert [x[0] for x in o] == [acc] and t in o[0][1], o
    await biz(2, 2, 11, "своё клиента"); assert not await dele(2, 11)
    o = await edit(2, 77, 10, "правка"); assert o[0][0] == 2 and "второй" in o[0][1] and "правка" in o[0][1]
    c = await clients.get(2); assert (c["deletes"], c["edits"]) == (1, 1)
    assert (await db.get_message(77, 10))["text"] == "Н"
    await say(2, "⏸ Пауза"); assert not await dele(2, 10) and await dele(3, 10) and await dele(1, 10); await say(2, "▶️ Включить")
    # Наиль не видит текстов
    o = await say(1, "👥 Клиенты"); assert "Имя2" in o[0][1] and "правка" not in o[0][1] and "проба до" in o[0][1]

    # медиа: отдельная папка; мало места → без файла, но запись есть
    await biz(2, 77, 12, **PHOTO); p = Path((await clients.get_message(2, 77, 12))["file_path"])
    assert p.exists() and p.parent == Path(D) / "clients/media/2"
    o = await dele(2, 12); assert o[0][0] == 2 and o[0][3] == "SendPhoto"
    real, U = shutil.disk_usage, namedtuple("U", "free")
    shutil.disk_usage = lambda _: U(1024); await biz(2, 77, 13, **PHOTO); shutil.disk_usage = real
    assert (await clients.get_message(2, 77, 13))["file_path"] is None

    # оплата
    assert any(x[0] == 1 and "/card" in x[1] for x in await say(2, "💳 Оплатить"))
    await say(1, "/card 12"); assert await db.get_setting("card") == ""
    await say(1, "/card 0000 0000 0000 0000 ТЕСТ")
    assert not [x for x in await say(2, **PHOTO) if x[0] == 1]  # без «Оплатить» чек не уходит
    assert "0000 0000" in (await say(2, "💳 Оплатить"))[0][1]
    o = await say(2, **PHOTO); assert o[0][0] == 1 and o[0][3] == "SendPhoto"
    d = o[0][2].inline_keyboard[0][0].callback_data
    assert not [x for x in await say(2, **PHOTO) if x[0] == 1]  # второй чек, пока первый на проверке
    for bad in (2, 3): await tap(bad, d)
    assert (await clients.get(2))["until"] == u  # чужой не подтвердит
    o = await tap(1, d); assert o[0][0] == 2 and (await clients.get(2))["until"] == u + 30 * DAY
    await tap(1, d); await tap(1, d.replace("ok", "no")); assert (await clients.get(2))["until"] == u + 30 * DAY  # второй раз не считается
    assert "50 000" in (await say(1, "/clients"))[0][1]
    await say(3, "💳 Оплатить"); o = await say(3, document={"file_id": "D", "file_unique_id": "d"}); assert o[0][3] == "SendDocument"
    u3 = (await clients.get(3))["until"]; await tap(1, o[0][2].inline_keyboard[0][1].callback_data); assert (await clients.get(3))["until"] == u3
    assert (await say(3, document={"file_id": "D", "file_unique_id": "d"}))[0][0] == 1  # после отказа можно снова

    # напоминания: за день и в конце, по одному разу
    async def rem(): OUT.clear(); await cl.remind_once(bot); return [x[0] for x in OUT]
    assert await rem() == []
    await until(3, time.time() + DAY - 60); assert await rem() == [3] and await rem() == []
    await until(3, time.time() - 5); assert await rem() == [3] and await rem() == []
    n = await clients.count_messages(3); await biz(3, 77, 20, "после срока"); assert await clients.count_messages(3) == n and not await dele(3, 10)
    assert "закончилась" in (await say(3, "ℹ️ Статус"))[0][1]

    # удаление копий
    assert not await tap(1, "c:stop") and await db.get_message(77, 10)
    await say(2, "🧹 Удалить мои копии"); await tap(2, "c:no"); assert await clients.count_messages(2)
    await tap(2, "c:wipe"); assert await clients.count_messages(2) == 0 and not p.exists() and await clients.count_messages(3) == n
    await biz(2, 77, 30, "ещё"); assert await clients.count_messages(2) == 1
    await tap(2, "c:stop"); await biz(2, 77, 31, "нельзя"); assert await clients.count_messages(2) == 0
    await say(2, "/start"); await tap(2, "c:yes"); assert (await clients.get(2))["until"] == u + 30 * DAY  # вернулся: срок тот же
    # отказался, пока качался файл
    from app import handlers as h
    async def slow(*a, **k): await clients.consent(2, False); return None
    real_dl, h.download = h.download, slow; await biz(2, 77, 40, **PHOTO); h.download = real_dl
    assert await clients.count_messages(2) == 0

    # 7 дней
    await clients.conn.execute("UPDATE messages SET stored_at=?", (int(time.time() - 8 * DAY),)); await clients.conn.commit()
    await botmod.cleanup_once(); assert await clients.count_messages(3) == 0 and await db.get_message(77, 10)
    await conn(2, False)
    await clients.close(); await db.close()
    print("ALL OK")


asyncio.run(main())
