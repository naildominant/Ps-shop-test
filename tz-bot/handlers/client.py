"""Анкета для клиента: вопросы, ответы любым способом, навигация, проверка, отправка."""
from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Coroutine
from dataclasses import dataclass
from html import escape
from typing import Any

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest
from aiogram.filters import CommandStart, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, Message, ReplyKeyboardRemove

import keyboards as kb
import notify
from config import Settings
from db import OPEN_STATUSES, Database
from questions import (
    BOT_TYPE_QID,
    COMPANY_QID,
    CONTACT,
    MULTI,
    NAME_QID,
    PHONE_QID,
    SINGLE,
    TEXT,
    Question,
)
from report import EMPTY_TEXTS, UNTRANSCRIBED, answer_text, files_by_q, has_value
from sheets import Sheets
from survey import (
    BRANCH_BY_CODE,
    OTHER_BRANCH,
    QUESTIONS,
    REVIEW,
    Progress,
    advance,
    back,
    branch_for_choice,
    can_go_back,
    flow,
    normalize_phone,
    position,
    start,
    start_edit,
)
from voice import Transcriber

log = logging.getLogger(__name__)
router = Router(name="client")


class Survey(StatesGroup):
    start = State()
    question = State()
    comment = State()
    voice = State()
    review = State()


GREETING = ("Здравствуйте. Меня зовут Наиль, я разрабатываю Telegram-ботов.\n"
            "Ответьте на несколько вопросов — это займёт около 10 минут. "
            "По итогам я подготовлю предложение и свяжусь с вами.")
UNFINISHED = "У вас есть незаконченная анкета."
THANKS = "Спасибо, ваша заявка принята. Наиль свяжется с вами в ближайшее время."
PAUSED = "Прогресс сохранён. Чтобы продолжить, отправьте /start."
STALE = "Кнопка устарела. Используйте последнее сообщение."
NO_SURVEY = "Чтобы начать или продолжить анкету, отправьте /start."
HINTS = {
    SINGLE: "Выберите вариант или напишите свой ответ. Можно приложить файл.",
    MULTI: "Отметьте варианты и нажмите «Готово». Можно написать свой ответ или приложить файл.",
    TEXT: "Напишите ответ или отправьте голосовое. Можно приложить файл.",
    CONTACT: "Нажмите «Поделиться контактом» или введите номер вручную.",
}
BAD_PHONE = "Номер не распознан. Пример: +998 90 123 45 67"

_tasks: set[asyncio.Task] = set()


def spawn(coro: Coroutine[Any, Any, Any]) -> None:
    """Фоновая задача: ошибки пишутся в лог и не ломают анкету."""
    async def guard() -> None:
        try:
            await coro
        except Exception:
            log.exception("Ошибка фоновой задачи")
    task = asyncio.create_task(guard())
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def trim(s: str, n: int) -> str:
    s = s.replace("\n", "; ")
    return s if len(s) <= n else s[: n - 1] + "…"


@dataclass
class Ctx:
    bot: Bot
    db: Database
    settings: Settings
    state: FSMContext
    chat_id: int
    user_id: int


def _progress(sv: dict) -> Progress:
    return Progress(sv["current"], list(sv["history"]), sv["edit_mode"])


async def _answered(db: Database, sid: int) -> set[str]:
    ids = set((await db.get_answers(sid)).keys())
    ids |= {a["qid"] for a in await db.list_attachments(sid)}
    return ids


async def _survey(ctx: Ctx) -> dict | None:
    sid = (await ctx.state.get_data()).get("sid")
    sv = await ctx.db.get_survey(sid) if sid else None
    if sv and sv["status"] in OPEN_STATUSES and sv["user_id"] == ctx.user_id:
        return sv
    return None


# ------------------------------------------------------------ переходы
async def open_question(ctx: Ctx, sid: int, qid: str) -> None:
    q = QUESTIONS[qid]
    ans = await ctx.db.get_answer(sid, qid)
    sel = [q.options.index(c) for c in (ans or {}).get("choices", []) if c in q.options]
    await ctx.state.update_data(sel=sel, cmt_ask=False, mg=None)
    await ctx.state.set_state(Survey.question)


async def go_to(ctx: Ctx, sid: int, prog: Progress) -> None:
    await ctx.db.save_progress(sid, prog.current, prog.history, prog.edit_mode)
    if prog.current == REVIEW:
        await ctx.state.set_state(Survey.review)
    else:
        await open_question(ctx, sid, prog.current)


