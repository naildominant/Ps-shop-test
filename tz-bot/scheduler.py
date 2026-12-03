"""Напоминания админу о брошенных анкетах (APScheduler, раз в минуту)."""
from __future__ import annotations

import logging

from aiogram import Bot
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from config import Settings
from db import Database
from notify import notify_abandoned

log = logging.getLogger(__name__)


async def check_abandoned(bot: Bot, db: Database, settings: Settings) -> int:
    count = 0
    try:
        for sv in await db.find_abandoned(settings.abandon_minutes):
            await notify_abandoned(bot, db, settings, sv)
            count += 1
    except Exception:
        log.exception("Ошибка проверки брошенных анкет")
    return count


def setup_scheduler(bot: Bot, db: Database, settings: Settings) -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler(timezone="UTC")
    scheduler.add_job(check_abandoned, "interval", minutes=1, args=(bot, db, settings),
                      id="abandoned", max_instances=1, coalesce=True)
    return scheduler
