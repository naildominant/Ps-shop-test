"""Word-файл с ТЗ (python-docx)."""
from __future__ import annotations

import io
import re

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt, RGBColor

from report import attachment_lines, build_sections, company_or_name, fmt_dt, tg_line

GREY = RGBColor(0x59, 0x59, 0x59)


def docx_filename(full: dict) -> str:
    name = re.sub(r"[^\w\-]+", "_", company_or_name(full), flags=re.UNICODE).strip("_")
    return f"TZ_{full['survey']['id']}_{name[:40] or 'client'}.docx"


def build_docx(full: dict, tz: str = "Asia/Tashkent") -> bytes:
    sv, client = full["survey"], full["client"]
    doc = Document()
    style = doc.styles["Normal"]
    style.font.name = "Calibri"
    style.font.size = Pt(11)

    doc.add_heading(f"ТЗ на разработку Telegram-бота — {company_or_name(full)}", level=0)
    meta = doc.add_paragraph()
    run = meta.add_run(
        f"Дата: {fmt_dt(sv.get('submitted_at') or sv.get('updated_at'), tz)}    "
        f"Заявка №{sv['id']}    Telegram: {tg_line(client)}")
    run.font.color.rgb = GREY
    run.font.size = Pt(10)

    for title, rows in build_sections(full):
        doc.add_heading(title, level=1)
        if title == "Контакты":
            table = doc.add_table(rows=0, cols=2)
            table.style = "Light Grid Accent 1"
            for _num, q, ans in rows:
                cells = table.add_row().cells
                cells[0].text = q.short
                cells[1].text = ans
                for p in cells[0].paragraphs:
                    for r in p.runs:
                        r.bold = True
            continue
        for num, q, ans in rows:
            p = doc.add_paragraph()
            p.paragraph_format.space_after = Pt(2)
            head = p.add_run(f"{num}. {q.text}")
            head.bold = True
            body = doc.add_paragraph(ans)
            body.paragraph_format.space_after = Pt(8)
            if ans in ("—", "Пропущено"):
                for r in body.runs:
                    r.font.color.rgb = GREY

    doc.add_heading("Приложенные файлы", level=1)
    lines = attachment_lines(full)
    if lines:
        for line in lines:
            doc.add_paragraph(line, style="List Number")
        note = doc.add_paragraph("Сами файлы отправлены в Telegram отдельными сообщениями.")
        note.runs[0].font.color.rgb = GREY
    else:
        doc.add_paragraph("Нет")

    footer = doc.sections[0].footer.paragraphs[0]
    footer.text = f"Заявка №{sv['id']}"
    footer.alignment = WD_ALIGN_PARAGRAPH.RIGHT

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