async def go_next(ctx: Ctx, *, new: bool, note: str = "") -> None:
    sv = await _survey(ctx)
    if not sv:
        return
    prog = advance(_progress(sv), sv["bot_type"], await _answered(ctx.db, sv["id"]))
    await go_to(ctx, sv["id"], prog)
    await render(ctx, new=new, note=note)


async def go_back(ctx: Ctx, *, new: bool) -> None:
    sv = await _survey(ctx)
    if not sv:
        return
    st = await ctx.state.get_state()
    if st in (Survey.comment.state, Survey.voice.state):
        await open_question(ctx, sv["id"], sv["current"])
    else:
        await go_to(ctx, sv["id"], back(_progress(sv), sv["bot_type"]))
    await render(ctx, new=new)


async def pause(ctx: Ctx, *, new: bool) -> None:
    sv = await _survey(ctx)
    data = await ctx.state.get_data()
    if sv:
        await ctx.db.set_status(sv["id"], "paused")
    old = data.get("msg")
    edited = False
    if not new and old and not data.get("rk"):
        try:
            await ctx.bot.edit_message_text(PAUSED, chat_id=ctx.chat_id, message_id=old)
            edited = True
        except TelegramAPIError:
            pass
    if not edited:
        await _drop_markup(ctx, old, data.get("rk"))
        await ctx.bot.send_message(ctx.chat_id, PAUSED, reply_markup=ReplyKeyboardRemove())
    await ctx.state.set_state(None)
    await ctx.state.update_data(rk=False, msg=None, tok=int(data.get("tok", 0)) + 1)


async def _drop_markup(ctx: Ctx, msg_id: int | None, was_reply: bool | None) -> None:
    if msg_id and not was_reply:
        with contextlib.suppress(TelegramAPIError):
            await ctx.bot.edit_message_reply_markup(chat_id=ctx.chat_id, message_id=msg_id,
                                                    reply_markup=None)


# --------------------------------------------------------- сохранение
async def save(ctx: Ctx, sid: int, q: Question, *, choices: list[str] | None = None,
               text: str = "", skipped: bool = False, source: str = "text") -> None:
    await ctx.db.save_answer(sid, q.id, choices=choices, text=text, skipped=skipped,
                             source=source)
    value = "" if skipped else ", ".join([*(choices or []), text] if text else (choices or []))
    if q.id == NAME_QID:
        await ctx.db.set_fields(sid, name=value)
        spawn(notify.notify_started(ctx.bot, ctx.db, ctx.settings, sid))
    elif q.id == PHONE_QID:
        await ctx.db.set_fields(sid, phone=value)
    elif q.id == COMPANY_QID:
        await ctx.db.set_fields(sid, company="" if value.lower() in EMPTY_TEXTS else value)
    elif q.id == BOT_TYPE_QID:
        code = branch_for_choice(choices[0]) if choices else OTHER_BRANCH
        await ctx.db.set_fields(sid, bot_type=code)
        spawn(notify.update_started(ctx.bot, ctx.db, sid))


async def apply_text(ctx: Ctx, text: str, source: str, *, new: bool) -> None:
    """Текст (или расшифровка голосового) как ответ на текущий вопрос."""
    sv = await _survey(ctx)
    if not sv or sv["current"] == REVIEW:
        return
    q = QUESTIONS[sv["current"]]
    st = await ctx.state.get_state()
    data = await ctx.state.get_data()
    if st == Survey.comment.state:
        ans = await ctx.db.get_answer(sv["id"], q.id) or {}
        await save(ctx, sv["id"], q, choices=ans.get("choices"), text=text, source=source)
        await go_next(ctx, new=new)
        return
    note = ""
    if q.type == CONTACT:
        phone = normalize_phone(text)
        if not phone:
            await render(ctx, new=True, note=BAD_PHONE)
            return
        await save(ctx, sv["id"], q, text=phone, source=source)
        note = "Телефон сохранён."
    elif q.type == MULTI:
        sel = data.get("sel", [])
        choices = [q.options[i] for i in sorted(sel) if i < len(q.options)]
        await save(ctx, sv["id"], q, choices=choices, text=text, source=source)
    elif q.type == SINGLE and q.id == BOT_TYPE_QID:
        await save(ctx, sv["id"], q, choices=[BRANCH_BY_CODE[OTHER_BRANCH].label], text=text,
                   source=source)
    else:
        await save(ctx, sv["id"], q, text=text, source=source)
    await go_next(ctx, new=new, note=note)


