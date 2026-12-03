"""Настройки бота из файла .env."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent


@dataclass(frozen=True)
class Settings:
    bot_token: str
    admin_ids: frozenset[int]
    openai_api_key: str = ""
    google_credentials_path: str = ""
    google_sheet_id: str = ""
    abandon_minutes: int = 30
    db_path: str = str(BASE_DIR / "data" / "bot.db")
    log_path: str = str(BASE_DIR / "logs" / "bot.log")
    timezone: str = "Asia/Tashkent"

    def is_admin(self, user_id: int | None) -> bool:
        return user_id is not None and user_id in self.admin_ids


def _parse_ids(raw: str) -> frozenset[int]:
    ids = set()
    for part in raw.replace(";", ",").split(","):
        part = part.strip()
        if part.lstrip("-").isdigit():
            ids.add(int(part))
    return frozenset(ids)


def load_settings(env_file: str | os.PathLike | None = None) -> Settings:
    load_dotenv(env_file or BASE_DIR / ".env")
    token = os.getenv("BOT_TOKEN", "").strip()
    if not token:
        raise RuntimeError("В .env не указан BOT_TOKEN")
    minutes = os.getenv("ABANDON_MINUTES", "30").strip()
    creds = os.getenv("GOOGLE_CREDENTIALS_PATH", "").strip()
    if creds and not os.path.isabs(creds):
        creds = str(BASE_DIR / creds)
    return Settings(
        bot_token=token,
        admin_ids=_parse_ids(os.getenv("ADMIN_IDS", "")),
        openai_api_key=os.getenv("OPENAI_API_KEY", "").strip(),
        google_credentials_path=creds,
        google_sheet_id=os.getenv("GOOGLE_SHEET_ID", "").strip(),
        abandon_minutes=int(minutes) if minutes.isdigit() else 30,
        db_path=os.getenv("DB_PATH", "").strip() or str(BASE_DIR / "data" / "bot.db"),
        log_path=os.getenv("LOG_PATH", "").strip() or str(BASE_DIR / "logs" / "bot.log"),
        timezone=os.getenv("TIMEZONE", "").strip() or "Asia/Tashkent",
    )
