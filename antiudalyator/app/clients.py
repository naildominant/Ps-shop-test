"""Разговор с клиентами (платная подписка) и кнопки Наиля: «Клиенты», /card, проверка чеков."""
import asyncio
import logging
import re
import time
from html import escape

from aiogram import Bot, F, Router
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import Command, CommandObject
from aiogram.types import (BusinessConnection, CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup,
                           KeyboardButton, Message, ReplyKeyboardMarkup)

from .config import settings
from .db import db
from .emoji import e
from .media import fmt_time, send_text
from .store import DAY, PAID_DAYS, PRICE, TRIAL_DAYS, clients

log = logging.getLogger(__name__)
client = Router(name="client")
client.message.filter(F.chat.type == "private", F.from_user.id != settings.owner_id)
client.callback_query.filter(F.data.startswith("c:"))
admin = Router(name="admin")
admin.message.filter(F.chat.type == "private", F.from_user.id == settings.owner_id)
admin.callback_query.filter(F.data.startswith("pay:"))

B_STATUS, B_STATS, B_PAUSE, B_RESUME = "ℹ️ Статус", "📊 Статистика", "⏸ Пауза", "▶️ Включить"
B_PAY, B_WIPE, B_CLIENTS = "💳 Оплатить", "🧹 Удалить мои копии", "👥 Клиенты"
KB = ReplyKeyboardMarkup(
    keyboard=[[KeyboardButton(text=B_STATUS), KeyboardButton(text=B_STATS)],
              [KeyboardButton(text=B_PAUSE), KeyboardButton(text=B_RESUME)],
              [KeyboardButton(text=B_PAY), KeyboardButton(text=B_WIPE)]],
    resize_keyboard=True, is_persistent=True)
PRICE_T = f"{PRICE:,}".replace(",", " ") + " сум"
HOW = ("<b>Как подключить:</b>\n"
       "1. Telegram → Настройки → Telegram для бизнеса → Чат-боты\n"
       "2. Впишите @{bot} и нажмите «Добавить»\n"
       "3. Выберите чаты\n\n"
       "Нет такого раздела? Нужен Telegram Premium.")
HELLO = (f"{{i}} <b>Антиудалятор</b>\n\nПоказывает сообщения, которые собеседник удалил или изменил: "
         f"текст, фото, голосовые, кружки.\n\n"
         f"<b>{TRIAL_DAYS} дней бесплатно</b>, потом {PRICE_T} в месяц.\n\n"
         f"<b>Что хранится:</b> копии сообщений из чатов, которые вы сами откроете боту. Через 7 дней они стираются, "
         f"удалить раньше можно кнопкой. Владельцу бота показываются ваше имя, оплата и число пойманных удалений, "
         f"без текстов сообщений.\n\nСогласны?")


def ikb(*rows) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=t, callback_data=d) for t, d in r] for r in rows])


ASK = ikb([("✅ Согласен, начать", "c:yes")])


def day(ts: int) -> str:
    return fmt_time(ts)


async def how(bot: Bot) -> str:
    return HOW.format(bot=(await bot.me()).username)


async def is_connected(uid: int) -> bool:
    conn = await db.last_connection(uid)
    return bool(conn and conn["enabled"])


async def hello(bot: Bot, uid: int) -> None:
    await send_text(bot, HELLO.format(i=e("💬")), chat_id=uid, reply_markup=ASK)


async def begin_trial(bot: Bot, c: dict) -> None:
    """Подключился и согласен → проба (один раз) и сообщение Наилю."""
    uid = c["user_id"]
    if await clients.start_trial(uid):
        c = await clients.get(uid)
        await send_text(bot, f"{e('✅')} <b>Бот подключён</b>\nРаботает до {day(c['until'])}. "
                             f"Если собеседник удалит или изменит сообщение, я пришлю его сюда.", chat_id=uid, reply_markup=KB)
        await send_text(bot, f"👤 Новый клиент: {title(c)}\nПроба до {day(c['until'])}")
    elif c["until"] > time.time():
        await send_text(bot, f"{e('✅')} Бот подключён, работает до {day(c['until'])}", chat_id=uid, reply_markup=KB)
    else:
        await send_text(bot, f"{e('✅')} Бот подключён, но подписка закончилась. Нажмите «{B_PAY}».", chat_id=uid, reply_markup=KB)


async def on_client_connection(bot: Bot, bc: BusinessConnection) -> None:
    c = await clients.touch(bc.user)
    if not bc.is_enabled:
        if c["consent_at"]:
            await send_text(bot, f"{e('❌')} Бот отключён, новые копии не сохраняются", chat_id=bc.user.id)
        return
    if not c["consent_at"]:
        return await hello(bot, bc.user.id)  # без согласия ничего не храним
    await begin_trial(bot, c)


def title(c: dict) -> str:
    return f"<b>{escape(c['name'] or 'Без имени')}</b>" + (f" @{escape(c['username'])}" if c["username"] else "")


