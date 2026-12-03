"""Уведомления админам: начал, бросил, готовое ТЗ (текст, Word, файлы)."""
from __future__ import annotations

import contextlib
import logging
from html import escape

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramBadRequest
from aiogram.types import BufferedInputFile, InlineKeyboardMarkup

import keyboards as kb
from config import Settings
from db import Database
from docx_export import build_docx, docx_filename
from questions import NAME_QID, PHONE_QID
from report import plain, sheet_row, split_message, tg_line, tz_html, user_link
from sheets import Sheets
from survey import QUESTIONS, REVIEW, branch_title, position

log = logging.getLogger(__name__)


def _strip_url_buttons(markup: InlineKeyboardMarkup | None) -> InlineKeyboardMarkup | None:
    if not markup:
        return None
    rows = [[b for b in row if not b.url] for row in markup.inline_keyboard]
    rows = [r for r in rows if r]
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


async def safe_send(bot: Bot, chat_id: int, text: str,
                    markup: InlineKeyboardMarkup | None = None) -> int | None:
    """Отправка с запасным вариантом: если Telegram не принял ссылку на клиента
    (настройки приватности), отправляем без неё."""
    try:
        msg = await bot.send_message(chat_id, text, reply_markup=markup,
                                     disable_web_page_preview=True)
        return msg.message_id
    except TelegramBadRequest as e:
        if markup and ("BUTTON" in str(e).upper() or "URL" in str(e).upper()):
            try:
                msg = await bot.send_message(chat_id, text, reply_markup=_strip_url_buttons(markup),
                                             disable_web_page_preview=True)
                return msg.message_id
            except TelegramAPIError:
                log.exception("Не удалось отправить сообщение %s", chat_id)
                return None
        log.exception("Не удалось отправить сообщение %s", chat_id)
    except TelegramAPIError:
        log.exception("Не удалось отправить сообщение %s", chat_id)
    return None


async def safe_edit_markup(bot: Bot, chat_id: int, message_id: int,
                           markup: InlineKeyboardMarkup | None) -> None:
    try:
        await bot.edit_message_reply_markup(chat_id=chat_id, message_id=message_id,
                                            reply_markup=markup)
    except TelegramBadRequest as e:
        if markup and ("BUTTON" in str(e).upper() or "URL" in str(e).upper()):
            with contextlib.suppress(TelegramAPIError):
                await bot.edit_message_reply_markup(chat_id=chat_id, message_id=message_id,
                                                    reply_markup=_strip_url_buttons(markup))
    except TelegramAPIError:
        pass


# ------------------------------------------------------------ начал
def _started_text(name: str, client: dict, bot_type: str | None) -> str:
    return ("<b>Клиент начал заполнять анкету</b>\n"
            f"Имя: {escape(name or '—')}\n"
            f"Telegram: {escape(tg_line(client))}\n"
            f"Тип бота: {escape(branch_title(bot_type))}")


async def notify_started(bot: Bot, db: Database, settings: Settings, sid: int) -> None:
    sv = await db.get_survey(sid)
    if not sv or sv["started_msgs"]:
        return
    client = await db.get_client(sv["user_id"])
    text = _started_text(sv.get("name") or "", client, sv.get("bot_type"))
    markup = kb.write_kb(user_link(client["user_id"], client.get("username")))
    sent = []
    for admin_id in settings.admin_ids:
        mid = await safe_send(bot, admin_id, text, markup)
        if mid:
            sent.append([admin_id, mid])
    await db.set_fields(sid, started_msgs=sent)


async def update_started(bot: Bot, db: Database, sid: int) -> None:
    sv = await db.get_survey(sid)
    if not sv or not sv["started_msgs"]:
        return
    client = await db.get_client(sv["user_id"])
    text = _started_text(sv.get("name") or "", client, sv.get("bot_type"))
    markup = kb.write_kb(user_link(client["user_id"], client.get("username")))
    for chat_id, mid in sv["started_msgs"]:
        try:
            await bot.edit_message_text(text, chat_id=chat_id, message_id=mid,
                                        reply_markup=markup)
        except TelegramBadRequest as e:
            if "not modified" not in str(e):
                with contextlib.suppress(TelegramAPIError):
                    await bot.edit_message_text(text, chat_id=chat_id, message_id=mid)
        except TelegramAPIError:
            log.warning("Не удалось обновить уведомление %s/%s", chat_id, mid)


