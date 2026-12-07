"""Разбор сообщений, скачивание медиа, отправка уведомлений владельцу."""
import asyncio
import logging
import re
import shutil
from datetime import datetime
from html import escape
from pathlib import Path
from zoneinfo import ZoneInfo

from aiogram import Bot
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.types import Chat, FSInputFile, Message, ReplyParameters

from .config import settings
from .emoji import e, strip

log = logging.getLogger(__name__)
TZ = ZoneInfo(settings.tz)

MEDIA_LABELS = {
    "photo": ("📷", "Фото"),
    "video": ("🎬", "Видео"),
    "voice": ("🎤", "Голосовое"),
    "video_note": ("⏺", "Кружок"),
    "sticker": ("🧩", "Стикер"),
    "document": ("📄", "Документ"),
    "audio": ("🎵", "Аудио"),
    "animation": ("🎞", "GIF"),
}
NO_CAPTION = {"video_note", "sticker"}  # Telegram не даёт подпись этим типам
CAPTION_LIMIT = 1024


# ---------- разбор ----------
def _media(m: Message):
    """(тип, file_id, file_unique_id, размер, расширение) или None."""
    if m.photo:
        p = m.photo[-1]
        return "photo", p.file_id, p.file_unique_id, p.file_size, ".jpg"
    if m.animation:  # раньше document: у GIF заполнены оба поля
        a = m.animation
        return "animation", a.file_id, a.file_unique_id, a.file_size, ".mp4"
    if m.video:
        return "video", m.video.file_id, m.video.file_unique_id, m.video.file_size, ".mp4"
    if m.voice:
        return "voice", m.voice.file_id, m.voice.file_unique_id, m.voice.file_size, ".ogg"
    if m.video_note:
        v = m.video_note
        return "video_note", v.file_id, v.file_unique_id, v.file_size, ".mp4"
    if m.sticker:
        s = m.sticker
        ext = ".webm" if s.is_video else ".tgs" if s.is_animated else ".webp"
        return "sticker", s.file_id, s.file_unique_id, s.file_size, ext
    if m.audio:
        a = m.audio
        return "audio", a.file_id, a.file_unique_id, a.file_size, Path(a.file_name or "a.mp3").suffix or ".mp3"
    if m.document:
        d = m.document
        return "document", d.file_id, d.file_unique_id, d.file_size, Path(d.file_name or "file").suffix
    return None


def _extra_text(m: Message) -> str | None:
    if m.location:
        return f"[геопозиция {m.location.latitude:.5f}, {m.location.longitude:.5f}]"
    if m.contact:
        return f"[контакт {m.contact.first_name} {m.contact.phone_number}]"
    if m.poll:
        return f"[опрос] {m.poll.question}"
    if m.dice:
        return f"[{m.dice.emoji} {m.dice.value}]"
    return None


def chat_title(chat: Chat) -> str:
    name = chat.full_name or str(chat.id)
    return f"{name} @{chat.username}" if chat.username else name


def extract(m: Message) -> tuple[dict, int | None, str]:
    """Запись для БД + размер файла + расширение (для скачивания)."""
    u = m.from_user
    media = _media(m)
    rec = {
        "chat_id": m.chat.id,
        "message_id": m.message_id,
        "connection_id": m.business_connection_id,
        "sender_id": u.id if u else None,
        "sender_name": u.full_name if u else m.chat.full_name,
        "sender_username": u.username if u else None,
        "chat_title": chat_title(m.chat),
        "date": int(m.date.timestamp()),
        "text": m.text or m.caption or _extra_text(m),
        "media_type": media[0] if media else None,
        "file_id": media[1] if media else None,
        "file_unique_id": media[2] if media else None,
        "file_path": None,
    }
    return rec, (media[3] if media else None), (media[4] if media else "")


async def download(bot: Bot, rec: dict, size: int | None, ext: str, folder: Path | None = None,
                   min_free: int = 0) -> str | None:
    """Скачать медиа до лимита на диск. Ошибка — не страшно, останется file_id."""
    if not rec["file_id"] or (size or 0) > settings.max_download_bytes:
        return None
    folder = folder or settings.media_dir
    folder.mkdir(parents=True, exist_ok=True)
    if min_free and shutil.disk_usage(folder).free < min_free:
        return None
    safe_ext = re.sub(r"[^A-Za-z0-9.]", "", ext)[:10]
    path = folder / f"{rec['chat_id']}_{rec['message_id']}_{rec['file_unique_id']}{safe_ext}"
    try:
        await bot.download(rec["file_id"], destination=path)
        return str(path)
    except Exception as exc:  # noqa: BLE001
        log.warning("download failed chat=%s msg=%s: %s", rec["chat_id"], rec["message_id"], type(exc).__name__)
        path.unlink(missing_ok=True)
        return None


