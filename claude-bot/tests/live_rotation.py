"""Живой тест ротации с настоящим Claude (тратит немного лимита подписки).

Порог CONTEXT_ROTATE_AT=5000: уже после первого ответа контекст больше порога,
поэтому второе сообщение запускает ротацию. Проверяем, что новая сессия
знает факт из старой и что WORK_DIR/CLAUDE.md реально подгружается.

Запуск: python tests/live_rotation.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import envguard  # noqa: E402
from app.claude_runner import ClaudeRunner  # noqa: E402
from app.config import Config  # noqa: E402
from app.engine import Engine  # noqa: E402
from app.store import Store  # noqa: E402

CODEWORD = "ПИНГВИН-42"


class PrintIO:
    def __init__(self):
        self.sent: list[str] = []

    async def send(self, chat_id, text):
        self.sent.append(text)
        print(f"  [бот → владелец] {text}")

    async def send_file(self, chat_id, path):
        print(f"  [бот → файл] {path.name}")


def check(name: str, ok: bool) -> bool:
    print(("  ✅ " if ok else "  ❌ ") + name)
    return ok


async def main() -> int:
    envguard.strip_api_keys()
    ok_login, info = await envguard.check_subscription_login()
    print(f"Вход в Claude: {info}")

    work = Path(tempfile.mkdtemp(prefix="claude-work-"))
    cfg = Config(work_dir=work, db_path=work / "sessions.db", context_rotate_at=5000,
                 model=os.environ.get("CLAUDE_MODEL") or "sonnet")
    io = PrintIO()
    eng = Engine(cfg, ClaudeRunner(work, cfg.model, cfg.permission_mode), Store(cfg.db_path), io)
    with (work / "CLAUDE.md").open("a", encoding="utf-8") as f:
        f.write(f"\n## Проверка загрузки\nКодовое слово бота: {CODEWORD}\n")
    print(f"WORK_DIR={work}, порог={cfg.context_rotate_at}")

    t0 = time.time()
    print("\n1) Владелец: сообщает факт (сессия #1)")
    await eng.handle(1, "Запомни: моего кота зовут Барсик, а код от сейфа 7342. "
                        "И назови кодовое слово бота из своих правил. Ответь одной строкой.")
    s1 = eng.store.get(1)
    print(f"   сессия #{s1.number} {s1.session_id}, контекст {s1.context_tokens} токенов")
    first_answer = io.sent[-1]

    print("\n2) Владелец: вопрос (контекст ≥ порога → ротация, потом ответ уже из новой сессии)")
    await eng.handle(1, "Как зовут моего кота и какой код от сейфа? Ответь одной строкой.")
    s2 = eng.store.get(1)
    answer = io.sent[-1]
    print(f"   сессия #{s2.number} {s2.session_id}, контекст {s2.context_tokens} токенов")

    handoff = work / "memory" / "handoff_1.md"
    print(f"\nПроверки ({time.time() - t0:.0f} c):")
    results = [
        check(f"CLAUDE.md из WORK_DIR подгружен (кодовое слово {CODEWORD} в ответе)",
              CODEWORD.split("-")[0].lower() in first_answer.lower()),
        check("контекст измерен и записан в sessions.db", s1.context_tokens > 5000),
        check("новая сессия создана (#2, другой session_id)",
              s2.number == 2 and s2.session_id and s2.session_id != s1.session_id),
        check(f"handoff_1.md записан ({handoff.stat().st_size if handoff.exists() else 0} байт ≥ 500)",
              handoff.exists() and len(handoff.read_text(encoding='utf-8').strip()) >= 500),
        check("MEMORY.md дополнен фактом",
              "7342" in (work / "memory" / "MEMORY.md").read_text(encoding="utf-8")),
        check("транскрипт старой сессии в archive/ + строка в index.md",
              bool(list((work / "archive").glob(f"*_{s1.session_id}.jsonl")))
              and s1.session_id in (work / "archive" / "index.md").read_text(encoding="utf-8")),
        check("сообщения ♻️ и ✅ ушли владельцу",
              any("♻️" in s for s in io.sent) and any("✅ Новая сессия #2" in s for s in io.sent)),
        check(f"новая сессия помнит факт из старой: «{answer.strip()}»",
              "барсик" in answer.lower() and "7342" in answer),
    ]
    print(f"\nИтог: {sum(results)}/{len(results)} проверок пройдено")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
