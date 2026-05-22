# PlaceMate — AI / NLP Capabilities

Snapshot of every place in the codebase where an ML model or LLM does real
work, what it does, which model backs it, and where in the code to find it.

## Capability matrix

| Capability | Implementation | Technology | Quality |
|---|---|---|---|
| **Resume ↔ Job matching** | `backend/src/server.js` → `POST /student/jobs/:id/semantic-match` → `claude_ai.py` `run_semantic_match` | **LLM (Llama 3.3 70B)** doing semantic comparison. Keyword match (`backend/src/ai.js` `matchResumeToJob`) shown instantly on first paint, then upgraded to LLM score. Cached per (student, job) in `semantic_job_matches` table, invalidated by content-hash of skills + requirements + description. | Real semantic NLP. Handles synonyms ("React" ≈ "React.js"), phrases, conceptual overlap. Keyword fallback only if LLM fails. |
| **Skill gap identification** | Same endpoint — returns `missingSkills` from LLM; `ai.js` `skillGap` used as fallback | **LLM** returns gaps considering phrasing variants and related skills. Renders in expanded job panel as "Priority skills to improve". | Real NLP. Far better than old lexical set-difference. |
| **Matched skills list** | New — LLM's `matchedSkills` field, rendered as chip row with AI tag | **LLM** | New capability. Chip list of skills the candidate already has that the job needs. |
| **AI summary + recommendation per job** | LLM's `summary` + `recommendation` fields, shown in the blue AI-brief box on expand | **LLM** | One-line fit verdict + one-line actionable improvement tip per job. |
| **Chatbot** | `/chatbot/ask-stream` → Python SSE → `claude_ai.py` `run_chatbot_stream` → Nemotron-3-Super-120B with real token streaming + `<think>` reasoning split into the collapsible panel | **LLM with streaming** + smooth char-by-char typer on the client (`frontend/src/components/ReasoningPanel.jsx`) | Real conversational NLP, with live streaming + reasoning visibility. |
| **Interview questions (live)** | `/student/interview/live` → `claude_interviewer.py` `_build_live_interview_turn` with full history + coverage plan | **Llama 3.3 70B** with `detailed thinking off` | Real adaptive NLP. Uses prior answers to generate logical follow-ups; challenges weak answers; greets by first name on turn 1. |
| **Interview summary / analysis** | `_build_final_analysis` → stored in `interview_session_analyses` table | **Llama 3.3 70B** returning structured JSON: `recommendation`, `overallVerdict`, `summary`, `technicalDepthScore`, `communicationScore`, `problemSolvingScore`, `roleFitScore`, `strengths`, `concerns`, `nextRoundFocus` | Real NLP reviewer-style analysis, persisted for placement dept dashboards. |
| **Assessment generation** | `_generate_job_assessment` — builds 8 role-specific MCQ + coding questions per job | **Llama 3.3 70B** with `detailed thinking off` + JSON repair fallback for truncation (`_repair_truncated_json`) | Real NLP, with salvage logic so partial outputs still yield usable questions instead of dropping everything. |
| **Assessment answer explanations** | `_generate_assessment_explanations` — one-line "why this answer" per question | **Llama 3.3 70B** | Real NLP. |
| **TTS (voice output)** | `POST /voice/interview-tts` → `riva_tts.py` → NVIDIA Riva | **NVIDIA Riva Magpie-Multilingual** (function id `877104f7-e885-42b9-8de8-f6e4c6303969`, voice `Magpie-Multilingual.EN-US.Leo`). Browser `speechSynthesis` fallback if service fails. | Professional natural-voice TTS. |
| **STT (voice input)** | Browser `webkitSpeechRecognition` — continuous mode, interim results, 1.8 s silence auto-stop | **Chrome's built-in speech recognition** (Google STT under the hood) | Decent, free, no server load. Accuracy depends on accent + background noise. |
| **Placement insights (stats dashboards)** | Direct SQL: e.g. `SELECT year, placed, total_students FROM placement_stats ORDER BY year DESC` + related aggregations | **Plain SQL** | Descriptive statistics only, no NLP — operational reporting on database facts. |

## Models in use

| Model | Role | Why |
|---|---|---|
| `nvidia/nemotron-3-super-120b-a12b` | Chatbot conversational replies | Larger model, stronger on open-ended multi-turn dialogue. Latency hidden by streaming + reasoning panel. |
| `meta/llama-3.3-70b-instruct` | All structured-JSON tasks (semantic match, interview questions, assessments, explanations, final analysis) | Faster, non-reasoning, reliable JSON output. Routed via `NVIDIA_BRAIN_API_KEY`. |
| NVIDIA Riva Magpie-Multilingual | TTS for interview room | Natural multilingual voices, en-US / Leo configured. |

Both LLMs are hit through NVIDIA's OpenAI-compatible endpoint at
`https://integrate.api.nvidia.com/v1/chat/completions`. Keys split between
`NVIDIA_API_KEY` (Nemotron chat) and `NVIDIA_BRAIN_API_KEY` (Llama JSON) —
see `backend/.env`.

## Data flow diagrams

### Chatbot — real streaming end-to-end

```
User input
  └─ POST /chatbot/ask-stream  (auth)
       └─ Node spawns python claude_ai.py  (chatbot_stream task)
            └─ Python POSTs NVIDIA with stream:True
                 ← SSE deltas flow back in real time
            └─ _split_think_stream routes each delta to reasoning or content
            └─ Python writes JSONL line + flush()
       └─ Node reads stdout line-by-line, rewrites as SSE data:{...}\n\n
  └─ Browser apiStream parses each event
       ├─ onReasoning → msg.reasoning   → ReasoningPanel updates (auto-open)
       └─ onChunk     → msg.content     → chat bubble updates via typer loop
  [DONE] → isStreaming:false → panel collapses, cursor hides
```

