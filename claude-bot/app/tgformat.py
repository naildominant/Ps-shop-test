"""Отправка в Telegram: премиум-эмодзи (правило владельца), HTML, нарезка, запасной простой текст."""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

# Коды премиум-эмодзи владельца (designer/emoji.json + emoji_owner.json).
# Для ♻️ и ⏳ премиум-кода пока нет — они уходят обычными, пока владелец не даст код.
PREMIUM: dict[str, str] = json.loads(
    (Path(__file__).with_name("premium_emoji.json")).read_text(encoding="utf-8"))
_RX = re.compile("|".join(re.escape(k) for k in sorted(PREMIUM, key=len, reverse=True))) if PREMIUM else None
_TAG = re.compile(r"(<tg-emoji[^>]*>.*?</tg-emoji>|<[^>]+>)", re.S)
LIMIT = 4000


def premiumize(h: str) -> str:
    """Оборачивает известные эмодзи в <tg-emoji>, не трогая теги."""
    if not _RX:
        return h
    parts = _TAG.split(h)
    return "".join(p if i % 2 else _RX.sub(
        lambda m: f'<tg-emoji emoji-id="{PREMIUM[m.group(0)]}">{m.group(0)}</tg-emoji>', p)
        for i, p in enumerate(parts))


def plain(text: str) -> str:
    return html.escape(text, quote=False)


def chunks(text: str, limit: int = LIMIT) -> list[str]:
    out = []
    while len(text) > limit:
        cut = text.rfind("\n", 0, limit)
        cut = cut if cut > limit // 2 else limit
        out.append(text[:cut])
        text = text[cut:].lstrip("\n")
    out.append(text)
    return [c for c in out if c.strip()] or ["…"]


def strip_tags(h: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", h))
