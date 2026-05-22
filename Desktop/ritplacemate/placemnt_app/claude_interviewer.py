from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import sys
from typing import Any

from claude_helper import ask_claude_fast


AI_INTERVIEW_LOGS_ENABLED = os.getenv("AI_INTERVIEW_LOGS", "1") != "0"


def _log(message: str, **meta: Any) -> None:
    if not AI_INTERVIEW_LOGS_ENABLED:
        return
    if meta:
        print(f"[AI_INTERVIEW][PY] {message} | {json.dumps(meta, ensure_ascii=True)}", file=sys.stderr)
    else:
        print(f"[AI_INTERVIEW][PY] {message}", file=sys.stderr)


# Nemotron-style reasoning models wrap chain-of-thought in <think>...</think>
# tags. For JSON-producing calls we already tell the model `detailed thinking
# off` in the system prompt, but strip any residual blocks here too so a stray
# leak doesn't break JSON parsing.
_THINK_RE = None


def _strip_think_blocks(text: str) -> str:
    global _THINK_RE
    if _THINK_RE is None:
        import re
        _THINK_RE = re.compile(r"<think>.*?</think>", flags=re.DOTALL | re.IGNORECASE)
    if not text:
        return text
    return _THINK_RE.sub("", text).strip()


# Prefix for every system prompt to JSON-producing Nemotron calls. Keeps the
# model from burning the max_tokens budget on reasoning before the JSON body.
_NO_THINK = "detailed thinking off\n\n"


def _repair_truncated_json(text: str) -> str:
    """Best-effort repair for JSON that was cut off mid-object/mid-array.

    Scans the text tracking string boundaries and bracket depth, trims any
    dangling `,`/`:` at the tail, then appends the closing brackets needed
    to balance what was left open. Good enough to recover a partial
    `{"questions": [{...}, {...},` into a parseable shape with whatever
    complete items the model managed to emit.
    """
    if not text:
        return text
    depth_stack: list[str] = []
    in_string = False
    escape = False
    for ch in text:
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = True
            continue
        if in_string:
            if ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch in "{[":
            depth_stack.append(ch)
        elif ch == "}" and depth_stack and depth_stack[-1] == "{":
            depth_stack.pop()
        elif ch == "]" and depth_stack and depth_stack[-1] == "[":
            depth_stack.pop()

    repaired = text.rstrip()
    if in_string:
        repaired += '"'
    # Trim trailing punctuation that would make the close illegal.
    while repaired and repaired[-1] in ",:":
        repaired = repaired[:-1].rstrip()
    for bracket in reversed(depth_stack):
        repaired += "}" if bracket == "{" else "]"
    return repaired


def _extract_json_block(text: str) -> dict[str, Any]:
    cleaned = _strip_think_blocks(text or "").strip()
    if not cleaned:
        return {}

    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if len(lines) >= 3 and lines[-1].strip() == "```":
            cleaned = "\n".join(lines[1:-1]).strip()
            if cleaned.lower().startswith("json"):
                cleaned = cleaned[4:].strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

    # Try repairing the full text first — handles the common case where the
    # model was cut off mid-array inside the outermost object. This has to run
    # before the per-`{` inner scan, otherwise the scan would return a single
    # inner item (e.g. one question) instead of the wrapper that contains the
    # questions array.
    try:
        repaired_full = _repair_truncated_json(cleaned)
        parsed = json.loads(repaired_full)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass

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

    # Final fallback: repair-then-parse starting at every `{`.
    for idx, ch in enumerate(cleaned):
        if ch != "{":
            continue
        repaired = _repair_truncated_json(cleaned[idx:])
        try:
            parsed = json.loads(repaired)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            continue

    return {}


