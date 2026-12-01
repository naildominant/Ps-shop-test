"""Гости (друзья владельца): своя папка, своя память, без команд сервера и без доступа к файлам владельца."""
from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

from .claude_runner import ClaudeRunner
from .config import Config

APP_DIR = Path(__file__).resolve().parent.parent
GUEST_DISALLOWED = ["Bash", "BashOutput", "KillShell", "KillBash", "NotebookEdit"]


class GuestList:
    """WORK_DIR/guests.json: {id: имя}. Добавляет/убирает только владелец."""

    def __init__(self, work_dir: Path):
        self.path = work_dir / "guests.json"

    def load(self) -> dict[int, str]:
        try:
            return {int(k): v for k, v in json.loads(self.path.read_text(encoding="utf-8")).items()}
        except (FileNotFoundError, ValueError):
            return {}

    def _save(self, d: dict[int, str]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps({str(k): v for k, v in d.items()}, ensure_ascii=False, indent=1),
                             encoding="utf-8")

    def add(self, uid: int, name: str) -> None:
        d = self.load()
        d[uid] = name
        self._save(d)

    def remove(self, uid: int) -> None:
        d = self.load()
        d.pop(uid, None)
        self._save(d)


def guests_root(cfg: Config) -> Path:
    return cfg.work_dir.parent / "claude-guests"


def guest_config(cfg: Config, uid: int) -> Config:
    work = guests_root(cfg) / str(uid)
    return replace(cfg, work_dir=work, db_path=work / "sessions.db")


def _deny(paths: list[Path]) -> str:
    rules = []
    for p in paths:
        ap = "/" + str(p.resolve()).lstrip("/")  # «//abs/path» — абсолютный путь в правилах Claude Code
        for tool in ("Read", "Edit", "Write"):
            rules.append(f"{tool}(/{ap}/**)")
    return json.dumps({"permissions": {"deny": rules}})


def guest_runner(owner_cfg: Config, gcfg: Config) -> ClaudeRunner:
    home = Path.home()
    protected = [APP_DIR, owner_cfg.work_dir, home / ".claude", home / ".ssh", home / ".config"]
    # чужие гостевые папки тоже закрыты
    protected += [p for p in guests_root(owner_cfg).glob("*") if p.resolve() != gcfg.work_dir.resolve()]
    return ClaudeRunner(gcfg.work_dir, gcfg.model, permission_mode="acceptEdits",
                        disallowed_tools=GUEST_DISALLOWED, settings=_deny(protected))
