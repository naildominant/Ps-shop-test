"""Быстрые тесты ротации без настоящего Claude (FakeRunner имитирует сессии).

Запуск: python -m pytest -q tests/test_rotation.py
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import envguard  # noqa: E402
from app.claude_runner import Reply  # noqa: E402
from app.config import Config  # noqa: E402
from app.engine import Engine  # noqa: E402
from app.store import Store  # noqa: E402


class FakeIO:
    def __init__(self):
        self.sent: list[str] = []

    async def send(self, chat_id, text):
        self.sent.append(text)

    async def send_file(self, chat_id, path):
        self.sent.append(f"FILE {path.name}")


class FakeRunner:
    """Сессия = список сообщений. Контекст растёт на 1000 токенов за сообщение.
    Отвечает на «какой код?» по тому, что есть в её истории (включая handoff)."""

    def __init__(self, projects: Path, handoff_len=2000, limited_on=None):
        self.sessions: dict[str, list[str]] = {}
        self.projects, self.handoff_len, self.limited_on = projects, handoff_len, limited_on
        self.calls = 0

    async def ask(self, prompt, session_id):
        self.calls += 1
        if self.limited_on and self.limited_on(prompt):
            return Reply(limited=True, resets_at=None, session_id=session_id)
        sid = session_id or str(uuid.uuid4())
        hist = self.sessions.setdefault(sid, [])
        hist.append(prompt)
        tr = self.projects / "proj" / f"{sid}.jsonl"
        tr.parent.mkdir(parents=True, exist_ok=True)
        tr.write_text("\n".join(json.dumps({"m": h}) for h in hist))
        text = "ok"
        m = re.search(r"запиши её в (\S+handoff_\d+\.md)", prompt)
        if m:
            facts = " ".join(h for h in hist if "Запомни" in h)
            Path(m.group(1)).write_text(("SUMMARY: тест\n" + facts + "\n").ljust(self.handoff_len, "."))
            mem = re.search(r"обнови (\S+MEMORY\.md)", prompt).group(1)
            Path(mem).write_text(Path(mem).read_text() + "\n- " + facts)
            text = "ГОТОВО"
        elif "какой код" in prompt.lower():
            found = re.search(r"код (\d+)", " ".join(hist))
            text = found.group(1) if found else "не знаю"
        return Reply(text=text, session_id=sid, context_tokens=1000 * len(hist))


def make(tmp: Path, threshold=2000, **kw):
    os.environ["CLAUDE_CONFIG_DIR"] = str(tmp / "claude")
    cfg = Config(work_dir=tmp / "work", db_path=tmp / "work" / "s.db", context_rotate_at=threshold)
    runner = FakeRunner(tmp / "claude" / "projects", **kw)
    io = FakeIO()
    return Engine(cfg, runner, Store(cfg.db_path), io), runner, io


def run(c):
    return asyncio.run(c)


def test_rotation_carries_facts(tmp_path):
    eng, runner, io = make(tmp_path)
    run(eng.handle(1, "Запомни: код 7342"))
    run(eng.handle(1, "привет"))
    old = eng.store.get(1)
    assert old.context_tokens >= 2000 and old.number == 1
    run(eng.handle(1, "Какой код?"))  # 2000 >= 2000 → ротация, потом вопрос
    new = eng.store.get(1)
    assert new.number == 2 and new.session_id != old.session_id
    assert io.sent[-1] == "7342"
    assert any("♻️" in s for s in io.sent) and any("✅ Новая сессия #2" in s for s in io.sent)
    w = tmp_path / "work"
    assert (w / "memory" / "handoff_1.md").stat().st_size >= 500
    assert "7342" in (w / "memory" / "MEMORY.md").read_text()
    assert list((w / "archive").glob(f"*_{old.session_id}.jsonl"))
    assert old.session_id in (w / "archive" / "index.md").read_text()
    assert (w / "CLAUDE.md").read_text().count("memory/MEMORY.md")
    assert "служебный" not in " ".join(io.sent).lower()  # служебный обмен владельцу не показан


def test_short_handoff_keeps_old_session(tmp_path):
    eng, runner, io = make(tmp_path, handoff_len=100)
    run(eng.handle(1, "Запомни: код 1"))
    run(eng.handle(1, "a"))
    sid = eng.store.get(1).session_id
    run(eng.handle(1, "b"))
    assert eng.store.get(1).session_id == sid and eng.store.get(1).number == 1
    assert any("Продолжаю в старой сессии" in s for s in io.sent)
    assert io.sent[-1] == "ok"  # сообщение всё равно обработано в старой сессии
    assert eng.store.archived(1) == []


def test_limit_queues_and_retries(tmp_path):
    flag = {"on": True}
    eng, runner, io = make(tmp_path, threshold=10**9, limited_on=lambda p: flag["on"])

    async def scenario():
        await eng.handle(1, "Какой код?")
        assert any("⏳ Лимит подписки исчерпан" in s for s in io.sent)
        assert len(eng.store.queued(1)) == 1
        await eng.handle(1, "ещё")  # лимит активен → сразу в очередь
        assert len(eng.store.queued(1)) == 2
        flag["on"] = False
        assert await eng.retry(1) == 2
        assert eng.store.queued(1) == []

    run(scenario())


def test_manual_rotate_and_commands(tmp_path):
    eng, runner, io = make(tmp_path, threshold=10**9)
    run(eng.handle(1, "Запомни: код 55"))
    assert run(eng.rotate_now(1)) is True
    assert "#2" in eng.context_text(1)
    assert "#1" in eng.sessions_text(1)
    assert "55" in eng.memory_text()


def test_envguard_strips_keys():
    env = {"ANTHROPIC_API_KEY": "x", "ANTHROPIC_AUTH_TOKEN": "y", "PATH": "/bin"}
    assert set(envguard.strip_api_keys(env)) == {"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"}
    assert env == {"PATH": "/bin"}
    assert envguard.is_subscription({"loggedIn": True, "authMethod": "claude.ai", "subscriptionType": "max"})
    assert not envguard.is_subscription({"loggedIn": True, "authMethod": "api_key"})
    assert not envguard.is_subscription({"loggedIn": False})
