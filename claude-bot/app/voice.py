"""Голосовые → текст. Только локально (faster-whisper), без внешних API."""
from __future__ import annotations

import asyncio
from pathlib import Path

_model = None


def _load(cfg):
    global _model
    if _model is None:
        from faster_whisper import WhisperModel

        _model = WhisperModel(cfg.whisper_model, device=cfg.whisper_device,
                              compute_type=cfg.whisper_compute)
    return _model


def _transcribe(cfg, path: Path) -> str:
    segments, _ = _load(cfg).transcribe(str(path), vad_filter=True)
    return " ".join(s.text.strip() for s in segments).strip()


async def transcribe(cfg, path: Path) -> str:
    return await asyncio.to_thread(_transcribe, cfg, path)
