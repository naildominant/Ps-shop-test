"""Telegram-бот → Claude Code на подписке (claude login), с ротацией сессий по контексту."""
from __future__ import annotations

import asyncio
import logging
import tempfile
from pathlib import Path

from app import envguard

# Самым первым делом: никаких API-ключей в окружении процесса.
envguard.strip_api_keys()

from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update  # noqa: E402
from telegram.constants import ChatAction, ParseMode  # noqa: E402
from telegram.error import BadRequest  # noqa: E402
from telegram.ext import (  # noqa: E402
    Application, CallbackQueryHandler, CommandHandler, ContextTypes, MessageHandler, filters,
)

from app import voice  # noqa: E402
from app.claude_runner import ClaudeRunner  # noqa: E402
from app.config import Config  # noqa: E402
from app.engine import Engine  # noqa: E402
from app.guests import GuestList, guest_config, guest_runner  # noqa: E402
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
guests = GuestList(cfg.work_dir)
engines: dict[int, Engine] = {}
tg_io: TelegramIO | None = None
asked: set[int] = set()  # кто уже просил доступ (чтобы не спамить владельца)


def is_owner(uid: int) -> bool:
    return uid in cfg.owner_ids


def engine_for(uid: int) -> Engine | None:
    """Владелец — основная папка; гость — своя папка и урезанные права; чужой — None."""
    if uid in engines:
        return engines[uid]
    if is_owner(uid):
        runner = ClaudeRunner(cfg.work_dir, cfg.model, cfg.permission_mode)
        eng = Engine(cfg, runner, Store(cfg.db_path), tg_io)
    elif uid in guests.load():
        gcfg = guest_config(cfg, uid)
        eng = Engine(gcfg, guest_runner(cfg, gcfg), Store(gcfg.db_path), tg_io)
    else:
        return None
    engines[uid] = eng
    return eng


def user_name(u) -> str:
    return (u.full_name or "") + (f" @{u.username}" if u.username else "")


async def ask_access(update: Update) -> None:
    u = update.effective_user
    if u.id in asked:
        return
    asked.add(u.id)
    await update.effective_message.reply_text("Запрос на доступ отправлен владельцу бота. Ответ придёт сюда.")
    kb = InlineKeyboardMarkup([[InlineKeyboardButton("Разрешить", callback_data=f"allow:{u.id}"),
                                InlineKeyboardButton("Отклонить", callback_data=f"deny:{u.id}")]])
    for owner in cfg.owner_ids:
        await tg_io.bot.send_message(
            owner, f"👉 {plain(user_name(u))} (id {u.id}) просит доступ к боту.\n"
                   "Он получит свою отдельную память и папку, без доступа к вашим файлам и к командам сервера. "
                   "Лимиты — с вашей подписки.",
            reply_markup=kb, parse_mode=ParseMode.HTML)


