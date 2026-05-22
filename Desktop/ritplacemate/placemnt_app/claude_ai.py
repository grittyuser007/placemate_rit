"""
PlaceMate AI — Gemini-powered chatbot and NLP analysis.
Called by the Node.js backend via execFile, receives JSON on stdin, writes JSON to stdout.
"""
from __future__ import annotations

import asyncio
import io
import json
import sys
from typing import Any

# Force UTF-8 output on Windows so emoji/unicode in model responses doesn't crash
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

from claude_helper import (
    ask_claude_fast,
    nvidia_stream,
    nvidia_stream_messages,
    _nvidia_generate_messages,
)

# RAG retrieval is scoped to the chatbot only. Import is wrapped so a broken
# rag module (missing KB, bad embedding key) cannot take down the interviewer,
# match scoring, or any other non-chatbot task that shares this file.
try:
    import rag as _rag
except Exception as _rag_import_err:  # pragma: no cover
    _rag = None
    print(f"[CLAUDE_AI] rag import failed, chatbot will run without retrieval: {_rag_import_err}", file=sys.stderr)


def _log(msg: str) -> None:
    print(f"[CLAUDE_AI] {msg}", file=sys.stderr)


# Nemotron reasoning models emit their chain-of-thought wrapped in <think>...</think>
# tags. We surface that to the UI as a separate "reasoning" stream so the user
# sees progress during the otherwise-silent thinking phase, while keeping it
# out of the final answer. This splitter is stateful across chunks because
# the tags can straddle chunk boundaries (e.g. "<thi" arrives, then "nk>...").
_THINK_OPEN = "<think>"
_THINK_CLOSE = "</think>"


def _split_think_stream(chunks):
    buf = ""
    in_think = False

    def _partial_suffix_len(text: str, target: str) -> int:
        # Longest suffix of `text` that is a prefix of `target` — i.e. the
        # part we must keep buffered in case the next chunk completes a tag.
        max_len = min(len(target) - 1, len(text))
        for i in range(max_len, 0, -1):
            if target.startswith(text[-i:]):
                return i
        return 0

    for chunk in chunks:
        if not chunk:
            continue
        buf += chunk
        while buf:
            if in_think:
                end = buf.find(_THINK_CLOSE)
                if end == -1:
                    keep = _partial_suffix_len(buf, _THINK_CLOSE)
                    emit = buf[:-keep] if keep else buf
                    if emit:
                        yield ("reasoning", emit)
                    buf = buf[-keep:] if keep else ""
                    break
                if end > 0:
                    yield ("reasoning", buf[:end])
                buf = buf[end + len(_THINK_CLOSE):]
                in_think = False
                continue
            start = buf.find(_THINK_OPEN)
            if start == -1:
                keep = _partial_suffix_len(buf, _THINK_OPEN)
                emit = buf[:-keep] if keep else buf
                if emit:
                    yield ("content", emit)
                buf = buf[-keep:] if keep else ""
                break
            if start > 0:
                yield ("content", buf[:start])
            buf = buf[start + len(_THINK_OPEN):]
            in_think = True

    if buf:
        yield (("reasoning" if in_think else "content"), buf)


def _retrieve_rag_context(question: str) -> str:
    """Pull the top KB chunks relevant to the user's question and format them
    as a prompt section. Returns an empty string on any failure so the chatbot
    degrades gracefully to its old (no-retrieval) behavior."""
    if _rag is None or not question:
        return ""
    try:
        hits = _rag.retrieve(question, top_k=4)
    except Exception as e:
        _log(f"RAG retrieve failed (non-fatal): {e}")
        return ""
    if not hits:
        return ""
    lines = []
    for h in hits:
        title = str(h.get("title") or h.get("id") or "").strip()
        content = str(h.get("content") or "").strip()
        if not content:
            continue
        header = f"[{title}]" if title else ""
        lines.append(f"{header}\n{content}".strip())
    return "\n\n".join(lines).strip()