# ---------- форматирование ----------
def fmt_time(ts: int | float) -> str:
    return datetime.fromtimestamp(ts, TZ).strftime("%d.%m %H:%M")


def who(name: str | None, username: str | None) -> str:
    s = f"<b>{escape(name or 'Без имени')}</b>"
    return f"{s} @{username}" if username else s


def media_label(media_type: str | None) -> str:
    if not media_type:
        return ""
    ch, title = MEDIA_LABELS.get(media_type, ("📎", media_type))
    return f"{e(ch)} [{title}]"


def quote(html: str) -> str:
    """Текст сообщения в цитате; длинный — сворачиваемой."""
    tag = "blockquote expandable" if len(html) > 300 else "blockquote"
    return f"<{tag}>{html}</blockquote>"


def times(written_ts: int | float, action_ts: int | float, verb: str) -> str:
    """🕔 06.12 · написано 01:19 · удалено 01:24 (дата одна, если день тот же)."""
    w = datetime.fromtimestamp(written_ts, TZ)
    a = datetime.fromtimestamp(action_ts, TZ)
    if w.date() == a.date():
        return f"{e('🕔')} {a:%d.%m} · написано {w:%H:%M} · {verb} {a:%H:%M}"
    return f"{e('🕔')} написано {w:%d.%m %H:%M} · {verb} {a:%d.%m %H:%M}"


def body(rec: dict | None, limit: int = 1500) -> str:
    """Текст сообщения для уведомления: [медиа] + текст, экранировано, обрезано."""
    if not rec:
        return "<i>копии нет</i>"
    text = rec.get("text") or ""
    if len(text) > limit:
        text = text[:limit] + "…"
    parts = [p for p in (media_label(rec.get("media_type")), escape(text)) if p]
    return " ".join(parts) or "<i>пусто</i>"


# ---------- отправка владельцу ----------
async def _call(fn, **kw):
    """Вызов Bot API с ожиданием при флуде и запасным вариантом без премиум-эмодзи."""
    for attempt in range(5):
        try:
            return await fn(**kw)
        except TelegramRetryAfter as exc:
            await asyncio.sleep(exc.retry_after + 1)
        except TelegramBadRequest:
            key = "text" if "text" in kw else "caption"
            if attempt == 0 and kw.get(key) and "<tg-emoji" in kw[key]:
                kw[key] = strip(kw[key])
                continue
            raise
    raise RuntimeError("flood limit")


async def send_text(bot: Bot, html: str, reply_to: int | None = None, reply_markup=None,
                    chat_id: int | None = None) -> Message | None:
    try:
        return await _call(
            bot.send_message,
            chat_id=chat_id or settings.owner_id,
            text=html,
            reply_parameters=ReplyParameters(message_id=reply_to) if reply_to else None,
            reply_markup=reply_markup,
        )
    except (TelegramBadRequest, TelegramForbiddenError) as exc:
        log.error("cannot message %s: %s (нужно написать боту /start)",
                  "client" if chat_id and chat_id != settings.owner_id else "owner", type(exc).__name__)
        return None


async def send_with_media(bot: Bot, rec: dict, caption: str, chat_id: int | None = None) -> None:
    """Отправить медиа тем же типом с подписью; если нельзя подписать — текст + медиа ответом."""
    mt = rec["media_type"]
    sources = []
    if rec.get("file_id"):
        sources.append(rec["file_id"])
    if rec.get("file_path") and Path(rec["file_path"]).exists():
        sources.append(FSInputFile(rec["file_path"]))

    head_id = None
    cap = caption
    if mt in NO_CAPTION or len(strip(caption)) > CAPTION_LIMIT:
        head = await send_text(bot, caption, chat_id=chat_id)
        head_id = head.message_id if head else None
        cap = None

    method = getattr(bot, f"send_{mt}")
    for src in sources:
        kw = {"chat_id": chat_id or settings.owner_id, mt: src}
        if cap:
            kw["caption"] = cap
        if head_id:
            kw["reply_parameters"] = ReplyParameters(message_id=head_id)
        try:
            await _call(method, **kw)
            return
        except (TelegramBadRequest, TelegramForbiddenError) as exc:
            log.warning("resend %s failed: %s", mt, type(exc).__name__)

    note = "\n<i>(медиа не удалось восстановить)</i>"
    if head_id:
        await send_text(bot, note.strip(), reply_to=head_id, chat_id=chat_id)
    else:
        await send_text(bot, caption + note, chat_id=chat_id)
