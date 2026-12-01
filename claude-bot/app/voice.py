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


def decode_audio(path: Path, sr: int = 16000):
    """Своя расшифровка аудио в 16 кГц моно float32.
    Встроенная в faster-whisper ломается на новых PyAV (metadata_errors убран)."""
    import av
    import numpy as np

    chunks = []
    resampler = av.AudioResampler(format="s16", layout="mono", rate=sr)
    with av.open(str(path), mode="r") as container:
        stream = container.streams.audio[0]
        for frame in container.decode(stream):
            for f in resampler.resample(frame):
                chunks.append(f.to_ndarray().reshape(-1))
        for f in resampler.resample(None):  # остаток буфера
            chunks.append(f.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def _transcribe(cfg, path: Path) -> str:
    segments, _ = _load(cfg).transcribe(decode_audio(path), vad_filter=True)
    return " ".join(s.text.strip() for s in segments).strip()


async def transcribe(cfg, path: Path) -> str:
    return await asyncio.to_thread(_transcribe, cfg, path)
