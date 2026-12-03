"""Генерация Word-файла и разбивка длинного ТЗ."""
import io

from docx import Document

from docx_export import build_docx, docx_filename
from report import split_message, tz_html


def make_full(long: bool = False) -> dict:
    answers = {
        "name": {"choices": [], "text": "Иван", "skipped": False},
        "phone": {"choices": [], "text": "+998901234567", "skipped": False},
        "company": {"choices": [], "text": "Вода Плюс", "skipped": False},
        "links": {"choices": [], "text": "Нет", "skipped": False},
        "bot_type": {"choices": ["Доставка"], "text": "", "skipped": False},
        "goal": {"choices": [], "text": "Принимать заказы <быстро> " * (400 if long else 1),
                 "skipped": False},
        "dl_pay": {"choices": ["Click", "Payme"], "text": "и наличные", "skipped": False},
        "budget": {"choices": [], "text": "", "skipped": True},
    }
    return {
        "survey": {"id": 5, "user_id": 42, "status": "submitted", "req_status": "new",
                   "bot_type": "delivery", "submitted_at": "2026-12-03 10:00:00",
                   "updated_at": "2026-12-03 10:00:00", "created_at": "2026-12-03 09:50:00"},
        "client": {"user_id": 42, "username": "ivan"},
        "answers": answers,
        "attachments": [{"id": 1, "qid": "examples", "kind": "photo", "file_id": "x",
                         "file_name": None}],
    }


def test_docx_content():
    full = make_full()
    doc = Document(io.BytesIO(build_docx(full)))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "ТЗ на разработку Telegram-бота — Вода Плюс" in text
    assert "03.12.2026" in text
    assert "Вопросы по типу бота: Доставка" in text
    assert "Click, Payme\nКомментарий: и наличные" in text
    assert "Пропущено" in text
    assert "фото (вопрос 18. Примеры)" in text
    cells = [c.text for t in doc.tables for row in t.rows for c in row.cells]
    assert "Иван" in cells and "+998901234567" in cells
    assert docx_filename(full) == "TZ_5_Вода_Плюс.docx"


def test_html_is_escaped_and_split():
    full = make_full(long=True)
    html = tz_html(full)
    assert "&lt;быстро&gt;" in html
    parts = split_message(html)
    assert len(parts) > 1
    assert all(len(p) <= 4096 for p in parts)
    def squash(x: str) -> str:
        return "".join(x.split())
    assert squash("".join(parts)) == squash(html)
