"""Все настройки — из .env / переменных окружения. Никаких путей к конкретному компьютеру."""
import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _path(value: str) -> Path:
    p = Path(value).expanduser()
    return p if p.is_absolute() else BASE_DIR / p


def _emoji_ids(raw: str) -> dict[str, str]:
    out = {}
    for pair in raw.split(","):
        if "=" in pair:
            ch, eid = pair.split("=", 1)
            if ch.strip() and eid.strip().isdigit():
                out[ch.strip()] = eid.strip()
    return out


@dataclass(frozen=True)
class Settings:
    bot_token: str
    owner_id: int
    data_dir: Path
    db_path: Path
    media_dir: Path
    clients_dir: Path
    retention_hours: int
    cleanup_interval_min: int
    max_download_bytes: int
    tz: str
    premium_emoji: bool
    emoji_ids: dict = field(default_factory=dict)
    log_level: str = "INFO"


def load() -> Settings:
    token = os.getenv("BOT_TOKEN", "").strip()
    owner = os.getenv("OWNER_ID", "").strip()
    if not token or not owner.lstrip("-").isdigit():
        raise SystemExit("Заполните BOT_TOKEN и OWNER_ID в файле .env (образец — .env.example)")
    data_dir = _path(os.getenv("DATA_DIR", "data"))
    return Settings(
        bot_token=token,
        owner_id=int(owner),
        data_dir=data_dir,
        db_path=_path(os.getenv("DB_PATH", str(data_dir / "messages.db"))),
        media_dir=_path(os.getenv("MEDIA_DIR", str(data_dir / "media"))),
        clients_dir=_path(os.getenv("CLIENTS_DIR", "clients")),  # вне data: в ночную копию баз не попадает
        retention_hours=int(os.getenv("RETENTION_HOURS", "168")),
        cleanup_interval_min=int(os.getenv("CLEANUP_INTERVAL_MIN", "60")),
        max_download_bytes=int(os.getenv("MAX_DOWNLOAD_MB", "20")) * 1024 * 1024,
        tz=os.getenv("TZ", "Asia/Tashkent"),
        premium_emoji=os.getenv("PREMIUM_EMOJI", "1") == "1",
        emoji_ids=_emoji_ids(os.getenv("EMOJI_IDS", "")),
        log_level=os.getenv("LOG_LEVEL", "INFO").upper(),
    )


settings = load()
