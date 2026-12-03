"""Сборка ТЗ из ответов: текст для Telegram, строки для таблицы."""
from __future__ import annotations

from datetime import datetime
from html import escape
from zoneinfo import ZoneInfo

from questions import (
    BUDGET_QID,
    COMPANY_QID,
    DEADLINE_QID,
    GOAL_QID,
    LINKS_QID,
    NAME_QID,
    PHONE_QID,
    SPHERE_QID,
    Question,
)
from survey import QUESTIONS, branch_title, position, sections

UNTRANSCRIBED = "голосовое сообщение (не расшифровано)"
TG_LIMIT = 4096

REQ_STATUSES = {
    "new": "🆕 Новый",
    "work": "🔧 В работе",
    "done": "✅ Сделано",
    "rejected": "Отказ",
}

KIND_LABELS = {
    "photo": "фото",
    "document": "документ",
    "video": "видео",
    "voice": "голосовое",
    "audio": "аудио",
    "video_note": "видеосообщение",
    "animation": "GIF",
}

EMPTY_TEXTS = {"", "нет", "-", "—"}


def fmt_dt(iso: str | None, tz: str = "Asia/Tashkent", with_time: bool = True) -> str:
    if not iso:
        return "—"
    dt = datetime.strptime(iso, "%Y-%m-%d %H:%M:%S").replace(tzinfo=ZoneInfo("UTC"))
    dt = dt.astimezone(ZoneInfo(tz))
    return dt.strftime("%d.%m.%Y %H:%M" if with_time else "%d.%m.%Y")


def has_value(ans: dict | None) -> bool:
    return bool(ans and not ans.get("skipped") and (ans.get("choices") or ans.get("text")))


def answer_text(ans: dict | None, nfiles: int = 0) -> str:
    """Ответ одной строкой/абзацем (без HTML)."""
    parts: list[str] = []
    if ans and ans.get("skipped"):
        parts.append("Пропущено")
    elif ans:
        choices = ans.get("choices") or []
        text = (ans.get("text") or "").strip()
        if choices:
            parts.append(", ".join(choices))
        if text:
            parts.append(f"Комментарий: {text}" if choices else text)
    if nfiles:
        parts.append(f"Приложено файлов: {nfiles}")
    return "\n".join(parts) or "—"


def plain(ans: dict | None) -> str:
    """Короткое значение для таблицы и заголовков."""
    if not has_value(ans):
        return ""
    choices = ans.get("choices") or []
    text = (ans.get("text") or "").strip()
    return ", ".join([*choices, text] if text else choices)


def files_by_q(attachments: list[dict]) -> dict[str, int]:
    out: dict[str, int] = {}
    for a in attachments:
        out[a["qid"]] = out.get(a["qid"], 0) + 1
    return out


def company_or_name(full: dict) -> str:
    company = plain(full["answers"].get(COMPANY_QID))
    if company.lower() not in EMPTY_TEXTS:
        return company
    return plain(full["answers"].get(NAME_QID)) or "Клиент"


def user_link(user_id: int, username: str | None) -> str:
    return f"https://t.me/{username}" if username else f"tg://user?id={user_id}"


def tg_line(client: dict) -> str:
    uname = client.get("username")
    return f"@{uname} (id {client['user_id']})" if uname else f"id {client['user_id']}"


def build_sections(full: dict) -> list[tuple[str, list[tuple[int, Question, str]]]]:
    """[(раздел, [(номер, вопрос, ответ)])] по ветке клиента."""
    branch = full["survey"].get("bot_type")
    files = files_by_q(full["attachments"])
    out = []
    for title, qs in sections(branch):
        rows = []
        for q in qs:
            num, _ = position(q.id, branch)
            rows.append((num, q, answer_text(full["answers"].get(q.id), files.get(q.id, 0))))
        out.append((title, rows))
    return out


def attachment_lines(full: dict) -> list[str]:
    branch = full["survey"].get("bot_type")
    lines = []
    for i, a in enumerate(full["attachments"], 1):
        q = QUESTIONS.get(a["qid"])
        num, _ = position(a["qid"], branch)
        where = f"вопрос {num}. {q.short}" if q else a["qid"]
        name = f", {a['file_name']}" if a.get("file_name") else ""
        lines.append(f"{i}. {KIND_LABELS.get(a['kind'], a['kind'])}{name} ({where})")
    return lines


def tz_html(full: dict, tz: str = "Asia/Tashkent", header: str | None = None) -> str:
    sv, client = full["survey"], full["client"]
    status = REQ_STATUSES.get(sv.get("req_status") or "new", "")
    if header is None:
        header = (f"ТЗ №{sv['id']}: {company_or_name(full)}" if sv["status"] == "submitted"
                  else f"Анкета №{sv['id']} (не завершена)")
    lines = [f"<b>{escape(header)}</b>"]
    if sv["status"] == "submitted":
        lines.append(f"Дата: {fmt_dt(sv.get('submitted_at'), tz)}")
        lines.append(f"Статус: {status}")
    else:
        lines.append(f"Последняя активность: {fmt_dt(sv.get('updated_at'), tz)}")
    lines.append(f"Telegram: {escape(tg_line(client))}")
    for title, rows in build_sections(full):
        lines.append("")
        lines.append(f"<b>{escape(title)}</b>")
        for num, q, ans in rows:
            lines.append(f"<b>{num}. {escape(q.short)}:</b> {escape(ans)}")
    att = attachment_lines(full)
    if att:
        lines.append("")
        lines.append("<b>Приложенные файлы</b>")
        lines.extend(escape(x) for x in att)
    return "\n".join(lines)


def split_message(text: str, limit: int = TG_LIMIT - 96) -> list[str]:
    """Разбивка по строкам, чтобы не превысить лимит Telegram."""
    parts: list[str] = []
    buf = ""
    for line in text.split("\n"):
        while len(line) > limit:  # очень длинный ответ без переносов
            if buf:
                parts.append(buf)
                buf = ""
            cut = line.rfind(" ", 0, limit)
            if cut <= limit // 2:
                cut = limit
                amp = line.rfind("&", 0, cut)
                if amp != -1 and ";" not in line[amp:cut]:
                    cut = amp  # не разрывать &lt; и подобные
            parts.append(line[:cut])
            line = line[cut:].lstrip()
        candidate = f"{buf}\n{line}" if buf else line
        if len(candidate) > limit:
            parts.append(buf)
            buf = line
        else:
            buf = candidate
    if buf.strip():
        parts.append(buf)
    return parts or [""]


SHEET_HEADER = ["№", "Дата", "Имя", "Телефон", "Компания", "Соцсети и сайт", "Тип бота",
                "Сфера", "Бюджет", "Сроки", "Статус", "Краткое содержание"]


def sheet_row(full: dict, tz: str = "Asia/Tashkent") -> list[str]:
    sv, ans = full["survey"], full["answers"]
    summary = plain(ans.get(GOAL_QID))
    if len(summary) > 300:
        summary = summary[:297] + "..."
    return [
        str(sv["id"]),
        fmt_dt(sv.get("submitted_at") or sv.get("created_at"), tz),
        plain(ans.get(NAME_QID)),
        plain(ans.get(PHONE_QID)),
        plain(ans.get(COMPANY_QID)),
        plain(ans.get(LINKS_QID)),
        branch_title(sv.get("bot_type")),
        plain(ans.get(SPHERE_QID)),
        plain(ans.get(BUDGET_QID)),
        plain(ans.get(DEADLINE_QID)),
        REQ_STATUSES.get(sv.get("req_status") or "new", ""),
        summary,
    ]
