"""Сквозной прогон анкеты через диспетчер aiogram с поддельным Telegram."""
import asyncio
from datetime import datetime

import pytest
from aiogram import Bot, Dispatcher
from aiogram.client.session.base import BaseSession
from aiogram.methods import AnswerCallbackQuery, EditMessageText, SendDocument, SendMessage
from aiogram.types import (
    CallbackQuery,
    Chat,
    InlineKeyboardMarkup,
    Message,
    PhotoSize,
    ReplyKeyboardMarkup,
    Update,
    User,
)

from config import Settings
from db import Database
from fsm_storage import SQLiteStorage
from handlers import admin, client
from middlewares import UserLockMiddleware
from sheets import Sheets
from voice import Transcriber

CLIENT, ADMIN = 42, 999


class FakeSession(BaseSession):
    def __init__(self):
        super().__init__()
        self.calls = []
        self.mid = 100

    async def make_request(self, bot, method, timeout=None):
        self.calls.append(method)
        if type(method).__name__.startswith("Send"):
            self.mid += 1
            return Message(message_id=self.mid, date=datetime.now(),
                           chat=Chat(id=method.chat_id, type="private"),
                           text=getattr(method, "text", None))
        return True

    async def stream_content(self, *a, **k):  # pragma: no cover
        raise NotImplementedError

    async def close(self):
        pass


class Harness:
    def __init__(self, tmp_path):
        self.tmp_path = tmp_path
        self.uid = 0

    async def __aenter__(self):
        self.db = Database(str(self.tmp_path / "t.db"))
        await self.db.connect()
        self.session = FakeSession()
        self.bot = Bot("42:TEST", session=self.session)
        self.settings = Settings(bot_token="x", admin_ids=frozenset({ADMIN}))
        self.dp = Dispatcher(storage=SQLiteStorage(self.db), db=self.db, settings=self.settings,
                             transcriber=Transcriber(""), sheets=Sheets("", ""))
        lock = UserLockMiddleware()
        self.dp.message.outer_middleware(lock)
        self.dp.callback_query.outer_middleware(lock)
        admin.router._parent_router = None
        client.router._parent_router = None
        self.dp.include_router(admin.router)
        self.dp.include_router(client.router)
        return self

    async def __aexit__(self, *exc):
        await self.flush()
        await self.db.close()

    async def flush(self):
        for _ in range(5):
            await asyncio.sleep(0)
        if client._tasks:
            await asyncio.gather(*list(client._tasks))

    def _next(self):
        self.uid += 1
        return self.uid

    def user(self, uid):
        return User(id=uid, is_bot=False, first_name="Тест", username=f"user{uid}")

    async def send(self, uid=CLIENT, **fields):
        msg = Message(message_id=self._next() + 10_000, date=datetime.now(),
                      chat=Chat(id=uid, type="private"), from_user=self.user(uid), **fields)
        await self.dp.feed_update(self.bot, Update(update_id=self._next(), message=msg))
        await self.flush()

    async def text(self, t, uid=CLIENT):
        await self.send(uid, text=t)

    def markup(self, uid=CLIENT):
        """Последняя inline-клавиатура в чате uid и id её сообщения."""
        for m in reversed(self.session.calls):
            if isinstance(m, SendMessage | EditMessageText) and m.chat_id == uid and \
                    isinstance(m.reply_markup, InlineKeyboardMarkup):
                mid = m.message_id if isinstance(m, EditMessageText) else self._sent_id(m)
                return m.reply_markup, mid
        raise AssertionError("нет клавиатуры")

    def _sent_id(self, method):
        idx = self.session.calls.index(method)
        # id отправленного сообщения = порядковый номер среди Send*
        n = sum(1 for c in self.session.calls[: idx + 1] if type(c).__name__.startswith("Send"))
        return 100 + n

    def last_text(self, uid=CLIENT):
        for m in reversed(self.session.calls):
            if isinstance(m, SendMessage | EditMessageText) and m.chat_id == uid:
                return m.text
        return ""

    async def click(self, label, uid=CLIENT, data=None):
        markup, mid = self.markup(uid)
        if data is None:
            found = [b for row in markup.inline_keyboard for b in row
                     if b.text == label or b.text.startswith(label)]
            labels = [b.text for r in markup.inline_keyboard for b in r]
            assert found, f"нет кнопки {label!r} в {labels}"
            data = found[0].callback_data
        cq = CallbackQuery(id=str(self._next()), from_user=self.user(uid), chat_instance="c",
                           data=data, message=Message(message_id=mid, date=datetime.now(),
                                                      chat=Chat(id=uid, type="private")))
        await self.dp.feed_update(self.bot, Update(update_id=self._next(), callback_query=cq))
        await self.flush()
        return data

    def alerts(self):
        return [m.text for m in self.session.calls if isinstance(m, AnswerCallbackQuery) and m.text]


