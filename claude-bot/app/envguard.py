"""Только подписка: убираем API-ключи из окружения и проверяем `claude login`.

Если в окружении есть ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN, Claude Code
молча начинает платить по API вместо лимитов подписки. SDK запускает CLI с
копией os.environ, поэтому чистим именно os.environ — до первого запроса.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil

log = logging.getLogger(__name__)

FORBIDDEN_VARS = (
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    # эти тоже уводят CLI с подписки на платный провайдер
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
)


def strip_api_keys(env: dict | None = None) -> list[str]:
    """Удаляет запрещённые переменные. Возвращает список удалённых имён."""
    env = os.environ if env is None else env
    removed = [k for k in FORBIDDEN_VARS if k in env]
    for k in removed:
        env.pop(k, None)
    if removed:
        log.warning(
            "Убраны из окружения %s: бот работает только по подписке Claude, "
            "с ними Claude Code переключился бы на оплату по API.",
            ", ".join(removed),
        )
    return removed


def is_subscription(status: dict) -> bool:
    """По выводу `claude auth status` решаем, вошли ли через подписку."""
    if not status.get("loggedIn"):
        return False
    method = str(status.get("authMethod", "")).lower()
    source = str(status.get("apiKeySource", "")).lower()
    if "api" in method or (source and source != "none"):
        return False
    return method in {"claude.ai", "claudeai", "oauth", "oauth_token", "subscription"} or bool(
        status.get("subscriptionType")
    )


async def check_subscription_login() -> tuple[bool, str]:
    """(ok, пояснение). Не бросает исключений."""
    exe = shutil.which("claude")
    if not exe:
        return False, "Команда claude не найдена (npm i -g @anthropic-ai/claude-code)"
    try:
        proc = await asyncio.create_subprocess_exec(
            exe, "auth", "status",
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        )
        out, _ = await asyncio.wait_for(proc.communicate(), 60)
        text = out.decode(errors="replace")
        start = text.find("{")
        status = json.loads(text[start:]) if start >= 0 else {}
    except Exception as exc:  # noqa: BLE001
        return False, f"claude auth status не сработал: {exc}"
    ok = is_subscription(status)
    return ok, f"authMethod={status.get('authMethod')} loggedIn={status.get('loggedIn')}"