### Semantic resume-job match — lazy + cached

```
Student opens Jobs tab
  └─ GET /jobs (fast keyword match, instant)  → cards render immediately
  └─ loadSemanticMatches() kicks off
       └─ 2 concurrent POST /student/jobs/:id/semantic-match
            ├─ cache hit  → return in <10 ms  (source:"cache")
            └─ cache miss → runClaudeAI({ task:"semantic_match" })
                            → save to semantic_job_matches
                            → return              (source:"llm")
  └─ As each arrives, card upgrades:
       - % replaced with LLM score
       - small "AI" badge next to %
       - matched skills chip row
       - missing skills replace old keyword skillGap
       - AI summary + recommendation box
```

### Interview loop — voice → LLM → voice

```
User speaks
  └─ webkitSpeechRecognition (interim + final)
       └─ 1.8 s silence → auto-submit accumulatedFinal
  └─ POST /student/interview/live  (full history + job context)
       └─ claude_interviewer._build_live_interview_turn
            └─ Llama 3.3 70B (detailed thinking off)
  └─ nextQuestion set in state
       └─ useEffect fires playInterviewAiVoice(text, startListeningAfter:true)
            ├─ Riva TTS succeeds → browser plays MP3/WAV → onEnded → restart STT
            └─ Riva fails (e.g. 503) → fall back to speechSynthesis → onEnd → restart STT
  Loop until 10 accepted answers or 14 turns → _build_final_analysis saves verdict
```

## Files that contain the intelligence

| File | What's inside |
|---|---|
| `claude_ai.py` | Chatbot (streaming + non-streaming), semantic resume-job match, `<think>` tag splitter, structured-messages prompt builder |
| `claude_helper.py` | Low-level NVIDIA NIM client — `_nvidia_generate_messages`, `nvidia_stream_messages`, `_sanitize_messages`, model resolver |
| `claude_interviewer.py` | Live interview turns, assessment generation, answer explanations, final analysis — all Llama 3.3 70B with JSON repair + `<think>` stripping |
| `riva_tts.py` | NVIDIA Riva gRPC client — streams WAV audio from Magpie-Multilingual |
| `backend/src/ai.js` | Legacy keyword matchers (`matchResumeToJob`, `skillGap`) — used only as fallback |
| `backend/src/server.js` | All HTTP endpoints that dispatch to the Python LLM processes, plus the caching tables |
| `frontend/src/components/ReasoningPanel.jsx` | Collapsible "Thinking…" panel that auto-opens during streaming |
| `frontend/src/pages/StudentPage.jsx` | Chatbot streaming client, typing animation loop, lazy semantic-match loader, STT/TTS orchestration |

## Caching + resilience

- **Semantic match cache** (`semantic_job_matches` table) — LLM call per (student, job) runs once, reused forever unless the student's skills or the job's requirements change. Content-hash invalidation.
- **Interview analysis cache** (`interview_session_analyses` table) — final verdicts persisted per application, so the placement dept can reopen them without re-running the model.
- **JSON repair** (`claude_interviewer._repair_truncated_json`) — stateful brace/bracket counter that auto-closes `<think>`-stripped / truncated model outputs, salvaging partial question lists instead of failing.
- **LLM fallback to keyword match** — semantic-match endpoint never 500s; on LLM failure it returns the keyword score so the UI never shows a blank card.
- **TTS fast-fail** — if `NVIDIA_TTS_FUNCTION_ID` is empty, backend returns `503` in <10 ms so the frontend falls through to browser `speechSynthesis` instantly, skipping the 2–3 s gRPC-404 round-trip.
- **Chatbot stream abort-on-new-question** — `AbortController` + `chatAbortRef` prevents stale SSE callbacks from overwriting the new assistant message.

## What still uses plain rules (intentional)

- Placement dashboards / stats pages — pure SQL aggregations over `placement_stats`, `applications`, `interview_session_analyses`. NLP here would be decorative, not useful.
- Eligibility checks (CGPA threshold, branch whitelist) — trivial boolean comparisons; no LLM needed.
- Initial first-paint match score on the Jobs board — keyword score from `ai.js` so the card shows something within milliseconds before the LLM score arrives asynchronously.

## Environment variables (in `backend/.env`)

```
# NVIDIA Riva TTS
NVIDIA_TTS_API_KEY       = nvapi-...    # TTS key (separate from chat key)
NVIDIA_TTS_SERVER        = grpc.nvcf.nvidia.com:443
NVIDIA_TTS_FUNCTION_ID   = 877104f7-e885-42b9-8de8-f6e4c6303969
NVIDIA_TTS_VOICE         = Magpie-Multilingual.EN-US.Leo
NVIDIA_TTS_LANGUAGE      = en-US
NVIDIA_TTS_SAMPLE_RATE   = 22050

# NVIDIA NIM — chat completion endpoint (OpenAI-compatible)
NVIDIA_API_ENDPOINT      = https://integrate.api.nvidia.com/v1/chat/completions
NVIDIA_API_KEY           = nvapi-...    # used for Nemotron chat
NVIDIA_CHAT_MODEL        = nvidia/nemotron-3-super-120b-a12b
NVIDIA_BRAIN_API_KEY     = nvapi-...    # used for Llama JSON
NVIDIA_JSON_MODEL        = meta/llama-3.3-70b-instruct

# Timeouts
CLAUDE_TURN_TIMEOUT_MS   = 20000        # interview LLM turn; was 7000 (too tight)
```
