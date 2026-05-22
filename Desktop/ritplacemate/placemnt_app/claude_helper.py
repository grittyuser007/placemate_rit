from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from typing import Iterable, Optional


# ─────────────────────────────────────────────────────────────────────────────
# NVIDIA NIM (build.nvidia.com) — OpenAI-compatible chat completion endpoint.
# Shares API keys with the Rocky desktop assistant so rate limits aren't hit
# by both projects at once. Pick the right model per use case:
#   * conversational chat / chatbot        → nvidia/nemotron-3-super-120b-a12b
#   * structured JSON (matching, scoring)  → meta/llama-3.3-70b-instruct
# ─────────────────────────────────────────────────────────────────────────────

_NVIDIA_ENDPOINT = os.getenv(
    "NVIDIA_API_ENDPOINT",
    "https://integrate.api.nvidia.com/v1/chat/completions",
).strip()

# Chat (conversational) — used when no specific structured output is needed.
_DEFAULT_CHAT_MODEL = os.getenv(
    "NVIDIA_CHAT_MODEL", "nvidia/nemotron-3-super-120b-a12b"
).strip()

# JSON / structured — used for matching, interviewer question generation, etc.
_DEFAULT_JSON_MODEL = os.getenv(
    "NVIDIA_JSON_MODEL", "meta/llama-3.3-70b-instruct"
).strip()


def _nvidia_key(prefer_brain: bool = False) -> str:
    """Pick an NVIDIA API key. `prefer_brain=True` looks at the Llama 3.3
    planner key first (used by the JSON model)."""
    candidates = []
    if prefer_brain:
        candidates.extend(["NVIDIA_BRAIN_API_KEY", "ROCKY_NVIDIA_BRAIN_API_KEY"])
    candidates.extend([
        "NVIDIA_API_KEY",
        "ROCKY_NEMOTRON_API_KEY",
        "NEMOTRON_API_KEY",
        "ROCKY_NVIDIA_BRAIN_API_KEY",
        "NVIDIA_BRAIN_API_KEY",
    ])
    for name in candidates:
        val = (os.getenv(name) or "").strip()
        if val:
            return val
    return ""


def _resolve_model(requested: str) -> tuple[str, bool]:
    """Map legacy Gemini model names / defaults to the NVIDIA model that best
    fits the workload. Returns (model_name, prefer_brain_key).
    """
    name = (requested or "").strip().lower()
    # Legacy caller asking for Gemini Flash → treat as general chat.
    if not name or name.startswith("gemini"):
        return _DEFAULT_CHAT_MODEL, False
    # Caller explicitly asked for a specific NVIDIA model.
    if name.startswith(("nvidia/", "meta/", "qwen/", "deepseek-ai/")):
        prefer_brain = "llama" in name or "deepseek" in name
        return requested, prefer_brain
    # Anything else — default to JSON-friendly model; most non-chat callers
    # want structured output.
    return _DEFAULT_JSON_MODEL, True


async def ask_claude_fast(
    prompt: str,
    system_prompt: Optional[str] = None,
    model: str = "gemini-2.5-flash",
    max_tokens: int = 512,
) -> str:
    return await ask_claude(
        prompt=prompt,
        tools=[],
        permission_mode="default",
        system_prompt=system_prompt,
        model=model,
        max_tokens=max_tokens,
    )


def _normalize_tools(tools: Optional[Iterable[str]]) -> list[str]:
    if tools is None:
        return []
    return [str(tool).strip() for tool in tools if str(tool).strip()]


def _sanitize_messages(messages):
    """Nemotron's chat template / tokenizer is strict: it wants each message
    to have a string `content` (not None, not list) and will 400 if any turn is
    malformed. We also drop consecutive same-role turns so the user/assistant
    alternation survives a partially-saved or interrupted previous stream.
    """
    cleaned: list[dict] = []
    prev_role = None
    for msg in messages or []:
        if not isinstance(msg, dict):
            continue
        role = msg.get("role")
        if role not in ("system", "user", "assistant"):
            continue
        content = msg.get("content")
        if content is None:
            continue
        text = str(content).strip()
        if not text:
            continue
        if role == prev_role and role != "system":
            # Merge with the previous same-role turn instead of dropping.
            cleaned[-1] = {"role": role, "content": cleaned[-1]["content"] + "\n" + text}
            continue
        cleaned.append({"role": role, "content": text})
        prev_role = role
    return cleaned


