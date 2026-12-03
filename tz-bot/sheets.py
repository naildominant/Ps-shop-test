"""Выгрузка заявок в Google Таблицу (gspread + сервисный аккаунт).

Ошибки Google записываются в лог и не останавливают бота.
"""
from __future__ import annotations

import asyncio
import logging
import os

from report import SHEET_HEADER

log = logging.getLogger(__name__)


class Sheets:
    def __init__(self, credentials_path: str, sheet_id: str):
        self.credentials_path = credentials_path
        self.sheet_id = sheet_id
        self._ws = None
        self._lock = asyncio.Lock()

    @property
    def enabled(self) -> bool:
        return bool(self.sheet_id and self.credentials_path
                    and os.path.isfile(self.credentials_path))

    def _worksheet(self):
        if self._ws is None:
            import gspread

            gc = gspread.service_account(filename=self.credentials_path)
            ws = gc.open_by_key(self.sheet_id).sheet1
            if ws.row_values(1) != SHEET_HEADER:
                ws.update(values=[SHEET_HEADER], range_name="A1")
            self._ws = ws
        return self._ws

    def _upsert_sync(self, row: list[str]) -> None:
        ws = self._worksheet()
        ids = ws.col_values(1)
        if row[0] in ids:
            r = ids.index(row[0]) + 1
            ws.update(values=[row], range_name=f"A{r}", value_input_option="RAW")
        else:
            ws.append_row(row, value_input_option="RAW")

    def _sync_all_sync(self, rows: list[list[str]]) -> None:
        ws = self._worksheet()
        ws.clear()
        ws.update(values=[SHEET_HEADER, *rows], range_name="A1", value_input_option="RAW")

    async def upsert(self, row: list[str]) -> bool:
        if not self.enabled:
            return False
        async with self._lock:
            try:
                await asyncio.to_thread(self._upsert_sync, row)
                return True
            except Exception:
                log.exception("Google Sheets: не удалось записать заявку %s", row[0])
                self._ws = None
                return False

    async def sync_all(self, rows: list[list[str]]) -> bool:
        if not self.enabled:
            return False
        async with self._lock:
            try:
                await asyncio.to_thread(self._sync_all_sync, rows)
                return True
            except Exception:
                log.exception("Google Sheets: ошибка полной синхронизации")
                self._ws = None
                return False
