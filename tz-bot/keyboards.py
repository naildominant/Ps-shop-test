"""Все клавиатуры бота."""
from __future__ import annotations

from aiogram.types import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardMarkup,
)

from questions import MULTI, SINGLE, TEXT, Question
from report import REQ_STATUSES

BACK = "◀️ Назад"
PAUSE = "⏸ Продолжить позже"
SHARE_CONTACT = "Поделиться контактом"
CHECK = "✅ "


def cb(tok: int, act: str, arg: str | int = "") -> str:
    """callback_data клиента: s:<токен>:<действие>:<аргумент>."""
    return f"s:{tok}:{act}:{arg}"


def _btn(text: str, data: str) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data)


def _pack(buttons: list[InlineKeyboardButton], short: int = 16) -> list[list[InlineKeyboardButton]]:
    """По 2 в ряд, если подписи короткие, иначе по 1."""
    rows: list[list[InlineKeyboardButton]] = []
    i = 0
    while i < len(buttons):
        a = buttons[i]
        b = buttons[i + 1] if i + 1 < len(buttons) else None
        if b and len(a.text) <= short and len(b.text) <= short:
            rows.append([a, b])
            i += 2
        else:
            rows.append([a])
            i += 1
    return rows


def _nav(tok: int, can_back: bool) -> list[list[InlineKeyboardButton]]:
    rows = []
    if can_back:
        rows.append([_btn(BACK, cb(tok, "b"))])
    rows.append([_btn(PAUSE, cb(tok, "p"))])
    return rows


# ------------------------------------------------------------- клиент
def start_kb(tok: int, has_unfinished: bool) -> InlineKeyboardMarkup:
    if has_unfinished:
        rows = [[_btn("Продолжить с места остановки", cb(tok, "rs"))],
                [_btn("Начать заново", cb(tok, "rn"))]]
    else:
        rows = [[_btn("Начать", cb(tok, "st"))]]
    return InlineKeyboardMarkup(inline_keyboard=rows)


def question_kb(tok: int, q: Question, sel: list[int], *, can_back: bool, can_next: bool,
                can_skip: bool) -> InlineKeyboardMarkup:
    opts: list[InlineKeyboardButton] = []
    if q.type in (SINGLE, MULTI):
        for i, label in enumerate(q.options):
            mark = CHECK if q.type == MULTI and i in sel else ""
            opts.append(_btn(mark + label, cb(tok, "o", i)))
    elif q.type == TEXT:
        for i, label in enumerate(q.quick):
            opts.append(_btn(label, cb(tok, "o", i)))
    rows = _pack(opts)
    action: list[InlineKeyboardButton] = []
    if q.type == MULTI and sel:
        action.append(_btn("Готово", cb(tok, "d")))
    elif can_next:
        action.append(_btn("Далее", cb(tok, "n")))
    if can_skip:
        action.append(_btn("Пропустить", cb(tok, "k")))
    if action:
        rows.append(action)
    rows += _nav(tok, can_back)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def comment_kb(tok: int, asked: bool) -> InlineKeyboardMarkup:
    first = [_btn("Далее", cb(tok, "n"))]
    if not asked:
        first.insert(0, _btn("Добавить комментарий", cb(tok, "c")))
    rows = [first, [_btn(BACK, cb(tok, "b"))], [_btn(PAUSE, cb(tok, "p"))]]
    return InlineKeyboardMarkup(inline_keyboard=rows)


def voice_kb(tok: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [_btn("Верно", cb(tok, "v")), _btn("Перезаписать", cb(tok, "r"))]])


def review_kb(tok: int, items: list[tuple[str, int, str]]) -> InlineKeyboardMarkup:
    rows = [[_btn(f"✏️ {num}. {short}", cb(tok, "e", qid))] for qid, num, short in items]
    rows.append([_btn("Отправить", cb(tok, "x"))])
    rows += _nav(tok, True)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def contact_kb() -> ReplyKeyboardMarkup:
    return ReplyKeyboardMarkup(
        keyboard=[[KeyboardButton(text=SHARE_CONTACT, request_contact=True)],
                  [KeyboardButton(text=BACK), KeyboardButton(text=PAUSE)]],
        resize_keyboard=True, one_time_keyboard=False,
        input_field_placeholder="+998 90 123 45 67")


# -------------------------------------------------------------- админ
def write_btn(url: str) -> InlineKeyboardButton:
    return InlineKeyboardButton(text="Написать клиенту", url=url)


def write_kb(url: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[write_btn(url)]])


def admin_menu_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [_btn("Заявки", "a:l:0"), _btn("Поиск", "a:f")],
        [_btn("Незаконченные анкеты", "a:u:0")],
        [_btn("Статистика", "a:t"), _btn("Синхронизировать всё", "a:y")],
    ])


def status_kb(sid: int, current: str, url: str | None, *,
              back: str | None = None) -> InlineKeyboardMarkup:
    st = [_btn(("» " if code == current else "") + label, f"a:s:{sid}:{code}")
          for code, label in REQ_STATUSES.items()]
    rows = [st[:2], st[2:], [_btn("Скачать Word", f"a:w:{sid}")]]
    if url:
        rows.append([write_btn(url)])
    if back:
        rows.append([_btn(BACK, back)])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def list_kb(items: list[tuple[int, str]], page: int, pages: int,
            prefix: str) -> InlineKeyboardMarkup:
    rows = [[_btn(label, f"a:o:{sid}")] for sid, label in items]
    nav = []
    if page > 0:
        nav.append(_btn("◀️", f"a:{prefix}:{page - 1}"))
    if page < pages - 1:
        nav.append(_btn("▶️", f"a:{prefix}:{page + 1}"))
    if nav:
        rows.append(nav)
    rows.append([_btn("Меню", "a:m")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def menu_only_kb() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[_btn("Меню", "a:m")]])
