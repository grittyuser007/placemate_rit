const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { aiInterviewLog } = require("./logging");
const { RIVA_TTS_SCRIPT, RIVA_TTS_PYTHON, RIVA_TTS_TIMEOUT_MS } = require("../config/constants");

const execFileAsync = promisify(execFile);

async function runClaudeAI(payload) {
  const scriptPath = path.join(__dirname, "..", "..", "..", "claude_ai.py");
  const jsonInput = JSON.stringify(payload);

  return new Promise((resolve, reject) => {
    const child = execFile(
      "python",
      [scriptPath],
      { cwd: path.join(__dirname, "..", "..", ".."), maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (stderr && String(stderr).trim()) {
          console.log("[CLAUDE_AI]", String(stderr).trim());
        }
        if (err) return reject(err);
        const out = String(stdout || "").trim();
        if (!out) return reject(new Error("Empty response from Claude AI"));
        try { resolve(JSON.parse(out)); } catch (e) { reject(e); }
      }
    );
    child.stdin.write(jsonInput);
    child.stdin.end();
  });
}

async function runClaudeInterviewer(payload) {
  const scriptPath = path.join(__dirname, "..", "..", "..", "claude_interviewer.py");
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");

  aiInterviewLog("INFO", "Invoking Python Claude interviewer", {
    scriptPath,
    jobId: payload?.job?.id || null,
    turns: Array.isArray(payload?.history) ? payload.history.length : 0,
  });

  const { stdout, stderr } = await execFileAsync("python", [scriptPath, encodedPayload], {
    cwd: path.join(__dirname, "..", "..", ".."),
    maxBuffer: 1024 * 1024,
  });

  if (stderr && String(stderr).trim()) {
    aiInterviewLog("PYTHON", "claude_interviewer.py stderr output", {
      stderr: String(stderr).trim(),
    });
  }

  const out = String(stdout || "").trim();
  if (!out) {
    aiInterviewLog("ERROR", "Python interviewer returned empty stdout");
    throw new Error("Empty response from Claude interviewer");
  }

  try {
    const parsed = JSON.parse(out);
    aiInterviewLog("INFO", "Parsed interviewer response", {
      source: parsed?.source || "unknown",
      done: Boolean(parsed?.done),
      hasNextQuestion: Boolean(String(parsed?.nextQuestion || "").trim()),
      hasFinalFeedback: Boolean(String(parsed?.finalFeedback || "").trim()),
    });
    return parsed;
  } catch (err) {
    aiInterviewLog("ERROR", "Failed to parse interviewer stdout as JSON", {
      preview: out.slice(0, 500),
      error: err.message,
    });
    throw err;
  }
}

function synthesizeWithRiva(text) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      RIVA_TTS_PYTHON,
      [RIVA_TTS_SCRIPT],
      {
        timeout: RIVA_TTS_TIMEOUT_MS,
        maxBuffer: 40 * 1024 * 1024,
        encoding: "buffer",
        env: process.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          const details = (stderr && stderr.toString().trim()) || err.message;
          return reject(new Error(details));
        }
        if (!stdout || !stdout.length) {
          return reject(new Error("Riva TTS returned empty audio."));
        }
        resolve(stdout);
      },
    );
    child.stdin.write(text, "utf8");
    child.stdin.end();
  });
}

module.exports = { runClaudeAI, runClaudeInterviewer, synthesizeWithRiva };
