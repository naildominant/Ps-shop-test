"""Движок анкеты: порядок вопросов, ветки, «Назад», правка, прогресс.

Чистые функции без Telegram и базы, поэтому их легко тестировать.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from questions import (
    BOT_TYPE_QID,
    BRANCHES,
    CONTACTS,
    FINAL,
    GENERAL,
    SECTIONS,
    TYPE_BLOCK,
    Branch,
    Question,
)

REVIEW = "review"  # экран проверки вместо id вопроса

BRANCH_BY_CODE: dict[str, Branch] = {b.code: b for b in BRANCHES}
BRANCH_BY_LABEL: dict[str, Branch] = {b.label: b for b in BRANCHES}
OTHER_BRANCH = "other"

QUESTIONS: dict[str, Question] = {}
for _q in (*CONTACTS, *TYPE_BLOCK, *GENERAL, *FINAL,
           *(q for b in BRANCHES for q in b.questions)):
    if _q.id in QUESTIONS:
        raise ValueError(f"Повторяется id вопроса: {_q.id}")
    QUESTIONS[_q.id] = _q

_MAX_BRANCH = max(len(b.questions) for b in BRANCHES)


def branch_questions(branch: str | None) -> tuple[Question, ...]:
    b = BRANCH_BY_CODE.get(branch or "")
    return b.questions if b else ()


def flow(branch: str | None) -> list[str]:
    """Полный порядок вопросов для выбранной ветки (id)."""
    ids: list[str] = []
    for _title, block in SECTIONS:
        qs = block if block is not None else branch_questions(branch)
        ids.extend(q.id for q in qs)
    return ids


def total(branch: str | None) -> int:
    n = len(flow(branch))
    if branch not in BRANCH_BY_CODE:
        n += _MAX_BRANCH
    return n


def position(qid: str, branch: str | None) -> tuple[int, int]:
    """Номер вопроса (с 1) и всего вопросов: «Вопрос 7 из 20»."""
    ids = flow(branch)
    if qid in ids:
        idx = ids.index(qid)
        if branch not in BRANCH_BY_CODE and idx >= len(flow_until_branch()):
            idx += _MAX_BRANCH
        return idx + 1, total(branch)
    return 0, total(branch)


def flow_until_branch() -> list[str]:
    ids: list[str] = []
    for _title, block in SECTIONS:
        if block is None:
            break
        ids.extend(q.id for q in block)
    return ids


def sections(branch: str | None) -> list[tuple[str, list[Question]]]:
    """Разделы ТЗ для выбранной ветки."""
    out = []
    for title, block in SECTIONS:
        if block is None:
            b = BRANCH_BY_CODE.get(branch or "")
            if not b:
                continue
            out.append((f"Вопросы по типу бота: {b.title}", list(b.questions)))
        else:
            out.append((title, list(block)))
    return out


def branch_for_choice(label: str | None) -> str:
    b = BRANCH_BY_LABEL.get(label or "")
    return b.code if b else OTHER_BRANCH


def branch_title(code: str | None) -> str:
    b = BRANCH_BY_CODE.get(code or "")
    return b.title if b else "не выбран"


# ------------------------------------------------------------- прогресс
@dataclass
class Progress:
    current: str
    history: list[str] = field(default_factory=list)
    edit_mode: bool = False


def start() -> Progress:
    return Progress(flow(None)[0])


def first_unanswered(branch: str | None, answered: set[str]) -> str | None:
    for qid in flow(branch):
        if qid not in answered:
            return qid
    return None


def advance(p: Progress, branch: str | None, answered: set[str]) -> Progress:
    """Переход после ответа на текущий вопрос."""
    if p.edit_mode:
        nxt = first_unanswered(branch, answered)
        return Progress(nxt or REVIEW, list(p.history), nxt is not None)
    ids = flow(branch)
    if p.current in ids:
        i = ids.index(p.current)
        nxt = ids[i + 1] if i + 1 < len(ids) else REVIEW
    else:
        nxt = first_unanswered(branch, answered) or REVIEW
    return Progress(nxt, [*p.history, p.current], False)


def can_go_back(p: Progress, branch: str | None) -> bool:
    if p.edit_mode:
        return True
    ids = set(flow(branch))
    return any(h in ids for h in p.history)


def back(p: Progress, branch: str | None) -> Progress:
    """«Назад». В режиме правки — возврат на экран проверки."""
    if p.edit_mode:
        return Progress(REVIEW, list(p.history), False)
    ids = set(flow(branch))
    history = list(p.history)
    while history:
        prev = history.pop()
        if prev in ids:
            return Progress(prev, history, False)
    return Progress(p.current, [], False)


def start_edit(p: Progress, qid: str) -> Progress:
    """«✏️ Изменить» на экране проверки."""
    return Progress(qid, list(p.history), True)


# ------------------------------------------------------------- телефон
_PHONE_CLEAN = re.compile(r"[\s\-()]")


def normalize_phone(raw: str) -> str | None:
    """Проверка формата. Возвращает номер в виде +998901234567 или None."""
    s = _PHONE_CLEAN.sub("", (raw or "").strip())
    plus = s.startswith("+")
    digits = s[1:] if plus else s
    if not digits.isdigit() or not 9 <= len(digits) <= 15:
        return None
    if len(digits) == 9:          # местный формат Узбекистана: 90 123 45 67
        return "+998" + digits
    return "+" + digits


def is_bot_type(qid: str) -> bool:
    return qid == BOT_TYPE_QID
