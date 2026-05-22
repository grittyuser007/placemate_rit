#!/usr/bin/env python3
"""NVIDIA Riva TTS fallback for placement_app.

Called from backend/src/server.js via `execFile` when Gemini TTS fails.
Reads UTF-8 text from stdin, writes WAV audio bytes to stdout.

Env vars (fallback chain for the key):
  NVIDIA_TTS_API_KEY / NVIDIA_API_KEY / NVIDIA_BRAIN_API_KEY
Other knobs:
  NVIDIA_TTS_SERVER         (default grpc.nvcf.nvidia.com:443)
  NVIDIA_TTS_FUNCTION_ID    (NVCF function id for Magpie)
  NVIDIA_TTS_VOICE          (default Magpie-Multilingual.EN-US.Aria)
  NVIDIA_TTS_LANGUAGE       (default en-US)
  NVIDIA_TTS_SAMPLE_RATE    (default 22050)

Requires: pip install nvidia-riva-client
"""
from __future__ import annotations

import io
import os
import sys
import wave


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def _resolve_key() -> str:
    for name in (
        "NVIDIA_TTS_API_KEY",
        "ROCKY_NVIDIA_TTS_API_KEY",
        "NVIDIA_API_KEY",
        "NVIDIA_BRAIN_API_KEY",
        "ROCKY_NEMOTRON_API_KEY",
    ):
        val = _env(name)
        if val:
            return val
    return ""


def _default_function_id() -> str:
    # NVCF function id for Magpie-Multilingual TTS.
    return _env("NVIDIA_TTS_FUNCTION_ID", "877104f7-e885-42b9-8de8-f6e4c6303969")


def synthesize(text: str) -> bytes:
    import riva.client

    api_key = _resolve_key()
    if not api_key:
        raise RuntimeError("NVIDIA_TTS_API_KEY (or NVIDIA_API_KEY) is not set.")

    server = _env("NVIDIA_TTS_SERVER", "grpc.nvcf.nvidia.com:443")
    function_id = _default_function_id()
    voice = _env("NVIDIA_TTS_VOICE", "Magpie-Multilingual.EN-US.Aria")
    language = _env("NVIDIA_TTS_LANGUAGE", "en-US")
    try:
        sample_rate = int(_env("NVIDIA_TTS_SAMPLE_RATE", "22050"))
    except ValueError:
        sample_rate = 22050

    metadata = [
        ("function-id", function_id),
        ("authorization", f"Bearer {api_key}"),
    ]
    auth = riva.client.Auth(
        uri=server,
        use_ssl=True,
        metadata_args=metadata,
    )
    service = riva.client.SpeechSynthesisService(auth)

    pcm = b""
    response_iter = service.synthesize_online(
        text=text,
        voice_name=voice,
        language_code=language,
        encoding=riva.client.AudioEncoding.LINEAR_PCM,
        sample_rate_hz=sample_rate,
    )
    for chunk in response_iter:
        if getattr(chunk, "audio", None):
            pcm += chunk.audio

    if not pcm:
        raise RuntimeError("Riva returned empty audio.")

    # Wrap PCM in a WAV container so the browser can play it.
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm)
    return buf.getvalue()


def main() -> int:
    text = sys.stdin.read().strip()
    if not text:
        sys.stderr.write("riva_tts: empty input text\n")
        return 2
    try:
        wav_bytes = synthesize(text)
    except Exception as exc:
        sys.stderr.write(f"riva_tts error: {exc}\n")
        return 1
    sys.stdout.buffer.write(wav_bytes)
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
