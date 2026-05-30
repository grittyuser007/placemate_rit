# PlaceMate MVP — Agent Instructions

## Project overview

College placement platform (React + Node.js + PostgreSQL) with Python-orchestrated NVIDIA LLM/TTS integration. Three roles: Student, Company, Placement Department (Admin). See [AI_CAPABILITIES.md](AI_CAPABILITIES.md) for full LLM routing, caching, and data flow documentation.

## Architecture

- **Monorepo**: npm workspaces — `backend/` (Express API) + `frontend/` (React/Vite SPA)
- **Python AI layer**: Root-level `claude_*.py` + `riva_tts.py` — spawned as child processes by the backend per-request
- **Database**: PostgreSQL with JSONB for structured data (resumes, assessments, interview Q&A)
- **LLM routing**: Nemotron-3-Super-120B for chatbot streaming; Llama 3.3 70B for all structured-JSON tasks (interviews, assessments, semantic match)
- **Voice**: NVIDIA Riva gRPC TTS + browser WebKit STT

## Commands

```bash
npm install          # Install all workspaces
npm run dev          # Backend + frontend concurrently (Express :5000, Vite :5173)
npm run seed         # Populate DB with demo data (runs backend/src/seed.sql)
npm run test         # All tests (Jest backend + Vitest frontend)
npm run test:unit    # Unit tests only
npm run test:integration  # Backend integration tests
npm run build        # Production frontend build
```

## Key conventions

- **JWT auth**: All protected endpoints require `Authorization: Bearer <token>` — middleware in `backend/src/middleware.js`
- **Roles**: `student`, `company`, `admin`, `placement_dept` — role determines accessible endpoints
- **SSE streaming**: Chatbot uses `/chatbot/ask-stream` with JSONL lines; frontend parses via `apiStream` helper in `frontend/src/api.js`
- **Graceful degradation**: LLM failure → keyword fallback; Riva failure → browser speechSynthesis; SMTP failure → silent skip
- **Content-hash cache invalidation**: Semantic matches cached in DB, invalidated only when skills or requirements change
- **JSON repair**: Python `_repair_truncated_json` salvages partial LLM outputs (never discard partial data)
- **No centralized state**: Frontend uses React hooks + local API calls (no Redux/Context)
- **Table naming**: snake_case, `_json` suffix for JSONB columns
- **Python files**: Named by capability (`claude_ai`, `claude_interviewer`, `riva_tts`), not by layer

## File map

| Path | Purpose |
|------|---------|
| `backend/src/server.js` | All HTTP endpoints + Python process dispatch |
| `backend/src/middleware.js` | JWT auth + role-based access control |
| `backend/src/db.js` | PostgreSQL client (pg Pool) |
| `backend/src/ai.js` | Legacy keyword-match fallback (deprecated, kept for resilience) |
| `backend/src/seed.sql` | Full DB schema + seed data |
| `claude_ai.py` | Chatbot streaming + semantic resume-job match |
| `claude_helper.py` | NVIDIA NIM client wrapper (shared by all Python modules) |
| `claude_interviewer.py` | Interview turns, assessments, final analysis |
| `riva_tts.py` | NVIDIA Riva gRPC TTS |
| `frontend/src/App.jsx` | Router + role-based page selection |
| `frontend/src/api.js` | HTTP client + SSE streaming helpers |
| `frontend/src/pages/StudentPage.jsx` | Main student UX (chatbot, jobs, interviews) |
| `frontend/src/pages/CompanyPage.jsx` | Job postings + shortlisting |
| `frontend/src/pages/PlacementPage.jsx` | Admin dashboards + approval workflows |

## Environment

Requires `backend/.env` with:
- `DATABASE_URL` — PostgreSQL connection string
- `JWT_SECRET` — session signing
- `NVIDIA_API_KEY` / `NVIDIA_BRAIN_API_KEY` — LLM keys (chat vs JSON models)
- `NVIDIA_TTS_*` — Riva TTS config (optional; graceful fallback if missing)

## Testing

- Backend: Jest (`backend/tests/`) — unit + integration
- Frontend: Vitest (co-located test files)
- `NODE_ENV=test` selects test database
- Demo credentials after seed: `admin@placemate.com`/`admin123`, `student@placemate.com`/`student123`, `company@placemate.com`/`company123`

## Pitfalls

- `backend/src/server.js` is ~3900 lines — all endpoints live in one file (MVP trade-off)
- Python processes are spawned per-request, not persistent — don't assume shared state between calls
- Interview ends at 10 accepted answers OR 14 total turns — state tracked per session in DB
- `ai.js` keyword matchers are intentionally kept as fallback — don't remove them
- LLM timeout is 20s (`CLAUDE_TURN_TIMEOUT_MS`) — was 7s and caused failures
