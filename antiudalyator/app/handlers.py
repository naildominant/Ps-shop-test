"""Обработчики: Business-обновления и команды владельца."""
import logging
import time
from html import escape
from pathlib import Path

from aiogram import Bot, F, Router
from aiogram.filters import Command, CommandStart
from aiogram.types import (BusinessConnection, BusinessMessagesDeleted, KeyboardButton, Message,
                           ReplyKeyboardMarkup)

from .config import settings
from .db import db
from .emoji import e
from .media import (body, chat_title, download, extract, fmt_time, quote, send_text,
                    send_with_media, times)

log = logging.getLogger(__name__)
business = Router(name="business")
owner = Router(name="owner")
owner.message.filter(F.from_user.id == settings.owner_id)  # остальным бот не отвечает вообще

B_STATUS, B_STATS, B_PAUSE, B_RESUME = "ℹ️ Статус", "📊 Статистика", "⏸ Пауза", "▶️ Включить"
MENU = ReplyKeyboardMarkup(
    keyboard=[[KeyboardButton(text=B_STATUS), KeyboardButton(text=B_STATS)],
              [KeyboardButton(text=B_PAUSE), KeyboardButton(text=B_RESUME)]],
    resize_keyboard=True, is_persistent=True)

_h = settings.retention_hours
PERIOD = f"{_h // 24} дн." if _h % 24 == 0 else f"{_h} ч"
NO_COPY = f"Копии нет: старше {PERIOD} или пришло до подключения бота"


def partner(title: str | None) -> str:
    """👥 <b>Имя</b> @username — с кем переписка."""
    name, _, user = (title or "").partition(" @")
    return f"{e('👥')} <b>{_esc(name or 'Без имени')}</b>" + (f" @{user}" if user else "")


def is_mine(rec: dict | None) -> bool:
    """Написал сам владелец: о таких удалениях и правках не уведомляем."""
    return bool(rec) and rec.get("sender_id") == settings.owner_id


async def is_paused() -> bool:
    return await db.get_setting("paused", "0") == "1"


async def owner_connection(bot: Bot, cid: str | None) -> bool:
    """Обновление из подключения владельца? Чужие подключения игнорируем и ничего не храним."""
    if not cid:
        return False
    conn = await db.get_connection(cid)
    if conn is None:
        try:
            bc = await bot.get_business_connection(business_connection_id=cid)
        except Exception:  # noqa: BLE001
            return False
        await db.save_connection(bc.id, bc.user.id, bc.user_chat_id, bc.is_enabled, int(bc.date.timestamp()))
        conn = {"user_id": bc.user.id}
    return conn["user_id"] == settings.owner_id


# ---------- Business ----------
@business.business_connection()
async def on_connection(bc: BusinessConnection, bot: Bot) -> None:
    await db.save_connection(bc.id, bc.user.id, bc.user_chat_id, bc.is_enabled, int(bc.date.timestamp()))
    if bc.user.id != settings.owner_id:
        log.warning("ignored business connection from foreign user id=%s", bc.user.id)
        return
    log.info("business connection %s enabled=%s", bc.id, bc.is_enabled)
    await send_text(bot, f"{e('✅')} Бот подключён" if bc.is_enabled else f"{e('❌')} Бот отключён")


@business.business_message()
async def on_message(m: Message, bot: Bot) -> None:
    if not await owner_connection(bot, m.business_connection_id):
        return
    rec, size, ext = extract(m)
    rec["file_path"] = await download(bot, rec, size, ext)
    await db.save_message(rec)


@business.edited_business_message()
async def on_edit(m: Message, bot: Bot) -> None:
    if not await owner_connection(bot, m.business_connection_id):
        return
    old = await db.get_message(m.chat.id, m.message_id)
    new, size, ext = extract(m)

    if old and old["text"] == new["text"] and old["file_unique_id"] == new["file_unique_id"]:
        return  # ничего не поменялось (например, подгрузилось превью ссылки)

    media_changed = bool(old and old["file_unique_id"] != new["file_unique_id"])
    if old and not media_changed:
        new["file_path"] = old["file_path"]
    else:
        new["file_path"] = await download(bot, new, size, ext)

    mine = is_mine(new)
    if not mine:
        await db.add_event("edit")
    if not mine and not await is_paused():
        ed = m.edit_date
        ts = ed.timestamp() if hasattr(ed, "timestamp") else (ed or time.time())
        text = (
            f"{e('✏️')} <b>Собеседник изменил сообщение</b>\n"
            f"{partner(new['chat_title'])}\n"
            f"{times(new['date'], ts, 'изменено')}\n\n"
            f"<b>Было:</b>\n{quote(body(old))}\n"
            f"<b>Стало:</b>\n{quote(body(new))}"
        )
        await send_text(bot, text)
        if media_changed and old["media_type"]:
            await send_with_media(bot, old, "↑ Старое медиа")

    if old and media_changed and old["file_path"]:
        Path(old["file_path"]).unlink(missing_ok=True)
    await db.save_message(new)