@pytest.mark.asyncio
async def test_full_survey_flow(tmp_path):
    async with Harness(tmp_path) as h:
        await h.text("/start")
        assert "Ответьте на несколько вопросов" in h.last_text()
        await h.click("Начать")
        assert "Вопрос 1 из 20" in h.last_text()
        await h.text("Иван")
        assert "Вопрос 2 из 20" in h.last_text()
        assert isinstance(h.session.calls[-1].reply_markup, ReplyKeyboardMarkup)
        await h.text("12")
        assert "Номер не распознан" in h.last_text()
        await h.text("90 123 45 67")
        assert "Вопрос 3 из 20" in h.last_text()
        await h.click("Нет")                        # компания
        await h.text("instagram.com/voda")          # ссылки
        assert "Какой бот вам нужен" in h.last_text()
        await h.click("Доставка")
        assert "Добавить комментарий" in str(h.markup()[0])
        await h.click("Далее")
        await h.text("Доставка воды")               # сфера
        assert "Вопрос 7 из 20" in h.last_text()
        await h.send(photo=[PhotoSize(file_id="PH1", file_unique_id="u1", width=1, height=1)])
        assert "Файл сохранён" in h.last_text()
        await h.click("Далее")
        assert "Вопрос 8 из 20" in h.last_text()
        await h.click("Клиенты")
        await h.click("Сотрудники")
        assert "✅ Клиенты" in str(h.markup()[0])
        old = await h.click("Готово")
        await h.click("x", data=old)                # старая кнопка
        assert "Кнопка устарела" in h.alerts()[-1]
        await h.click("Добавить комментарий")
        await h.text("в основном клиенты")
        assert "Вопрос 9 из 20" in h.last_text()

        # пауза и продолжение
        await h.click("⏸ Продолжить позже")
        assert "Прогресс сохранён" in h.last_text()
        await h.text("/start")
        assert "незаконченная анкета" in h.last_text()
        await h.click("Продолжить с места остановки")
        assert "Вопрос 9 из 20" in h.last_text()

        await h.click("Не знаю")
        await h.click("Далее")
        await h.click("Пропустить")                 # интеграции
        assert "Вопрос 11 из 20" in h.last_text() and "каталог" in h.last_text()
        await h.click("До 30")
        await h.click("Далее")
        await h.click("Click")
        await h.click("Готово")
        await h.click("Далее")
        assert "Вопрос 13 из 20" in h.last_text()
        await h.click("Пропустить")
        await h.click("◀️ Назад")                   # назад к адресу
        assert "Вопрос 13 из 20" in h.last_text()
        await h.click("Пропустить")
        await h.click("Пропустить")
        await h.click("Пропустить")                 # курьеры
        assert "Вопрос 16 из 20" in h.last_text()
        for _ in range(2):
            await h.click("Пропустить")             # сроки, бюджет
        await h.click("Нет")                        # примеры
        await h.click("Пропустить")                 # оформление
        await h.click("Ничего")                     # дополнительно
        review = h.last_text()
        assert "Проверьте ответы" in review and "Click" in review

        await h.click("✏️ 17. Бюджет")
        assert "Вопрос 17 из 20" in h.last_text()
        await h.click("$200–500")
        await h.click("Далее")
        assert "Проверьте ответы" in h.last_text() and "$200–500" in h.last_text()

        await h.click("Отправить")
        assert "заявка принята" in h.last_text()

        sv = (await h.db.list_submitted(0, 5))[0]
        assert sv["name"] == "Иван" and sv["phone"] == "+998901234567"
        assert sv["bot_type"] == "delivery"
        admin_texts = [m.text for m in h.session.calls
                       if isinstance(m, SendMessage) and m.chat_id == ADMIN]
        assert any("Клиент начал заполнять" in t for t in admin_texts)
        assert any("Новое ТЗ №" in t and "$200–500" in t for t in admin_texts)
        docs = [m for m in h.session.calls if isinstance(m, SendDocument) and m.chat_id == ADMIN]
        assert docs and docs[0].document.filename.endswith(".docx")
        photos = [m for m in h.session.calls if type(m).__name__ == "SendPhoto"]
        assert photos and photos[0].photo == "PH1"

        # админка
        await h.text("/admin", uid=ADMIN)
        assert "Панель администратора" in h.last_text(ADMIN)
        await h.click("Заявки", uid=ADMIN)
        assert "Иван" in h.last_text(ADMIN)
        await h.click("Меню", uid=ADMIN)
        await h.click("Статистика", uid=ADMIN)
        assert "Закончили: 1" in h.last_text(ADMIN)
        await h.click("Меню", uid=ADMIN)
        await h.click("Поиск", uid=ADMIN)
        await h.text("ива", uid=ADMIN)
        assert "Найдено: 1" in h.last_text(ADMIN)
        await h.click(f"№{sv['id']}", uid=ADMIN)
        assert f"ТЗ №{sv['id']}" in h.last_text(ADMIN)
        await h.click("🔧 В работе", uid=ADMIN)
        assert (await h.db.get_survey(sv["id"]))["req_status"] == "work"

        # клиент не видит админку
        await h.text("/admin")
        assert "Панель администратора" not in h.last_text()


