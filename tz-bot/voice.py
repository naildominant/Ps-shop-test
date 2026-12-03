"""Расшифровка голосовых через OpenAI Whisper (whisper-1)."""
from __future__ import annotations

import logging

log = logging.getLogger(__name__)


class Transcriber:
    def __init__(self, api_key: str):
        self.client = None
        if api_key:
            from openai import AsyncOpenAI

            self.client = AsyncOpenAI(api_key=api_key, timeout=60, max_retries=1)

    @property
    def enabled(self) -> bool:
        return self.client is not None

    async def transcribe(self, data: bytes, filename: str = "voice.ogg") -> str | None:
        """Текст или None, если ключа нет или Whisper вернул ошибку."""
        if not self.client or not data:
            return None
        try:
            res = await self.client.audio.transcriptions.create(
                model="whisper-1", file=(filename, data), language="ru")
            text = (res.text or "").strip()
            return text or None
        except Exception:
            log.exception("Whisper: ошибка расшифровки")
            return None
