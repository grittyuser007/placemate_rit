const path = require("path");

const PORT = process.env.PORT || 5000;
const PLACEMENT_ROLES = ["admin", "placement_dept"];
const VALID_ROLES = ["student", "company", "admin", "placement_dept"];
const AI_INTERVIEW_LOGS_ENABLED = process.env.AI_INTERVIEW_LOGS !== "0";
const CLAUDE_TURN_TIMEOUT_MS = Number(process.env.CLAUDE_TURN_TIMEOUT_MS || 35000);
const MAX_LIVE_INTERVIEW_HISTORY_TURNS = Number(process.env.MAX_LIVE_INTERVIEW_HISTORY_TURNS || 30);

const RIVA_TTS_SCRIPT = path.resolve(__dirname, "..", "..", "..", "riva_tts.py");
const RIVA_TTS_PYTHON = process.env.RIVA_TTS_PYTHON || "python";
const RIVA_TTS_TIMEOUT_MS = Number(process.env.RIVA_TTS_TIMEOUT_MS || 30000);

module.exports = {
  PORT,
  PLACEMENT_ROLES,
  VALID_ROLES,
  AI_INTERVIEW_LOGS_ENABLED,
  CLAUDE_TURN_TIMEOUT_MS,
  MAX_LIVE_INTERVIEW_HISTORY_TURNS,
  RIVA_TTS_SCRIPT,
  RIVA_TTS_PYTHON,
  RIVA_TTS_TIMEOUT_MS,
};
