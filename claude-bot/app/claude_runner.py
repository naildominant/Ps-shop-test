"""Один запрос к Claude Code через Agent SDK (подписка, без API-ключей)."""
from __future__ import annotations

import logging
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path

from . import envguard

log = logging.getLogger(__name__)

LIMIT_RX = re.compile(
    r"usage limit|rate limit|rate_limit|limit reached|limit will reset|resets? at|"
    r"out of (?:extra )?usage|hit your limit|5-hour limit|weekly limit",
    re.I,
)


@dataclass
class Reply:
    text: str = ""
    session_id: str | None = None
    context_tokens: int = 0       # input + cache_read + cache_creation последнего запроса
    limited: bool = False         # упёрлись в лимит подписки
    resets_at: float | None = None
    utilization: float | None = None  # доля лимита подписки (0..1), если CLI сообщил
    window: str | None = None         # five_hour / seven_day ...
    error: str | None = None

    @property
    def ok(self) -> bool:
        return not self.limited and not self.error


def context_size(usage: dict | None) -> int:
    if not usage:
        return 0
    return int(usage.get("input_tokens") or 0) + int(usage.get("cache_read_input_tokens") or 0) \
        + int(usage.get("cache_creation_input_tokens") or 0)


def parse_reset(text: str) -> float | None:
    """Ищет время сброса в тексте ошибки: «…|1767000000» или «resets 3pm»."""
    m = re.search(r"\|(\d{10})\b", text or "")
    if m:
        return float(m.group(1))
    m = re.search(r"resets?(?: at)? (\d{1,2})(?::(\d{2}))?\s*(am|pm)?", text or "", re.I)
    if m:
        h, mi = int(m.group(1)), int(m.group(2) or 0)
        if m.group(3):
            h = h % 12 + (12 if m.group(3).lower() == "pm" else 0)
        now = time.localtime()
        t = time.mktime((now.tm_year, now.tm_mon, now.tm_mday, h, mi, 0, 0, 0, -1))
        return t + 86400 if t <= time.time() else t
    return None


def usage_windows(info) -> list[tuple[str, float, float | None]]:
    """[(окно, доля 0..1, время сброса)] из события лимита: CLI кладёт долю по окнам
    в raw['unifiedWindows'] (five_hour, seven_day); запасной путь — поле utilization."""
    out = []
    for win, d in ((getattr(info, "raw", None) or {}).get("unifiedWindows") or {}).items():
        if isinstance(d, dict) and d.get("utilization") is not None:
            out.append((win, float(d["utilization"]), d.get("resetsAt")))
    if not out and info.utilization is not None:
        out.append((info.rate_limit_type or "", float(info.utilization), info.resets_at))
    return out


class ClaudeRunner:
    def __init__(self, work_dir: Path, model: str | None = None,
                 permission_mode: str = "bypassPermissions",
                 disallowed_tools: list[str] | None = None, settings: str | None = None):
        self.work_dir = work_dir
        self.model = model
        self.disallowed_tools = disallowed_tools or []
        self.settings = settings
        if permission_mode == "bypassPermissions" and hasattr(os, "geteuid") and os.geteuid() == 0:
            # Claude Code запрещает bypassPermissions под root. Лучше запускать бота
            # отдельным пользователем (см. README); под root — правка файлов без вопросов.
            log.warning("Бот запущен под root: bypassPermissions недоступен, режим acceptEdits.")
            permission_mode = "acceptEdits"
        self.permission_mode = permission_mode

    def _options(self, resume: str | None):
        from claude_agent_sdk import ClaudeAgentOptions

        envguard.strip_api_keys()  # на случай, если кто-то вернул ключ в os.environ
        return ClaudeAgentOptions(
            cwd=str(self.work_dir),
            resume=resume,
            model=self.model,
            permission_mode=self.permission_mode,
            # project → CLAUDE.md из WORK_DIR грузится в каждую сессию
            setting_sources=["project"],
            disallowed_tools=self.disallowed_tools,
            settings=self.settings,
        )

    async def ask(self, prompt: str, session_id: str | None) -> Reply:
        from claude_agent_sdk import AssistantMessage, ResultMessage, TextBlock, query

        try:
            from claude_agent_sdk import RateLimitEvent
        except ImportError:  # старые версии SDK
            RateLimitEvent = ()  # type: ignore

        r = Reply(session_id=session_id)
        texts: list[str] = []
        try:
            async for msg in query(prompt=prompt, options=self._options(session_id)):
                if isinstance(msg, AssistantMessage):
                    if msg.parent_tool_use_id is None and msg.usage:
                        r.context_tokens = context_size(msg.usage) or r.context_tokens
                    if getattr(msg, "error", None) == "rate_limit":
                        r.limited = True
                    texts.extend(b.text for b in msg.content if isinstance(b, TextBlock))
                elif RateLimitEvent and isinstance(msg, RateLimitEvent):
                    info = msg.rate_limit_info
                    for win, u, rs in usage_windows(info):
                        if u >= (r.utilization or 0):
                            r.utilization, r.window, r.resets_at = u, win, rs or r.resets_at
                    if info.status == "rejected":
                        r.limited = True
                        r.resets_at = info.resets_at or r.resets_at
                    elif info.resets_at and info.status == "allowed_warning":
                        log.info("Подписка близко к лимиту, сброс %s", info.resets_at)
                elif isinstance(msg, ResultMessage):
                    r.session_id = msg.session_id or r.session_id
                    r.text = msg.result or "\n".join(texts)
                    if msg.is_error:
                        blob = " ".join([r.text or "", *(msg.errors or [])])
                        if msg.api_error_status == 429 or LIMIT_RX.search(blob):
                            r.limited = True
                            r.resets_at = r.resets_at or parse_reset(blob)
                        elif not r.limited:
                            r.error = blob.strip() or msg.subtype
        except Exception as exc:  # noqa: BLE001 — CLI упал, разбираем текст ошибки
            blob = f"{exc} {getattr(exc, 'stderr', '') or ''}"
            if LIMIT_RX.search(blob):
                r.limited = True
                r.resets_at = r.resets_at or parse_reset(blob)
            else:
                r.error = blob.strip()[:1000]
        if r.limited and r.text and LIMIT_RX.search(r.text):
            r.resets_at = r.resets_at or parse_reset(r.text)
        if not r.text:
            r.text = "\n".join(texts)
        return r


def find_transcript(session_id: str) -> Path | None:
    """~/.claude/projects/<папка проекта>/<session_id>.jsonl"""
    base = Path(os.environ.get("CLAUDE_CONFIG_DIR", "~/.claude")).expanduser() / "projects"
    hits = list(base.glob(f"*/{session_id}.jsonl"))
    return max(hits, key=lambda p: p.stat().st_mtime) if hits else None
