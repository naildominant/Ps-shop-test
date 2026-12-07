"""Антиудалятор: запуск (long polling) и почасовая очистка."""
import asyncio
import logging
import time
from pathlib import Path

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.types import BotCommand, BotCommandScopeChat

from app.clients import admin, client, remind_loop
from app.config import settings
from app.db import db
from app.handlers import PERIOD, business, owner
from app.store import clients

log = logging.getLogger("antiudalyator")


async def cleanup_once() -> None:
    cutoff = int(time.time()) - settings.retention_hours * 3600
    removed = 0
    for path in await db.cleanup(cutoff):
        Path(path).unlink(missing_ok=True)
        removed += 1
    # файлы-сироты (например, после сбоя) тоже старше срока
    if settings.media_dir.exists():
        for p in settings.media_dir.iterdir():
            if p.is_file() and p.stat().st_mtime < cutoff and not await db.file_in_use(str(p)):
                p.unlink(missing_ok=True)
                removed += 1
    await clients.cleanup(int(time.time()) - 7 * 86400)  # копии клиентов — ровно 7 дней, как обещано
    log.info("cleanup done, files removed: %s", removed)


async def cleanup_loop() -> None:
    while True:
        try:
            await cleanup_once()
        except Exception:  # noqa: BLE001
            log.exception("cleanup failed")
        await asyncio.sleep(settings.cleanup_interval_min * 60)


async def main() -> None:
    logging.basicConfig(level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    settings.media_dir.mkdir(parents=True, exist_ok=True)
    await db.open(settings.db_path)
    await clients.open()

    bot = Bot(settings.bot_token, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    dp = Dispatcher()
    dp.include_routers(admin, owner, business, client)

    await bot.set_my_commands([BotCommand(command="start", description="Антиудалятор")])
    await bot.set_my_commands(
        [
            BotCommand(command="start", description="Статус подключения"),
            BotCommand(command="stats", description=f"Статистика за {PERIOD}"),
            BotCommand(command="pause", description="Выключить уведомления"),
            BotCommand(command="resume", description="Включить уведомления"),
            BotCommand(command="clients", description="Клиенты"),
            BotCommand(command="card", description="Карта для оплаты"),
        ],
        scope=BotCommandScopeChat(chat_id=settings.owner_id),
    )
    task = asyncio.create_task(cleanup_loop())
    rem = asyncio.create_task(remind_loop(bot))
    log.info("bot started (long polling)")
    try:
        await dp.start_polling(bot, allowed_updates=dp.resolve_used_update_types())
    finally:
        task.cancel()
        rem.cancel()
        await clients.close()
        await db.close()
        await bot.session.close()


if __name__ == "__main__":
    asyncio.run(main())
