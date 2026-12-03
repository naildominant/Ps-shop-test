"""Точка входа: python bot.py"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import sys
from logging.handlers import RotatingFileHandler

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.types import BotCommand, BotCommandScopeChat, ErrorEvent

from config import Settings, load_settings
from db import Database
from fsm_storage import SQLiteStorage
from handlers import admin, client
from middlewares import UserLockMiddleware
from scheduler import setup_scheduler
from sheets import Sheets
from voice import Transcriber

log = logging.getLogger("bot")


def setup_logging(path: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    file_handler = RotatingFileHandler(path, maxBytes=5_000_000, backupCount=3,
                                       encoding="utf-8")
    console = logging.StreamHandler(sys.stdout)
    for h in (file_handler, console):
        h.setFormatter(fmt)
    logging.basicConfig(level=logging.INFO, handlers=[file_handler, console])
    logging.getLogger("aiogram.event").setLevel(logging.WARNING)
    logging.getLogger("apscheduler").setLevel(logging.WARNING)


async def set_commands(bot: Bot, settings: Settings) -> None:
    try:
        await bot.set_my_commands([BotCommand(command="start", description="Начать анкету")])
        for admin_id in settings.admin_ids:
            await bot.set_my_commands(
                [BotCommand(command="start", description="Начать анкету"),
                 BotCommand(command="admin", description="Панель администратора")],
                scope=BotCommandScopeChat(chat_id=admin_id))
    except Exception:
        log.warning("Не удалось установить команды меню", exc_info=True)


async def main() -> None:
    settings = load_settings()
    setup_logging(settings.log_path)
    if not settings.admin_ids:
        log.warning("ADMIN_IDS пуст: заявки некому отправлять")

    db = Database(settings.db_path)
    await db.connect()
    bot = Bot(settings.bot_token, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    transcriber = Transcriber(settings.openai_api_key)
    sheets = Sheets(settings.google_credentials_path, settings.google_sheet_id)
    log.info("Whisper: %s, Google Таблица: %s",
             "включён" if transcriber.enabled else "нет ключа",
             "включена" if sheets.enabled else "не настроена")

    dp = Dispatcher(storage=SQLiteStorage(db), db=db, settings=settings,
                    transcriber=transcriber, sheets=sheets)
    lock = UserLockMiddleware()
    dp.message.outer_middleware(lock)
    dp.callback_query.outer_middleware(lock)
    dp.include_router(admin.router)
    dp.include_router(client.router)

    @dp.errors()
    async def on_error(event: ErrorEvent) -> bool:
        log.error("Ошибка обработки обновления", exc_info=event.exception)
        return True

    scheduler = setup_scheduler(bot, db, settings)
    scheduler.start()
    await set_commands(bot, settings)
    try:
        log.info("Бот запущен")
        await dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types())
    finally:
        scheduler.shutdown(wait=False)
        await db.close()
        await bot.session.close()


if __name__ == "__main__":
    with contextlib.suppress(KeyboardInterrupt, SystemExit):
        asyncio.run(main())
