"""Telegram-бот → Claude Code на подписке (claude login), с ротацией сессий по контексту."""
from __future__ import annotations

import asyncio
import logging
import tempfile
from pathlib import Path

from app import envguard

# Самым первым делом: никаких API-ключей в окружении процесса.
envguard.strip_api_keys()

from telegram import Update  # noqa: E402
from telegram.constants import ChatAction, ParseMode  # noqa: E402
from telegram.error import BadRequest  # noqa: E402
from telegram.ext import (  # noqa: E402
    Application, CommandHandler, ContextTypes, MessageHandler, filters,
)

from app import voice  # noqa: E402
from app.claude_runner import ClaudeRunner  # noqa: E402
from app.config import Config  # noqa: E402
from app.engine import Engine  # noqa: E402
from app.store import Store  # noqa: E402
from app.tgformat import chunks, plain, premiumize, strip_tags  # noqa: E402

logging.basicConfig(format="%(asctime)s %(levelname)s %(name)s: %(message)s", level=logging.INFO)
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("bot")

PHOTO_EXT = {".jpg", ".jpeg", ".png", ".webp"}


class TelegramIO:
    def __init__(self, app: Application):
        self.bot = app.bot

    async def send(self, chat_id: int, text: str) -> None:
        for part in chunks(text):
            try:
                await self.bot.send_message(chat_id, premiumize(part), parse_mode=ParseMode.HTML,
                                            disable_web_page_preview=True)
            except BadRequest:
                try:  # премиум-эмодзи не принят — то же HTML без них
                    await self.bot.send_message(chat_id, part, parse_mode=ParseMode.HTML,
                                                disable_web_page_preview=True)
                except BadRequest:  # кривой HTML — простой текст
                    await self.bot.send_message(chat_id, strip_tags(part))

    async def send_file(self, chat_id: int, path: Path) -> None:
        with path.open("rb") as f:
            if path.suffix.lower() in PHOTO_EXT and path.stat().st_size < 10_000_000:
                await self.bot.send_photo(chat_id, f, caption=path.name)
            else:
                await self.bot.send_document(chat_id, f, filename=path.name)


cfg = Config.from_env()
engine: Engine | None = None


def allowed(update: Update) -> bool:
    u = update.effective_user
    return bool(u and u.id in cfg.owner_ids)


async def typing_while(chat_id: int, ctx: ContextTypes.DEFAULT_TYPE, coro):
    async def ping():
        while True:
            await ctx.bot.send_chat_action(chat_id, ChatAction.TYPING)
            await asyncio.sleep(4.5)

    t = asyncio.create_task(ping())
    try:
        return await coro
    finally:
        t.cancel()


async def on_text(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return
    chat = update.effective_chat.id
    await typing_while(chat, ctx, engine.handle(chat, update.message.text))


async def on_voice(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
    if not allowed(update):
        return
    chat = update.effective_chat.id
    media = update.message.voice or update.message.audio or update.message.video_note
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "voice.ogg"
        await (await media.get_file()).download_to_drive(p)
        try:
            text = await voice.transcribe(cfg, p)
        except Exception as exc:  # noqa: BLE001
            log.exception("whisper")
            await engine.io.send(chat, f"⚠️ Не смог расшифровать голосовое: {plain(str(exc))[:200]}")
            return
    if not text:
        await engine.io.send(chat, "⚠️ В голосовом не расслышал слов.")
        return
    await engine.io.send(chat, f"🎤 <i>{plain(text)}</i>")
    await typing_while(chat, ctx, engine.handle(chat, f"(голосовое) {text}"))


def cmd(fn):
    async def wrapper(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
        if allowed(update):
            await fn(update.effective_chat.id, ctx)
    return wrapper


@cmd
async def c_start(chat, ctx):
    await engine.io.send(chat, "Бот на подписке Claude. Пишите текстом или голосом.\n"
                               "/context — размер контекста\n/rotate — новая сессия с переносом памяти\n"
                               "/memory — долговременная память\n/sessions — архив сессий\n"
                               "/retry — повторить сообщения после лимита")


@cmd
async def c_context(chat, ctx):
    await engine.io.send(chat, engine.context_text(chat))


@cmd
async def c_rotate(chat, ctx):
    await typing_while(chat, ctx, engine.rotate_now(chat))


@cmd
async def c_memory(chat, ctx):
    await engine.io.send(chat, f"<pre>{plain(engine.memory_text())}</pre>")


@cmd
async def c_sessions(chat, ctx):
    await engine.io.send(chat, plain(engine.sessions_text(chat)))


@cmd
async def c_retry(chat, ctx):
    if not engine.store.queued(chat):
        await engine.io.send(chat, "Очередь пуста.")
        return
    n = await typing_while(chat, ctx, engine.retry(chat))
    await engine.io.send(chat, f"✅ Обработано из очереди: {n}")


async def post_init(app: Application) -> None:
    global engine
    runner = ClaudeRunner(cfg.work_dir, cfg.model, cfg.permission_mode)
    engine = Engine(cfg, runner, Store(cfg.db_path), TelegramIO(app))
    ok, info = await envguard.check_subscription_login()
    log.info("Проверка подписки: ok=%s (%s)", ok, info)
    if not ok:
        for owner in cfg.owner_ids:
            await engine.io.send(owner, "⚠️ Нужно выполнить <code>claude login</code> на сервере "
                                        f"(вход через подписку Claude).\n<i>{plain(info)}</i>")
    # сообщения, ждавшие сброса лимита до перезапуска
    for chat in {c for _, c, _ in engine.store.queued()}:
        engine._schedule_retry(chat, engine.store.get(chat).limit_until)


def main() -> None:
    if not cfg.bot_token or not cfg.owner_ids:
        raise SystemExit("Заполните TELEGRAM_BOT_TOKEN и OWNER_ID в .env")
    app = (Application.builder().token(cfg.bot_token).post_init(post_init)
           .concurrent_updates(True).build())
    for name, fn in [("start", c_start), ("help", c_start), ("context", c_context), ("rotate", c_rotate),
                     ("memory", c_memory), ("sessions", c_sessions), ("retry", c_retry)]:
        app.add_handler(CommandHandler(name, fn))
    app.add_handler(MessageHandler(filters.VOICE | filters.AUDIO | filters.VIDEO_NOTE, on_voice))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, on_text))
    app.run_polling(allowed_updates=Update.ALL_TYPES)


if __name__ == "__main__":
    main()
