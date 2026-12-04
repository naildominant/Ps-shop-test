"""Админ-панель: /admin показывает пользователей, кнопки отключают одного или всех."""
import asyncio, os, sys, tempfile
from pathlib import Path
from types import SimpleNamespace as NS
W = Path(tempfile.mkdtemp())
os.environ.update(WORK_DIR=str(W), OWNER_ID="1", DB_PATH=str(W / "s.db"), TELEGRAM_BOT_TOKEN="x")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import bot


class FB:
    def __init__(self): self.out = []
    async def send_message(self, chat, text, **kw): self.out.append((chat, text, kw.get("reply_markup")))


def test_admin_disable():
    fb = FB(); bot.tg_io = bot.TelegramIO(NS(bot=fb))
    bot.guests.add(2, "Друг"); bot.guests.add(3, "Жена")
    asyncio.run(bot.c_guests(None, 1, NS(bot=fb)))
    kb = fb.out[-1][2].inline_keyboard
    data = [r[0].callback_data for r in kb]
    assert data == ["remove:2", "remove:3", "removeall:0"]
    async def ans(*a): pass
    def q(d): return NS(callback_query=NS(from_user=NS(id=1), data=d, answer=ans, edit_message_text=ans))
    asyncio.run(bot.on_access_button(q("remove:2"), NS(bot=fb)))
    assert 2 not in bot.guests.load() and 3 in bot.guests.load()
    # чужой (не владелец) кнопкой пользоваться не может
    other = NS(callback_query=NS(from_user=NS(id=9), data="removeall:0", answer=ans, edit_message_text=ans))
    asyncio.run(bot.on_access_button(other, NS(bot=fb)))
    assert 3 in bot.guests.load()
    asyncio.run(bot.on_access_button(q("removeall:0"), NS(bot=fb)))
    assert bot.guests.load() == {}
    assert any(c == 3 and "отключил" in t for c, t, _ in fb.out)
