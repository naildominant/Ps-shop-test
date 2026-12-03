"""Админ-панель: заявки, поиск, статусы, незаконченные анкеты, статистика, Google Таблица."""
from __future__ import annotations

import logging
import math
from html import escape

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command, Filter, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import CallbackQuery, InlineKeyboardMarkup, Message, TelegramObject

import keyboards as kb
import notify
from config import Settings
from db import Database
from report import REQ_STATUSES, fmt_dt, sheet_row
from sheets import Sheets
from survey import BRANCH_BY_CODE, branch_title

log = logging.getLogger(__name__)
router = Router(name="admin")
PAGE = 5


class AdminSt(StatesGroup):
    search = State()


class IsAdmin(Filter):
    async def __call__(self, event: TelegramObject, settings: Settings) -> bool:
        user = getattr(event, "from_user", None)
        return settings.is_admin(user.id if user else None)


router.message.filter(IsAdmin())
router.callback_query.filter(IsAdmin())


async def _show(call: CallbackQuery, text: str, markup: InlineKeyboardMarkup) -> None:
    try:
        await call.message.edit_text(text, reply_markup=markup, disable_web_page_preview=True)
    except TelegramBadRequest as e:
        if "not modified" not in str(e):
            await call.message.answer(text, reply_markup=markup, disable_web_page_preview=True)


async def _menu_text(db: Database) -> str:
    return ("<b>Панель администратора</b>\n"
            f"Заявок: {await db.count_submitted()}\n"
            f"Незаконченных анкет: {await db.count_unfinished()}")


@router.message(Command("admin"))
async def cmd_admin(message: Message, db: Database, state: FSMContext) -> None:
    if await state.get_state() == AdminSt.search.state:
        await state.set_state(None)
    await message.answer(await _menu_text(db), reply_markup=kb.admin_menu_kb())


@router.callback_query(F.data == "a:m")
async def cb_menu(call: CallbackQuery, db: Database, state: FSMContext) -> None:
    await call.answer()
    if await state.get_state() == AdminSt.search.state:
        await state.set_state(None)
    await _show(call, await _menu_text(db), kb.admin_menu_kb())


def _item(sv: dict, settings: Settings) -> str:
    name = escape(sv.get("name") or "Без имени")
    company = escape(sv.get("company") or "—")
    status = REQ_STATUSES.get(sv.get("req_status") or "new", "")
    date = fmt_dt(sv.get("submitted_at") or sv.get("updated_at"), settings.timezone)
    if sv["status"] != "submitted":
        status = "не завершена"
    return (f"<b>№{sv['id']}. {name}</b> · {company}\n"
            f"{escape(branch_title(sv.get('bot_type')))} · {date} · {status}")


def _buttons(rows: list[dict]) -> list[tuple[int, str]]:
    return [(sv["id"], f"№{sv['id']} {(sv.get('name') or 'Без имени')[:28]}") for sv in rows]


@router.callback_query(F.data.startswith("a:l:"))
async def cb_list(call: CallbackQuery, db: Database, settings: Settings) -> None:
    await call.answer()
    page = int(call.data.split(":")[2] or 0)
    total = await db.count_submitted()
    pages = max(1, math.ceil(total / PAGE))
    page = min(max(page, 0), pages - 1)
    rows = await db.list_submitted(page * PAGE, PAGE)
    if not rows:
        await _show(call, "Заявок пока нет.", kb.menu_only_kb())
        return
    text = f"<b>Заявки</b> · стр. {page + 1} из {pages}\n\n" + "\n\n".join(
        _item(sv, settings) for sv in rows)
    await _show(call, text, kb.list_kb(_buttons(rows), page, pages, "l"))


@router.callback_query(F.data.startswith("a:u:"))
async def cb_unfinished(call: CallbackQuery, db: Database, settings: Settings) -> None:
    await call.answer()
    page = int(call.data.split(":")[2] or 0)
    total = await db.count_unfinished()
    pages = max(1, math.ceil(total / PAGE))
    page = min(max(page, 0), pages - 1)
    rows = await db.list_unfinished(page * PAGE, PAGE)
    if not rows:
        await _show(call, "Незаконченных анкет нет.", kb.menu_only_kb())
        return
    blocks = []
    for sv in rows:
        client = await db.get_client(sv["user_id"])
        uname = f"@{client['username']}" if client.get("username") else f"id {sv['user_id']}"
        paused = " · пауза" if sv["status"] == "paused" else ""
        blocks.append(
            f"<b>№{sv['id']}. {escape(sv.get('name') or 'Без имени')}</b> · "
            f"{escape(sv.get('phone') or '—')} · {escape(uname)}\n"
            f"Остановился: {escape(notify.where_stopped(sv))}\n"
            f"Активность: {fmt_dt(sv['updated_at'], settings.timezone)}{paused}")
    text = f"<b>Незаконченные анкеты</b> · стр. {page + 1} из {pages}\n\n" + "\n\n".join(blocks)
    await _show(call, text, kb.list_kb(_buttons(rows), page, pages, "u"))