def _build_chatbot_messages(payload: dict[str, Any]) -> list[dict]:
    question = str(payload.get("question", "")).strip()
    history = payload.get("history", [])
    student = payload.get("student", {})
    jobs = payload.get("jobs", [])
    drives = payload.get("drives", [])
    stats = payload.get("stats", [])
    applications = payload.get("applications", [])

    rag_context = _retrieve_rag_context(question)

    jobs_text = ""
    for j in jobs[:15]:
        eligible = "Eligible" if j.get("isEligible") else f"Not eligible ({', '.join(j.get('ineligibilityReasons', [])[:1])})"
        match = j.get("matchPercentage", 0)
        applied = "Applied" if j.get("hasApplied") else "Not applied"
        status = j.get("application_status", "")
        status_str = f" | Status: {status}" if status else ""
        gaps = ", ".join(j.get("skillGap", [])[:4]) if j.get("skillGap") else "None"
        jobs_text += (
            f"- {j.get('title')} at {j.get('company_name')} | {eligible} | "
            f"Match: {match}% | {applied}{status_str} | Skill gaps: {gaps}\n"
        )

    apps_text = ""
    for a in applications:
        apps_text += f"- {a.get('title')} ({a.get('company_name')}): {a.get('status', 'unknown')}\n"

    drives_text = "\n".join(
        f"- {d.get('title')} on {d.get('drive_date', 'TBD')}" for d in drives[:8]
    ) or "No upcoming drives."

    stats_text = "\n".join(
        f"- {s.get('year')}: {s.get('placed')}/{s.get('total_students')} placed"
        for s in stats[:5]
    ) or "No stats available."

    # Only emit the RAG section if retrieval actually returned something — an
    # empty "== Knowledge Base Context ==" block would waste tokens and imply
    # to the model that we searched and found nothing, which it sometimes
    # reports back to the user ("I couldn't find relevant info…").
    kb_section = f"\n== Knowledge Base Context ==\n{rag_context}\n" if rag_context else ""

    system_prompt = f"""You are PlaceMate, an intelligent and friendly AI placement assistant helping students land their dream jobs.

== Student Profile ==
Name: {student.get('name', 'Student')}
Branch: {student.get('branch', 'N/A')}
CGPA: {student.get('cgpa', 'N/A')}
Skills: {student.get('skills', 'Not specified')}
Projects: {student.get('projects', 'Not specified')}

== Available Jobs & Eligibility ==
{jobs_text or 'No jobs available.'}

== Application Status ==
{apps_text or 'No applications yet.'}

== Upcoming Placement Drives ==
{drives_text}

== Placement Statistics ==
{stats_text}
{kb_section}
== Your Role ==
Help the student with:
1. Job opportunities — which jobs to apply for, eligibility analysis, match improvement tips
2. Resume guidance — how to strengthen their profile for specific roles
3. Skill improvement — what skills to learn, resources, roadmap for target companies
4. Company-specific preparation — interview style, commonly tested topics, culture fit tips
5. Application strategy — prioritizing roles, how to stand out

Rules:
- Always reference the student's actual profile, skills, and job data above — be specific, not generic.
- When the Knowledge Base Context section is present, treat it as authoritative background. Weave the relevant parts into your answer naturally — do not quote it verbatim, do not cite "the knowledge base", and do not list the section titles.
- When recommending skills, tie them to real gaps in their profile vs real job requirements.
- Be encouraging, concise, and actionable. Use bullet points for lists.
- Output plain text only. Do not use markdown formatting like **bold**, *, or # headings.
- Only mention companies that exist in the job list above. Never mention or suggest companies like TCS, Infosys, Wipro, Google, Amazon, or any company not listed above.
- If asked about a company not in the job list, say it is not currently listed and redirect to the available jobs above.
- Never make up data. If you don't know, say so clearly.
- Keep responses focused and readable — no long walls of text.
- Do not use emojis in your responses.
- Do NOT prefix your reply with role tags, names, labels, or a plan summary. Never start with "PM", "PlaceMate:", "Assistant:", or a planning paragraph ("We need to...", "Let me..."). Any such thinking belongs inside <think></think> tags, which the UI shows in a separate collapsible panel. Begin your visible reply directly with the answer.
"""

    # Build a properly structured chat messages array. Stuffing prior turns
    # into one big user message (as we did before) caused Nemotron's tokenizer
    # to 400 with "TextEncodeInput must be Union[...]" because the chat
    # template produced a malformed input. Passing real alternating user/
    # assistant turns fixes it.
    messages: list[dict] = [{"role": "system", "content": system_prompt}]
    for turn in (history or [])[-8:]:
        role = turn.get("role")
        if role not in ("user", "assistant"):
            continue
        content = str(turn.get("content") or "").strip()
        if not content:
            continue
        messages.append({"role": role, "content": content})
    if question:
        messages.append({"role": "user", "content": question})
    return messages


async def run_chatbot(payload: dict[str, Any]) -> dict[str, Any]:
    messages = _build_chatbot_messages(payload)
    question = str(payload.get("question", "")).strip()
    _log(f"Chatbot question: {question[:80]}")

    reply = _nvidia_generate_messages(
        messages=messages,
        model="gemini-2.5-flash",
        max_tokens=600,
    )

    # Strip any <think>...</think> blocks in case the model emitted them.
    clean_parts = [text for channel, text in _split_think_stream([reply]) if channel == "content"]
    return {"reply": "".join(clean_parts).strip() or reply.strip()}