@pytest.mark.asyncio
async def test_change_bot_type_from_review(tmp_path):
    async with Harness(tmp_path) as h:
        await h.text("/start")
        await h.click("Начать")
        await h.text("Анна")
        await h.text("+998901112233")
        await h.click("Пропустить")
        await h.click("Пропустить")
        await h.click("ИИ-ассистент")
        await h.click("Далее")
        for _ in range(4 + 5 + 5 + 1):
            await h.click("Пропустить")
        assert "Проверьте ответы" in h.last_text()
        await h.click("✏️ 5. Тип бота")
        await h.click("Запись на услуги")
        await h.click("Далее")
        assert "Вопрос 11 из 20" in h.last_text() and "специалистов" in h.last_text()
        for _ in range(5):
            await h.click("Пропустить")
        text = h.last_text()
        assert "Проверьте ответы" in text and "Специалисты" in text and "Задачи ИИ" not in text


class FakeTranscriber:
    def __init__(self, answers):
        self.answers = list(answers)
        self.enabled = True

    async def transcribe(self, data, filename="voice.ogg"):
        return self.answers.pop(0)


@pytest.mark.asyncio
async def test_voice_answers(tmp_path):
    import io

    from aiogram.types import Voice

    from scheduler import check_abandoned

    async with Harness(tmp_path) as h:
        h.dp["transcriber"] = FakeTranscriber(["Иван Петров", None, "сайт voda.uz"])

        async def fake_download(*a, **k):
            return io.BytesIO(b"ogg")
        h.bot.download = fake_download

        def voice(n):
            return Voice(file_id=f"V{n}", file_unique_id=f"v{n}", duration=2)

        await h.text("/start")
        await h.click("Начать")
        await h.send(voice=voice(1))
        assert "Расшифровка голосового" in h.last_text() and "Иван Петров" in h.last_text()
        await h.click("Верно")
        assert "Вопрос 2 из 20" in h.last_text()
        await h.text("+998901234567")
        await h.send(voice=voice(2))                # Whisper не справился
        assert "Вопрос 4 из 20" in h.last_text()
        await h.send(voice=voice(3))
        await h.click("Перезаписать")
        assert "Вопрос 4 из 20" in h.last_text() and "ещё раз" in h.last_text()

        sv = await h.db.get_open_survey(CLIENT)
        answers = await h.db.get_answers(sv["id"])
        assert answers["name"]["text"] == "Иван Петров"
        assert answers["company"]["text"] == "голосовое сообщение (не расшифровано)"
        kinds = [(a["qid"], a["kind"]) for a in await h.db.list_attachments(sv["id"])]
        assert kinds == [("name", "voice"), ("company", "voice")]

        # клиент пропал: через ABANDON_MINUTES админ получает уведомление, один раз
        await h.db._exec("UPDATE surveys SET updated_at='2000-01-01 00:00:00'")
        assert await check_abandoned(h.bot, h.db, h.settings) == 1
        assert await check_abandoned(h.bot, h.db, h.settings) == 0
        text = h.last_text(ADMIN)
        assert "Клиент бросил анкету" in text and "вопрос 4 из 20" in text
        assert "+998901234567" in text