@router.callback_query(F.data.startswith("a:o:"))
async def cb_open(call: CallbackQuery, bot: Bot, db: Database, settings: Settings) -> None:
    await call.answer()
    full = await db.get_full(int(call.data.split(":")[2]))
    if not full:
        await call.message.answer("Заявка не найдена.")
        return
    back = "a:l:0" if full["survey"]["status"] == "submitted" else "a:u:0"
    await notify.send_tz_text(bot, call.message.chat.id, full, settings,
                              notify.tz_markup(full, back=back))


@router.callback_query(F.data.startswith("a:s:"))
async def cb_status(call: CallbackQuery, bot: Bot, db: Database, settings: Settings,
                    sheets: Sheets) -> None:
    _, _, sid, code = call.data.split(":")
    if code not in REQ_STATUSES:
        await call.answer()
        return
    sid_i = int(sid)
    await db.set_fields(sid_i, req_status=code)
    await call.answer(f"Статус: {REQ_STATUSES[code]}")
    full = await db.get_full(sid_i)
    if not full:
        return
    markup = call.message.reply_markup
    back = None
    if markup:
        for row in markup.inline_keyboard:
            for b in row:
                if b.callback_data and b.callback_data[:4] in ("a:l:", "a:u:"):
                    back = b.callback_data
    await notify.safe_edit_markup(bot, call.message.chat.id, call.message.message_id,
                                  notify.tz_markup(full, back=back))
    if full["survey"]["status"] == "submitted":
        ok = await sheets.upsert(sheet_row(full, settings.timezone))
        if sheets.enabled and not ok:
            await call.message.answer("Статус изменён, но Google Таблица не обновилась. "
                                      "Подробности в логе.")


@router.callback_query(F.data.startswith("a:w:"))
async def cb_word(call: CallbackQuery, bot: Bot, db: Database, settings: Settings) -> None:
    await call.answer("Готовлю файл")
    full = await db.get_full(int(call.data.split(":")[2]))
    if full:
        await notify.send_docx(bot, call.message.chat.id, full, settings)


@router.callback_query(F.data == "a:f")
async def cb_search(call: CallbackQuery, state: FSMContext) -> None:
    await call.answer()
    await state.set_state(AdminSt.search)
    await _show(call, "Введите имя, телефон или название компании.", kb.menu_only_kb())


@router.message(StateFilter(AdminSt.search), F.text)
async def on_search(message: Message, db: Database, settings: Settings,
                    state: FSMContext) -> None:
    await state.set_state(None)
    query = message.text.strip()
    rows = await db.search(query)
    if not rows:
        await message.answer(f"По запросу «{escape(query)}» ничего не найдено.",
                             reply_markup=kb.admin_menu_kb())
        return
    text = f"<b>Найдено: {len(rows)}</b>\n\n" + "\n\n".join(_item(sv, settings) for sv in rows)
    await message.answer(text, reply_markup=kb.list_kb(_buttons(rows), 0, 1, "l"))


@router.callback_query(F.data == "a:t")
async def cb_stats(call: CallbackQuery, db: Database, settings: Settings) -> None:
    await call.answer()
    s = await db.stats(settings.abandon_minutes)
    lines = ["<b>Статистика</b>",
             f"Начали: {s['started']}",
             f"Закончили: {s['finished']}",
             f"Бросили: {s['abandoned']}",
             f"Заполняют сейчас: {s['in_progress']}",
             "", "<b>По типам ботов</b> (начали / закончили)"]
    order = [*BRANCH_BY_CODE.keys(), ""]
    for code in order:
        slot = s["by_type"].get(code)
        if slot:
            title = BRANCH_BY_CODE[code].title if code else "Тип не выбран"
            lines.append(f"{escape(title)}: {slot['started']} / {slot['finished']}")
    if not s["by_type"]:
        lines.append("Пока нет данных.")
    await _show(call, "\n".join(lines), kb.menu_only_kb())


@router.callback_query(F.data == "a:y")
async def cb_sync(call: CallbackQuery, db: Database, settings: Settings,
                  sheets: Sheets) -> None:
    if not sheets.enabled:
        await call.answer()
        await _show(call, "Google Таблица не настроена: укажите GOOGLE_CREDENTIALS_PATH и "
                          "GOOGLE_SHEET_ID в .env.", kb.menu_only_kb())
        return
    await call.answer("Синхронизирую")
    rows = []
    for sv in await db.all_submitted():
        full = await db.get_full(sv["id"])
        rows.append(sheet_row(full, settings.timezone))
    ok = await sheets.sync_all(rows)
    text = (f"Google Таблица обновлена. Заявок: {len(rows)}." if ok else
            "Не удалось обновить Google Таблицу. Подробности в логе.")
    await _show(call, text, kb.menu_only_kb())