# ------------------------------------------------------------ бросил
def where_stopped(sv: dict) -> str:
    if sv["current"] == REVIEW:
        return "экран проверки, все вопросы пройдены"
    q = QUESTIONS.get(sv["current"])
    num, total = position(sv["current"], sv.get("bot_type"))
    return f"вопрос {num} из {total}" + (f" ({q.short})" if q else "")


async def notify_abandoned(bot: Bot, db: Database, settings: Settings, sv: dict) -> None:
    client = await db.get_client(sv["user_id"])
    answers = await db.get_answers(sv["id"])
    paused = " (нажал «Продолжить позже»)" if sv["status"] == "paused" else ""
    text = ("<b>Клиент бросил анкету</b>\n"
            f"Имя: {escape(plain(answers.get(NAME_QID)) or '—')}\n"
            f"Телефон: {escape(plain(answers.get(PHONE_QID)) or '—')}\n"
            f"Telegram: {escape(tg_line(client))}\n"
            f"Тип бота: {escape(branch_title(sv.get('bot_type')))}\n"
            f"Остановился: {escape(where_stopped(sv))}{paused}")
    markup = kb.write_kb(user_link(client["user_id"], client.get("username")))
    for admin_id in settings.admin_ids:
        await safe_send(bot, admin_id, text, markup)
    await db.set_fields(sv["id"], abandon_notified=1)


# --------------------------------------------------------- готовое ТЗ
async def send_tz_text(bot: Bot, chat_id: int, full: dict, settings: Settings,
                       markup: InlineKeyboardMarkup | None, header: str | None = None) -> None:
    parts = split_message(tz_html(full, settings.timezone, header))
    for i, part in enumerate(parts):
        last = i == len(parts) - 1
        await safe_send(bot, chat_id, part, markup if last else None)


async def send_docx(bot: Bot, chat_id: int, full: dict, settings: Settings) -> None:
    try:
        data = build_docx(full, settings.timezone)
        await bot.send_document(chat_id, BufferedInputFile(data, filename=docx_filename(full)),
                                caption=f"ТЗ №{full['survey']['id']} в Word")
    except Exception:
        log.exception("Не удалось отправить Word по заявке %s", full["survey"]["id"])


async def send_files(bot: Bot, chat_id: int, full: dict) -> None:
    branch = full["survey"].get("bot_type")
    senders = {
        "photo": bot.send_photo, "document": bot.send_document, "video": bot.send_video,
        "voice": bot.send_voice, "audio": bot.send_audio, "animation": bot.send_animation,
    }
    for a in full["attachments"]:
        q = QUESTIONS.get(a["qid"])
        num, _ = position(a["qid"], branch)
        caption = f"Заявка №{full['survey']['id']}, вопрос {num}" + (f". {q.short}" if q else "")
        try:
            if a["kind"] == "video_note":
                await bot.send_message(chat_id, caption)
                await bot.send_video_note(chat_id, a["file_id"])
            else:
                await senders.get(a["kind"], bot.send_document)(chat_id, a["file_id"],
                                                                caption=caption)
        except TelegramAPIError:
            log.exception("Не удалось переслать файл %s", a["id"])


def tz_markup(full: dict, back: str | None = None) -> InlineKeyboardMarkup:
    sv, client = full["survey"], full["client"]
    return kb.status_kb(sv["id"], sv.get("req_status") or "new",
                        user_link(client["user_id"], client.get("username")), back=back)


async def notify_submitted(bot: Bot, db: Database, settings: Settings, sheets: Sheets,
                           sid: int) -> None:
    full = await db.get_full(sid)
    if not full:
        return
    for admin_id in settings.admin_ids:
        try:
            await send_tz_text(bot, admin_id, full, settings, tz_markup(full),
                               header=f"Новое ТЗ №{sid}")
            await send_docx(bot, admin_id, full, settings)
            await send_files(bot, admin_id, full)
        except Exception:
            log.exception("Ошибка отправки ТЗ %s админу %s", sid, admin_id)
    await sheets.upsert(sheet_row(full, settings.timezone))