# ------------------------------------------------------------- экран
async def _review_view(ctx: Ctx, sv: dict, tok: int) -> tuple[str, Any]:
    answers = await ctx.db.get_answers(sv["id"])
    files = files_by_q(await ctx.db.list_attachments(sv["id"]))
    lines = ["<b>Проверьте ответы</b>",
             "Если всё верно, нажмите «Отправить». Чтобы изменить ответ, нажмите кнопку "
             "с его номером.", ""]
    items = []
    for qid in flow(sv["bot_type"]):
        q = QUESTIONS[qid]
        num, _ = position(qid, sv["bot_type"])
        value = trim(answer_text(answers.get(qid), files.get(qid, 0)), 110)
        lines.append(f"<b>{num}. {escape(q.short)}:</b> {escape(value)}")
        items.append((qid, num, q.short))
    return "\n".join(lines), kb.review_kb(tok, items)


async def render(ctx: Ctx, *, new: bool = False, note: str = "") -> None:
    """Показать текущий экран анкеты: изменить сообщение или отправить новое."""
    data = await ctx.state.get_data()
    st = await ctx.state.get_state()
    sv = await _survey(ctx)
    if not sv:
        await ctx.bot.send_message(ctx.chat_id, NO_SURVEY, reply_markup=ReplyKeyboardRemove())
        return
    tok = int(data.get("tok", 0)) + 1
    contact = False
    if st == Survey.review.state or sv["current"] == REVIEW:
        if st != Survey.review.state:
            await ctx.state.set_state(Survey.review)
        text, markup = await _review_view(ctx, sv, tok)
    else:
        q = QUESTIONS[sv["current"]]
        num, total = position(q.id, sv["bot_type"])
        ans = await ctx.db.get_answer(sv["id"], q.id)
        nfiles = await ctx.db.count_attachments(sv["id"], q.id)
        head = f"Вопрос {num} из {total}\n\n<b>{escape(q.text)}</b>"
        if st == Survey.voice.state:
            heard = (data.get("voice") or {}).get("text", "")
            text = f"{head}\n\nРасшифровка голосового:\n«{escape(trim(heard, 3000))}»\n\nВсё верно?"
            markup = kb.voice_kb(tok)
        elif st == Survey.comment.state:
            asked = bool(data.get("cmt_ask"))
            tail = ("Напишите комментарий или отправьте голосовое." if asked else
                    "Можете добавить комментарий или перейти к следующему вопросу.")
            text = (f"{head}\n\nВаш ответ: {escape(trim(answer_text(ans, nfiles), 1500))}"
                    f"\n\n{tail}")
            markup = kb.comment_kb(tok, asked)
        else:
            parts = [head, escape(q.hint) if q.hint else HINTS[q.type]]
            if has_value(ans) or nfiles:
                parts.append(f"Текущий ответ: {escape(trim(answer_text(ans, nfiles), 1500))}")
            text = "\n\n".join(parts)
            if q.type == CONTACT:
                contact = True
                markup = kb.contact_kb()
            else:
                markup = kb.question_kb(
                    tok, q, data.get("sel", []),
                    can_back=can_go_back(_progress(sv), sv["bot_type"]),
                    can_next=has_value(ans) or (nfiles > 0 and not q.required),
                    can_skip=not q.required)
    if note:
        text += f"\n\n<i>{escape(note)}</i>"

    old = data.get("msg")
    had_reply_kb = bool(data.get("rk"))
    if had_reply_kb and not contact:
        await ctx.bot.send_message(ctx.chat_id, "Принято.", reply_markup=ReplyKeyboardRemove())
        new = True
    if contact:
        new = True
    msg_id = None
    if not new and old:
        try:
            await ctx.bot.edit_message_text(text, chat_id=ctx.chat_id, message_id=old,
                                            reply_markup=markup, disable_web_page_preview=True)
            msg_id = old
        except TelegramBadRequest as e:
            if "not modified" in str(e):
                msg_id = old
    if msg_id is None:
        await _drop_markup(ctx, old, had_reply_kb)
        msg = await ctx.bot.send_message(ctx.chat_id, text, reply_markup=markup,
                                         disable_web_page_preview=True)
        msg_id = msg.message_id
    await ctx.state.update_data(tok=tok, msg=msg_id, rk=contact)


# -------------------------------------------------------------- /start
def _ctx(bot: Bot, db: Database, settings: Settings, state: FSMContext,
         event: Message | CallbackQuery) -> Ctx:
    chat_id = event.chat.id if isinstance(event, Message) else event.message.chat.id
    return Ctx(bot, db, settings, state, chat_id, event.from_user.id)


