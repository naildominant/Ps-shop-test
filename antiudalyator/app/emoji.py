"""Премиум-эмодзи (custom emoji) с подстановкой обычного, если премиум недоступен."""
import re

from .config import settings

# id из designer/emoji.json (премиум-набор PS SHOP). Для 🗑 ✏️ ⏸ id пока нет — задать в EMOJI_IDS.
DEFAULT_IDS = {
    "✅": "5805185261650318119",
    "❌": "5465665476971471368",
    "📊": "5231200819986047254",
    "▶️": "5226952925531621937",
    "💬": "5409085085347502750",
}
IDS = {**DEFAULT_IDS, **settings.emoji_ids}

_TAG = re.compile(r'<tg-emoji emoji-id="\d+">(.*?)</tg-emoji>', re.S)


def e(ch: str) -> str:
    eid = IDS.get(ch)
    if settings.premium_emoji and eid:
        return f'<tg-emoji emoji-id="{eid}">{ch}</tg-emoji>'
    return ch


def strip(html: str) -> str:
    """Убрать премиум-теги, оставив обычные эмодзи (запасной вариант при ошибке Telegram)."""
    return _TAG.sub(r"\1", html)