def _safe_text(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _current_stage(turns: int) -> str:
    mapping = {
        0: "user_profile_1",
        1: "user_profile_2",
        2: "project_1",
        3: "project_2",
        4: "required_skill_1",
        5: "required_skill_2",
        6: "coding_1",
        7: "coding_2",
        8: "coding_3",
        9: "coding_4",
    }
    return mapping.get(turns, "final_wrap")


def _job_skills(job: dict[str, Any]) -> list[str]:
    return [s.strip() for s in _safe_text(job.get("required_skills")).split(",") if s.strip()]


def _fallback_question_for_stage(stage: str, job: dict[str, Any]) -> str:
    skills = _job_skills(job)
    skill_1 = skills[0] if len(skills) > 0 else "a core skill for this role"
    skill_2 = skills[1] if len(skills) > 1 else (skills[0] if skills else "a required skill")

    defaults = {
        "user_profile_1": "Please introduce yourself briefly and share your current focus in software development.",
        "user_profile_2": "Why are you interested in this role, and how does your background prepare you for it?",
        "project_1": "Tell me about one project you built and your exact contribution in that project.",
        "project_2": "What was the toughest challenge in that project, and how did you solve it?",
        "required_skill_1": f"Explain where you used {skill_1} in practice and what outcome you achieved.",
        "required_skill_2": f"How comfortable are you with {skill_2}, and what is one improvement you recently made using it?",
        "coding_1": "Given an array of integers, how would you find the first non-repeating element efficiently?",
        "coding_2": "How would you design a REST API endpoint for creating and listing tasks with pagination?",
        "coding_3": "Suppose an API becomes slow under load. How would you debug and optimize it step by step?",
        "coding_4": "Walk me through how you would structure a frontend component for reusable form validation.",
        "final_wrap": "Interview complete. Thank you for your time.",
    }
    return defaults.get(stage, defaults["coding_1"])


def _fallback_question_for_stage_with_name(stage: str, job: dict[str, Any], student_name: str) -> str:
    base = _fallback_question_for_stage(stage, job)
    name = _safe_text(student_name)
    if stage == "user_profile_1" and name:
        return f"Hi {name}, please introduce yourself briefly and share your current focus in software development."
    return base


def _normalize_next_question(text: str, stage: str) -> str:
    q = _safe_text(text)
    if not q:
        return q

    # Remove literal punctuation words that sometimes leak from model output.
    q = re.sub(r"\b(question\s*mark|questionmark)\b", "?", q, flags=re.IGNORECASE)
    q = re.sub(r"\b(exclamation\s*mark|exclamationmark)\b", "!", q, flags=re.IGNORECASE)
    q = re.sub(r"\b(comma)\b", ",", q, flags=re.IGNORECASE)

    # Correct common tech-term misspellings seen in noisy generations.
    typo_map = {
        r"\brecat\b": "React",
        r"\breacxt\b": "React",
        r"\brreacxt\b": "React",
        r"\brreact\b": "React",
        r"\bjava\s*script\b": "JavaScript",
        r"\bnode\s*js\b": "Node.js",
    }
    for pat, repl in typo_map.items():
        q = re.sub(pat, repl, q, flags=re.IGNORECASE)

    # Some model outputs begin with duplicated greetings like
    # "Hi Alex, hey Alex! ..."; collapse to a single greeting.
    q = re.sub(
        r"^((?:hi|hello|hey)\s+[^,.!?]+[,.!?]?\s+)((?:hi|hello|hey)\s+[^,.!?]+[,.!?]?\s+)",
        r"\1",
        q,
        flags=re.IGNORECASE,
    )
    q = re.sub(r"\s+", " ", q).strip()

    if "?" in q:
        q = q.split("?", 1)[0].strip() + "?"
    else:
        q = q.rstrip(". ") + "?"

    # Remove duplicate punctuation introduced by replacement cleanup.
    q = re.sub(r"[?]{2,}", "?", q)
    q = re.sub(r"[!]{2,}", "!", q)
    q = re.sub(r"\s+([?.!,])", r"\1", q)

    # Keep interviewer prompts focused and easy for students to answer.
    words = q.split()
    if len(words) > 35:
        q = " ".join(words[:35]).rstrip(".,;:") + "?"

    return q


def _topic_from_question(question: str) -> str:
    q = _safe_text(question).lower()
    q = re.sub(r"[^a-z0-9\s]", " ", q)
    q = re.sub(r"\s+", " ", q).strip()
    if not q:
        return "that area"
    stop_words = {
        "what", "why", "how", "can", "could", "would", "will", "you", "your",
        "about", "please", "tell", "me", "the", "a", "an", "is", "are", "did",
        "do", "to", "for", "in", "on", "of", "and",
    }
    tokens = [t for t in q.split() if t not in stop_words]
    if not tokens:
        return "that area"
    return " ".join(tokens[:5])


def _build_contextual_followup(latest_question: str, latest_answer: str) -> str:
    topic = _topic_from_question(latest_question)
    has_metric = bool(re.search(r"\b\d+(\.\d+)?%?\b", _safe_text(latest_answer)))
    if has_metric:
        return f"Good. What was the hardest challenge in that {topic} work, and how did you solve it?"
    return f"Thanks. In your {topic} answer, can you give one concrete result with numbers or measurable impact?"


async def _run_final_analysis(payload: dict[str, Any]) -> dict[str, Any]:
    job = payload.get("job") or {}
    profile = payload.get("studentProfile") or {}
    history = payload.get("history") or []
    final_feedback = _safe_text(payload.get("finalFeedback"))

    history_lines: list[str] = []
    for idx, item in enumerate(history, start=1):
        q = _safe_text(item.get("question"))
        a = _safe_text(item.get("answer"))
        if q and a:
            history_lines.append(f"Q{idx}: {q}\nA{idx}: {a}")

    history_text = "\n\n".join(history_lines) if history_lines else "No interview transcript provided."

    prompt = f"""
You are a hiring panel evaluator.
Evaluate this completed interview for job-fit and technical readiness.
Return strict JSON only.

Job Information:
- Title: {_safe_text(job.get('title'))}
- Company: {_safe_text(job.get('company_name'))}
- Required Skills: {_safe_text(job.get('required_skills'))}
- Description: {_safe_text(job.get('description'))}

Student Profile:
- Branch: {_safe_text(profile.get('branch'))}
- Skills: {_safe_text(profile.get('skills'))}
- Projects: {_safe_text(profile.get('projects'))}
- Additional Profile JSON: {json.dumps(profile.get('profile_json') or {}, ensure_ascii=True)}

Interview Transcript:
{history_text}

Interviewer Final Feedback:
{final_feedback}

Return JSON only with this shape:
{{
  "analysis": {{
    "recommendation": "hire|consider|reject|review",
    "overallVerdict": "string",
    "summary": "string",
    "technicalDepthScore": 0-10,
    "communicationScore": 0-10,
    "problemSolvingScore": 0-10,
    "roleFitScore": 0-10,
    "strengths": ["string"],
    "concerns": ["string"],
    "nextRoundFocus": ["string"]
  }}
}}

Rules:
- Keep summary concise and practical for recruiters.
- Scores should reflect interview evidence, not profile claims alone.
- Strengths/concerns should be specific and observable.
""".strip()

    response_text = await ask_claude_fast(
        prompt=prompt,
        system_prompt=_NO_THINK + "You are a fair technical hiring evaluator.",
        model="meta/llama-3.3-70b-instruct",
        max_tokens=1024,
    )

    parsed = _extract_json_block(response_text)
    analysis = parsed.get("analysis") if isinstance(parsed.get("analysis"), dict) else None

    if not analysis:
        _log("Final analysis parse failed; returning fallback summary")
        analysis = {
            "recommendation": "review",
            "overallVerdict": "Interview completed; please review transcript manually.",
            "summary": "Automatic analysis was partially unavailable. Recruiter should review final feedback and transcript.",
            "technicalDepthScore": 0,
            "communicationScore": 0,
            "problemSolvingScore": 0,
            "roleFitScore": 0,
            "strengths": [],
            "concerns": ["AI analysis parse failure"],
            "nextRoundFocus": ["Manual interviewer review"],
        }
        source = "fallback_analysis_parse"
    else:
        source = "nvidia_analysis"

    return {
        "analysis": analysis,
        "source": source,
    }


async def _generate_job_assessment(payload: dict[str, Any]) -> dict[str, Any]:
    job = payload.get("job") or {}
    profile = payload.get("studentProfile") or {}

    prompt = f"""
You are a placement assessment designer.
Generate exactly 8 questions for a student applying for this job.

Job Information:
- Title: {_safe_text(job.get('title'))}
- Company: {_safe_text(job.get('company_name'))}
- Required Skills: {_safe_text(job.get('required_skills'))}
- Description: {_safe_text(job.get('description'))}

Student Profile:
- Branch: {_safe_text(profile.get('branch'))}
- Skills: {_safe_text(profile.get('skills'))}

Coverage:
- 2 MCQ questions on core CS/programming concepts relevant to the role
- 2 MCQ questions testing required skills listed for this job
- 2 short-answer questions about the student's experience and projects
- 2 coding/problem-solving questions for this role level

Return JSON only, no markdown:
{{
  "questions": [
    {{
      "id": "q1",
      "type": "mcq",
      "question": "...",
      "options": ["A", "B", "C", "D"],
            "answer": "A",
            "explanation": "Why this answer is correct in 1-2 lines"
    }},
    {{
      "id": "q2",
      "type": "coding",
      "question": "...",
            "answer": "",
            "explanation": "Expected approach or evaluation note"
    }}
  ]
}}

Rules:
- id must be q1 through q8.
- MCQ questions must have exactly 4 options.
- MCQ answer must be the exact option text (not A/B/C/D).
- coding/short-answer questions have empty answer field.
- explanation must be concise and technically correct.
- Questions must be relevant to the specific job, not generic.
""".strip()

    response_text = await ask_claude_fast(
        prompt=prompt,
        system_prompt=_NO_THINK + "You are a technical placement assessment author.",
        model="meta/llama-3.3-70b-instruct",
        max_tokens=4096,
    )

    _log("Assessment generation response", chars=len(response_text or ""), preview=_safe_text(response_text)[:200])

    parsed = _extract_json_block(response_text)
    questions = parsed.get("questions") if isinstance(parsed.get("questions"), list) else []

    if not questions:
        _log("Assessment generation parse failed; returning empty")
        return {"questions": [], "source": "fallback_parse"}

    return {"questions": questions, "source": "nvidia"}


async def _explain_assessment_questions(payload: dict[str, Any]) -> dict[str, Any]:
    job = payload.get("job") or {}
    questions = payload.get("questions") or []

    normalized_questions = []
    for q in questions:
        if not isinstance(q, dict):
            continue
        normalized_questions.append(
            {
                "id": _safe_text(q.get("id")),
                "type": _safe_text(q.get("type")),
                "question": _safe_text(q.get("question")),
                "options": q.get("options") if isinstance(q.get("options"), list) else [],
                "answer": _safe_text(q.get("answer")),
                "explanation": _safe_text(q.get("explanation")),
            }
        )

    if not normalized_questions:
        return {"explanations": [], "source": "empty_questions"}

    prompt = f"""
You are a technical interviewer. Provide correct-answer explanations for assessment questions.

Job Information:
- Title: {_safe_text(job.get('title'))}
- Company: {_safe_text(job.get('company_name'))}
- Required Skills: {_safe_text(job.get('required_skills'))}

Questions JSON:
{json.dumps(normalized_questions, ensure_ascii=True)}

Return JSON only, no markdown:
{{
  "explanations": [
    {{
      "id": "q1",
      "correctAnswer": "Exact answer text or empty",
      "explanation": "1-2 line reason why this is correct"
    }}
  ]
}}

Rules:
- Return one explanation item for each input id.
- Keep explanation concise, concrete, and role-relevant.
- For coding/short-answer with empty canonical answer, set correctAnswer to empty string and explain the expected approach.
""".strip()

    response_text = await ask_claude_fast(
        prompt=prompt,
        system_prompt=_NO_THINK + "You explain technical assessment answers clearly and briefly.",
        model="meta/llama-3.3-70b-instruct",
        max_tokens=1024,
    )

    parsed = _extract_json_block(response_text)
    explanations = parsed.get("explanations") if isinstance(parsed.get("explanations"), list) else []
    return {"explanations": explanations, "source": "nvidia" if explanations else "fallback_parse"}


async def _run(payload: dict[str, Any]) -> dict[str, Any]:
    task = _safe_text(payload.get("task")).lower()
    if task == "final_analysis":
        return await _run_final_analysis(payload)
    if task == "generate_assessment":
        return await _generate_job_assessment(payload)
    if task == "explain_assessment":
        return await _explain_assessment_questions(payload)

    job = payload.get("job") or {}
    profile = payload.get("studentProfile") or {}
    student_name = _safe_text(profile.get("name"))
    history = payload.get("history") or []
    latest_item = history[-1] if isinstance(history, list) and history else {}
    latest_question = _safe_text(latest_item.get("question")) if isinstance(latest_item, dict) else ""
    latest_answer = _safe_text(latest_item.get("answer")) if isinstance(latest_item, dict) else ""

    history_lines: list[str] = []
    for idx, item in enumerate(history, start=1):
        q = _safe_text(item.get("question"))
        a = _safe_text(item.get("answer"))
        if q and a:
            history_lines.append(f"Q{idx}: {q}\nA{idx}: {a}")

    history_text = "\n\n".join(history_lines) if history_lines else "No prior Q/A yet."
    turns = len(history_lines)
    fallback_stage = _current_stage(turns)

    _log(
        "Preparing interviewer prompt",
        jobTitle=_safe_text(job.get("title")),
        historyTurns=len(history_lines),
        hasSkills=bool(_safe_text(profile.get("skills"))),
    )

    # Truncate description to first 400 chars to keep prompt lean and fast
    job_desc_snippet = _safe_text(job.get('description'))[:400]

    prompt = f"""
You are a campus interviewer. Ask one focused question per turn. End only after 10 satisfactory answers.

Stage: {fallback_stage} | Turns so far: {turns}

Job: {_safe_text(job.get('title'))} @ {_safe_text(job.get('company_name'))}
Required Skills: {_safe_text(job.get('required_skills'))}
Description: {job_desc_snippet}

Candidate: {_safe_text(profile.get('name'))}, {_safe_text(profile.get('branch'))}
Skills: {_safe_text(profile.get('skills'))}
Projects: {_safe_text(profile.get('projects'))}

Previous Q/A:
{history_text}

Return ONLY JSON (no markdown):
{{
  "acceptedAnswerCount": number,
  "done": boolean,
  "nextQuestion": string,
  "finalFeedback": string
}}

Rules:
- Count only satisfactory answers toward acceptedAnswerCount.
- A satisfactory answer is relevant to the asked question, specific enough to judge, and not a vague/off-topic filler.
- If the latest answer is irrelevant, too short, evasive, or off-topic, do not advance the interview. Ask a corrective follow-up on the same topic.
- If acceptedAnswerCount < 10: done must be false and finalFeedback must be empty.
- If acceptedAnswerCount >= 10: done must be true and nextQuestion must be empty.
- nextQuestion must be conversational and human, as if a real interviewer is speaking.
- Ask only one thing in nextQuestion (single-focus question).
- Keep nextQuestion short (ideally 12-28 words, max 35 words).
- Do not ask multi-part compound questions in one turn.
- For Question 1, greet the candidate by first name if available.
- When an answer is weak or irrelevant, briefly challenge it and redirect, like a real interviewer would.
- Follow this coverage across first 10 questions exactly:
    Q1-Q2: candidate background and motivation.
    Q3-Q4: candidate projects and ownership.
    Q5-Q6: required job skills (use role-required skills).
    Q7-Q10: coding/problem-solving/system/debugging style.
- Use previous satisfactory answers to ask the next logical follow-up.
""".strip()

    response_text = await ask_claude_fast(
        prompt=prompt,
        system_prompt=_NO_THINK + "You are an expert campus-placement interviewer.",
        model="meta/llama-3.3-70b-instruct",
        max_tokens=768,
    )

    _log(
        "Interviewer raw response received",
        chars=len(response_text or ""),
        preview=_safe_text(response_text)[:240],
    )

    response_text_clean = _safe_text(response_text)
    response_text_lower = response_text_clean.lower()
    if (
        response_text_lower.startswith("gemini api error:")
        or response_text_lower.startswith("nvidia api error:")
        or response_text_lower.startswith("openai api error:")
        or " api error:" in response_text_lower[:80]
    ):
        fallback_question = _fallback_question_for_stage_with_name(_current_stage(turns), job, student_name)
        return {
            "done": False,
            "nextQuestion": fallback_question,
            "finalFeedback": "",
            "source": "fallback_provider_error",
        }

    parsed = _extract_json_block(response_text)
    accepted_count_raw = parsed.get("acceptedAnswerCount", turns)
    try:
        # Never trust the model to claim more accepted answers than actual
        # answered turns sent by the server.
        accepted_count = max(0, min(10, turns, int(accepted_count_raw)))
    except Exception:
        accepted_count = min(turns, 10)
    done = bool(parsed.get("done", False))
    next_question = _safe_text(parsed.get("nextQuestion"))
    final_feedback = _safe_text(parsed.get("finalFeedback"))
    source = "nvidia"

    if not parsed:
        _log("Interviewer response parse failed; using fallback question")
        source = "fallback_parse"

    if accepted_count < 10:
        done = False
        final_feedback = ""

    if accepted_count >= 10 or turns >= 14:
        done = True
        next_question = ""

    if done and not final_feedback:
        final_feedback = "Interview round complete. Good effort. Focus on concrete project outcomes and structured answers."
        source = "fallback_final_feedback" if source == "nvidia" else source

    if not done and not next_question:
        next_question = _fallback_question_for_stage_with_name(_current_stage(accepted_count), job, student_name)
        source = "fallback_next_question" if source == "nvidia" else source

    if not done:
        normalized_question = _normalize_next_question(next_question, _current_stage(accepted_count))
        if turns == 0:
            # Keep opening consistent and professional regardless of model drift.
            normalized_question = _fallback_question_for_stage_with_name("user_profile_1", job, student_name)
        # Greet by name only on the actual first turn, not when the model keeps
        # returning acceptedAnswerCount=0 for weak/partial answers.
        if turns == 0 and student_name:
            # Only the first name — avoids awkward double-barrelled greetings
            # like "Hi ruban chwan, hi Ruban,..." when the profile name has
            # multiple tokens but the model only used the first name.
            first_name = student_name.split()[0] if student_name.split() else student_name
            stripped = normalized_question.strip()
            starts_with_greeting = stripped.lower().startswith(("hi ", "hello ", "hey "))
            already_has_name = first_name.lower() in stripped.lower()
            if not starts_with_greeting and not already_has_name and normalized_question:
                normalized_question = f"Hi {first_name}, {normalized_question[0].lower() + normalized_question[1:]}"
        elif turns > 0 and student_name:
            # Avoid repeating the candidate name on every follow-up turn.
            full_name = re.escape(student_name.strip())
            first_name = re.escape(student_name.split()[0]) if student_name.split() else full_name
            normalized_question = re.sub(
                rf"^(?:hi|hello|hey)\s+(?:{full_name}|{first_name})\s*[,\-:]\s*",
                "",
                normalized_question,
                flags=re.IGNORECASE,
            ).strip()
            normalized_question = re.sub(
                rf"^(?:{full_name}|{first_name})\s*[,\-:]\s*",
                "",
                normalized_question,
                flags=re.IGNORECASE,
            ).strip()
            if normalized_question and normalized_question[0].islower():
                normalized_question = normalized_question[0].upper() + normalized_question[1:]
        if normalized_question != next_question:
            _log("Normalized interviewer question", before=next_question, after=normalized_question)
        next_question = normalized_question

        # Continuity guard: after initial turns, avoid generic resets and force
        # a follow-up tied to the candidate's latest response context.
        if turns >= 2:
            generic_reset = bool(
                re.search(
                    r"(introduce yourself|your background|what motivates you|why are you interested|why this role)",
                    next_question,
                    flags=re.IGNORECASE,
                )
            )
            if generic_reset and latest_question:
                contextual = _build_contextual_followup(latest_question, latest_answer)
                _log("Applied continuity guard", before=next_question, after=contextual)
                next_question = _normalize_next_question(contextual, _current_stage(accepted_count))
                if source == "nvidia":
                    source = "fallback_context_followup"

    return {
        "done": done,
        "nextQuestion": next_question,
        "finalFeedback": final_feedback,
        "source": source,
    }


def main() -> None:
    if len(sys.argv) < 2:
        print(json.dumps({"done": False, "nextQuestion": "Invalid payload", "finalFeedback": ""}))
        return

    try:
        raw = base64.b64decode(sys.argv[1]).decode("utf-8")
        payload = json.loads(raw)
        _log("Payload decoded", hasJob=bool(payload.get("job")), historyTurns=len(payload.get("history") or []))
    except Exception as exc:
        print(json.dumps({"done": False, "nextQuestion": f"Invalid payload: {exc}", "finalFeedback": ""}))
        return

    try:
        result = asyncio.run(_run(payload))
    except Exception as exc:
        result = {
            "done": False,
            "nextQuestion": "AI interviewer is temporarily unavailable. Please try again.",
            "finalFeedback": f"Error: {exc}",
        }

    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    main()