@router.message(CommandStart())
async def cmd_start(message: Message, bot: Bot, db: Database, settings: Settings,
                    state: FSMContext) -> None:
    user = message.from_user
    await db.upsert_client(user.id, user.username, user.full_name)
    ctx = _ctx(bot, db, settings, state, message)
    data = await state.get_data()
    await _drop_markup(ctx, data.get("msg"), data.get("rk"))
    sv = await db.get_open_survey(user.id)
    unfinished = bool(sv and await db.count_answers(sv["id"]) > 0)
    tok = int(data.get("tok", 0)) + 1
    if data.get("rk"):
        await message.answer("Анкета открыта заново.", reply_markup=ReplyKeyboardRemove())
    text = GREETING + (f"\n\n{UNFINISHED}" if unfinished else "")
    msg = await message.answer(text, reply_markup=kb.start_kb(tok, unfinished))
    await state.set_state(Survey.start)
    await state.set_data({"tok": tok, "msg": msg.message_id, "sid": sv["id"] if sv else None})


async def _begin(ctx: Ctx, restart: bool) -> None:
    sv = await ctx.db.get_open_survey(ctx.user_id)
    if sv and (restart or await ctx.db.count_answers(sv["id"]) > 0):
        await ctx.db.set_status(sv["id"], "restarted")
        sv = None
    if sv:
        sid = sv["id"]
    else:
        sid = await ctx.db.create_survey(ctx.user_id, start().current)
    await ctx.state.update_data(sid=sid)
    await go_to(ctx, sid, start())
    await render(ctx)


async def _resume(ctx: Ctx) -> None:
    sv = await ctx.db.get_open_survey(ctx.user_id)
    if not sv:
        await _begin(ctx, restart=False)
        return
    await ctx.db.set_status(sv["id"], "active")
    await ctx.db.touch(sv["id"])
    await ctx.state.update_data(sid=sv["id"])
    if sv["current"] == REVIEW:
        await ctx.state.set_state(Survey.review)
    else:
        await open_question(ctx, sv["id"], sv["current"])
    await render(ctx)


# ------------------------------------------------------------ кнопки
@router.callback_query(F.data.startswith("s:"))
async def on_callback(call: CallbackQuery, bot: Bot, db: Database, settings: Settings,
                      state: FSMContext, sheets: Sheets) -> None:
    parts = call.data.split(":", 3)
    data = await state.get_data()
    if (len(parts) != 4 or not parts[1].isdigit() or call.message is None
            or int(parts[1]) != int(data.get("tok", -1))):
        await call.answer(STALE)
        return
    _, _, act, arg = parts
    ctx = _ctx(bot, db, settings, state, call)
    st = await state.get_state()

    if act in ("st", "rs", "rn"):
        if st != Survey.start.state:
            await call.answer(STALE)
            return
        await call.answer()
        user = call.from_user
        await db.upsert_client(user.id, user.username, user.full_name)
        if act == "rs":
            await _resume(ctx)
        else:
            await _begin(ctx, restart=act == "rn")
        return

    sv = await _survey(ctx)
    if not sv or st is None:
        await call.answer(STALE)
        return
    await call.answer()
    sid = sv["id"]
    q = QUESTIONS.get(sv["current"])

    if act == "b":
        await go_back(ctx, new=False)
    elif act == "p":
        await pause(ctx, new=False)
    elif act == "o" and st == Survey.question.state and q and arg.isdigit():
        await _on_option(ctx, sv, q, int(arg))
    elif act == "d" and st == Survey.question.state and q and q.type == MULTI:
        sel = data.get("sel", [])
        if not sel:
            await render(ctx)
            return
        prev = await db.get_answer(sid, q.id) or {}
        await save(ctx, sid, q, choices=[q.options[i] for i in sorted(sel)],
                   text=prev.get("text", "") if prev.get("choices") else "", source="button")
        await state.update_data(cmt_ask=False)
        await state.set_state(Survey.comment)
        await render(ctx)
    elif act == "n" and q and st == Survey.comment.state:
        await go_next(ctx, new=False)
    elif act == "n" and q and st == Survey.question.state:
        ans = await db.get_answer(sid, q.id)
        files = await db.count_attachments(sid, q.id)
        if has_value(ans) or (files and not q.required):
            await go_next(ctx, new=False)
        else:
            await render(ctx)
    elif act == "k" and q and not q.required and st in (Survey.question.state,
                                                         Survey.comment.state):
        await save(ctx, sid, q, skipped=True, source="button")
        await go_next(ctx, new=False)
    elif act == "c" and st == Survey.comment.state:
        await state.update_data(cmt_ask=True)
        await render(ctx)
    elif act == "v" and st == Survey.voice.state:
        voice = data.get("voice") or {}
        await state.set_state(data.get("vprev") or Survey.question.state)
        if q and voice.get("file_id"):
            await db.add_attachment(sid, q.id, "voice", voice["file_id"], voice.get("uid"))
        await apply_text(ctx, voice.get("text", ""), "voice", new=False)
    elif act == "r" and st == Survey.voice.state:
        await state.set_state(data.get("vprev") or Survey.question.state)
        await render(ctx, note="Отправьте голосовое сообщение ещё раз.")
    elif act == "e" and st == Survey.review.state and arg in flow(sv["bot_type"]):
        await go_to(ctx, sid, start_edit(_progress(sv), arg))
        await render(ctx)
    elif act == "x" and st == Survey.review.state:
        await _submit(ctx, sv, sheets)
    else:
        await render(ctx)


