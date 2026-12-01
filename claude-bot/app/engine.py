"""Логика чата: очередь под замком, лимиты подписки и ротация сессий по контексту."""
from __future__ import annotations

import asyncio
import html
import logging
import shutil
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Protocol

from .claude_runner import Reply, find_transcript
from .config import Config
from .store import ChatState, Store

log = logging.getLogger(__name__)

TEMPLATE = Path(__file__).resolve().parent.parent / "templates" / "WORK_CLAUDE.md"
MIN_HANDOFF = 500

HANDOFF_PROMPT = """[Служебный запрос бота, владелец его не видит. Отвечать в чат не нужно, только запиши файлы.]
Составь подробную передаточную записку для своей следующей сессии и запиши её в {handoff}.
Включи: кто пользователь и как он любит общаться; все текущие задачи и их статус; принятые решения; \
важные факты, цифры, имена, пути к файлам; что было сделано и что осталось; незакрытые вопросы. \
Пиши так, чтобы новая сессия продолжила работу без единого вопроса.
Первая строка файла: «SUMMARY: <одно предложение — о чём была эта сессия>».

Затем обнови {memory}: это постоянная долговременная память (стабильные факты о пользователе и проектах). \
Допиши туда новое из этой сессии, не дублируя то, что там уже есть, и ничего не удаляя без замены.
Когда оба файла записаны, ответь одним словом: ГОТОВО."""

BOOT_PROMPT = """[Служебный запрос бота при переносе памяти.]
Это продолжение предыдущего разговора. Ниже передаточная записка прошлой сессии (#{old}). \
Полный архив прошлых сессий: {archive}/, читай оттуда, если нужны детали. \
Долговременная память: {memory}.

----- handoff_{old}.md -----
{handoff}
----- конец записки -----

Прочитай {memory}, ответь одним словом: ПРИНЯЛ. Следующим сообщением придёт сообщение владельца."""


class IO(Protocol):
    async def send(self, chat_id: int, text: str) -> None: ...
    async def send_file(self, chat_id: int, path: Path) -> None: ...


class Asker(Protocol):
    async def ask(self, prompt: str, session_id: str | None) -> Reply: ...


def ensure_workdir(work: Path) -> None:
    for d in ("memory", "archive", "outbox/sent"):
        (work / d).mkdir(parents=True, exist_ok=True)
    claude_md = work / "CLAUDE.md"
    if not claude_md.exists():
        shutil.copy(TEMPLATE, claude_md)
    mem = work / "memory" / "MEMORY.md"
    if not mem.exists():
        mem.write_text("# Долговременная память\n\nСтабильные факты о владельце и его проектах.\n",
                       encoding="utf-8")
    idx = work / "archive" / "index.md"
    if not idx.exists():
        idx.write_text("# Архив сессий\n\n| дата | session_id | № | о чём |\n|---|---|---|---|\n",
                       encoding="utf-8")


def fmt_time(ts: float) -> str:
    return datetime.fromtimestamp(ts).strftime("%d.%m %H:%M")


def summary_of(handoff: str) -> str:
    for line in handoff.splitlines():
        s = line.strip().lstrip("#").strip()
        if s.upper().startswith("SUMMARY:"):
            return s[8:].strip()[:200]
    first = next((l.strip("# ").strip() for l in handoff.splitlines() if l.strip()), "")
    return first[:200]


