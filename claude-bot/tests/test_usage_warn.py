"""Предупреждение о расходе лимита подписки (50/80/90%), раз на уровень в окне."""
import asyncio, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.claude_runner import Reply
from app.config import Config
from app.engine import Engine
from app.store import Store


class IO:
    def __init__(self): self.sent = []
    async def send(self, c, t): self.sent.append(t)
    async def send_file(self, c, p): pass


class R:
    def __init__(self): self.u = None
    async def ask(self, prompt, sid):
        return Reply(text="ok", session_id="s1", context_tokens=10, utilization=self.u,
                     window="five_hour", resets_at=2_000_000_000)


def test_warns_once_per_level():
    w = Path(tempfile.mkdtemp()); io, r = IO(), R()
    e = Engine(Config(work_dir=w, db_path=w / "s.db"), r, Store(w / "s.db"), io)
    def warns(): return [t for t in io.sent if "Потрачено" in t]
    async def go():
        for u in (None, 0.3, 0.55, 0.6, 0.85, 0.86, 0.95):
            r.u = u; await e.handle(1, "hi")
    asyncio.run(go())
    assert [t.split("%")[0].split()[-1] for t in warns()] == ["55", "85", "95"], warns()
    assert "5-часового" in warns()[0]