@business.deleted_business_messages()
async def on_delete(ev: BusinessMessagesDeleted, bot: Bot) -> None:
    if not await owner_connection(bot, ev.business_connection_id):
        return
    paused = await is_paused()
    no_copy = 0
    for mid in ev.message_ids:
        rec = await db.get_message(ev.chat.id, mid)
        if is_mine(rec):
            continue
        await db.add_event("delete")
        if paused:
            continue
        if not rec:
            no_copy += 1  # одно общее уведомление после цикла, чтобы не засыпать владельца
            continue
        caption = (
            f"{e('🗑')} <b>Собеседник удалил сообщение</b>\n"
            f"{partner(rec['chat_title'])}\n"
            f"{times(rec['date'], time.time(), 'удалено')}\n\n"
            f"{quote(body(rec, limit=3000 if not rec['media_type'] else 800))}"
        )
        if rec["media_type"]:
            await send_with_media(bot, rec, caption)
        else:
            await send_text(bot, caption)
    if no_copy:
        await send_text(bot, f"{e('🗑')} <b>Удалено сообщений: {no_copy}</b>\n{partner(chat_title(ev.chat))}\n\n"
                             f"{e('⚠️')} {NO_COPY}")


def _esc(s: str | None) -> str:
    return escape(s or "")


# ---------- команды владельца ----------
@owner.message(F.text == B_STATUS)
@owner.message(CommandStart())
async def cmd_start(m: Message) -> None:
    conn = await db.last_connection(settings.owner_id)
    if conn and conn["enabled"]:
        status = f"{e('✅')} Подключён к вашему аккаунту с {fmt_time(conn['date'])}"
    elif conn:
        status = f"{e('❌')} Отключён. Включите: Настройки → Telegram для бизнеса → Чат-боты"
    else:
        status = (f"{e('❌')} Ещё не подключён.\nНастройки → Telegram для бизнеса → Чат-боты → "
                  f"выберите этого бота")
    notif = f"{e('⏸')} на паузе (кнопка «▶️ Включить»)" if await is_paused() else f"{e('▶️')} включены (кнопка «⏸ Пауза»)"
    await send_text(m.bot, 
        f"{e('💬')} <b>Антиудалятор</b>\n\n{status}\nУведомления: {notif}\n\n"
        f"Кнопки внизу: статус, статистика, пауза и включение уведомлений.",
        reply_markup=MENU,
    )


@owner.message(F.text == B_STATS)
@owner.message(Command("stats"))
async def cmd_stats(m: Message) -> None:
    since = int(time.time()) - settings.retention_hours * 3600
    size = sum(p.stat().st_size for p in settings.media_dir.glob("*") if p.is_file()) if settings.media_dir.exists() else 0
    await send_text(m.bot, 
        f"{e('📊')} <b>Статистика за {PERIOD}</b>\n"
        f"Сообщений в базе: {await db.count_messages()}\n"
        f"Поймано удалений: {await db.count_events('delete', since)}\n"
        f"Поймано изменений: {await db.count_events('edit', since)}\n"
        f"Папка media: {size / 1024 / 1024:.1f} МБ",
        reply_markup=MENU
    )


@owner.message(F.text == B_PAUSE)
@owner.message(Command("pause"))
async def cmd_pause(m: Message) -> None:
    await db.set_setting("paused", "1")
    await send_text(m.bot, f"{e('⏸')} Уведомления выключены. Сообщения продолжают сохраняться.", reply_markup=MENU)


@owner.message(F.text == B_RESUME)
@owner.message(Command("resume"))
async def cmd_resume(m: Message) -> None:
    await db.set_setting("paused", "0")
    await send_text(m.bot, f"{e('▶️')} Уведомления включены", reply_markup=MENU)
