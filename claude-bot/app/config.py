"""Настройки бота из .env (все значения можно менять без правки кода)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:  # python-dotenv необязателен для тестов
    pass


def _ids(raw: str) -> set[int]:
    return {int(x) for x in raw.replace(";", ",").split(",") if x.strip()}


@dataclass
class Config:
    bot_token: str = ""
    owner_ids: set[int] = field(default_factory=set)
    work_dir: Path = Path("~/claude-work").expanduser()
    db_path: Path = Path("sessions.db")
    context_rotate_at: int = 160_000
    model: str | None = None
    permission_mode: str = "bypassPermissions"
    whisper_model: str = "small"
    whisper_device: str = "cpu"
    whisper_compute: str = "int8"
    limit_retry_minutes: int = 30  # если время сброса лимита неизвестно

    @classmethod
    def from_env(cls) -> "Config":
        e = os.environ.get
        work = Path(e("WORK_DIR", "~/claude-work")).expanduser().resolve()
        return cls(
            bot_token=e("TELEGRAM_BOT_TOKEN", ""),
            owner_ids=_ids(e("OWNER_IDS", e("OWNER_ID", ""))),
            work_dir=work,
            db_path=Path(e("DB_PATH", str(work / "sessions.db"))).expanduser(),
            context_rotate_at=int(e("CONTEXT_ROTATE_AT", "160000")),
            model=e("CLAUDE_MODEL") or None,
            permission_mode=e("PERMISSION_MODE", "bypassPermissions"),
            whisper_model=e("WHISPER_MODEL", "small"),
            whisper_device=e("WHISPER_DEVICE", "cpu"),
            whisper_compute=e("WHISPER_COMPUTE", "int8"),
            limit_retry_minutes=int(e("LIMIT_RETRY_MINUTES", "30")),
        )