class Engine:
    def __init__(self, cfg: Config, runner: Asker, store: Store, io: IO):
        self.cfg, self.runner, self.store, self.io = cfg, runner, store, io
        self.locks: dict[int, asyncio.Lock] = defaultdict(asyncio.Lock)
        self.retry_tasks: dict[int, asyncio.Task] = {}
        self._warned: dict[tuple, float] = {}
        ensure_workdir(cfg.work_dir)

    @property
    def work(self) -> Path:
        return self.cfg.work_dir

    # ---------- обычное сообщение ----------
    async def handle(self, chat_id: int, text: str) -> None:
        async with self.locks[chat_id]:
            st = self.store.get(chat_id)
            if st.limit_until > time.time():
                self.store.enqueue(chat_id, text)
                await self.io.send(chat_id, f"⏳ Лимит подписки исчерпан, сброс в {fmt_time(st.limit_until)}. "
                                            "Сообщение в очереди, отвечу после сброса (или /retry).")
                self._schedule_retry(chat_id, st.limit_until)
                return
            await self._process(chat_id, text, queued=False)

    async def _process(self, chat_id: int, text: str, queued: bool) -> bool:
        """True — сообщение обработано (или ошибка показана); False — упёрлись в лимит."""
        st = self.store.get(chat_id)
        if st.session_id and st.context_tokens >= self.cfg.context_rotate_at:
            await self._rotate(chat_id, manual=False)
            st = self.store.get(chat_id)
        r = await self.runner.ask(text, st.session_id)
        if r.limited:
            await self._on_limit(chat_id, text, r, already_queued=queued)
            return False
        if r.error:
            log.error("Claude error chat=%s: %s", chat_id, r.error)
            await self.io.send(chat_id, f"⚠️ Claude ответил ошибкой: {html.escape(r.error[:300])}")
            return True
        self.store.save_turn(chat_id, r.session_id or st.session_id or "",
                             r.context_tokens or st.context_tokens)
        await self.io.send(chat_id, r.text or "(пустой ответ)")
        await self._flush_outbox(chat_id)
        await self._warn_usage(chat_id, r)
        return True

    WARN_AT = (0.5, 0.8, 0.9)

    async def _warn_usage(self, chat_id: int, r: Reply) -> None:
        """Предупреждает, когда потрачено 50/80/90% лимита подписки (раз на окно лимита)."""
        if r.utilization is None:
            return
        level = max((t for t in self.WARN_AT if r.utilization >= t), default=None)
        key = (chat_id, r.window, int(r.resets_at or 0))
        if level is None or self._warned.get(key, 0) >= level:
            return
        self._warned[key] = level
        names = {"five_hour": "5-часового", "seven_day": "недельного"}
        until = f" Сброс в {fmt_time(r.resets_at)}." if r.resets_at else ""
        await self.io.send(chat_id, f"⚠️ Потрачено уже {round(r.utilization * 100)}% "
                                    f"{names.get(r.window, '')} лимита подписки.{until}".replace("  ", " "))

    async def _flush_outbox(self, chat_id: int) -> None:
        out = self.work / "outbox"
        for f in sorted(p for p in out.iterdir() if p.is_file()):
            try:
                await self.io.send_file(chat_id, f)
                f.rename(out / "sent" / f"{int(time.time())}_{f.name}")
            except Exception:  # noqa: BLE001
                log.exception("outbox: не отправился %s", f)

    # ---------- лимит подписки ----------
    async def _on_limit(self, chat_id: int, text: str, r: Reply, already_queued: bool) -> None:
        known = bool(r.resets_at)
        until = r.resets_at or time.time() + self.cfg.limit_retry_minutes * 60
        self.store.set_limit(chat_id, until)
        if not already_queued:
            self.store.enqueue(chat_id, text)
        when = fmt_time(until) if known else f"неизвестно, попробую в {fmt_time(until)}"
        await self.io.send(chat_id, f"⏳ Лимит подписки исчерпан, сброс в {when}. "
                                    "Сообщение в очереди, повторю сам (или /retry).")
        self._schedule_retry(chat_id, until)

    def _schedule_retry(self, chat_id: int, at: float) -> None:
        old = self.retry_tasks.get(chat_id)
        if old and not old.done():
            return

        async def later():
            await asyncio.sleep(max(0.0, at - time.time()) + 30)
            await self.retry(chat_id)

        self.retry_tasks[chat_id] = asyncio.create_task(later())

    async def retry(self, chat_id: int) -> int:
        """Повторить очередь. Возвращает число обработанных сообщений."""
        task = self.retry_tasks.pop(chat_id, None)
        if task and task is not asyncio.current_task() and not task.done():
            task.cancel()
        done = 0
        async with self.locks[chat_id]:
            self.store.set_limit(chat_id, 0)
            for item_id, _, text in self.store.queued(chat_id):
                if not await self._process(chat_id, text, queued=True):
                    break
                self.store.dequeue(item_id)
                done += 1
        return done

    # ---------- ротация ----------
    async def rotate_now(self, chat_id: int) -> bool:
        async with self.locks[chat_id]:
            return await self._rotate(chat_id, manual=True)

    async def _rotate(self, chat_id: int, manual: bool) -> bool:
        st = self.store.get(chat_id)
        if not st.session_id:
            await self.io.send(chat_id, "Сессия ещё не начата, переносить нечего.")
            return False
        await self.io.send(chat_id, "♻️ Переношу память в новую сессию…" if manual
                           else "♻️ Контекст почти полный, переношу память в новую сессию…")
        try:
            ok, why = await self._do_rotate(st)
        except Exception as exc:  # noqa: BLE001
            log.exception("rotation crashed")
            ok, why = False, f"{type(exc).__name__}: {exc}"
        if not ok:
            log.error("Ротация не удалась chat=%s: %s", chat_id, why)
            await self.io.send(chat_id, f"⚠️ Перенос не удался ({html.escape(why[:200])}). Продолжаю в старой сессии.")
            return False
        await self.io.send(chat_id, f"✅ Новая сессия #{st.number + 1}, память перенесена")
        return True

    async def _do_rotate(self, st: ChatState) -> tuple[bool, str]:
        mem_dir, arch = self.work / "memory", self.work / "archive"
        memory = mem_dir / "MEMORY.md"
        handoff = mem_dir / f"handoff_{st.number}.md"

        # 1–2. Передаточная записка + MEMORY.md в старой сессии (до 2 попыток)
        content = ""
        for attempt in (1, 2):
            handoff.unlink(missing_ok=True)
            r = await self.runner.ask(HANDOFF_PROMPT.format(handoff=handoff, memory=memory), st.session_id)
            if r.limited:
                return False, "лимит подписки"
            if r.error:
                return False, f"ошибка Claude: {r.error}"
            content = handoff.read_text(encoding="utf-8") if handoff.exists() else ""
            if len(content.strip()) >= MIN_HANDOFF:
                break
            log.warning("handoff слишком короткий (%d), попытка %d", len(content.strip()), attempt)
        else:
            return False, "передаточная записка пустая или короче 500 символов"

        # 3. Архив транскрипта старой сессии
        src = find_transcript(st.session_id)
        if not src:
            return False, f"не найден транскрипт {st.session_id}.jsonl"
        date = datetime.now().strftime("%Y-%m-%d")
        dest = arch / f"{date}_{st.session_id}.jsonl"
        shutil.copy2(src, dest)
        if dest.stat().st_size == 0:
            return False, "архив пустой"

        # 4. Новая сессия: записка + инструкция
        boot = await self.runner.ask(
            BOOT_PROMPT.format(old=st.number, archive=arch, memory=memory, handoff=content), None)
        if not boot.ok or not boot.session_id:
            return False, "лимит подписки" if boot.limited else f"новая сессия не создалась: {boot.error}"

        # 5. Всё записано — только теперь переключаем (одна транзакция в БД)
        summary = summary_of(content)
        with (arch / "index.md").open("a", encoding="utf-8") as f:
            f.write(f"| {date} | {st.session_id} | {st.number} | {summary.replace('|', '/')} |\n")
        self.store.switch_session(
            st.chat_id,
            {"number": st.number, "session_id": st.session_id, "path": str(dest), "summary": summary},
            boot.session_id, st.number + 1, boot.context_tokens,
        )
        log.info("Ротация: %s (#%d) → %s (#%d)", st.session_id, st.number, boot.session_id, st.number + 1)
        return True, ""

    # ---------- команды ----------
    def context_text(self, chat_id: int) -> str:
        st = self.store.get(chat_id)
        pct = 100 * st.context_tokens / self.cfg.context_rotate_at if self.cfg.context_rotate_at else 0
        return (f"Сессия #{st.number}\nКонтекст: {st.context_tokens:,} токенов из порога "
                f"{self.cfg.context_rotate_at:,} ({pct:.0f}%)").replace(",", " ")

    def memory_text(self) -> str:
        p = self.work / "memory" / "MEMORY.md"
        return p.read_text(encoding="utf-8") if p.exists() else "MEMORY.md пока пустой."

    def sessions_text(self, chat_id: int) -> str:
        rows = self.store.archived(chat_id)
        if not rows:
            return "Архив пуст: ротаций ещё не было."
        return "Архивные сессии:\n" + "\n".join(
            f"#{n} · {fmt_time(ts)} · {s or '—'}\n   {sid}" for n, sid, ts, s in rows)