async def on_access_button(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
    q = update.callback_query
    if not is_owner(q.from_user.id):
        await q.answer()
        return
    action, uid = q.data.split(":")
    uid = int(uid)
    if action == "removeall":
        gone = guests.load()
        for g in list(gone):
            guests.remove(g)
            engines.pop(g, None)
            asked.discard(g)
            await tg_io.send(g, "Владелец отключил доступ к боту.")
        await q.edit_message_text(f"⛔ Доступ отключён у всех гостей: {len(gone)}")
        await q.answer()
        return
    if action == "allow":
        try:
            chat = await ctx.bot.get_chat(uid)
            name = (chat.full_name or "") + (f" @{chat.username}" if chat.username else "")
        except Exception:  # noqa: BLE001
            name = str(uid)
        guests.add(uid, name.strip() or str(uid))
        await q.edit_message_text(f"✅ Доступ открыт: {name or uid}")
        await tg_io.send(uid, "✅ Владелец открыл вам доступ. Пишите текстом или голосом.")
    else:
        guests.remove(uid)
        engines.pop(uid, None)
        await q.edit_message_text(f"❌ Отклонено/убрано: {uid}")
        await tg_io.send(uid, "Владелец не открыл доступ." if action == "deny"
                         else "Владелец отключил доступ к боту.")
    asked.discard(uid)
    await q.answer()


async def gate(update: Update) -> Engine | None:
    u = update.effective_user
    if not u:
        return None
    eng = engine_for(u.id)
    if eng is None and update.effective_chat and update.effective_chat.type == "private":
        await ask_access(update)
    return eng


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
    eng = await gate(update)
    if eng:
        chat = update.effective_chat.id
        await typing_while(chat, ctx, eng.handle(chat, update.message.text))


async def on_file(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
    """Фото и файлы: сохраняем в WORK_DIR/inbox/ и говорим Claude, где лежит файл."""
    eng = await gate(update)
    if not eng:
        return
    m = update.message
    chat = update.effective_chat.id
    if m.photo:
        tg_file, name = m.photo[-1], f"photo_{m.message_id}.jpg"
    else:
        tg_file = m.document
        name = f"{m.message_id}_{Path(tg_file.file_name or 'file').name}"
    if (tg_file.file_size or 0) > 20_000_000:
        await tg_io.send(chat, "⚠️ Файл больше 20 МБ: Telegram не даёт ботам скачивать такие.")
        return
    inbox = eng.work / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    dest = inbox / name
    await (await tg_file.get_file()).download_to_drive(dest)
    text = f"(пользователь прислал файл: inbox/{name} — открой его инструментом Read)"
    if m.caption:
        text += f"\n{m.caption}"
    await typing_while(chat, ctx, eng.handle(chat, text))


async def on_other(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
    if await gate(update):
        await tg_io.send(update.effective_chat.id, "Такой тип сообщения я пока не понимаю: пришлите текст, голос, фото или файл.")


async def on_voice(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
    eng = await gate(update)
    if not eng:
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
            await tg_io.send(chat, f"⚠️ Не смог расшифровать голосовое: {plain(str(exc))[:200]}")
            return
    if not text:
        await tg_io.send(chat, "⚠️ В голосовом не расслышал слов.")
        return
    await tg_io.send(chat, f"🎤 <i>{plain(text)}</i>")
    await typing_while(chat, ctx, eng.handle(chat, f"(голосовое) {text}"))


def cmd(fn, owner_only=False):
    async def wrapper(update: Update, ctx: ContextTypes.DEFAULT_TYPE) -> None:
        if owner_only and not is_owner(update.effective_user.id):
            return
        eng = await gate(update)
        if eng:
            await fn(eng, update.effective_chat.id, ctx)
    return wrapper


async def c_start(eng, chat, ctx):
    await tg_io.send(chat, "Бот на подписке Claude. Пишите текстом или голосом.\n"
                           "/context — размер контекста\n/rotate — новая сессия с переносом памяти\n"
                           "/memory — долговременная память\n/sessions — архив сессий\n"
                           "/retry — повторить сообщения после лимита"
                           + ("\n/admin — пользователи бота и отключение доступа" if is_owner(chat) else ""))


async def c_context(eng, chat, ctx):
    await tg_io.send(chat, eng.context_text(chat))


async def c_rotate(eng, chat, ctx):
    await typing_while(chat, ctx, eng.rotate_now(chat))


async def c_memory(eng, chat, ctx):
    await tg_io.send(chat, f"<pre>{plain(eng.memory_text())}</pre>")


async def c_sessions(eng, chat, ctx):
    await tg_io.send(chat, plain(eng.sessions_text(chat)))


async def c_retry(eng, chat, ctx):
    if not eng.store.queued(chat):
        await tg_io.send(chat, "Очередь пуста.")
        return
    n = await typing_while(chat, ctx, eng.retry(chat))
    await tg_io.send(chat, f"✅ Обработано из очереди: {n}")


async def c_guests(eng, chat, ctx):
    """Админ-панель владельца: все пользователи бота, кнопки отключения доступа."""
    g = guests.load()
    if not g:
        await tg_io.send(chat, "Пользователей, кроме вас, нет. Друг пишет боту /start — вам придёт кнопка «Разрешить».")
        return
    rows = [[InlineKeyboardButton(f"⛔ Отключить: {name[:30]}", callback_data=f"remove:{uid}")]
            for uid, name in g.items()]
    rows.append([InlineKeyboardButton("⛔ Отключить ВСЕХ", callback_data="removeall:0")])
    await ctx.bot.send_message(chat, "Админ-панель. Пользователи бота:\n"
                               + "\n".join(f"• {n} (id {u})" for u, n in g.items()),
                               reply_markup=InlineKeyboardMarkup(rows))


async def post_init(app: Application) -> None:
    global tg_io
    tg_io = TelegramIO(app)
    ok, info = await envguard.check_subscription_login()
    log.info("Проверка подписки: ok=%s (%s)", ok, info)
    if not ok:
        for owner in cfg.owner_ids:
            await tg_io.send(owner, "⚠️ Нужно выполнить <code>claude login</code> на сервере "
                                    f"(вход через подписку Claude).\n<i>{plain(info)}</i>")
    # сообщения, ждавшие сброса лимита до перезапуска
    for uid in [*cfg.owner_ids, *guests.load()]:
        eng = engine_for(uid)
        for chat in {c for _, c, _ in eng.store.queued()}:
            eng._schedule_retry(chat, eng.store.get(chat).limit_until)


def main() -> None:
    if not cfg.bot_token or not cfg.owner_ids:
        raise SystemExit("Заполните TELEGRAM_BOT_TOKEN и OWNER_ID в .env")
    app = (Application.builder().token(cfg.bot_token).post_init(post_init)
           .concurrent_updates(True).build())
    for name, fn in [("start", c_start), ("help", c_start), ("context", c_context), ("rotate", c_rotate),
                     ("memory", c_memory), ("sessions", c_sessions), ("retry", c_retry)]:
        app.add_handler(CommandHandler(name, cmd(fn)))
    for name in ("admin", "guests"):
        app.add_handler(CommandHandler(name, cmd(c_guests, owner_only=True)))
    app.add_handler(CallbackQueryHandler(on_access_button, pattern=r"^(allow|deny|remove|removeall):\d+$"))
    app.add_handler(MessageHandler(filters.VOICE | filters.AUDIO | filters.VIDEO_NOTE, on_voice))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, on_text))
    app.add_handler(MessageHandler(filters.PHOTO | filters.Document.ALL, on_file))
    app.add_handler(MessageHandler(~filters.COMMAND & ~filters.StatusUpdate.ALL, on_other))
    app.run_polling(allowed_updates=Update.ALL_TYPES)


if __name__ == "__main__":
    main()
