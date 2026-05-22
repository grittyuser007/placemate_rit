"""
Lightweight RAG layer used ONLY by the chatbot.

Flow:
  1. On import, load rag_knowledge.json (the knowledge base) and check its hash
     against the on-disk embedding cache (rag_cache/embeddings.json).
  2. If the KB changed or the cache is missing, (re-)embed every chunk via the
     NVIDIA NIM embeddings endpoint and persist the result.
  3. retrieve(query, top_k=4) embeds the query and returns the top_k chunks by
     cosine similarity, each as a dict {id, title, content, score}.

Design choices:
  * No numpy — cosine is tiny and pure-Python keeps this dependency-free.
  * No vector DB — the KB is ~30 small chunks. Linear scan is ~microseconds.
  * Separate embed endpoint / env vars from chat so the chatbot doesn't break
    if only the chat key is rotated.
  * Embedding failures never crash the chatbot — retrieve() returns [] and the
    caller falls back to the live DB-context prompt it used before RAG existed.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import urllib.error
import urllib.request
from typing import Any

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
_KB_PATH = os.path.join(_THIS_DIR, "rag_knowledge.json")
_CACHE_DIR = os.path.join(_THIS_DIR, "rag_cache")
_CACHE_PATH = os.path.join(_CACHE_DIR, "embeddings.json")

_EMBED_ENDPOINT = os.getenv(
    "NVIDIA_EMBED_ENDPOINT",
    "https://integrate.api.nvidia.com/v1/embeddings",
).strip()
_EMBED_MODEL = os.getenv("NVIDIA_EMBED_MODEL", "nvidia/nv-embedqa-e5-v5").strip()


def _log(msg: str) -> None:
    print(f"[RAG] {msg}", file=sys.stderr)


def _embed_key() -> str:
    for name in ("NVIDIA_EMBED_API_KEY", "NVIDIA_API_KEY", "NVIDIA_BRAIN_API_KEY"):
        val = (os.getenv(name) or "").strip()
        if val:
            return val
    return ""


def _load_kb() -> list[dict]:
    try:
        with open(_KB_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        _log(f"knowledge base missing at {_KB_PATH}")
        return []
    except Exception as e:
        _log(f"failed to read KB: {e}")
        return []
    out: list[dict] = []
    for i, entry in enumerate(data or []):
        if not isinstance(entry, dict):
            continue
        content = str(entry.get("content") or "").strip()
        if not content:
            continue
        out.append({
            "id": str(entry.get("id") or f"chunk_{i}"),
            "title": str(entry.get("title") or "").strip(),
            "content": content,
        })
    return out


def _kb_hash(kb: list[dict]) -> str:
    h = hashlib.sha256()
    h.update(_EMBED_MODEL.encode("utf-8"))
    h.update(b"\0")
    for entry in kb:
        h.update(entry["id"].encode("utf-8"))
        h.update(b"\0")
        h.update(entry["title"].encode("utf-8"))
        h.update(b"\0")
        h.update(entry["content"].encode("utf-8"))
        h.update(b"\0\0")
    return h.hexdigest()


def _embed_batch(texts: list[str], input_type: str) -> list[list[float]]:
    """Call NVIDIA NIM embeddings endpoint. input_type must be 'query' or 'passage'."""
    api_key = _embed_key()
    if not api_key:
        raise RuntimeError(
            "NVIDIA embed key missing — set NVIDIA_EMBED_API_KEY (or reuse NVIDIA_API_KEY) in backend/.env"
        )
    payload = {
        "model": _EMBED_MODEL,
        "input": texts,
        "input_type": input_type,
        "encoding_format": "float",
        "truncate": "END",
    }
    req = urllib.request.Request(
        _EMBED_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    rows = data.get("data") or []
    # NVIDIA returns {"data": [{"embedding": [...], "index": N}, ...]} — sort by
    # index so outputs align with input order regardless of server reordering.
    rows.sort(key=lambda r: r.get("index", 0))
    return [list(r.get("embedding") or []) for r in rows]


def _load_cache() -> dict | None:
    try:
        with open(_CACHE_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return None
    except Exception as e:
        _log(f"cache read failed, will rebuild: {e}")
        return None


def _save_cache(cache: dict) -> None:
    os.makedirs(_CACHE_DIR, exist_ok=True)
    tmp = _CACHE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cache, f)
    os.replace(tmp, _CACHE_PATH)


# Module-level state: populated on first retrieve() call, or by prewarm().
# We don't do any network work at import time so `python -c "import rag"` is
# fast and the chatbot server doesn't pay the embed cost until the first query.
_STATE: dict[str, Any] = {
    "kb": None,           # list[dict]
    "kb_hash": None,      # str
    "embeddings": None,   # list[list[float]]
    "init_error": None,   # str or None — last init failure, surfaced to logs
}


def _cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    na = 0.0
    nb = 0.0
    for x, y in zip(a, b):
        dot += x * y
        na += x * x
        nb += y * y
    if na <= 0 or nb <= 0:
        return 0.0
    return dot / (math.sqrt(na) * math.sqrt(nb))


def _ensure_initialized() -> bool:
    if _STATE["embeddings"] is not None:
        return True

    kb = _load_kb()
    if not kb:
        _STATE["init_error"] = "knowledge base is empty"
        return False

    kb_hash = _kb_hash(kb)
    cache = _load_cache()

    if cache and cache.get("hash") == kb_hash and isinstance(cache.get("embeddings"), list):
        cached_embeddings = cache["embeddings"]
        if len(cached_embeddings) == len(kb):
            _STATE["kb"] = kb
            _STATE["kb_hash"] = kb_hash
            _STATE["embeddings"] = cached_embeddings
            _log(f"loaded {len(kb)} embeddings from cache")
            return True

    _log(f"embedding {len(kb)} KB chunks with {_EMBED_MODEL}…")
    texts = [f"{e['title']}. {e['content']}" for e in kb]
    try:
        embeddings = _embed_batch(texts, input_type="passage")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:400]
        err = f"embed HTTP {exc.code}: {body}"
        _STATE["init_error"] = err
        _log(err)
        return False
    except Exception as e:
        _STATE["init_error"] = str(e)
        _log(f"embed failed: {e}")
        return False

    if len(embeddings) != len(kb) or any(not v for v in embeddings):
        _STATE["init_error"] = "embed response shape mismatch"
        _log("embed returned fewer vectors than chunks")
        return False

    _STATE["kb"] = kb
    _STATE["kb_hash"] = kb_hash
    _STATE["embeddings"] = embeddings
    _STATE["init_error"] = None
    try:
        _save_cache({"hash": kb_hash, "model": _EMBED_MODEL, "embeddings": embeddings})
    except Exception as e:
        _log(f"cache save failed (non-fatal): {e}")
    _log(f"ready — {len(kb)} chunks indexed")
    return True


def retrieve(query: str, top_k: int = 4, min_score: float = 0.25) -> list[dict]:
    """Return up to top_k KB chunks most relevant to the query. Empty on failure.

    min_score filters out weakly related hits so we don't dilute the prompt with
    chunks that scored low across the board (can happen for off-topic queries
    the KB has no real answer for).
    """
    q = (query or "").strip()
    if not q:
        return []

    if not _ensure_initialized():
        return []

    try:
        q_vec_list = _embed_batch([q], input_type="query")
    except Exception as e:
        _log(f"query embed failed: {e}")
        return []
    if not q_vec_list or not q_vec_list[0]:
        return []
    q_vec = q_vec_list[0]

    kb = _STATE["kb"] or []
    kb_vecs = _STATE["embeddings"] or []
    scored = []
    for entry, vec in zip(kb, kb_vecs):
        score = _cosine(q_vec, vec)
        if score >= min_score:
            scored.append((score, entry))
    scored.sort(key=lambda x: x[0], reverse=True)

    out: list[dict] = []
    for score, entry in scored[: max(1, int(top_k))]:
        out.append({
            "id": entry["id"],
            "title": entry["title"],
            "content": entry["content"],
            "score": round(float(score), 4),
        })
    return out


def prewarm() -> bool:
    """Force initialization up front. Useful for a `python rag.py --prewarm` run
    after editing the KB so the first real chatbot query doesn't pay the cost."""
    return _ensure_initialized()


def _cli() -> None:
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help"):
        print("Usage: python rag.py --prewarm | --query 'your question' [--k 4]")
        return
    if args[0] == "--prewarm":
        ok = prewarm()
        print(json.dumps({"ok": ok, "error": _STATE.get("init_error")}))
        return
    if args[0] == "--query":
        if len(args) < 2:
            print("Usage: python rag.py --query 'your question' [--k 4]")
            return
        query = args[1]
        k = 4
        if "--k" in args:
            try:
                k = int(args[args.index("--k") + 1])
            except Exception:
                pass
        hits = retrieve(query, top_k=k)
        print(json.dumps({"query": query, "hits": hits}, indent=2, ensure_ascii=False))
        return
    print(f"Unknown argument: {args[0]}")


if __name__ == "__main__":
    _cli()