async def _on_option(ctx: Ctx, sv: dict, q: Question, idx: int) -> None:
    sid = sv["id"]
    if q.type == TEXT:
        if idx < len(q.quick):
            await save(ctx, sid, q, text=q.quick[idx], source="button")
            await go_next(ctx, new=False)
        return
    if idx >= len(q.options):
        return
    if q.type == MULTI:
        sel = list((await ctx.state.get_data()).get("sel", []))
        sel.remove(idx) if idx in sel else sel.append(idx)
        await ctx.state.update_data(sel=sorted(sel))
        await render(ctx)
        return
    prev = await ctx.db.get_answer(sid, q.id) or {}
    await save(ctx, sid, q, choices=[q.options[idx]],
               text=prev.get("text", "") if prev.get("choices") else "", source="button")
    await ctx.state.update_data(sel=[idx], cmt_ask=False)
    await ctx.state.set_state(Survey.comment)
    await render(ctx)


async def _submit(ctx: Ctx, sv: dict, sheets: Sheets) -> None:
    answers = await ctx.db.get_answers(sv["id"])
    for qid in (NAME_QID, PHONE_QID, BOT_TYPE_QID):
        if not has_value(answers.get(qid)):
            await go_to(ctx, sv["id"], start_edit(_progress(sv), qid))
            await render(ctx, note="Это обязательный вопрос.")
            return
    await ctx.db.set_status(sv["id"], "submitted")
    await ctx.db.set_fields(sv["id"], req_status="new")
    data = await ctx.state.get_data()
    try:
        await ctx.bot.edit_message_text(THANKS, chat_id=ctx.chat_id, message_id=data.get("msg"))
    except TelegramAPIError:
        await ctx.bot.send_message(ctx.chat_id, THANKS)
    await ctx.state.set_state(None)
    await ctx.state.set_data({"tok": int(data.get("tok", 0)) + 1})
    spawn(notify.notify_submitted(ctx.bot, ctx.db, ctx.settings, sheets, sv["id"]))


# --------------------------------------------------------- сообщения
ACTIVE = StateFilter(Survey.question, Survey.comment, Survey.voice)


async def _leave_voice(state: FSMContext) -> None:
    if await state.get_state() == Survey.voice.state:
        data = await state.get_data()
        await state.set_state(data.get("vprev") or Survey.question.state)


@router.message(ACTIVE, F.text)
async def on_text(message: Message, bot: Bot, db: Database, settings: Settings,
                  state: FSMContext) -> None:
    ctx = _ctx(bot, db, settings, state, message)
    await _leave_voice(state)
    if not await _survey(ctx):
        await message.answer(NO_SURVEY)
        return
    text = message.text.strip()
    if text == kb.BACK:
        await go_back(ctx, new=True)
    elif text == kb.PAUSE:
        await pause(ctx, new=True)
    elif text.startswith("/"):
        await render(ctx, new=True, note="Команда не распознана. Ответьте на вопрос.")
    elif text:
        await apply_text(ctx, text, "text", new=True)


