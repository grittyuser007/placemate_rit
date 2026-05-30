const { AI_INTERVIEW_LOGS_ENABLED } = require("../config/constants");

function aiInterviewLog(level, message, meta = {}) {
  if (!AI_INTERVIEW_LOGS_ENABLED) return;
  const line = `[AI_INTERVIEW][${level}] ${message}`;
  if (Object.keys(meta).length) {
    console.log(line, meta);
    return;
  }
  console.log(line);
}

function getSafeDbTarget(connectionString) {
  try {
    const u = new URL(connectionString || "");
    return `${u.username}@${u.hostname}:${u.port || "5432"}/${u.pathname.replace("/", "")}`;
  } catch {
    return "invalid DATABASE_URL format";
  }
}

module.exports = { aiInterviewLog, getSafeDbTarget };