async def status_text(bot: Bot, c: dict) -> str:
    uid, now = c["user_id"], time.time()
    if c["until"] > now:
        sub = f"Подписка: до {day(c['until'])}"
    elif c["trial_at"] or c["until"]:
        sub = f"Подписка закончилась, копии не сохраняются. Нажмите «{B_PAY}»"
    else:
        sub = f"Бесплатные {TRIAL_DAYS} дней начнутся, когда подключите бота"
    on = await is_connected(uid)
    note = f"{e('⏸')} на паузе" if c["paused"] else f"{e('▶️')} включены"
    return (f"{e('💬')} <b>Антиудалятор</b>\n\n"
            + (f"{e('✅')} Подключён" if on else f"{e('❌')} Не подключён") + f"\n{sub}\nУведомления: {note}"
            + ("" if on else "\n\n" + await how(bot)))


# ---------- клиент ----------
@client.callback_query(F.data == "c:yes")
async def cb_yes(q: CallbackQuery, bot: Bot) -> None:
    await q.answer()
    if q.from_user.id == settings.owner_id:
        return
    c = await clients.touch(q.from_user)
    if not c["consent_at"]:
        await clients.consent(c["user_id"], True)
        c = await clients.get(c["user_id"])
    if await is_connected(c["user_id"]):
        return await begin_trial(bot, c)
    await send_text(bot, f"{e('✅')} Отлично, остался один шаг.\n\n{await how(bot)}", chat_id=c["user_id"], reply_markup=KB)


@client.callback_query(F.data.in_({"c:wipe", "c:stop", "c:no"}))
async def cb_wipe(q: CallbackQuery, bot: Bot) -> None:
    await q.answer()
    uid = q.from_user.id
    if uid == settings.owner_id:
        return
    try:
        await q.message.edit_reply_markup(reply_markup=None)
    except (TelegramAPIError, AttributeError):
        pass
    if q.data == "c:no":
        return
    if q.data == "c:stop":
        await clients.consent(uid, False)  # сначала запрет, потом стирание: новое уже не запишется
    n = await clients.wipe(uid)
    tail = ("Новые больше не сохраняются. Вернуться: /start" if q.data == "c:stop"
            else "Новые сообщения сохраняются дальше.")
    await send_text(bot, f"{e('✅')} Копии удалены: {n}. {tail}", chat_id=uid)


@client.message(F.photo | F.document)
async def on_receipt(m: Message, bot: Bot) -> None:
    c = await clients.get(m.from_user.id)
    if not c or not c["consent_at"]:
        return await start(m, bot)
    if not c["await_pay"]:
        await send_text(bot, f"Если это чек, сначала нажмите «{B_PAY}» и пришлите его ещё раз.", chat_id=c["user_id"], reply_markup=KB)
        return
    pid = await clients.pay_new(c["user_id"])
    if pid is None:
        await send_text(bot, "Ваш чек уже на проверке, скоро отвечу.", chat_id=c["user_id"])
        return
    kb = ikb([("✅ Подтвердить", f"pay:ok:{pid}"), ("❌ Отклонить", f"pay:no:{pid}")])
    cap = f"💳 <b>Чек на {PRICE_T}</b>\n{title(c)}"
    try:
        if m.photo:
            await bot.send_photo(chat_id=settings.owner_id, photo=m.photo[-1].file_id, caption=cap, reply_markup=kb)
        else:
            await bot.send_document(chat_id=settings.owner_id, document=m.document.file_id, caption=cap, reply_markup=kb)
    except TelegramAPIError as exc:
        log.error("receipt not delivered: %s", type(exc).__name__)
        await clients.pay_drop(pid)
        await send_text(bot, "Не получилось передать чек, пришлите ещё раз.", chat_id=c["user_id"])
        return
    await send_text(bot, f"{e('✅')} Чек получил, проверяем. Напишу, когда подписка продлится.", chat_id=c["user_id"], reply_markup=KB)