@router.message(ACTIVE, F.contact)
async def on_contact(message: Message, bot: Bot, db: Database, settings: Settings,
                     state: FSMContext) -> None:
    ctx = _ctx(bot, db, settings, state, message)
    await _leave_voice(state)
    sv = await _survey(ctx)
    if not sv:
        await message.answer(NO_SURVEY)
        return
    q = QUESTIONS.get(sv["current"])
    if not q or q.type != CONTACT or await state.get_state() != Survey.question.state:
        await render(ctx, new=True, note="Контакт нужен только в вопросе о телефоне.")
        return
    raw = message.contact.phone_number
    await save(ctx, sv["id"], q, text=normalize_phone(raw) or raw, source="contact")
    await go_next(ctx, new=True, note="Телефон сохранён.")


@router.message(ACTIVE, F.voice)
async def on_voice(message: Message, bot: Bot, db: Database, settings: Settings,
                   state: FSMContext, transcriber: Transcriber) -> None:
    ctx = _ctx(bot, db, settings, state, message)
    await _leave_voice(state)
    sv = await _survey(ctx)
    if not sv or sv["current"] == REVIEW:
        await message.answer(NO_SURVEY)
        return
    q = QUESTIONS[sv["current"]]
    if q.type == CONTACT:
        await render(ctx, new=True, note="Отправьте номер текстом или нажмите "
                                         "«Поделиться контактом».")
        return
    text = None
    if transcriber.enabled:
        try:
            await bot.send_chat_action(ctx.chat_id, "typing")
            buf = await bot.download(message.voice.file_id)
            text = await transcriber.transcribe(buf.getvalue() if buf else b"")
        except Exception:
            log.exception("Не удалось скачать голосовое")
    if text:
        await state.update_data(
            voice={"text": text, "file_id": message.voice.file_id,
                   "uid": message.voice.file_unique_id},
            vprev=await state.get_state())
        await state.set_state(Survey.voice)
        await render(ctx, new=True)
        return
    if q.required:
        await render(ctx, new=True, note="Не удалось распознать голосовое. "
                                         "Напишите ответ текстом.")
        return
    await db.add_attachment(sv["id"], q.id, "voice", message.voice.file_id,
                            message.voice.file_unique_id)
    await apply_text(ctx, UNTRANSCRIBED, "voice", new=True)


def _file_of(message: Message) -> tuple[str, str, str | None, str | None] | None:
    if message.photo:
        p = message.photo[-1]
        return "photo", p.file_id, p.file_unique_id, None
    for kind in ("document", "video", "audio", "animation", "video_note"):
        obj = getattr(message, kind)
        if obj:
            return kind, obj.file_id, obj.file_unique_id, getattr(obj, "file_name", None)
    return None


@router.message(ACTIVE, F.photo | F.document | F.video | F.audio | F.animation | F.video_note)
async def on_file(message: Message, bot: Bot, db: Database, settings: Settings,
                  state: FSMContext) -> None:
    ctx = _ctx(bot, db, settings, state, message)
    await _leave_voice(state)
    sv = await _survey(ctx)
    if not sv or sv["current"] == REVIEW:
        await message.answer(NO_SURVEY)
        return
    q = QUESTIONS[sv["current"]]
    if q.type == CONTACT:
        await render(ctx, new=True, note="Здесь нужен номер телефона.")
        return
    kind, file_id, uid, name = _file_of(message)
    await db.add_attachment(sv["id"], q.id, kind, file_id, uid, name)
    group = message.media_group_id
    if group and (await state.get_data()).get("mg") == group:
        return  # альбом: экран уже обновлён первым файлом
    await state.update_data(mg=group)
    await render(ctx, new=True,
                 note="Файл сохранён. Можно отправить ещё или нажать «Далее».")


@router.message(ACTIVE)
async def on_other(message: Message, bot: Bot, db: Database, settings: Settings,
                   state: FSMContext) -> None:
    ctx = _ctx(bot, db, settings, state, message)
    if not await _survey(ctx):
        await message.answer(NO_SURVEY)
        return
    await render(ctx, new=True, note="Такой тип сообщения не поддерживается. Ответьте "
                                     "кнопкой, текстом, голосовым или файлом.")


@router.message(StateFilter(Survey.review))
async def on_review_message(message: Message, bot: Bot, db: Database, settings: Settings,
                            state: FSMContext) -> None:
    ctx = _ctx(bot, db, settings, state, message)
    if not await _survey(ctx):
        await message.answer(NO_SURVEY)
        return
    await render(ctx, new=True, note="Нажмите «Отправить» или выберите ответ, "
                                     "который нужно изменить.")


@router.message()
async def on_idle(message: Message) -> None:
    await message.answer(NO_SURVEY, reply_markup=ReplyKeyboardRemove())