def _nvidia_generate_messages(
    messages,
    model: str,
    max_tokens: int = 2048,
    temperature: float = 0.4,
) -> str:
    target_model, prefer_brain = _resolve_model(model)
    api_key = _nvidia_key(prefer_brain=prefer_brain)
    if not api_key:
        return (
            "NVIDIA API error: missing NVIDIA_API_KEY (or NVIDIA_BRAIN_API_KEY). "
            "Set one in backend/.env — reuse the same key the Rocky desktop app uses."
        )

    clean = _sanitize_messages(messages)
    if not clean:
        return "NVIDIA API error: empty or malformed message list"

    payload = {
        "model": target_model,
        "messages": clean,
        "max_tokens": int(max_tokens) if max_tokens else 2048,
        "temperature": float(temperature),
        "stream": False,
    }

    req = urllib.request.Request(
        _NVIDIA_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    attempts = 2
    data = None
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 429 and attempt < attempts - 1:
                time.sleep(0.8)
                continue
            return f"NVIDIA API error: HTTP {exc.code}: {body[:500]}"
        except Exception as exc:
            return f"NVIDIA API error: {exc}"

    if data is None:
        return "NVIDIA API error: empty response (request failed)"

    choices = data.get("choices") or []
    if not choices:
        return "NVIDIA API error: empty response (no choices)"
    message = choices[0].get("message") or {}
    content = str(message.get("content") or "").strip()
    if content:
        return content
    return "NVIDIA API error: empty message content"


def _nvidia_generate(
    prompt: str,
    system_prompt: Optional[str],
    model: str,
    max_tokens: int = 2048,
    temperature: float = 0.4,
) -> str:
    messages: list[dict] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})
    return _nvidia_generate_messages(
        messages=messages,
        model=model,
        max_tokens=max_tokens,
        temperature=temperature,
    )


async def ask_claude(
    prompt: str,
    tools: Optional[Iterable[str]] = None,
    permission_mode: str = "default",
    system_prompt: Optional[str] = None,
    model: str = "gemini-2.5-flash",
    max_tokens: int = 2048,
) -> str:
    _ = _normalize_tools(tools)
    _ = permission_mode
    return _nvidia_generate(
        prompt=prompt,
        system_prompt=system_prompt,
        model=model,
        max_tokens=max_tokens,
    )


def _parse_sse_delta(raw_line: bytes) -> Optional[str]:
    if not raw_line:
        return None
    if not raw_line.startswith(b"data:"):
        return None
    payload = raw_line[5:].strip()
    if not payload or payload == b"[DONE]":
        return None
    try:
        data = json.loads(payload.decode("utf-8"))
    except Exception:
        return None
    choices = data.get("choices") or []
    if not choices:
        return None
    delta = choices[0].get("delta") or {}
    content = delta.get("content")
    if isinstance(content, str) and content:
        return content
    return None


def nvidia_stream_messages(
    messages,
    model: str,
    max_tokens: int = 2048,
    temperature: float = 0.4,
):
    """Streaming variant of _nvidia_generate_messages. Yields text deltas as
    they arrive from the NVIDIA chat completion endpoint.

    Raises nothing — network/API failures are yielded as a single error string
    so the caller can surface them to the user without special-casing.
    """
    target_model, prefer_brain = _resolve_model(model)
    api_key = _nvidia_key(prefer_brain=prefer_brain)
    if not api_key:
        yield (
            "NVIDIA API error: missing NVIDIA_API_KEY (or NVIDIA_BRAIN_API_KEY). "
            "Set one in backend/.env."
        )
        return

    clean = _sanitize_messages(messages)
    if not clean:
        yield "NVIDIA API error: empty or malformed message list"
        return

    payload = {
        "model": target_model,
        "messages": clean,
        "max_tokens": int(max_tokens) if max_tokens else 2048,
        "temperature": float(temperature),
        "stream": True,
    }

    req = urllib.request.Request(
        _NVIDIA_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        },
        method="POST",
    )
    try:
        resp = urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        yield f"NVIDIA API error: HTTP {exc.code}: {body[:500]}"
        return
    except Exception as exc:
        yield f"NVIDIA API error: {exc}"
        return

    try:
        for raw in resp:
            line = raw.rstrip(b"\r\n")
            if not line:
                continue
            delta = _parse_sse_delta(line)
            if delta:
                yield delta
    finally:
        try:
            resp.close()
        except Exception:
            pass


def nvidia_stream(
    prompt: str,
    system_prompt: Optional[str],
    model: str,
    max_tokens: int = 2048,
    temperature: float = 0.4,
):
    """Backwards-compatible prompt+system wrapper over nvidia_stream_messages."""
    messages: list[dict] = []
    if system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": prompt})
    yield from nvidia_stream_messages(
        messages=messages,
        model=model,
        max_tokens=max_tokens,
        temperature=temperature,
    )