@client.message()
async def start(m: Message, bot: Bot) -> None:
    c = await clients.touch(m.from_user)
    uid, t = c["user_id"], m.text or ""
    if not c["consent_at"]:
        return await hello(bot, uid)
    out = None
    if t == B_STATS:
        out = (f"{e('📊')} <b>Статистика</b>\nПоймано удалений: {c['deletes']}\nПоймано изменений: {c['edits']}\n"
               f"Копий хранится: {await clients.count_messages(uid)} (стираются через 7 дней)")
    elif t in (B_PAUSE, B_RESUME):
        await clients.set_paused(uid, t == B_PAUSE)
        out = (f"{e('⏸')} Уведомления выключены. Сообщения продолжают сохраняться." if t == B_PAUSE
               else f"{e('▶️')} Уведомления включены")
    elif t == B_PAY:
        card = await db.get_setting("card")
        if card:
            await clients.set_await_pay(uid, True)
            out = (f"💳 <b>{PRICE_T} за {PAID_DAYS} дней</b>\n\nПереведите на карту:\n<code>{escape(card)}</code>\n\n"
                   f"Потом пришлите сюда фото или файл чека.")
        else:
            out = "Оплата скоро появится, попробуйте позже."
            await send_text(bot, f"⚠️ {title(c)} хочет оплатить, но номера карты нет. Отправьте мне: /card номер и имя")
    elif t == B_WIPE:
        await send_text(bot, "Удалить все сохранённые копии ваших переписок? Вернуть их будет нельзя.", chat_id=uid,
                        reply_markup=ikb([("🧹 Удалить копии", "c:wipe")], [("🛑 Удалить и больше не сохранять", "c:stop")], [("Отмена", "c:no")]))
        return
    await send_text(bot, out or await status_text(bot, c), chat_id=uid, reply_markup=KB)


# ---------- Наиль ----------
@admin.message(F.text == B_CLIENTS)
@admin.message(Command("clients"))
async def cmd_clients(m: Message, bot: Bot) -> None:
    rows, paid, now = await clients.all(), await clients.paid(), time.time()
    live = [c for c in rows if c["until"] > now]
    lines = [f"👥 <b>Клиенты</b>: {len(rows)}, с подпиской {len(live)}", f"Оплачено всего: {sum(paid.values()):,} сум".replace(",", " ")]
    for c in rows:
        got = paid.get(c["user_id"], 0)
        if c["until"] > now:
            st = ("оплачено" if got else "проба") + f" до {day(c['until'])}"
        else:
            st = "закончилась" if c["until"] else "ещё не подключился"
        link = "" if await is_connected(c["user_id"]) or not c["until"] else " · бот отключён"
        money = f" · заплатил {got:,}".replace(",", " ") if got else ""
        lines.append(f"\n{title(c)}\n{st}{link}{money} · удалений: {c['deletes']}")
    buf = ""
    for ln in lines:
        if len(buf) + len(ln) > 3500:
            await send_text(bot, buf)
            buf = ""
        buf += ln + "\n"
    await send_text(bot, buf)


@admin.message(Command("card"))
async def cmd_card(m: Message, command: CommandObject, bot: Bot) -> None:
    val = (command.args or "").strip()
    if len(re.sub(r"\D", "", val)) < 16:
        have = await db.get_setting("card")
        await send_text(bot, ("Карта для оплаты сохранена. Поменять: " if have else "Карты пока нет. Добавить: ")
                        + "<code>/card номер и имя</code>")
        return
    await db.set_setting("card", val[:100])
    await send_text(bot, f"{e('✅')} Карта сохранена, клиенты увидят её по кнопке «{B_PAY}»:\n<code>{escape(val[:100])}</code>")


@admin.callback_query()
async def cb_pay(q: CallbackQuery, bot: Bot) -> None:
    if q.from_user.id != settings.owner_id:  # подтверждать оплату может только Наиль
        await q.answer("Нельзя", show_alert=True)
        return
    _, what, pid = q.data.split(":")
    ok = what == "ok"
    c = await clients.pay_decide(int(pid), ok)
    if c is None:
        await q.answer("Уже решено")
        return
    res = f"✅ Подтверждено, до {day(c['until'])}" if ok else "❌ Отклонено"
    await q.answer(res)
    try:
        await q.message.edit_caption(caption=f"💳 {title(c)}\n{res}", reply_markup=None)
    except (TelegramAPIError, AttributeError):
        pass
    await send_text(bot, f"{e('✅')} Оплата подтверждена. Подписка до {day(c['until'])}, спасибо!" if ok
                    else f"{e('❌')} Оплата не подтверждена. Проверьте перевод и пришлите чек ещё раз.", chat_id=c["user_id"], reply_markup=KB)


# ---------- напоминания об оплате ----------
async def remind_once(bot: Bot) -> None:
    now = time.time()
    for c in await clients.all():
        until, uid = c["until"], c["user_id"]
        if not until or not c["consent_at"]:
            continue
        if until <= now:
            mark, text = f"end:{until}", f"⏰ Подписка закончилась, копии больше не сохраняются.\n{PRICE_T} в месяц: нажмите «{B_PAY}»."
        elif until - now <= DAY:
            mark, text = f"day:{until}", f"⏰ Подписка закончится {day(until)}.\nПродлить за {PRICE_T}: нажмите «{B_PAY}»."
        else:
            continue
        if c["warned"] == mark:
            continue
        await clients.set_warned(uid, mark)
        await send_text(bot, text, chat_id=uid, reply_markup=KB)


async def remind_loop(bot: Bot) -> None:
    while True:
        try:
            await remind_once(bot)
        except Exception:  # noqa: BLE001
            log.exception("remind failed")
        await asyncio.sleep(600)