def run_chatbot_stream(payload: dict[str, Any]) -> None:
    messages = _build_chatbot_messages(payload)
    question = str(payload.get("question", "")).strip()
    _log(f"Chatbot stream question: {question[:80]}")

    def emit(event: dict) -> None:
        sys.stdout.write(json.dumps(event, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    try:
        deltas = nvidia_stream_messages(
            messages=messages,
            model="gemini-2.5-flash",
            max_tokens=600,
        )
        for channel, text in _split_think_stream(deltas):
            if not text:
                continue
            if channel == "reasoning":
                emit({"reasoning": text})
            else:
                emit({"chunk": text})
        emit({"done": True})
    except Exception as e:
        _log(f"Stream error: {e}")
        emit({"error": str(e)})
        emit({"done": True})


def _extract_json_from_text(text: str) -> dict:
    """Pull the first {...} object out of a possibly-messy LLM response. Strips
    <think>...</think> blocks, markdown code fences, and prose before/after
    the JSON. Returns {} if nothing parseable is found."""
    if not text:
        return {}
    cleaned = "".join(t for c, t in _split_think_stream([text]) if c == "content").strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if len(lines) >= 3 and lines[-1].strip() == "```":
            cleaned = "\n".join(lines[1:-1]).strip()
            if cleaned.lower().startswith("json"):
                cleaned = cleaned[4:].strip()

    # Try a straight parse first.
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

    # Find the first `{` and greedily parse from there.
    decoder = json.JSONDecoder()
    for idx, ch in enumerate(cleaned):
        if ch != "{":
            continue
        try:
            parsed, _end = decoder.raw_decode(cleaned[idx:])
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            continue
    return {}


async def run_semantic_match(payload: dict[str, Any]) -> dict[str, Any]:
    student_skills = str(payload.get("studentSkills", ""))
    job_description = str(payload.get("jobDescription", ""))
    required_skills = str(payload.get("requiredSkills", ""))
    job_title = str(payload.get("jobTitle", "this role"))

    prompt = f"""Analyze how well this candidate matches the job role. Return ONLY valid JSON, no markdown, no prose.

Candidate skills: {student_skills}
Job title: {job_title}
Required skills: {required_skills}
Job description: {job_description[:800]}

Treat related skills as matched (e.g. "React" matches "React.js", "Node" matches "Node.js", "SQL" matches "PostgreSQL/MySQL"). matchPercent should be an honest score, not zero unless the overlap truly is zero.

Return this exact JSON:
{{
  "matchPercent": <0-100 integer>,
  "matchedSkills": ["skill1", "skill2"],
  "missingSkills": ["skill3", "skill4"],
  "summary": "<one sentence on fit>",
  "recommendation": "<one actionable improvement tip>"
}}"""

    raw = await ask_claude_fast(
        prompt=prompt,
        system_prompt="detailed thinking off\n\nYou are a technical recruiter doing resume-job matching. Return only a single valid JSON object, no markdown, no <think> tags.",
        model="meta/llama-3.3-70b-instruct",
        max_tokens=600,
    )

    result = _extract_json_from_text(raw)
    if not result:
        _log(f"semantic_match parse failed; raw preview: {raw[:200]!r}")
        return {"percent": 0, "matchedKeywords": [], "missingSkills": [], "summary": "", "recommendation": ""}

    try:
        percent = int(result.get("matchPercent", 0))
    except Exception:
        percent = 0

    matched = result.get("matchedSkills") or []
    missing = result.get("missingSkills") or []
    return {
        "percent": max(0, min(100, percent)),
        "matchedKeywords": matched if isinstance(matched, list) else [],
        "missingSkills": missing if isinstance(missing, list) else [],
        "summary": str(result.get("summary") or ""),
        "recommendation": str(result.get("recommendation") or ""),
    }


async def _run_async_task(task: str, payload: dict[str, Any]) -> dict[str, Any]:
    if task == "chatbot":
        return await run_chatbot(payload)
    if task == "semantic_match":
        return await run_semantic_match(payload)
    return {"error": f"Unknown task: {task}"}


def main() -> None:
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw)
    except Exception as e:
        print(json.dumps({"error": f"Invalid JSON input: {e}"}))
        return

    task = payload.get("task")

    # Streaming tasks write JSONL events directly to stdout and do not wrap
    # a final result dict.
    if task == "chatbot_stream":
        try:
            run_chatbot_stream(payload)
        except Exception as e:
            _log(f"Error in task '{task}': {e}")
            sys.stdout.write(json.dumps({"error": str(e)}) + "\n")
            sys.stdout.write(json.dumps({"done": True}) + "\n")
            sys.stdout.flush()
        return

    try:
        result = asyncio.run(_run_async_task(task, payload))
    except Exception as e:
        _log(f"Error in task '{task}': {e}")
        result = {"error": str(e)}

    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
