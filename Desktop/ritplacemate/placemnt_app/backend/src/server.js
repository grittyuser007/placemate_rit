require("dotenv").config();
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { promisify } = require("util");
const db = require("./db");
// Optional dep — if `npm install` hasn't been run since nodemailer was added
// to package.json, the mass-mail endpoint will return a clean error rather
// than crashing the whole server at boot.
let nodemailer = null;
try { nodemailer = require("nodemailer"); } catch (_) { nodemailer = null; }

// Sends a single email through the Gmail SMTP transport configured in .env.
// Returns { ok: true } on success or { ok: false, message } on failure — never
// throws, so callers can decide whether the failure should block the parent
// operation (typically student creation should still succeed even if email
// delivery fails — admin can resend credentials manually).
async function sendMail({ to, subject, text, html }) {
  if (!nodemailer) return { ok: false, message: "nodemailer not installed" };
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return { ok: false, message: "SMTP not configured" };
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || "true") === "true",
      auth: { user, pass },
    });
    const fromName = process.env.SMTP_FROM_NAME || "Placement Cell";
    const fromAddr = process.env.MAIL_FROM || user;
    await transporter.sendMail({
      from: `"${fromName}" <${fromAddr}>`,
      to, subject, text, html,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}
const { authRequired, requireRole } = require("./middleware");
const { matchResumeToJob, skillGap, chatbotReply, interviewQuestions } = require("./ai");

const app = express();
app.use(cors());
// 25 MB ceiling — covers base64-encoded passport photos, JD attachments, and
// other small file uploads carried inside JSON bodies.
app.use(express.json({ limit: "25mb" }));

const execFileAsync = promisify(execFile);

const PORT = process.env.PORT || 5000;
const PLACEMENT_ROLES = ["admin", "placement_dept"];
const VALID_ROLES = ["student", "company", "admin", "placement_dept"];
const AI_INTERVIEW_LOGS_ENABLED = process.env.AI_INTERVIEW_LOGS !== "0";
const CLAUDE_TURN_TIMEOUT_MS = Number(process.env.CLAUDE_TURN_TIMEOUT_MS || 35000);
const MAX_LIVE_INTERVIEW_HISTORY_TURNS = Number(process.env.MAX_LIVE_INTERVIEW_HISTORY_TURNS || 30);

// NVIDIA Riva TTS — sole TTS provider. No Gemini fallback (avoids its rate
// limits entirely). Shells out to ../../riva_tts.py which uses the
// nvidia-riva-client SDK with keys from .env.
const RIVA_TTS_SCRIPT = path.resolve(__dirname, "..", "..", "riva_tts.py");
const RIVA_TTS_PYTHON = process.env.RIVA_TTS_PYTHON || "python";
const RIVA_TTS_TIMEOUT_MS = Number(process.env.RIVA_TTS_TIMEOUT_MS || 30000);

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

app.post("/voice/interview-conv-url", authRequired, requireRole("student"), async (req, res) => {
  return res.status(501).json({
    message: "Realtime conversation URL is disabled. This deployment uses Gemini text interview + Gemini TTS voice.",
  });
});

function synthesizeWithRiva(text) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      RIVA_TTS_PYTHON,
      [RIVA_TTS_SCRIPT],
      {
        timeout: RIVA_TTS_TIMEOUT_MS,
        maxBuffer: 40 * 1024 * 1024, // up to 40MB of WAV audio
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

app.post("/voice/interview-tts", authRequired, requireRole("student"), async (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ message: "text is required" });

  // Fast-fail when Riva isn't configured (or was disabled because the account
  // doesn't have access to the function id). Skips the ~2–3s gRPC round-trip
  // to a 404, letting the client fall back to browser speechSynthesis
  // immediately. Re-enable by setting NVIDIA_TTS_FUNCTION_ID in .env.
  if (!String(process.env.NVIDIA_TTS_FUNCTION_ID || "").trim()) {
    aiInterviewLog("INFO", "Riva TTS skipped — NVIDIA_TTS_FUNCTION_ID not set; client will use browser voice");
    return res.status(503).json({ message: "Riva TTS disabled (no NVIDIA_TTS_FUNCTION_ID configured)." });
  }

  try {
    const audioBuffer = await synthesizeWithRiva(text);
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "no-store");
    return res.send(audioBuffer);
  } catch (err) {
    aiInterviewLog("ERROR", "Riva TTS failed", { message: err.message });
    return res.status(502).json({ message: `Riva TTS failed: ${err.message}` });
  }
});

app.post("/voice/interview/finalize", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.body?.jobId);
  const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
  const finalFeedback = String(req.body?.finalFeedback || "").trim();

  if (!jobId) {
    return res.status(400).json({ message: "jobId is required" });
  }

  const history = rawHistory
    .map((item) => ({
      question: String(item?.question || "").trim(),
      answer: String(item?.answer || "").trim(),
    }))
    .filter((item) => item.question && item.answer)
    .slice(0, MAX_LIVE_INTERVIEW_HISTORY_TURNS);

  const job = await getStudentInterviewJob(jobId, req.user.id);
  if (!job) {
    return res.status(404).json({ message: "Application not found for this job" });
  }
  if (await isInterviewAlreadyCompleted(job.application_id)) {
    return res.status(403).json({ message: "Interview already completed for this application." });
  }

  aiInterviewLog("INFO", "Voice interview finalize requested", {
    userId: req.user.id,
    jobId,
    applicationId: job.application_id,
    historyTurns: history.length,
    hasFinalFeedback: Boolean(finalFeedback),
  });

  let interviewAnalysis = null;
  let source = "voice_fallback";
  const safeFinalFeedback = finalFeedback || "Voice interview session completed.";

  if (history.length) {
    try {
      const analysisReply = await runClaudeInterviewer({
        task: "final_analysis",
        job: {
          id: job.id,
          title: job.title,
          company_name: job.company_name,
          location: job.location,
          required_skills: job.required_skills,
          description: job.description,
        },
        studentProfile: {
          name: job.student_name,
          branch: job.branch,
          skills: job.skills,
          projects: job.projects,
          profile_json: job.profile_json || {},
        },
        history,
        finalFeedback: safeFinalFeedback,
      });

      interviewAnalysis = normalizeInterviewAnalysis(analysisReply.analysis || {});
      source = String(analysisReply.source || "voice_claude_analysis");
    } catch (err) {
      aiInterviewLog("ERROR", "Voice finalize Claude analysis failed", {
        userId: req.user.id,
        jobId,
        applicationId: job.application_id,
        error: err.message,
      });
    }
  }

  if (!interviewAnalysis) {
    interviewAnalysis = normalizeInterviewAnalysis({
      summary: history.length
        ? "Voice interview completed. Automatic analysis fallback was used."
        : "Voice interview completed. Transcript was unavailable, so recruiter review is recommended.",
      recommendation: "review",
      concerns: history.length
        ? ["AI analysis fallback used"]
        : ["No structured transcript captured from voice session"],
      nextRoundFocus: ["Manual reviewer validation"],
    });
    source = history.length ? "voice_fallback_analysis" : "voice_no_transcript";
  }

  try {
    await db.query(
      `INSERT INTO interview_session_analyses
         (application_id, job_id, student_user_id, company_user_id, qa_history_json, final_feedback, summary, recommendation, analysis_json, source)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10)
       ON CONFLICT (application_id)
       DO UPDATE SET
         qa_history_json = EXCLUDED.qa_history_json,
         final_feedback = EXCLUDED.final_feedback,
         summary = EXCLUDED.summary,
         recommendation = EXCLUDED.recommendation,
         analysis_json = EXCLUDED.analysis_json,
         source = EXCLUDED.source,
         completed_at = NOW()`,
      [
        job.application_id,
        job.id,
        req.user.id,
        job.company_user_id,
        JSON.stringify(history),
        safeFinalFeedback,
        interviewAnalysis.summary,
        interviewAnalysis.recommendation,
        JSON.stringify(interviewAnalysis),
        source,
      ]
    );

    aiInterviewLog("INFO", "Voice interview analysis saved", {
      userId: req.user.id,
      jobId,
      applicationId: job.application_id,
      historyTurns: history.length,
      recommendation: interviewAnalysis.recommendation,
      source,
    });

    await deleteLiveInterviewSession(job.application_id);

    return res.json({
      saved: true,
      source,
      interviewAnalysis,
    });
  } catch (err) {
    aiInterviewLog("ERROR", "Voice interview analysis save failed", {
      userId: req.user.id,
      jobId,
      applicationId: job.application_id,
      error: err.message,
    });
    return res.status(500).json({ message: `Failed to save voice interview analysis: ${err.message}` });
  }
});

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

async function getStudentInterviewJob(jobId, studentId) {
  const { rows } = await db.query(
    `SELECT
       a.id AS application_id,
       j.id,
       j.company_user_id,
       j.title,
       j.description,
       j.location,
       j.required_skills,
       a.status,
       c.company_name,
       u.name AS student_name,
       s.branch,
       s.skills,
       s.projects,
       s.profile_json
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     JOIN companies c ON c.user_id = j.company_user_id
     JOIN users u ON u.id = a.student_user_id
     JOIN students s ON s.user_id = a.student_user_id
     WHERE a.job_id = $1 AND a.student_user_id = $2`,
    [jobId, studentId]
  );

  return rows[0] || null;
}

async function isInterviewAlreadyCompleted(applicationId) {
  const { rows } = await db.query(
    `SELECT id FROM interview_session_analyses WHERE application_id = $1 LIMIT 1`,
    [applicationId]
  );
  return rows.length > 0;
}

function normalizeInterviewHistory(rawHistory) {
  return (Array.isArray(rawHistory) ? rawHistory : [])
    .map((item) => ({
      question: String(item?.question || "").trim(),
      answer: String(item?.answer || "").trim(),
    }))
    .filter((item) => item.question && item.answer)
    .slice(0, MAX_LIVE_INTERVIEW_HISTORY_TURNS);
}

async function getLiveInterviewSession(applicationId) {
  const { rows } = await db.query(
    `SELECT history_json, current_question, updated_at
     FROM interview_live_sessions
     WHERE application_id = $1
     LIMIT 1`,
    [applicationId]
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    history: normalizeInterviewHistory(row.history_json || []),
    currentQuestion: String(row.current_question || "").trim(),
    updatedAt: row.updated_at,
  };
}

async function upsertLiveInterviewSession({ applicationId, jobId, studentUserId, history, currentQuestion }) {
  await db.query(
    `INSERT INTO interview_live_sessions
       (application_id, job_id, student_user_id, history_json, current_question, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
     ON CONFLICT (application_id)
     DO UPDATE SET
       history_json = EXCLUDED.history_json,
       current_question = EXCLUDED.current_question,
       updated_at = NOW()`,
    [
      applicationId,
      jobId,
      studentUserId,
      JSON.stringify(normalizeInterviewHistory(history)),
      String(currentQuestion || "").trim(),
    ]
  );
}

async function deleteLiveInterviewSession(applicationId) {
  await db.query(`DELETE FROM interview_live_sessions WHERE application_id = $1`, [applicationId]);
}

function normalizeInterviewAnalysis(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const clampScore = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(10, Math.round(n)));
  };
  const toList = (v) => (Array.isArray(v)
    ? v.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 8)
    : []);
  const recommendation = String(src.recommendation || "review").toLowerCase();

  return {
    recommendation: ["hire", "consider", "reject", "review"].includes(recommendation)
      ? recommendation
      : "review",
    overallVerdict: String(src.overallVerdict || "Interview completed. Manual review recommended.").trim(),
    summary: String(src.summary || "Candidate completed the interview. Review responses with job expectations.").trim(),
    technicalDepthScore: clampScore(src.technicalDepthScore),
    communicationScore: clampScore(src.communicationScore),
    problemSolvingScore: clampScore(src.problemSolvingScore),
    roleFitScore: clampScore(src.roleFitScore),
    strengths: toList(src.strengths),
    concerns: toList(src.concerns),
    nextRoundFocus: toList(src.nextRoundFocus),
  };
}

async function runClaudeAI(payload) {
  const scriptPath = path.join(__dirname, "..", "..", "claude_ai.py");
  const jsonInput = JSON.stringify(payload);

  return new Promise((resolve, reject) => {
    const { execFile } = require("child_process");
    const child = execFile(
      "python",
      [scriptPath],
      { cwd: path.join(__dirname, "..", ".."), maxBuffer: 2 * 1024 * 1024 },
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
  const scriptPath = path.join(__dirname, "..", "..", "claude_interviewer.py");
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");

  aiInterviewLog("INFO", "Invoking Python Claude interviewer", {
    scriptPath,
    jobId: payload?.job?.id || null,
    turns: Array.isArray(payload?.history) ? payload.history.length : 0,
  });

  const { stdout, stderr } = await execFileAsync("python", [scriptPath, encodedPayload], {
    cwd: path.join(__dirname, "..", ".."),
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

async function withTimeout(promise, timeoutMs, onTimeout) {
  let timeoutHandle;
  try {
    const timeoutPromise = new Promise((resolve) => {
      timeoutHandle = setTimeout(() => {
        resolve(onTimeout());
      }, timeoutMs);
    });
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle);
  }
}

function buildFastFallbackInterviewReply(history, studentName, jobSkills) {
  const turns = Array.isArray(history) ? history.length : 0;
  const done = turns >= 10;
  const skills = String(jobSkills || "").split(",").map((s) => s.trim()).filter(Boolean);
  const leadSkill = skills[0] || "a key skill for this role";

  const fallbackQuestionByTurn = {
    0: `Hi ${studentName || "there"}, please introduce yourself in 60 seconds and mention your strongest project.`,
    1: "Why are you interested in this role, and what makes you a strong fit?",
    2: "Tell me about one project you owned end-to-end and the impact it created.",
    3: "What was the hardest bug in that project, and how did you debug it?",
    4: `Explain one practical use-case where you applied ${leadSkill}.`,
    5: "How do you test and validate your code before release?",
    6: "How would you design an API for scale and reliability?",
    7: "How do you optimize a slow feature in production?",
    8: "Walk me through a failure you faced and what you changed after it.",
    9: "Any final example that shows your problem-solving depth under pressure?",
  };

  return {
    done,
    source: "timeout_fallback",
    nextQuestion: done ? "" : String(fallbackQuestionByTurn[Math.min(turns, 9)] || fallbackQuestionByTurn[9]),
    finalFeedback: done
      ? "Interview round complete. Thank you for your time."
      : "",
  };
}

function isWeakInterviewAnswer(answer) {
  const text = String(answer || "").trim().toLowerCase();
  if (!text) return true;
  const compact = text.replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
  const words = compact ? compact.split(" ") : [];
  if (words.length <= 2) return true;
  const weakSet = new Set([
    "yes",
    "no",
    "ok",
    "okay",
    "sure",
    "fine",
    "yep",
    "yeah",
    "nah",
    "maybe",
    "idk",
    "i dont know",
    "i don't know",
    "not sure",
  ]);
  return weakSet.has(compact);
}

function tokenizeForRelevance(text) {
  const stop = new Set([
    "the", "a", "an", "and", "or", "to", "for", "in", "on", "of", "with", "at",
    "is", "are", "was", "were", "be", "been", "being", "it", "this", "that",
    "i", "you", "we", "they", "he", "she", "my", "your", "our", "their",
    "what", "why", "how", "when", "where", "can", "could", "would", "should",
    "do", "did", "does", "about", "please", "tell", "me",
  ]);
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stop.has(t));
}

function nonGenericQuestionTokens(tokens) {
  const generic = new Set([
    "project", "projects", "experience", "role", "software", "engineering",
    "system", "application", "applications", "development", "career",
    "motivate", "motivates", "background", "work", "task",
  ]);
  return (tokens || []).filter((t) => !generic.has(t));
}

function evaluateInterviewAnswerQuality(question, answer) {
  const a = String(answer || "").trim();
  const aWords = a.split(/\s+/).filter(Boolean);
  if (!a) return { weak: true, reason: "empty" };
  if (isWeakInterviewAnswer(a)) return { weak: true, reason: "too_short_or_generic" };
  if (aWords.length < 4) return { weak: true, reason: "too_short" };

  const qTokens = tokenizeForRelevance(question);
  const qSignalTokens = nonGenericQuestionTokens(qTokens);
  const aTokens = new Set(tokenizeForRelevance(answer));
  const targetTokens = qSignalTokens.length ? qSignalTokens : qTokens;
  if (!targetTokens.length) return { weak: false, reason: "no_question_keywords" };
  const overlap = targetTokens.filter((t) => aTokens.has(t));
  if (overlap.length === 0) return { weak: true, reason: "off_topic" };
  if (targetTokens.length >= 3 && overlap.length < 2) return { weak: true, reason: "low_relevance" };
  return { weak: false, reason: "ok" };
}

function buildWeakAnswerFollowup(previousQuestion) {
  const q = String(previousQuestion || "").trim();
  if (!q) {
    return "Please answer with one concrete example, including what you did and the outcome.";
  }
  return `Your previous answer did not clearly address the question. Please answer this directly with one concrete example: ${q}`;
}

async function enrichAssessmentQuestionsWithClaude(jobId, questions) {
  const baseQuestions = Array.isArray(questions) ? questions : [];
  const needsExplanation = baseQuestions.some((q) => {
    if (!q || typeof q !== "object") return false;
    return !String(q.explanation || "").trim();
  });
  if (!needsExplanation) return baseQuestions;

  try {
    const { rows: jobRows } = await db.query(
      `SELECT j.id, j.title, j.description, j.required_skills, c.company_name
       FROM jobs j
       JOIN companies c ON c.user_id = j.company_user_id
       WHERE j.id = $1`,
      [jobId]
    );
    const job = jobRows[0] || { id: jobId };

    const result = await runClaudeInterviewer({
      task: "explain_assessment",
      job,
      questions: baseQuestions,
    });

    const list = Array.isArray(result?.explanations) ? result.explanations : [];
    const byId = new Map(
      list
        .filter((x) => x && typeof x === "object" && String(x.id || "").trim())
        .map((x) => [String(x.id), x])
    );

    return baseQuestions.map((q) => {
      if (!q || typeof q !== "object") return q;
      if (String(q.explanation || "").trim()) return q;
      const fromClaude = byId.get(String(q.id || ""));
      return {
        ...q,
        explanation: String(fromClaude?.explanation || "").trim(),
      };
    });
  } catch (err) {
    aiInterviewLog("WARN", "Could not enrich assessment explanations", { jobId, err: err.message });
    return baseQuestions;
  }
}

async function ensureRoleProfile(client, user, meta = {}) {
  if (user.role === "student") {
    await client.query(
      `INSERT INTO students (user_id, branch, cgpa, skills, projects)
       VALUES ($1, '', 0, '', '')
       ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );
    return;
  }

  if (user.role === "company") {
    const companyName = (meta.companyName || `${user.name} Pvt Ltd`).trim();
    const description = (meta.companyDescription || "").trim();
    await client.query(
      `INSERT INTO companies (user_id, company_name, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id)
       DO UPDATE SET
         company_name = COALESCE(NULLIF($2, ''), companies.company_name),
         description = COALESCE($3, companies.description)`,
      [user.id, companyName, description]
    );
  }
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "placemate-backend" });
});

app.post("/auth/register", async (req, res) => {
  try {
    const { email, password, role, name } = req.body;
    if (!email || !password || !role || !name) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await db.query(
      `INSERT INTO users (email, password_hash, role, name)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, role, name`,
      [email, hash, role, name]
    );

    const user = rows[0];
    if (role === "student") {
      await db.query(
        `INSERT INTO students (user_id, branch, cgpa, skills, projects)
         VALUES ($1, '', 0, '', '')
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id]
      );
    }

    if (role === "company") {
      await db.query(
        `INSERT INTO companies (user_id, company_name, description)
         VALUES ($1, $2, '')
         ON CONFLICT (user_id) DO NOTHING`,
        [user.id, `${name} Pvt Ltd`]
      );
    }

    return res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

app.post("/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const { rows } = await db.query(`SELECT * FROM users WHERE email = $1`, [email]);
    const user = rows[0];
    if (!user) return res.status(401).json({ message: "Invalid credentials" });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ message: "Invalid credentials" });

    const safe = { id: user.id, email: user.email, role: user.role, name: user.name };
    return res.json({
      token: signToken(safe),
      user: safe,
      must_change_password: Boolean(user.must_change_password),
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
});

// Lets a logged-in user replace their password. Required after admin-issued
// onboarding (must_change_password=true) and usable any time afterwards.
app.post("/auth/change-password", authRequired, async (req, res) => {
  const newPassword = String((req.body && req.body.newPassword) || "");
  if (newPassword.length < 6) {
    return res.status(400).json({ message: "Password must be at least 6 characters." });
  }
  const hash = await bcrypt.hash(newPassword, 10);
  await db.query(
    `UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2`,
    [hash, req.user.id]
  );

  // Best-effort security alert so the user notices unauthorized changes.
  try {
    const { rows: ur } = await db.query(`SELECT name, email FROM users WHERE id = $1`, [req.user.id]);
    if (ur.length && ur[0].email) {
      await sendMail({
        to: ur[0].email,
        subject: "Your placement portal password was changed",
        text:
          `Hello ${ur[0].name},\n\n` +
          `This is a confirmation that your placement portal password was just changed.\n` +
          `If this was not you, contact the placement office immediately.\n\n` +
          `Regards,\nPlacement Cell`,
      });
    }
  } catch (err) {
    console.error("password-change mail failed:", err.message);
  }

  res.json({ message: "Password updated." });
});

app.get("/me", authRequired, async (req, res) => {
  const { rows } = await db.query(`SELECT id, email, role, name FROM users WHERE id = $1`, [req.user.id]);
  return res.json(rows[0]);
});

app.get("/student/profile", authRequired, requireRole("student"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.profile_json,
            s.degree_level, s.batch, s.passport_photo,
            s.verification_status, s.verification_notes
     FROM users u JOIN students s ON u.id = s.user_id
     WHERE u.id = $1`,
    [req.user.id]
  );
  const r = rows[0] || {};
  const profileJson = r.profile_json || {};
  delete profileJson.verification_status;
  delete profileJson.verification_notes;
  return res.json({
    name: r.name,
    email: r.email,
    branch: r.branch,
    cgpa: r.cgpa,
    skills: r.skills,
    projects: r.projects,
    ...profileJson,
    degree_level: r.degree_level || "",
    batch: r.batch || "",
    passport_photo: r.passport_photo || "",
    verification_status: r.verification_status || "not_submitted",
    verification_notes: r.verification_notes || "",
  });
});

app.put("/student/profile", authRequired, requireRole("student"), async (req, res) => {
  const {
    name, email: _email, verification_status: _vs, verification_notes: _vn,
    degree_level, batch, passport_photo,
    branch: _ignoredBranch, cgpa: _ignoredCgpa,
    ...profileData
  } = req.body;
  const { skills, projects } = profileData;
  // Branch and CGPA are set by the placement admin during on-boarding and are
  // never written from this endpoint — students can only edit the rest of
  // their profile. The verification flow is also retired (admin-entered data
  // is implicitly approved), so we just keep the column on 'approved'.
  await db.query(`UPDATE users SET name = $1 WHERE id = $2`, [name || "", req.user.id]);
  await db.query(
    `UPDATE students SET skills = $1, projects = $2, profile_json = $3,
       degree_level = COALESCE(NULLIF($4, ''), degree_level),
       batch = COALESCE(NULLIF($5, ''), batch),
       passport_photo = COALESCE(NULLIF($6, ''), passport_photo),
       verification_status = 'approved',
       verification_notes = ''
     WHERE user_id = $7`,
    [skills || "", projects || "", JSON.stringify(profileData),
     degree_level || "", batch || "", passport_photo || "",
     req.user.id]
  );
  return res.json({ message: "Profile updated" });
});


app.get("/student/resume", authRequired, requireRole("student"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects
     FROM users u JOIN students s ON u.id = s.user_id WHERE u.id = $1`,
    [req.user.id]
  );
  const p = rows[0];
  const resume = `\n${p.name}\nEmail: ${p.email}\n\nCareer Objective:\nMotivated ${p.branch} student looking for opportunities to contribute and learn.\n\nAcademic Details:\n- Branch: ${p.branch}\n- CGPA: ${p.cgpa}\n\nSkills:\n${p.skills}\n\nProjects:\n${p.projects}\n\nDeclaration:\nI hereby declare the above details are true to the best of my knowledge.`;
  return res.json({ resume });
});

app.get("/jobs", authRequired, async (req, res) => {
  if (req.user.role !== "student") {
    const { rows: jobs } = await db.query(
      `SELECT j.*, c.company_name
       FROM jobs j JOIN companies c ON j.company_user_id = c.user_id
       ORDER BY j.created_at DESC`
    );
    return res.json(jobs);
  }

  const { rows: jobs } = await db.query(
    `SELECT
       j.*,
       c.company_name,
       a.id AS application_id,
       a.status AS application_status,
       a.created_at AS application_created_at,
       ia.id AS interview_analysis_id,
       COALESCE(t.enabled, false) AS assessment_enabled,
       ja.id AS assessment_attempt_id,
       ja.score AS assessment_score,
       ja.submitted_at AS assessment_submitted_at
     FROM jobs j
     JOIN companies c ON j.company_user_id = c.user_id
     LEFT JOIN applications a
       ON a.job_id = j.id AND a.student_user_id = $1
     LEFT JOIN interview_session_analyses ia
       ON ia.application_id = a.id
     LEFT JOIN job_assessment_templates t
       ON t.job_id = j.id
     LEFT JOIN job_assessments ja
       ON ja.job_id = j.id AND ja.student_user_id = $1
     WHERE j.status = 'approved'
     ORDER BY j.created_at DESC`,
    [req.user.id]
  );

  const { rows: studentRows } = await db.query(`SELECT branch, cgpa, skills FROM students WHERE user_id = $1`, [req.user.id]);
  const student = studentRows[0];
  if (!student) return res.json([]);

  const studentBranch = (student.branch || "").trim().toLowerCase();
  const studentCgpa = Number(student.cgpa || 0);
  const studentSkills = student.skills || "";

  const enhanced = jobs.map((job) => {
    const reasons = [];
    if (studentCgpa < Number(job.min_cgpa || 0)) {
      reasons.push(`CGPA ${studentCgpa.toFixed(2)} is below minimum ${Number(job.min_cgpa || 0).toFixed(2)}`);
    }

    const allowedBranches = (job.eligible_branches || "")
      .split(",")
      .map((b) => b.trim().toLowerCase())
      .filter(Boolean);

    if (allowedBranches.length && !allowedBranches.includes(studentBranch)) {
      reasons.push(`Branch '${student.branch || "N/A"}' is not in eligible branches: ${job.eligible_branches}`);
    }

    const isEligible = reasons.length === 0;
    const match = matchResumeToJob(studentSkills, `${job.description} ${job.required_skills || ""}`);
    const gaps = skillGap(studentSkills, job.required_skills || "");
    return {
      ...job,
      matchPercentage: match.percent,
      skillGap: gaps,
      isEligible,
      ineligibilityReasons: reasons,
      hasApplied: Boolean(job.application_id),
      interviewCompleted: Boolean(job.interview_analysis_id),
      assessmentEnabled: Boolean(job.assessment_enabled),
      assessmentSubmitted: Boolean(job.assessment_submitted_at),
      assessmentScore: job.assessment_score == null ? null : Number(job.assessment_score),
    };
  });

  return res.json(enhanced);
});

// LLM-powered semantic resume↔job match. Returns cached result if the
// student skills + job inputs are unchanged; otherwise runs the Llama 3.3
// semantic_match task, stores the result, and returns it. Falls back to the
// keyword matcher on LLM failure so the endpoint always returns a usable
// score instead of 500-ing.
app.post("/student/jobs/:id/semantic-match", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "invalid job id" });

  try {
    const [{ rows: studentRows }, { rows: jobRows }] = await Promise.all([
      db.query(
        `SELECT u.name, s.branch, s.skills
         FROM students s JOIN users u ON u.id = s.user_id
         WHERE s.user_id = $1`,
        [req.user.id],
      ),
      db.query(
        `SELECT id, title, description, required_skills FROM jobs WHERE id = $1`,
        [jobId],
      ),
    ]);
    const student = studentRows[0];
    const job = jobRows[0];
    if (!student) return res.status(404).json({ message: "Student profile missing" });
    if (!job) return res.status(404).json({ message: "Job not found" });

    const studentSkills = String(student.skills || "");
    const requiredSkills = String(job.required_skills || "");
    const description = String(job.description || "");
    const title = String(job.title || "");

    // v2 prefix invalidates pre-fix cached rows that returned 0% due to the
    // old Nemotron+max_tokens=300 bug. Bump if the prompt/schema changes.
    const hash = crypto
      .createHash("md5")
      .update(`v2||${studentSkills}||${requiredSkills}||${title}||${description.slice(0, 2000)}`)
      .digest("hex");

    const cached = await db.query(
      `SELECT match_percent, matched_skills, missing_skills, summary, recommendation
       FROM semantic_job_matches
       WHERE student_user_id = $1 AND job_id = $2 AND content_hash = $3`,
      [req.user.id, jobId, hash],
    );
    if (cached.rows.length) {
      const row = cached.rows[0];
      return res.json({
        source: "cache",
        matchPercent: Number(row.match_percent || 0),
        matchedSkills: Array.isArray(row.matched_skills) ? row.matched_skills : [],
        missingSkills: Array.isArray(row.missing_skills) ? row.missing_skills : [],
        summary: row.summary || "",
        recommendation: row.recommendation || "",
      });
    }

    let result;
    try {
      const llm = await runClaudeAI({
        task: "semantic_match",
        studentSkills,
        jobDescription: description,
        requiredSkills,
        jobTitle: title,
      });
      result = {
        matchPercent: Math.max(0, Math.min(100, Number(llm.percent) || 0)),
        matchedSkills: Array.isArray(llm.matchedKeywords) ? llm.matchedKeywords : [],
        missingSkills: Array.isArray(llm.missingSkills) ? llm.missingSkills : [],
        summary: typeof llm.summary === "string" ? llm.summary : "",
        recommendation: typeof llm.recommendation === "string" ? llm.recommendation : "",
      };
    } catch (llmErr) {
      console.warn("[semantic-match] LLM failed, falling back to keyword match:", llmErr.message);
      const { percent, matchedKeywords } = matchResumeToJob(
        studentSkills,
        `${description} ${requiredSkills}`,
      );
      result = {
        matchPercent: percent,
        matchedSkills: matchedKeywords,
        missingSkills: skillGap(studentSkills, requiredSkills),
        summary: "",
        recommendation: "",
      };
    }

    await db.query(
      `INSERT INTO semantic_job_matches
         (student_user_id, job_id, content_hash, match_percent, matched_skills,
          missing_skills, summary, recommendation, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, NOW())
       ON CONFLICT (student_user_id, job_id) DO UPDATE
         SET content_hash   = EXCLUDED.content_hash,
             match_percent  = EXCLUDED.match_percent,
             matched_skills = EXCLUDED.matched_skills,
             missing_skills = EXCLUDED.missing_skills,
             summary        = EXCLUDED.summary,
             recommendation = EXCLUDED.recommendation,
             updated_at     = NOW()`,
      [
        req.user.id,
        jobId,
        hash,
        result.matchPercent,
        JSON.stringify(result.matchedSkills),
        JSON.stringify(result.missingSkills),
        result.summary,
        result.recommendation,
      ],
    );

    return res.json({ source: "llm", ...result });
  } catch (err) {
    console.error("[semantic-match] Error:", err.message);
    return res.status(500).json({ message: `Semantic match failed: ${err.message}` });
  }
});

// ─── Band helpers (CTC-based offer caps) ────────────────────────────────────
// The placement cell defines bands in placement_bands. Each band has a CTC
// range [min_ctc, max_ctc) and an offers_allowed cap. A student's existing
// offers are counted as applications with status='selected' on approved jobs
// whose CTC falls in the band's range. These helpers are used by both the
// student apply route and the company status-change route.

async function getBandForCtc(ctc) {
  const value = Number(ctc || 0);
  const { rows } = await db.query(
    `SELECT id, band_name, min_ctc, max_ctc, offers_allowed
     FROM placement_bands
     WHERE $1 >= min_ctc
       AND (max_ctc IS NULL OR $1 < max_ctc)
     ORDER BY min_ctc DESC
     LIMIT 1`,
    [value]
  );
  return rows[0] || null;
}

async function countExistingOffersInBand(studentId, band, { excludeApplicationId = null } = {}) {
  if (!band) return 0;
  const params = [studentId, Number(band.min_ctc || 0)];
  let maxClause = "";
  if (band.max_ctc != null) {
    params.push(Number(band.max_ctc));
    maxClause = `AND j.ctc_lpa < $${params.length}`;
  }
  let excludeClause = "";
  if (excludeApplicationId != null) {
    params.push(Number(excludeApplicationId));
    excludeClause = `AND a.id <> $${params.length}`;
  }
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     WHERE a.student_user_id = $1
       AND a.status = 'selected'
       AND j.status = 'approved'
       AND j.ctc_lpa >= $2
       ${maxClause}
       ${excludeClause}`,
    params
  );
  return rows[0]?.n || 0;
}

// Returns {ok, reason, band}. `ok=false` means the target job's band is full
// for this student. Callers (apply route, status-change route) surface
// `reason` back to the client as the 400 message.
async function checkBandOfferAvailability(studentId, jobId, { excludeApplicationId = null } = {}) {
  const { rows: jobRows } = await db.query(
    `SELECT id, ctc_lpa, status FROM jobs WHERE id = $1`,
    [jobId]
  );
  const job = jobRows[0];
  if (!job) return { ok: false, reason: "Job not found", band: null };

  const ctc = Number(job.ctc_lpa || 0);
  if (ctc <= 0) {
    // No CTC on the job yet → nothing to enforce. Treat as unrestricted.
    return { ok: true, reason: "", band: null };
  }

  const band = await getBandForCtc(ctc);
  if (!band) return { ok: true, reason: "", band: null };

  const used = await countExistingOffersInBand(studentId, band, { excludeApplicationId });
  const cap = Number(band.offers_allowed || 0);
  if (cap > 0 && used >= cap) {
    const rangeText = band.max_ctc == null
      ? `above ${Number(band.min_ctc)} LPA`
      : `${Number(band.min_ctc)}–${Number(band.max_ctc)} LPA`;
    return {
      ok: false,
      reason: cap === 1
        ? `You already have an offer in the ${band.band_name} band (${rangeText}). Each student can accept only 1 offer in this CTC band.`
        : `You have reached the limit of ${cap} offers in the ${band.band_name} band (${rangeText}).`,
      band,
    };
  }
  return { ok: true, reason: "", band };
}

app.post("/student/jobs/:id/apply", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows: studentRows } = await db.query(`SELECT * FROM students WHERE user_id = $1`, [req.user.id]);
  const student = studentRows[0];
  if (!student) return res.status(404).json({ message: "Student profile missing" });

  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  const job = jobRows[0];
  if (!job) return res.status(404).json({ message: "Job not found" });

  const allowedBranches = (job.eligible_branches || "")
    .split(",")
    .map((b) => b.trim().toLowerCase())
    .filter(Boolean);

  if (student.verification_status !== "approved") {
    return res.status(403).json({ message: "Your CGPA and branch must be verified by the placement department before you can apply." });
  }

  // Jobs that haven't been approved by the placement dept are invisible to
  // students — treat a direct apply attempt as not-found rather than leaking
  // that a pending/rejected job exists.
  if (String(job.status || "approved") !== "approved") {
    return res.status(404).json({ message: "Job not found" });
  }

  // Per-job CGPA floor still applies — this is set by the recruiter on the
  // individual job, independent of the (CTC-based) band rules.
  if (student.cgpa < Number(job.min_cgpa || 0)) {
    return res.status(400).json({ message: "Not eligible due to CGPA criteria" });
  }

  if (allowedBranches.length && !allowedBranches.includes((student.branch || "").toLowerCase())) {
    return res.status(400).json({ message: "Not eligible due to branch criteria" });
  }

  // Per-band offer cap: the placement cell configures how many offers a
  // student may accept per CTC band. If the target job sits in a band where
  // the student already holds a 'selected' offer, block the apply. We return
  // 200 with blocked=true instead of 4xx so the browser doesn't log it as an
  // HTTP error — this is a normal policy outcome, not a client fault.
  const bandCheck = await checkBandOfferAvailability(req.user.id, jobId);
  if (!bandCheck.ok) {
    return res.json({
      blocked: true,
      reason: bandCheck.reason,
      band: bandCheck.band?.band_name || null,
    });
  }

  const match = matchResumeToJob(student.skills, `${job.description} ${job.required_skills || ""}`);
  const gaps = skillGap(student.skills, job.required_skills || "");

  await db.query(
    `INSERT INTO applications (job_id, student_user_id, status, match_percentage, skill_gap)
     VALUES ($1, $2, 'applied', $3, $4)
     ON CONFLICT (job_id, student_user_id)
     DO UPDATE SET match_percentage = EXCLUDED.match_percentage, skill_gap = EXCLUDED.skill_gap`,
    [jobId, req.user.id, match.percent, gaps.join(", ")]
  );

  // Best-effort apply confirmation to the student.
  try {
    const { rows: ur } = await db.query(`SELECT name, email FROM users WHERE id = $1`, [req.user.id]);
    if (ur.length && ur[0].email) {
      const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
      await sendMail({
        to: ur[0].email,
        subject: `Application received: ${job.title}`,
        text:
          `Hello ${ur[0].name},\n\n` +
          `We've received your application for "${job.title}".\n` +
          `Skill match: ${match.percent}%${gaps.length ? `\nSkill gaps to work on: ${gaps.join(", ")}` : ""}\n\n` +
          `Track your application at: ${loginUrl}\n\n` +
          `Regards,\nPlacement Cell`,
      });
    }
  } catch (err) {
    console.error("apply confirmation mail failed:", err.message);
  }

  return res.json({ message: "Applied successfully", matchPercentage: match.percent, skillGap: gaps });
});

app.get("/student/results", authRequired, requireRole("student"), async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM results ORDER BY created_at DESC`);
  return res.json(rows);
});

app.get("/student/transparency", authRequired, requireRole("student"), async (_req, res) => {
  const [results, stats, feedback] = await Promise.all([
    db.query(`SELECT * FROM results ORDER BY created_at DESC`),
    db.query(`SELECT * FROM placement_stats ORDER BY year DESC`),
    db.query(`SELECT * FROM feedback ORDER BY created_at DESC`),
  ]);

  return res.json({
    results: results.rows,
    stats: stats.rows,
    feedback: feedback.rows,
  });
});

app.get("/student/interview/questions", authRequired, requireRole("student"), (_req, res) => {
  res.json({ questions: interviewQuestions });
});

app.post("/student/interview/submit", authRequired, requireRole("student"), (req, res) => {
  const answers = req.body.answers || [];
  const score = Math.min(10, Math.max(4, answers.filter((a) => (a || "").length > 20).length * 2 + 2));
  res.json({
    score,
    feedback:
      score > 7
        ? "Good structure and clarity. Improve with specific quantified achievements."
        : "Try using STAR format and provide stronger technical examples.",
  });
});

app.post("/student/interview/session", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.body.jobId);
  if (!jobId) {
    return res.status(400).json({ message: "jobId is required" });
  }

  const job = await getStudentInterviewJob(jobId, req.user.id);
  if (!job) {
    return res.status(404).json({ message: "Application not found for this job" });
  }
  if (String(job.status || "").toLowerCase() !== "interview") {
    return res.status(403).json({ message: "Interview session is available only when status is interview" });
  }

  const profileJson = job.profile_json && typeof job.profile_json === "object" ? job.profile_json : {};
  const profileText = [
    job.branch,
    job.skills,
    job.projects,
    ...Object.values(profileJson),
  ]
    .map((v) => (v == null ? "" : String(v)))
    .join(" ")
    .trim();

  if (!profileText) {
    return res.status(400).json({ message: "Student profile is empty. Please complete profile first." });
  }

  const profileTokens = new Set(
    profileText
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length > 2)
  );

  const requiredSkills = (job.required_skills || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const matchedSkills = requiredSkills.filter((s) => profileTokens.has(s));
  const missingSkills = requiredSkills.filter((s) => !profileTokens.has(s));
  const skillCoverage = requiredSkills.length
    ? Math.round((matchedSkills.length / requiredSkills.length) * 100)
    : 0;

  const aiQuestions = [
    ...interviewQuestions,
    ...(requiredSkills.slice(0, 2).map((s) => `Share a project example where you used ${s}.`)),
  ];

  return res.json({
    job: {
      id: job.id,
      title: job.title,
      company_name: job.company_name,
      location: job.location,
      required_skills: job.required_skills,
      description: job.description,
      status: job.status,
    },
    source: {
      type: "student_profile",
      fieldsUsed: ["branch", "skills", "projects", "profile_json"],
    },
    analysis: {
      skillCoverage,
      matchedSkills,
      missingSkills,
      tips: [
        "Use STAR format with measurable outcomes.",
        "Prepare 1 project story mapped to the job requirements.",
        "Keep answers concise, technical, and impact-focused.",
      ],
      questions: aiQuestions,
    },
  });
});

app.post("/student/interview/live", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.body.jobId);
  const rawHistory = Array.isArray(req.body.history) ? req.body.history : [];
  const forceNew = Boolean(req.body?.forceNew);

  aiInterviewLog("INFO", "Live interview request received", {
    userId: req.user.id,
    jobId: jobId || null,
    rawTurns: rawHistory.length,
    forceNew,
  });

  if (!jobId) {
    return res.status(400).json({ message: "jobId is required" });
  }

  const job = await getStudentInterviewJob(jobId, req.user.id);
  if (!job) {
    return res.status(404).json({ message: "Application not found for this job" });
  }
  if (String(job.status || "").toLowerCase() !== "interview") {
    return res.status(403).json({ message: "Live interview is available only when status is interview" });
  }
  if (await isInterviewAlreadyCompleted(job.application_id)) {
    return res.status(403).json({ message: "Interview already completed for this application." });
  }

  if (forceNew) {
    await deleteLiveInterviewSession(job.application_id);
    aiInterviewLog("INFO", "Existing live interview session cleared by restart", {
      userId: req.user.id,
      jobId,
      applicationId: job.application_id,
    });
  }

  const clientHistory = normalizeInterviewHistory(rawHistory);
  const persistedSession = await getLiveInterviewSession(job.application_id);
  const persistedHistory = persistedSession?.history || [];
  const history = clientHistory.length ? clientHistory : persistedHistory;
  const turns = history.length;

  aiInterviewLog("INFO", "Live interview history resolved", {
    userId: req.user.id,
    jobId,
    clientTurns: clientHistory.length,
    persistedTurns: persistedHistory.length,
    effectiveTurns: turns,
    hasPersistedQuestion: Boolean(persistedSession?.currentQuestion),
  });

  const latestTurn = history.length ? history[history.length - 1] : null;
  const latestAnswer = String(latestTurn?.answer || "").trim();
  const latestQuestion = String(latestTurn?.question || "").trim();
  const answerQuality = evaluateInterviewAnswerQuality(latestQuestion, latestAnswer);
  const weakAnswerGuardApplies = clientHistory.length > 0 && latestAnswer && answerQuality.weak;
  if (weakAnswerGuardApplies) {
    const correctiveQuestion = buildWeakAnswerFollowup(latestQuestion);
    await upsertLiveInterviewSession({
      applicationId: job.application_id,
      jobId: job.id,
      studentUserId: req.user.id,
      history,
      currentQuestion: correctiveQuestion,
    });
    aiInterviewLog("WARN", "Weak answer guard triggered; forcing corrective follow-up", {
      userId: req.user.id,
      jobId,
      answerPreview: latestAnswer.slice(0, 60),
      reason: answerQuality.reason,
    });
    return res.json({
      job: {
        id: job.id,
        title: job.title,
        company_name: job.company_name,
        location: job.location,
        required_skills: job.required_skills,
        description: job.description,
        status: job.status,
      },
      done: false,
      nextQuestion: correctiveQuestion,
      finalFeedback: "",
      history,
      aiSource: "weak_answer_guard",
      aiFallback: true,
      interviewAnalysis: null,
    });
  }

  if (!clientHistory.length && persistedSession?.currentQuestion && turns < 14) {
    aiInterviewLog("INFO", "Returning persisted live interview question for resume", {
      userId: req.user.id,
      jobId,
      applicationId: job.application_id,
      turns,
    });
    return res.json({
      job: {
        id: job.id,
        title: job.title,
        company_name: job.company_name,
        location: job.location,
        required_skills: job.required_skills,
        description: job.description,
        status: job.status,
      },
      done: false,
      nextQuestion: persistedSession.currentQuestion,
      finalFeedback: "",
      history,
      aiSource: "resume_session",
      aiFallback: false,
      interviewAnalysis: null,
    });
  }

  try {
    const claudeReply = await withTimeout(
      runClaudeInterviewer({
        job: {
          id: job.id,
          title: job.title,
          company_name: job.company_name,
          location: job.location,
          required_skills: job.required_skills,
          description: job.description,
        },
        studentProfile: {
          name: job.student_name,
          branch: job.branch,
          skills: job.skills,
          projects: job.projects,
          profile_json: job.profile_json || {},
        },
        history,
      }),
      CLAUDE_TURN_TIMEOUT_MS,
      () => {
        aiInterviewLog("WARN", "Claude turn timeout; serving fast fallback question", {
          userId: req.user.id,
          jobId,
          turns: history.length,
          timeoutMs: CLAUDE_TURN_TIMEOUT_MS,
        });
        return buildFastFallbackInterviewReply(history, job.student_name, job.required_skills);
      }
    );

    const sourceName = String(claudeReply.source || "");
    const fallbackUsed = sourceName.startsWith("fallback") || sourceName === "sdk_error" || sourceName === "timeout_fallback";
    // Trust server-side turn count for completion gating; model can only
    // propose completion, never finish too early.
    const forceContinue = history.length < 10 && history.length < 14;
    const done = forceContinue ? false : Boolean(claudeReply.done);
    const nextQuestion = done
      ? ""
      : String(claudeReply.nextQuestion || "").trim() || String(buildFastFallbackInterviewReply(history, job.student_name, job.required_skills).nextQuestion || "").trim();
    const finalFeedback = done ? String(claudeReply.finalFeedback || "").trim() : "";
    let interviewAnalysis = null;
    let analysisSaved = false;

    if (done) {
      aiInterviewLog("INFO", "Interview marked complete by interviewer", {
        userId: req.user.id,
        jobId,
        applicationId: job.application_id,
        historyTurns: history.length,
        hasFinalFeedback: Boolean(String(claudeReply.finalFeedback || "").trim()),
        source: String(claudeReply.source || "unknown"),
      });
    }

    if (done && history.length) {
      try {
        const analysisReply = await runClaudeInterviewer({
          task: "final_analysis",
          job: {
            id: job.id,
            title: job.title,
            company_name: job.company_name,
            location: job.location,
            required_skills: job.required_skills,
            description: job.description,
          },
          studentProfile: {
            name: job.student_name,
            branch: job.branch,
            skills: job.skills,
            projects: job.projects,
            profile_json: job.profile_json || {},
          },
          history,
          finalFeedback: finalFeedback,
        });

        interviewAnalysis = normalizeInterviewAnalysis(analysisReply.analysis || {});

        await db.query(
          `INSERT INTO interview_session_analyses
             (application_id, job_id, student_user_id, company_user_id, qa_history_json, final_feedback, summary, recommendation, analysis_json, source)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10)
           ON CONFLICT (application_id)
           DO UPDATE SET
             qa_history_json = EXCLUDED.qa_history_json,
             final_feedback = EXCLUDED.final_feedback,
             summary = EXCLUDED.summary,
             recommendation = EXCLUDED.recommendation,
             analysis_json = EXCLUDED.analysis_json,
             source = EXCLUDED.source,
             completed_at = NOW()`,
          [
            job.application_id,
            job.id,
            req.user.id,
            job.company_user_id,
            JSON.stringify(history),
            finalFeedback,
            interviewAnalysis.summary,
            interviewAnalysis.recommendation,
            JSON.stringify(interviewAnalysis),
            String(analysisReply.source || "claude_analysis"),
          ]
        );

        aiInterviewLog("INFO", "Interview analysis saved", {
          userId: req.user.id,
          jobId,
          applicationId: job.application_id,
          historyTurns: history.length,
          finalFeedbackChars: finalFeedback.length,
          saveMode: "primary",
          recommendation: interviewAnalysis.recommendation,
        });
        analysisSaved = true;
      } catch (analysisErr) {
        aiInterviewLog("ERROR", "Interview analysis generation failed", {
          userId: req.user.id,
          jobId,
          applicationId: job.application_id,
          error: analysisErr.message,
        });
        // Save fallback so company page never stays stuck on "Pending"
        const fallbackAnalysis = normalizeInterviewAnalysis({});
        try {
          await db.query(
            `INSERT INTO interview_session_analyses
               (application_id, job_id, student_user_id, company_user_id, qa_history_json, final_feedback, summary, recommendation, analysis_json, source)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9::jsonb, $10)
             ON CONFLICT (application_id)
             DO UPDATE SET
               qa_history_json = EXCLUDED.qa_history_json,
               final_feedback = EXCLUDED.final_feedback,
               summary = EXCLUDED.summary,
               recommendation = EXCLUDED.recommendation,
               analysis_json = EXCLUDED.analysis_json,
               source = EXCLUDED.source,
               completed_at = NOW()`,
            [
              job.application_id,
              job.id,
              req.user.id,
              job.company_user_id,
              JSON.stringify(history),
              finalFeedback,
              fallbackAnalysis.summary,
              fallbackAnalysis.recommendation,
              JSON.stringify(fallbackAnalysis),
              "fallback_analysis_error",
            ]
          );
          analysisSaved = true;
          interviewAnalysis = fallbackAnalysis;
          aiInterviewLog("WARN", "Interview analysis fallback saved", {
            userId: req.user.id,
            jobId,
            applicationId: job.application_id,
            historyTurns: history.length,
            saveMode: "fallback",
            recommendation: fallbackAnalysis.recommendation,
          });
        } catch (dbErr) {
          aiInterviewLog("ERROR", "Fallback analysis save failed", {
            userId: req.user.id,
            jobId,
            applicationId: job.application_id,
            error: dbErr.message,
          });
        }
      }
    } else if (done) {
      aiInterviewLog("WARN", "Interview completed without analysis save because history was empty", {
        userId: req.user.id,
        jobId,
        applicationId: job.application_id,
      });
    }

    if (done) {
      await deleteLiveInterviewSession(job.application_id);
    } else {
      await upsertLiveInterviewSession({
        applicationId: job.application_id,
        jobId: job.id,
        studentUserId: req.user.id,
        history,
        currentQuestion: nextQuestion,
      });
    }

    aiInterviewLog("INFO", "Live interview turn completed", {
      userId: req.user.id,
      jobId,
      source: claudeReply.source || "unknown",
      fallbackUsed,
      done,
      analysisSaved,
      analysisRecommendation: interviewAnalysis?.recommendation || null,
    });

    return res.json({
      job: {
        id: job.id,
        title: job.title,
        company_name: job.company_name,
        location: job.location,
        required_skills: job.required_skills,
        description: job.description,
        status: job.status,
      },
      done,
      nextQuestion,
      finalFeedback,
      history,
      aiSource: String(claudeReply.source || "unknown"),
      aiFallback: fallbackUsed,
      interviewAnalysis,
    });
  } catch (err) {
    aiInterviewLog("ERROR", "Live interview failed", {
      userId: req.user.id,
      jobId,
      error: err.message,
    });
    return res.status(500).json({ message: `Claude live interview failed: ${err.message}` });
  }
});

app.post("/chatbot/ask", authRequired, async (req, res) => {
  const { question, history = [] } = req.body;
  if (!String(question || "").trim()) {
    return res.status(400).json({ message: "question is required" });
  }

  try {
    // Gather full context for Claude
    const [studentRows, jobRows, appRows, driveRows, statRows] = await Promise.all([
      db.query(`SELECT u.name, s.branch, s.cgpa, s.skills, s.projects
                FROM students s JOIN users u ON u.id = s.user_id
                WHERE s.user_id = $1`, [req.user.id]),
      db.query(`SELECT j.id, j.title, j.description, j.required_skills, j.location,
                       j.min_cgpa, j.ctc_lpa, j.eligible_branches, c.company_name,
                       a.status AS application_status, a.match_percentage, a.skill_gap,
                       (a.id IS NOT NULL) AS has_applied
                FROM jobs j
                JOIN companies c ON c.user_id = j.company_user_id
                LEFT JOIN applications a ON a.job_id = j.id AND a.student_user_id = $1
                WHERE j.status = 'approved'
                ORDER BY j.created_at DESC LIMIT 20`, [req.user.id]),
      db.query(`SELECT j.title, c.company_name, a.status
                FROM applications a
                JOIN jobs j ON j.id = a.job_id
                JOIN companies c ON c.user_id = j.company_user_id
                WHERE a.student_user_id = $1`, [req.user.id]),
      db.query(`SELECT title, drive_date FROM drives ORDER BY drive_date ASC LIMIT 10`),
      db.query(`SELECT year, placed, total_students FROM placement_stats ORDER BY year DESC LIMIT 5`),
    ]);

    const student = studentRows.rows[0] || {};
    const studentCgpa = parseFloat(student.cgpa || 0);
    const studentBranch = (student.branch || "").toLowerCase();
    const studentSkills = student.skills || "";

    // Enrich jobs with eligibility and match
    const jobs = jobRows.rows.map((j) => {
      const reasons = [];
      if (studentCgpa < Number(j.min_cgpa || 0)) reasons.push(`CGPA below ${j.min_cgpa}`);
      const branches = (j.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
      if (branches.length && !branches.includes(studentBranch)) reasons.push(`Branch not eligible`);
      const { percent, matchedKeywords } = matchResumeToJob(studentSkills, `${j.description} ${j.required_skills || ""}`);
      const gaps = skillGap(studentSkills, j.required_skills || "");
      return {
        title: j.title,
        company_name: j.company_name,
        required_skills: j.required_skills,
        location: j.location,
        ctc_lpa: j.ctc_lpa == null ? null : Number(j.ctc_lpa),
        isEligible: reasons.length === 0,
        ineligibilityReasons: reasons,
        matchPercentage: percent,
        skillGap: gaps,
        hasApplied: Boolean(j.has_applied),
        application_status: j.application_status || "",
      };
    });

    const result = await runClaudeAI({
      task: "chatbot",
      question,
      history,
      student,
      jobs,
      drives: driveRows.rows,
      stats: statRows.rows,
      applications: appRows.rows,
    });

    if (result.error) return res.status(500).json({ message: result.error });
    return res.json({ reply: result.reply });
  } catch (err) {
    console.error("[Chatbot] Error:", err.message);
    return res.status(500).json({ message: `Chatbot error: ${err.message}` });
  }
});

// Streaming chatbot endpoint. Emits Server-Sent Events so the UI can show
// reasoning tokens and answer tokens as they arrive from the LLM, instead of
// waiting for the entire response. Event payload shape:
//   data: {"reasoning": "..."}   — reasoning (from inside <think>…</think>)
//   data: {"delta": "..."}       — answer text chunk
//   data: {"error": "..."}       — failure
//   data: [DONE]                 — terminal sentinel
app.post("/chatbot/ask-stream", authRequired, async (req, res) => {
  const { question, history = [] } = req.body;
  if (!String(question || "").trim()) {
    return res.status(400).json({ message: "question is required" });
  }

  let child = null;
  let clientClosed = false;

  try {
    const [studentRows, jobRows, appRows, driveRows, statRows] = await Promise.all([
      db.query(`SELECT u.name, s.branch, s.cgpa, s.skills, s.projects
                FROM students s JOIN users u ON u.id = s.user_id
                WHERE s.user_id = $1`, [req.user.id]),
      db.query(`SELECT j.id, j.title, j.description, j.required_skills, j.location,
                       j.min_cgpa, j.ctc_lpa, j.eligible_branches, c.company_name,
                       a.status AS application_status, a.match_percentage, a.skill_gap,
                       (a.id IS NOT NULL) AS has_applied
                FROM jobs j
                JOIN companies c ON c.user_id = j.company_user_id
                LEFT JOIN applications a ON a.job_id = j.id AND a.student_user_id = $1
                WHERE j.status = 'approved'
                ORDER BY j.created_at DESC LIMIT 20`, [req.user.id]),
      db.query(`SELECT j.title, c.company_name, a.status
                FROM applications a
                JOIN jobs j ON j.id = a.job_id
                JOIN companies c ON c.user_id = j.company_user_id
                WHERE a.student_user_id = $1`, [req.user.id]),
      db.query(`SELECT title, drive_date FROM drives ORDER BY drive_date ASC LIMIT 10`),
      db.query(`SELECT year, placed, total_students FROM placement_stats ORDER BY year DESC LIMIT 5`),
    ]);

    const student = studentRows.rows[0] || {};
    const studentCgpa = parseFloat(student.cgpa || 0);
    const studentBranch = (student.branch || "").toLowerCase();
    const studentSkills = student.skills || "";

    const jobs = jobRows.rows.map((j) => {
      const reasons = [];
      if (studentCgpa < Number(j.min_cgpa || 0)) reasons.push(`CGPA below ${j.min_cgpa}`);
      const branches = (j.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
      if (branches.length && !branches.includes(studentBranch)) reasons.push(`Branch not eligible`);
      const { percent } = matchResumeToJob(studentSkills, `${j.description} ${j.required_skills || ""}`);
      const gaps = skillGap(studentSkills, j.required_skills || "");
      return {
        title: j.title,
        company_name: j.company_name,
        required_skills: j.required_skills,
        location: j.location,
        ctc_lpa: j.ctc_lpa == null ? null : Number(j.ctc_lpa),
        isEligible: reasons.length === 0,
        ineligibilityReasons: reasons,
        matchPercentage: percent,
        skillGap: gaps,
        hasApplied: Boolean(j.has_applied),
        application_status: j.application_status || "",
      };
    });

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const sendEvent = (obj) => {
      if (clientClosed || res.writableEnded) return;
      if (obj === "[DONE]") {
        res.write("data: [DONE]\n\n");
      } else {
        res.write(`data: ${JSON.stringify(obj)}\n\n`);
      }
    };

    const payload = {
      task: "chatbot_stream",
      question,
      history,
      student,
      jobs,
      drives: driveRows.rows,
      stats: statRows.rows,
      applications: appRows.rows,
    };

    const { spawn } = require("child_process");
    const scriptPath = path.join(__dirname, "..", "..", "claude_ai.py");
    child = spawn("python", [scriptPath], {
      cwd: path.join(__dirname, "..", ".."),
    });

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();

    let stdoutBuf = "";
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf-8");
      let nl;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        let parsed;
        try { parsed = JSON.parse(line); } catch (_) { continue; }
        if (parsed.chunk != null) {
          sendEvent({ delta: parsed.chunk });
        } else if (parsed.reasoning != null) {
          sendEvent({ reasoning: parsed.reasoning });
        } else if (parsed.error) {
          sendEvent({ error: parsed.error });
        } else if (parsed.done) {
          sendEvent("[DONE]");
          if (!res.writableEnded) res.end();
        }
      }
    });

    child.stderr.on("data", (data) => {
      const s = String(data).trim();
      if (s) console.log("[CLAUDE_AI stream]", s);
    });

    child.on("close", () => {
      if (!res.writableEnded) {
        sendEvent("[DONE]");
        res.end();
      }
    });

    child.on("error", (err) => {
      console.error("[Chatbot stream] spawn error:", err.message);
      if (!res.writableEnded) {
        sendEvent({ error: err.message });
        sendEvent("[DONE]");
        res.end();
      }
    });

    req.on("close", () => {
      clientClosed = true;
      try { if (child && !child.killed) child.kill(); } catch (_) {}
    });
  } catch (err) {
    console.error("[Chatbot stream] Error:", err.message);
    if (!res.headersSent) {
      return res.status(500).json({ message: `Chatbot error: ${err.message}` });
    }
    try {
      res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    } catch (_) {}
    if (child) { try { child.kill(); } catch (_) {} }
  }
});

app.get("/student/assessments", authRequired, requireRole("student"), async (_req, res) => {
  const { rows } = await db.query(`SELECT id, title, questions_json FROM assessments ORDER BY created_at DESC`);
  return res.json(rows);
});

// Placement dept: list all jobs with assessment template status
// Aggregates NLP/LLM performance signals across the system: match-score
// distribution, interview recommendation mix, per-dimension interview score
// averages, assessment accuracy, and placement-outcome calibration. All
// derived from existing tables — no new instrumentation required.
app.get("/placement/model-performance", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  try {
    const [matchDistRows, matchSummaryRow, recoRows, analysisRows, assessmentRow, calibrationRows, placementRows] = await Promise.all([
      // Match score distribution in 20-point buckets.
      db.query(
        `SELECT bucket, COUNT(*)::int AS count FROM (
           SELECT CASE
             WHEN match_percent < 20 THEN '0-19'
             WHEN match_percent < 40 THEN '20-39'
             WHEN match_percent < 60 THEN '40-59'
             WHEN match_percent < 80 THEN '60-79'
             ELSE '80-100' END AS bucket
           FROM semantic_job_matches
         ) t GROUP BY bucket ORDER BY bucket`
      ),
      db.query(
        `SELECT COUNT(*)::int AS total, COALESCE(AVG(match_percent), 0)::float AS avg_score
         FROM semantic_job_matches`
      ),
      db.query(
        `SELECT recommendation, COUNT(*)::int AS count
         FROM interview_session_analyses GROUP BY recommendation`
      ),
      db.query(
        `SELECT analysis_json FROM interview_session_analyses WHERE analysis_json IS NOT NULL`
      ),
      db.query(
        `SELECT
           COUNT(*) FILTER (WHERE score IS NOT NULL)::int AS total,
           COALESCE(AVG(score) FILTER (WHERE score IS NOT NULL), 0)::float AS avg_score,
           COUNT(*) FILTER (WHERE score >= 60)::int AS passed,
           COUNT(*) FILTER (WHERE score IS NOT NULL AND score < 60)::int AS failed
         FROM job_assessments
         WHERE submitted_at IS NOT NULL`
      ),
      // Calibration: does LLM match% correlate with real placement outcome?
      db.query(
        `SELECT
           CASE
             WHEN m.match_percent < 40 THEN 'low'
             WHEN m.match_percent < 70 THEN 'mid'
             ELSE 'high' END AS band,
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE a.status = 'selected')::int AS selected,
           COUNT(*) FILTER (WHERE a.status = 'rejected')::int AS rejected
         FROM applications a
         JOIN semantic_job_matches m
           ON m.student_user_id = a.student_user_id AND m.job_id = a.job_id
         GROUP BY band`
      ),
      db.query(`SELECT year, placed, total_students FROM placement_stats ORDER BY year DESC LIMIT 6`),
    ]);

    // Average the four dimension scores across all analyses.
    const dimSums = { technicalDepthScore: 0, communicationScore: 0, problemSolvingScore: 0, roleFitScore: 0 };
    const dimCounts = { technicalDepthScore: 0, communicationScore: 0, problemSolvingScore: 0, roleFitScore: 0 };
    for (const row of analysisRows.rows) {
      const a = row.analysis_json || {};
      for (const key of Object.keys(dimSums)) {
        const v = Number(a[key]);
        if (Number.isFinite(v) && v > 0) {
          dimSums[key] += v;
          dimCounts[key] += 1;
        }
      }
    }
    const avgDims = {};
    for (const key of Object.keys(dimSums)) {
      avgDims[key] = dimCounts[key] ? +(dimSums[key] / dimCounts[key]).toFixed(2) : 0;
    }

    return res.json({
      match: {
        total: matchSummaryRow.rows[0]?.total || 0,
        avgScore: +(matchSummaryRow.rows[0]?.avg_score || 0).toFixed(1),
        buckets: matchDistRows.rows,
      },
      interview: {
        total: analysisRows.rows.length,
        recommendations: recoRows.rows,
        avgDimensions: avgDims,
      },
      assessment: assessmentRow.rows[0] || { total: 0, avg_score: 0, passed: 0, failed: 0 },
      calibration: calibrationRows.rows,
      placementTrends: placementRows.rows,
    });
  } catch (err) {
    console.error("[model-performance] Error:", err.message);
    return res.status(500).json({ message: `Failed to load metrics: ${err.message}` });
  }
});

app.get("/placement/assessment-jobs", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { rows } = await db.query(
    `SELECT j.id, j.title, j.required_skills, c.company_name,
            t.id AS template_id, t.enabled, t.generated_at, t.enabled_at,
            t.questions_json,
            jsonb_array_length(COALESCE(t.questions_json, '[]'::jsonb)) AS question_count
     FROM jobs j
     JOIN companies c ON c.user_id = j.company_user_id
     LEFT JOIN job_assessment_templates t ON t.job_id = j.id
     ORDER BY j.created_at DESC`
  );
  res.json(rows);
});

// Placement dept: generate assessment once for a job (stored as shared template)
app.post("/placement/jobs/:id/assessment/generate", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const jobId = Number(req.params.id);

  const { rows: jobRows } = await db.query(
    `SELECT j.id, j.title, j.description, j.required_skills, c.company_name
     FROM jobs j JOIN companies c ON c.user_id = j.company_user_id
     WHERE j.id = $1`,
    [jobId]
  );
  const job = jobRows[0];
  if (!job) return res.status(404).json({ message: "Job not found" });

  try {
    const result = await runClaudeInterviewer({
      task: "generate_assessment",
      job,
      studentProfile: {},
    });

    const questions = Array.isArray(result.questions) ? result.questions : [];
    if (!questions.length) {
      return res.status(500).json({ message: "Claude could not generate questions. Please try again." });
    }

    const { rows: upserted } = await db.query(
      `INSERT INTO job_assessment_templates (job_id, questions_json, source, generated_at, enabled, enabled_at)
       VALUES ($1, $2::jsonb, $3, NOW(), true, NOW())
       ON CONFLICT (job_id) DO UPDATE
         SET questions_json = EXCLUDED.questions_json,
             source         = EXCLUDED.source,
             generated_at   = NOW(),
             enabled        = true,
             enabled_at     = NOW()
       RETURNING id, enabled, generated_at`,
      [jobId, JSON.stringify(questions), result.source || "claude"]
    );

    return res.json({ templateId: upserted[0].id, questions, enabled: true, questionCount: questions.length });
  } catch (err) {
    return res.status(500).json({ message: `Generation failed: ${err.message}` });
  }
});

// Placement dept: toggle assessment enabled/disabled for a job
app.put("/placement/jobs/:id/assessment/toggle", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const jobId = Number(req.params.id);
  const { enabled } = req.body;
  if (typeof enabled !== "boolean") return res.status(400).json({ message: "enabled (boolean) is required" });

  const { rows } = await db.query(
    `UPDATE job_assessment_templates
     SET enabled = $1, enabled_at = CASE WHEN $1 THEN NOW() ELSE enabled_at END
     WHERE job_id = $2
     RETURNING id, enabled`,
    [enabled, jobId]
  );
  if (!rows.length) return res.status(404).json({ message: "No assessment template found for this job" });
  res.json(rows[0]);
});

// Student: fetch pre-generated shared assessment for an applied job
app.post("/student/jobs/:id/assessment/generate", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.params.id);

  const { rows: appRows } = await db.query(
    `SELECT a.id FROM applications a WHERE a.job_id = $1 AND a.student_user_id = $2`,
    [jobId, req.user.id]
  );
  if (!appRows.length) {
    return res.status(403).json({ message: "Assessment is available only for students who applied to this job." });
  }

  const { rows: tmplRows } = await db.query(
    `SELECT id, questions_json, enabled FROM job_assessment_templates WHERE job_id = $1`,
    [jobId]
  );
  if (!tmplRows.length || !tmplRows[0].enabled) {
    return res.status(404).json({ message: "Assessment not yet available. Placement department has not enabled it." });
  }
  let questions = tmplRows[0].questions_json || [];
  questions = await enrichAssessmentQuestionsWithClaude(jobId, questions);
  await db.query(
    `UPDATE job_assessment_templates SET questions_json = $1::jsonb WHERE id = $2`,
    [JSON.stringify(questions), tmplRows[0].id]
  );

  const { rows: existing } = await db.query(
    `SELECT id, questions_json, answers_json, score, submitted_at
     FROM job_assessments
     WHERE job_id = $1 AND student_user_id = $2`,
    [jobId, req.user.id]
  );
  if (existing.length) {
    const attempt = existing[0];
    let attemptQuestions = attempt.questions_json || [];
    attemptQuestions = await enrichAssessmentQuestionsWithClaude(jobId, attemptQuestions);
    await db.query(
      `UPDATE job_assessments SET questions_json = $1::jsonb WHERE id = $2`,
      [JSON.stringify(attemptQuestions), attempt.id]
    );
    const attemptAnswers = attempt.answers_json || {};
    const isSubmitted = Boolean(attempt.submitted_at);
    let breakdown = [];

    if (isSubmitted) {
      breakdown = attemptQuestions.map((q) => {
        const givenRaw = attemptAnswers[q.id] || "";
        const given = String(givenRaw).trim().toLowerCase();
        const expected = String(q.answer || "").trim().toLowerCase();
        const maxPoints = q.type === "mcq" ? 1 : 0.5;
        let points = 0;
        let correct = false;

        if (q.type === "mcq" && expected && given === expected) {
          points = 1;
          correct = true;
        }
        if (q.type !== "mcq" && given.length > 10) {
          points = 0.5;
          correct = true;
        }

        return {
          id: q.id,
          question: q.question,
          studentAnswer: givenRaw,
          correctAnswer: q.type === "mcq" ? q.answer : null,
          correctAnswerExplanation: q.explanation || "",
          correct,
          points,
          maxPoints,
        };
      });
    }

    return res.json({
      assessmentId: attempt.id,
      questions: attemptQuestions,
      answers: attemptAnswers,
      score: attempt.score,
      submittedAt: attempt.submitted_at,
      isSubmitted,
      breakdown,
      source: "cached",
    });
  }

  const { rows: inserted } = await db.query(
    `INSERT INTO job_assessments (job_id, student_user_id, questions_json, source)
     VALUES ($1, $2, $3::jsonb, 'template')
     RETURNING id`,
    [jobId, req.user.id, JSON.stringify(questions)]
  );

  return res.json({ assessmentId: inserted[0].id, questions, source: "template" });
});

// Submit answers for a job-specific AI assessment
app.post("/student/jobs/:id/assessment/submit", authRequired, requireRole("student"), async (req, res) => {
  const jobId = Number(req.params.id);
  const { assessmentId, answers } = req.body;

  if (!assessmentId || !answers || typeof answers !== "object") {
    return res.status(400).json({ message: "assessmentId and answers are required." });
  }

  const { rows: asRows } = await db.query(
    `SELECT * FROM job_assessments WHERE id = $1 AND job_id = $2 AND student_user_id = $3`,
    [assessmentId, jobId, req.user.id]
  );
  if (!asRows.length) return res.status(404).json({ message: "Assessment not found." });
  if (asRows[0].submitted_at) {
    return res.status(409).json({ message: "Assessment already submitted. You can review it but cannot attempt again." });
  }

  let questions = asRows[0].questions_json || [];
  questions = await enrichAssessmentQuestionsWithClaude(jobId, questions);
  await db.query(
    `UPDATE job_assessments SET questions_json = $1::jsonb WHERE id = $2`,
    [JSON.stringify(questions), assessmentId]
  );
  let score = 0;
  const breakdown = [];

  for (const q of questions) {
    const given = String(answers[q.id] || "").trim().toLowerCase();
    const expected = String(q.answer || "").trim().toLowerCase();
    let correct = false;
    let points = 0;
    const maxPoints = q.type === "mcq" ? 1 : 0.5;
    if (q.type === "mcq" && expected && given === expected) {
      correct = true;
      points = 1;
      score += 1;
    }
    if (q.type !== "mcq" && given.length > 10) {
      // short-answer/coding: give partial credit for non-empty answers
      points = 0.5;
      score += 0.5;
      correct = true;
    }
    breakdown.push({
      id: q.id,
      question: q.question,
      studentAnswer: answers[q.id] || "",
      correctAnswer: q.type === "mcq" ? q.answer : null,
      correctAnswerExplanation: q.explanation || "",
      correct,
      points,
      maxPoints,
    });
  }

  const finalScore = Math.round(score);

  await db.query(
    `UPDATE job_assessments SET submitted_at = NOW(), score = $1, answers_json = $2::jsonb WHERE id = $3`,
    [finalScore, JSON.stringify(answers), assessmentId]
  );

  return res.json({ score: finalScore, total: questions.length, breakdown, isSubmitted: true });
});

app.post("/student/assessments/:id/attempt", authRequired, requireRole("student"), async (req, res) => {
  const assessmentId = Number(req.params.id);
  const answers = req.body.answers || {};

  const { rows } = await db.query(`SELECT * FROM assessments WHERE id = $1`, [assessmentId]);
  const assessment = rows[0];
  if (!assessment) return res.status(404).json({ message: "Assessment not found" });

  const questions = assessment.questions_json;
  let score = 0;

  for (const q of questions) {
    const ans = (answers[q.id] || "").toString().toLowerCase();
    const expected = (q.answer || "").toString().toLowerCase();
    if (!ans) continue;
    if (q.type === "mcq" && ans === expected) score += 1;
    if (q.type === "coding" && ans.includes(expected)) score += 1;
  }

  await db.query(
    `INSERT INTO assessment_attempts (assessment_id, student_user_id, answers_json, score, total)
     VALUES ($1, $2, $3::jsonb, $4, $5)`,
    [assessmentId, req.user.id, JSON.stringify(answers), score, questions.length]
  );

  res.json({ score, total: questions.length });
});

// Placement dept creates a job directly — auto-approved because the creator
// IS the approver. ctcLpa drives band classification.
app.post("/placement/jobs", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const {
    title, description, location, minCgpa, ctcLpa, eligibleBranches, requiredSkills, companyUserId,
    internshipStipend, degreeLevel, eligibleBatches, jdDoc, jdDocName,
  } = req.body;
  if (!title || !description || !companyUserId) {
    return res.status(400).json({ message: "title, description and companyUserId are required" });
  }

  const companyId = Number(companyUserId);
  const { rows: companyRows } = await db.query(`SELECT user_id FROM companies WHERE user_id = $1`, [companyId]);
  if (!companyRows.length) {
    return res.status(400).json({ message: "Invalid company selected" });
  }

  const { rows } = await db.query(
    `INSERT INTO jobs (company_user_id, title, description, location, min_cgpa, ctc_lpa, eligible_branches, required_skills,
                       internship_stipend, degree_level, eligible_batches, jd_doc, jd_doc_name,
                       status, approved_at, approved_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'approved', NOW(), $14)
     RETURNING *`,
    [
      companyId,
      title,
      description,
      location || "",
      minCgpa || 0,
      ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : 0,
      eligibleBranches || "",
      requiredSkills || "",
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel || "",
      eligibleBatches || "",
      jdDoc || null,
      jdDocName || null,
      req.user.id,
    ]
  );
  res.status(201).json(rows[0]);
});

app.get("/placement/jobs", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  // ?status=pending filters to pending approvals only, used by the Pending
  // Approvals panel. Without the filter, returns every job (any status).
  const statusFilter = String(req.query.status || "").trim().toLowerCase();
  const allowed = ["pending", "approved", "rejected"];
  const params = [];
  let where = "";
  if (allowed.includes(statusFilter)) {
    params.push(statusFilter);
    where = `WHERE j.status = $1`;
  }
  const { rows } = await db.query(
    `SELECT j.*, c.company_name
     FROM jobs j
     JOIN companies c ON c.user_id = j.company_user_id
     ${where}
     ORDER BY
       CASE j.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
       j.created_at DESC`,
    params
  );
  res.json(rows);
});

app.put("/placement/jobs/:id", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const jobId = Number(req.params.id);
  const {
    companyUserId,
    title,
    description,
    location,
    minCgpa,
    ctcLpa,
    eligibleBranches,
    requiredSkills,
    internshipStipend,
    degreeLevel,
    eligibleBatches,
    jdDoc,
    jdDocName,
  } = req.body;

  const nextCompanyId = companyUserId != null ? Number(companyUserId) : null;
  if (nextCompanyId != null) {
    const { rows: companyRows } = await db.query(`SELECT user_id FROM companies WHERE user_id = $1`, [nextCompanyId]);
    if (!companyRows.length) {
      return res.status(400).json({ message: "Invalid company selected" });
    }
  }

  const { rows } = await db.query(
    `UPDATE jobs
     SET company_user_id    = COALESCE($1, company_user_id),
         title              = COALESCE($2, title),
         description        = COALESCE($3, description),
         location           = COALESCE($4, location),
         min_cgpa           = COALESCE($5, min_cgpa),
         ctc_lpa            = COALESCE($6, ctc_lpa),
         eligible_branches  = COALESCE($7, eligible_branches),
         required_skills    = COALESCE($8, required_skills),
         internship_stipend = COALESCE($9, internship_stipend),
         degree_level       = COALESCE($10, degree_level),
         eligible_batches   = COALESCE($11, eligible_batches),
         jd_doc             = COALESCE($12, jd_doc),
         jd_doc_name        = COALESCE($13, jd_doc_name)
     WHERE id = $14
     RETURNING *`,
    [
      nextCompanyId,
      title ?? null,
      description ?? null,
      location ?? null,
      minCgpa != null && minCgpa !== "" ? Number(minCgpa) : null,
      ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : null,
      eligibleBranches ?? null,
      requiredSkills ?? null,
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel ?? null,
      eligibleBatches ?? null,
      jdDoc ?? null,
      jdDocName ?? null,
      jobId,
    ]
  );

  if (!rows.length) {
    return res.status(404).json({ message: "Job not found" });
  }

  const { rows: outRows } = await db.query(
    `SELECT j.*, c.company_name
     FROM jobs j
     JOIN companies c ON c.user_id = j.company_user_id
     WHERE j.id = $1`,
    [jobId]
  );
  res.json(outRows[0]);
});

// Placement dept approves or rejects a company-submitted job. Approving flips
// status to 'approved' and stamps approved_at / approved_by; rejecting stores
// the reason in approval_notes for the company to read.
app.put("/placement/jobs/:id/approval", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const jobId = Number(req.params.id);
  const { action, notes } = req.body || {};
  if (!["approve", "reject"].includes(action)) {
    return res.status(400).json({ message: "action must be 'approve' or 'reject'" });
  }
  const nextStatus = action === "approve" ? "approved" : "rejected";

  const { rows } = await db.query(
    `UPDATE jobs
     SET status         = $1,
         approval_notes = $2,
         approved_at    = CASE WHEN $1 = 'approved' THEN NOW() ELSE approved_at END,
         approved_by    = CASE WHEN $1 = 'approved' THEN $3::int ELSE approved_by END
     WHERE id = $4
     RETURNING id, title, status, approval_notes, approved_at, approved_by, company_user_id`,
    [nextStatus, String(notes || ""), req.user.id, jobId]
  );
  if (!rows.length) {
    return res.status(404).json({ message: "Job not found" });
  }

  // On approval, auto-notify eligible students. Best-effort: SMTP/config
  // problems are logged but do not fail the approval API.
  if (nextStatus === "approved") {
    try {
      const { rows: jobFull } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
      const job = jobFull[0];
      if (job) {
        const allowedBranches = (job.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
        const allowedBatches = (job.eligible_batches || "").split(",").map((b) => b.trim()).filter(Boolean);
        const degreeFilter = (job.degree_level || "").trim();
        const { rows: students } = await db.query(
          `SELECT u.email, u.name, s.branch, s.cgpa, s.degree_level, s.batch
           FROM users u JOIN students s ON s.user_id = u.id
           WHERE u.role = 'student'`
        );
        const emails = students
          .filter((s) => {
            if (Number(s.cgpa || 0) < Number(job.min_cgpa || 0)) return false;
            if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").trim().toLowerCase())) return false;
            if (degreeFilter && String(s.degree_level || "").trim() !== degreeFilter) return false;
            if (allowedBatches.length && !allowedBatches.includes(String(s.batch || "").trim())) return false;
            return true;
          })
          .map((s) => s.email)
          .filter(Boolean);

        if (emails.length) {
          const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
          await sendMail({
            to: emails.join(","),
            subject: `New campus drive: ${job.title}`,
            text:
              `Hello,\n\n` +
              `A new opportunity matching your profile has been posted: ${job.title}.\n\n` +
              `${job.description || ""}\n\n` +
              `Apply on the placement portal: ${loginUrl}\n\n` +
              `Regards,\nPlacement Cell`,
          });
        }
      }
    } catch (err) {
      console.error("job-approval broadcast failed:", err.message);
    }
  }

  res.json({ message: `Job ${nextStatus}.`, job: rows[0] });
});

app.get("/placement/jobs/:id/applications", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows } = await db.query(
    `SELECT a.id, a.status, a.match_percentage, a.skill_gap, u.name, u.email, s.branch, s.cgpa, s.skills, s.projects,
            ia.recommendation AS interview_recommendation,
            ia.summary AS interview_summary,
            ia.analysis_json AS interview_analysis_json,
            ia.completed_at AS interview_completed_at
     FROM applications a
     JOIN users u ON a.student_user_id = u.id
     JOIN students s ON s.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT recommendation, summary, analysis_json, completed_at
       FROM interview_session_analyses
       WHERE application_id = a.id
       ORDER BY completed_at DESC
       LIMIT 1
     ) ia ON true
     WHERE a.job_id = $1
     ORDER BY a.created_at DESC`,
    [jobId]
  );

  res.json(rows);
});

// --- Placement dept: student profile verifications ---

app.get("/placement/verifications", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, s.branch, s.cgpa, s.verification_status, s.verification_notes
     FROM users u JOIN students s ON u.id = s.user_id
     ORDER BY
       CASE s.verification_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
       u.name ASC`
  );
  res.json(rows);
});

app.put("/placement/verifications/:studentId", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const studentId = Number(req.params.studentId);
  const { action, notes } = req.body;
  if (!["approve", "reject"].includes(action)) {
    return res.status(400).json({ message: "action must be 'approve' or 'reject'" });
  }
  const newStatus = action === "approve" ? "approved" : "rejected";
  const { rowCount } = await db.query(
    `UPDATE students SET verification_status = $1, verification_notes = $2 WHERE user_id = $3`,
    [newStatus, notes || "", studentId]
  );
  if (!rowCount) return res.status(404).json({ message: "Student not found" });

  // Best-effort verification result email.
  try {
    const { rows: ur } = await db.query(`SELECT name, email FROM users WHERE id = $1`, [studentId]);
    if (ur.length && ur[0].email) {
      const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
      const body = newStatus === "approved"
        ? `Hello ${ur[0].name},\n\nYour profile has been verified and approved. You can now apply to campus drives.\n\n${loginUrl}\n\nRegards,\nPlacement Cell`
        : `Hello ${ur[0].name},\n\nYour profile verification was rejected.\nReason: ${notes || "(not provided)"}\n\nPlease review and resubmit: ${loginUrl}\n\nRegards,\nPlacement Cell`;
      await sendMail({
        to: ur[0].email,
        subject: `Profile verification ${newStatus}`,
        text: body,
      });
    }
  } catch (err) {
    console.error("verification mail failed:", err.message);
  }

  res.json({ message: `Student profile ${newStatus}.` });
});

app.get("/company/results", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT *
     FROM results
     WHERE published_by = $1
     ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

app.get("/company/profile", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, c.company_name, c.description
     FROM users u
     JOIN companies c ON c.user_id = u.id
     WHERE u.id = $1`,
    [req.user.id]
  );
  if (!rows.length) return res.status(404).json({ message: "Company profile not found" });
  res.json(rows[0]);
});

app.put("/company/profile", authRequired, requireRole("company"), async (req, res) => {
  const { name, companyName, description } = req.body;
  if (!name || !companyName) {
    return res.status(400).json({ message: "name and companyName are required" });
  }

  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`UPDATE users SET name = $1 WHERE id = $2`, [name, req.user.id]);
    await client.query(
      `UPDATE companies
       SET company_name = $1,
           description = $2
       WHERE user_id = $3`,
      [companyName, description || "", req.user.id]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, c.company_name, c.description
     FROM users u
     JOIN companies c ON c.user_id = u.id
     WHERE u.id = $1`,
    [req.user.id]
  );
  res.json(rows[0]);
});

app.get("/company/jobs", authRequired, requireRole("company"), async (req, res) => {
  const { rows } = await db.query(
    `SELECT id, title, description, location, min_cgpa, ctc_lpa, eligible_branches, required_skills,
            internship_stipend, degree_level, eligible_batches, jd_doc, jd_doc_name,
            status, approval_notes, approved_at, created_at
     FROM jobs
     WHERE company_user_id = $1
     ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json(rows);
});

// Company submits a recruitment request. Lands as status='pending' — invisible
// to students until the placement dept approves via PUT /placement/jobs/:id/approval.
app.post("/company/jobs", authRequired, requireRole("company"), async (req, res) => {
  const {
    title, description, location, minCgpa, ctcLpa, eligibleBranches, requiredSkills,
    internshipStipend, degreeLevel, eligibleBatches, jdDoc, jdDocName,
  } = req.body || {};
  if (!title || !description) {
    return res.status(400).json({ message: "title and description are required" });
  }
  const { rows } = await db.query(
    `INSERT INTO jobs (company_user_id, title, description, location, min_cgpa, ctc_lpa, eligible_branches, required_skills,
                       internship_stipend, degree_level, eligible_batches, jd_doc, jd_doc_name, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'pending')
     RETURNING *`,
    [
      req.user.id,
      title,
      description,
      location || "",
      minCgpa != null && minCgpa !== "" ? Number(minCgpa) : 0,
      ctcLpa != null && ctcLpa !== "" ? Number(ctcLpa) : 0,
      eligibleBranches || "",
      requiredSkills || "",
      internshipStipend != null && internshipStipend !== "" ? Number(internshipStipend) : null,
      degreeLevel || "",
      eligibleBatches || "",
      jdDoc || null,
      jdDocName || null,
    ]
  );
  res.status(201).json({
    message: "Recruitment request submitted. Awaiting placement department approval.",
    job: rows[0],
  });
});

// Company can re-submit only previously rejected recruitment requests.
// This moves the job back to pending and clears old approval notes.
app.put("/company/jobs/:id/resubmit", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) {
    return res.status(400).json({ message: "Invalid job id" });
  }

  const { rows: ownedJob } = await db.query(
    `SELECT id, status FROM jobs WHERE id = $1 AND company_user_id = $2`,
    [jobId, req.user.id]
  );
  if (!ownedJob.length) {
    return res.status(404).json({ message: "Job not found for this company" });
  }
  if (String(ownedJob[0].status || "").toLowerCase() !== "rejected") {
    return res.status(400).json({ message: "Only rejected jobs can be resubmitted" });
  }

  const { rows } = await db.query(
    `UPDATE jobs
     SET status = 'pending',
         approval_notes = '',
         approved_at = NULL,
         approved_by = NULL
     WHERE id = $1
     RETURNING id, title, status, approval_notes, approved_at, created_at`,
    [jobId]
  );

  res.json({
    message: "Job request re-submitted for approval.",
    job: rows[0],
  });
});

app.get("/company/jobs/:id/applications", authRequired, requireRole("company"), async (req, res) => {
  const jobId = Number(req.params.id);
  const { rows: ownedJob } = await db.query(
    `SELECT id FROM jobs WHERE id = $1 AND company_user_id = $2`,
    [jobId, req.user.id]
  );
  if (!ownedJob.length) {
    return res.status(404).json({ message: "Job not found for this company" });
  }

  const { rows } = await db.query(
    `SELECT a.id, a.status, a.match_percentage, a.skill_gap, a.created_at,
            u.name, u.email, s.branch, s.cgpa, s.skills, s.projects,
            ia.recommendation AS interview_recommendation,
            ia.summary AS interview_summary,
            ia.analysis_json AS interview_analysis_json,
            ia.completed_at AS interview_completed_at
     FROM applications a
     JOIN users u ON u.id = a.student_user_id
     JOIN students s ON s.user_id = u.id
     LEFT JOIN LATERAL (
       SELECT recommendation, summary, analysis_json, completed_at
       FROM interview_session_analyses
       WHERE application_id = a.id
       ORDER BY completed_at DESC
       LIMIT 1
     ) ia ON true
     WHERE a.job_id = $1
     ORDER BY a.created_at DESC`,
    [jobId]
  );
  res.json(rows);
});

app.put("/company/applications/:id/status", authRequired, requireRole("company"), async (req, res) => {
  const applicationId = Number(req.params.id);
  const { status } = req.body;

  if (!status || !String(status).trim()) {
    return res.status(400).json({ message: "status is required" });
  }

  const normalized = String(status).trim().toLowerCase();
  const allowedStatuses = ["applied", "shortlisted", "interview", "selected", "rejected", "hold"];
  if (!allowedStatuses.includes(normalized)) {
    return res.status(400).json({ message: "Invalid status" });
  }

  // Look up the application first so we can enforce the per-band offer cap
  // before writing the status change. The cap only matters when transitioning
  // INTO 'selected' — other statuses are unrestricted.
  const { rows: appRows } = await db.query(
    `SELECT a.id, a.job_id, a.student_user_id, a.status AS prev_status, j.company_user_id
     FROM applications a
     JOIN jobs j ON j.id = a.job_id
     WHERE a.id = $1 AND j.company_user_id = $2`,
    [applicationId, req.user.id]
  );
  if (!appRows.length) {
    return res.status(404).json({ message: "Application not found for this company" });
  }
  const prev = appRows[0];

  if (normalized === "selected" && prev.prev_status !== "selected") {
    const bandCheck = await checkBandOfferAvailability(prev.student_user_id, prev.job_id, {
      excludeApplicationId: applicationId,
    });
    if (!bandCheck.ok) {
      // 200 + blocked:true — see comment on the apply route for rationale.
      return res.json({
        blocked: true,
        reason: bandCheck.reason,
        band: bandCheck.band?.band_name || null,
      });
    }
  }

  const { rows } = await db.query(
    `UPDATE applications
     SET status = $1
     WHERE id = $2
     RETURNING id, job_id, student_user_id, status, match_percentage, skill_gap, created_at`,
    [normalized, applicationId]
  );

  // Best-effort student notification on any status transition. Failures are
  // logged but do not block the API response — the DB write is the source of
  // truth, mail is just a nicety.
  if (prev.prev_status !== normalized) {
    try {
      const { rows: ctx } = await db.query(
        `SELECT u.name AS student_name, u.email AS student_email,
                j.title AS job_title, cu.name AS company_name
         FROM applications a
         JOIN users u ON u.id = a.student_user_id
         JOIN jobs j ON j.id = a.job_id
         JOIN users cu ON cu.id = j.company_user_id
         WHERE a.id = $1`,
        [applicationId]
      );
      if (ctx.length && ctx[0].student_email) {
        const c = ctx[0];
        const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
        const labels = {
          applied: "received",
          shortlisted: "shortlisted",
          interview: "moved to the interview round",
          selected: "selected",
          rejected: "not shortlisted",
          hold: "placed on hold",
        };
        const verb = labels[normalized] || `updated to ${normalized}`;
        await sendMail({
          to: c.student_email,
          subject: `Application update: ${c.job_title} (${c.company_name})`,
          text:
            `Hello ${c.student_name},\n\n` +
            `Your application for "${c.job_title}" at ${c.company_name} has been ${verb}.\n\n` +
            `Log in to the placement portal for details: ${loginUrl}\n\n` +
            `Regards,\nPlacement Cell`,
        });
      }
    } catch (err) {
      console.error("status-change mail failed:", err.message);
    }
  }

  res.json(rows[0]);
});

app.post("/company/results", authRequired, requireRole("company"), async (req, res) => {
  const { title, type, content } = req.body;
  const safeType = type === "shortlist" ? "shortlist" : "result";
  if (!title || !content) {
    return res.status(400).json({ message: "title and content are required" });
  }

  const { rows } = await db.query(
    `INSERT INTO results (title, type, content, published_by)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [title, safeType, content, req.user.id]
  );
  res.status(201).json(rows[0]);
});

app.get("/company/feedback", authRequired, requireRole("company"), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM feedback ORDER BY created_at DESC LIMIT 50`
  );
  res.json(rows);
});

app.post("/company/feedback", authRequired, requireRole("company"), async (req, res) => {
  const applicationId = Number(req.body.applicationId);
  const content = String(req.body.content || "").trim();
  if (!applicationId || !content) {
    return res.status(400).json({ message: "applicationId and content are required" });
  }

  const { rows: appRows } = await db.query(
    `SELECT a.id, u.name AS student_name, j.title AS job_title
     FROM applications a
     JOIN users u ON u.id = a.student_user_id
     JOIN jobs j ON j.id = a.job_id
     WHERE a.id = $1 AND j.company_user_id = $2`,
    [applicationId, req.user.id]
  );

  const appRow = appRows[0];
  if (!appRow) {
    return res.status(404).json({ message: "Application not found for this company" });
  }

  const feedbackContent = `[${appRow.job_title}] ${content}`;
  const { rows } = await db.query(
    `INSERT INTO feedback (student_name, content)
     VALUES ($1, $2)
     RETURNING *`,
    [appRow.student_name, feedbackContent]
  );
  res.status(201).json(rows[0]);
});

app.get("/admin/students", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, s.branch, s.cgpa, s.skills, s.verification_status, s.verification_notes
     FROM users u JOIN students s ON u.id = s.user_id
     ORDER BY u.id ASC`
  );
  res.json(rows);
});

app.post("/admin/students", authRequired, requireRole("admin"), async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: "name, email and password are required" });
  }

  const hash = await bcrypt.hash(password, 10);
  const { rows: userRows } = await db.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'student')
     RETURNING id, name, email, role`,
    [name, email, hash]
  );

  const user = userRows[0];
  await db.query(
    `INSERT INTO students (user_id, branch, cgpa, skills, projects)
     VALUES ($1, '', 0, '', '')
     ON CONFLICT (user_id) DO NOTHING`,
    [user.id]
  );

  res.status(201).json(user);
});

// Bulk-create students. Accepts an array of row objects already parsed on the
// client (we let the browser handle XLSX/CSV with SheetJS to avoid adding a
// server-side parser dep). Required per row: name, email, password. Optional:
// branch, cgpa, skills, projects, degree_level, batch.
// Returns a per-row report: { created, failed, errors: [{row, email, message}] }.
app.post("/admin/students/bulk", authRequired, requireRole("admin"), async (req, res) => {
  const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : null;
  if (!rows || !rows.length) {
    return res.status(400).json({ message: "rows array is required" });
  }
  if (rows.length > 1000) {
    return res.status(400).json({ message: "max 1000 rows per upload" });
  }

  const errors = [];
  let created = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] || {};
    const name = String(r.name || "").trim();
    const email = String(r.email || "").trim().toLowerCase();
    const password = String(r.password || "").trim();
    if (!name || !email || !password) {
      errors.push({ row: i + 2, email, message: "name, email and password are required" });
      continue;
    }
    try {
      const hash = await bcrypt.hash(password, 10);
      const { rows: userRows } = await db.query(
        `INSERT INTO users (name, email, password_hash, role, must_change_password)
         VALUES ($1, $2, $3, 'student', true)
         RETURNING id`,
        [name, email, hash]
      );
      const userId = userRows[0].id;
      // Best-effort welcome email with the temporary credentials. Failures
      // are logged into the per-row errors array but do NOT abort the insert.
      const loginUrl = process.env.APP_LOGIN_URL || "http://localhost:5173";
      const mail = await sendMail({
        to: email,
        subject: "Your Placement Portal account",
        text:
          `Hello ${name},\n\n` +
          `An account has been created for you on the Placement Portal.\n\n` +
          `Login URL: ${loginUrl}\n` +
          `Email: ${email}\n` +
          `Temporary password: ${password}\n\n` +
          `For your security, you will be asked to set a new password the first time you log in.\n\n` +
          `Regards,\n${process.env.SMTP_FROM_NAME || "Placement Cell"}`,
      });
      if (!mail.ok) {
        errors.push({ row: i + 2, email, message: `created, but email failed: ${mail.message}` });
      }
      const cgpaNum = r.cgpa === "" || r.cgpa == null ? 0 : Number(r.cgpa);
      await db.query(
        `INSERT INTO students (user_id, branch, cgpa, skills, projects, degree_level, batch)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id) DO UPDATE SET
           branch = EXCLUDED.branch, cgpa = EXCLUDED.cgpa, skills = EXCLUDED.skills,
           projects = EXCLUDED.projects, degree_level = EXCLUDED.degree_level, batch = EXCLUDED.batch`,
        [
          userId,
          String(r.branch || "").trim(),
          Number.isFinite(cgpaNum) ? cgpaNum : 0,
          String(r.skills || "").trim(),
          String(r.projects || "").trim(),
          String(r.degree_level || "").trim(),
          String(r.batch || "").trim(),
        ]
      );
      created++;
    } catch (err) {
      const msg = String(err.message || "insert failed");
      errors.push({
        row: i + 2,
        email,
        message: /duplicate key/i.test(msg) ? "email already exists" : msg,
      });
    }
  }

  res.json({ created, failed: errors.length, total: rows.length, errors });
});

app.get("/admin/companies", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, c.company_name, c.description
     FROM users u JOIN companies c ON u.id = c.user_id
     ORDER BY u.id ASC`
  );
  res.json(rows);
});

app.get("/admin/dashboard", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const [totalsQ, jobsTrendQ, applicationsTrendQ] = await Promise.all([
    db.query(
      `SELECT
        (SELECT COUNT(*)::int FROM users WHERE role = 'student') AS students,
        (SELECT COUNT(*)::int FROM users WHERE role = 'company') AS companies,
        (SELECT COUNT(*)::int FROM jobs) AS jobs,
        (SELECT COUNT(*)::int FROM applications) AS applications,
        (SELECT COUNT(DISTINCT student_user_id)::int FROM applications) AS unique_applicants`
    ),
    db.query(
      `WITH months AS (
         SELECT generate_series(
           date_trunc('month', NOW()) - INTERVAL '5 months',
           date_trunc('month', NOW()),
           INTERVAL '1 month'
         ) AS month_start
       )
       SELECT
         TO_CHAR(m.month_start, 'Mon') AS label,
         COALESCE(COUNT(j.id), 0)::int AS count
       FROM months m
       LEFT JOIN jobs j
         ON date_trunc('month', j.created_at) = m.month_start
       GROUP BY m.month_start
       ORDER BY m.month_start`
    ),
    db.query(
      `WITH months AS (
         SELECT generate_series(
           date_trunc('month', NOW()) - INTERVAL '5 months',
           date_trunc('month', NOW()),
           INTERVAL '1 month'
         ) AS month_start
       )
       SELECT
         TO_CHAR(m.month_start, 'Mon') AS label,
         COALESCE(COUNT(a.id), 0)::int AS count
       FROM months m
       LEFT JOIN applications a
         ON date_trunc('month', a.created_at) = m.month_start
       GROUP BY m.month_start
       ORDER BY m.month_start`
    ),
  ]);

  const totals = totalsQ.rows[0] || {
    students: 0,
    companies: 0,
    jobs: 0,
    applications: 0,
    unique_applicants: 0,
  };

  res.json({
    totals,
    jobsTrend: jobsTrendQ.rows,
    applicationsTrend: applicationsTrendQ.rows,
  });
});

app.get("/admin/placement-dept", authRequired, requireRole("admin"), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, name, email, role
     FROM users
     WHERE role = 'placement_dept'
     ORDER BY id ASC`
  );
  res.json(rows);
});

app.get("/admin/users", authRequired, requireRole("admin"), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, c.company_name
     FROM users u
     LEFT JOIN companies c ON c.user_id = u.id
     ORDER BY u.id ASC`
  );
  res.json(rows);
});

app.post("/admin/users", authRequired, requireRole("admin"), async (req, res) => {
  const { name, email, password, role, companyName, companyDescription } = req.body;

  if (!name || !email || !password || !role) {
    return res.status(400).json({ message: "name, email, password and role are required" });
  }
  if (!VALID_ROLES.includes(role)) {
    return res.status(400).json({ message: "Invalid role" });
  }
  if (role === "company" && !companyName) {
    return res.status(400).json({ message: "companyName is required for company role" });
  }

  const hash = await bcrypt.hash(password, 10);
  const client = await db.pool.connect();

  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, role`,
      [name, email, hash, role]
    );
    const user = rows[0];

    await ensureRoleProfile(client, user, { companyName, companyDescription });

    await client.query("COMMIT");
    const { rows: outRows } = await db.query(
      `SELECT u.id, u.name, u.email, u.role, c.company_name
       FROM users u
       LEFT JOIN companies c ON c.user_id = u.id
       WHERE u.id = $1`,
      [user.id]
    );
    return res.status(201).json(outRows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

app.put("/admin/users/:id", authRequired, requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const { name, email, password, companyName, companyDescription } = req.body;

  const { rows: existingRows } = await db.query(`SELECT id, role FROM users WHERE id = $1`, [id]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ message: "User not found" });

  const hash = password ? await bcrypt.hash(password, 10) : null;
  const client = await db.pool.connect();

  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `UPDATE users
       SET name = COALESCE($1, name),
           email = COALESCE($2, email),
           password_hash = COALESCE($3, password_hash)
       WHERE id = $4
       RETURNING id, name, email, role`,
      [name ?? null, email ?? null, hash, id]
    );

    if (rows[0].role === "company") {
      await ensureRoleProfile(client, rows[0], { companyName, companyDescription });
    }

    await client.query("COMMIT");

    const { rows: outRows } = await db.query(
      `SELECT u.id, u.name, u.email, u.role, c.company_name
       FROM users u
       LEFT JOIN companies c ON c.user_id = u.id
       WHERE u.id = $1`,
      [id]
    );
    return res.json(outRows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

app.delete("/admin/users/:id", authRequired, requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    return res.status(400).json({ message: "You cannot delete your own account" });
  }

  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1`, [id]);
  if (!rowCount) return res.status(404).json({ message: "User not found" });
  res.json({ message: "User removed" });
});

app.post("/admin/placement-dept", authRequired, requireRole("admin"), async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: "name, email and password are required" });
  }

  const hash = await bcrypt.hash(password, 10);
  const { rows } = await db.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'placement_dept')
     RETURNING id, name, email, role`,
    [name, email, hash]
  );
  res.status(201).json(rows[0]);
});

app.delete("/admin/placement-dept/:id", authRequired, requireRole("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(
    `DELETE FROM users WHERE id = $1 AND role = 'placement_dept'`,
    [id]
  );
  if (!rowCount) return res.status(404).json({ message: "Placement department user not found" });
  res.json({ message: "Placement department user removed" });
});

app.delete("/admin/students/:id", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1 AND role = 'student'`, [id]);
  if (!rowCount) return res.status(404).json({ message: "Student not found" });
  res.json({ message: "Student removed" });
});

app.post("/admin/companies", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { name, email, password, companyName, description } = req.body;
  if (!name || !email || !password || !companyName) {
    return res.status(400).json({ message: "name, email, password and companyName are required" });
  }
  const hash = await bcrypt.hash(password, 10);
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'company') RETURNING id, name, email, role`,
      [name, email, hash]
    );
    const user = rows[0];
    await client.query(
      `INSERT INTO companies (user_id, company_name, description) VALUES ($1, $2, $3)`,
      [user.id, companyName, description || ""]
    );
    await client.query("COMMIT");
    res.status(201).json(user);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});

app.delete("/admin/companies/:id", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(`DELETE FROM users WHERE id = $1 AND role = 'company'`, [id]);
  if (!rowCount) return res.status(404).json({ message: "Company not found" });
  res.json({ message: "Company removed" });
});

app.get("/admin/bands", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, band_name, min_ctc, max_ctc, offers_allowed
     FROM placement_bands
     ORDER BY min_ctc ASC`
  );
  res.json(rows);
});

app.post("/admin/bands", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { bandName, minCtc, maxCtc, offersAllowed } = req.body || {};
  if (!bandName || !String(bandName).trim()) {
    return res.status(400).json({ message: "bandName is required" });
  }
  const minVal = Number(minCtc);
  if (!Number.isFinite(minVal) || minVal < 0) {
    return res.status(400).json({ message: "minCtc must be a non-negative number" });
  }
  const maxVal = maxCtc === "" || maxCtc == null ? null : Number(maxCtc);
  if (maxVal != null && (!Number.isFinite(maxVal) || maxVal <= minVal)) {
    return res.status(400).json({ message: "maxCtc must be greater than minCtc (or empty for no upper bound)" });
  }
  const cap = offersAllowed == null || offersAllowed === "" ? 1 : Math.max(0, Number(offersAllowed) || 0);

  const { rows } = await db.query(
    `INSERT INTO placement_bands (band_name, min_ctc, max_ctc, offers_allowed)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (band_name)
     DO UPDATE SET min_ctc = EXCLUDED.min_ctc,
                   max_ctc = EXCLUDED.max_ctc,
                   offers_allowed = EXCLUDED.offers_allowed
     RETURNING id, band_name, min_ctc, max_ctc, offers_allowed`,
    [String(bandName).trim(), minVal, maxVal, cap]
  );
  res.json(rows[0]);
});

app.delete("/admin/bands/:id", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const id = Number(req.params.id);
  const { rowCount } = await db.query(`DELETE FROM placement_bands WHERE id = $1`, [id]);
  if (!rowCount) return res.status(404).json({ message: "Band not found" });
  res.json({ message: "Band removed" });
});

app.post("/admin/assessments", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { title, questions } = req.body;
  const { rows } = await db.query(
    `INSERT INTO assessments (title, created_by, questions_json)
     VALUES ($1, $2, $3::jsonb)
     RETURNING id, title, questions_json`,
    [title, req.user.id, JSON.stringify(questions || [])]
  );
  res.status(201).json(rows[0]);
});

app.post("/admin/drives", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { title, driveDate, details } = req.body;
  const { rows } = await db.query(
    `INSERT INTO drives (title, drive_date, details)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [title, driveDate, details || ""]
  );
  res.status(201).json(rows[0]);
});

app.post("/admin/stats", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { year, placed, totalStudents, topCompanies } = req.body;
  const { rows } = await db.query(
    `INSERT INTO placement_stats (year, placed, total_students, top_companies)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [year, placed, totalStudents, topCompanies || ""]
  );
  res.status(201).json(rows[0]);
});

app.get("/resume-template", authRequired, async (_req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM resume_template_fields WHERE active = true ORDER BY field_order ASC`
  );
  res.json(rows);
});

app.get("/admin/resume-template", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const { rows } = await db.query(`SELECT * FROM resume_template_fields ORDER BY field_order ASC`);
  res.json(rows);
});

app.post("/admin/resume-template", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const { fieldLabel, fieldType = "text", section = "General", required = false } = req.body;
  if (!fieldLabel) return res.status(400).json({ message: "fieldLabel is required" });
  const fieldKey = fieldLabel.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const { rows: maxRows } = await db.query(`SELECT MAX(field_order) AS m FROM resume_template_fields`);
  const order = (maxRows[0].m || 0) + 1;
  const { rows } = await db.query(
    `INSERT INTO resume_template_fields (field_key, field_label, field_type, section, field_order, required) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [fieldKey, fieldLabel, fieldType, section, order, required]
  );
  res.status(201).json(rows[0]);
});

app.put("/admin/resume-template/:id", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const id = Number(req.params.id);
  const { fieldLabel, fieldType, section, required, active, fieldOrder } = req.body;
  const { rows } = await db.query(
    `UPDATE resume_template_fields
     SET field_label = COALESCE($1, field_label),
         field_type  = COALESCE($2, field_type),
         section     = COALESCE($3, section),
         required    = COALESCE($4, required),
         active      = COALESCE($5, active),
         field_order = COALESCE($6, field_order)
     WHERE id = $7 RETURNING *`,
    [fieldLabel ?? null, fieldType ?? null, section ?? null, required ?? null, active ?? null, fieldOrder ?? null, id]
  );
  res.json(rows[0]);
});

app.delete("/admin/resume-template/:id", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const id = Number(req.params.id);
  await db.query(`DELETE FROM resume_template_fields WHERE id = $1`, [id]);
  res.json({ message: "Field removed" });
});

app.get("/admin/students/:id/resume", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const id = Number(req.params.id);
  const { rows: uRows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.profile_json,
            s.degree_level, s.batch, s.passport_photo
     FROM users u JOIN students s ON u.id = s.user_id WHERE u.id = $1`,
    [id]
  );
  if (!uRows.length) return res.status(404).json({ message: "Student not found" });
  const r = uRows[0];
  const profileData = { name: r.name, email: r.email, branch: r.branch, cgpa: r.cgpa,
    skills: r.skills, projects: r.projects,
    degree_level: r.degree_level, batch: r.batch, passport_photo: r.passport_photo,
    ...(r.profile_json || {}) };
  const { rows: fields } = await db.query(
    `SELECT * FROM resume_template_fields WHERE active = true ORDER BY field_order ASC`
  );
  res.json({ profileData, fields });
});

// ── Public feedback (alumni / seniors) ──
// No authentication required: this is the form anyone can fill from the
// public link the placement office shares with seniors. Captures separate
// ratings and free-text feedback for both the placement process and the
// portal application itself, so admins can see UX issues vs. process issues.
app.post("/public/feedback", async (req, res) => {
  const b = req.body || {};
  const authorName = String(b.authorName || "").trim();
  if (!authorName) return res.status(400).json({ message: "Your name is required." });
  const placementFb = String(b.placementFeedback || "").trim();
  const appFb = String(b.appFeedback || "").trim();
  if (!placementFb && !appFb) {
    return res.status(400).json({ message: "Please share feedback on at least one section." });
  }
  const clampRating = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(1, Math.min(5, Math.round(n)));
  };
  const { rows } = await db.query(
    `INSERT INTO public_feedback
       (author_name, email, batch, company, placement_rating, app_rating, placement_feedback, app_feedback)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, created_at`,
    [
      authorName,
      String(b.email || "").trim() || null,
      String(b.batch || "").trim() || null,
      String(b.company || "").trim() || null,
      clampRating(b.placementRating),
      clampRating(b.appRating),
      placementFb,
      appFb,
    ]
  );
  res.status(201).json({ message: "Thanks for your feedback!", id: rows[0].id });
});

// Placement-side read-only listing of every public feedback submission.
app.get("/placement/public-feedback", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, author_name, email, batch, company, placement_rating, app_rating,
            placement_feedback, app_feedback, created_at
     FROM public_feedback
     ORDER BY created_at DESC`
  );
  res.json(rows);
});

// ── Senior feedback ──
// Anyone authenticated can read; only students may post. Author identity comes
// from the JWT — we ignore any author fields the client sends.
app.get("/senior-feedback", authRequired, async (_req, res) => {
  const { rows } = await db.query(
    `SELECT id, author_name, batch, company, content, created_at
     FROM senior_feedback
     ORDER BY created_at DESC`
  );
  res.json(rows);
});

app.post("/senior-feedback", authRequired, requireRole("student"), async (req, res) => {
  const { content, batch, company } = req.body || {};
  if (!content || !String(content).trim()) {
    return res.status(400).json({ message: "content is required" });
  }
  const { rows: u } = await db.query(`SELECT name FROM users WHERE id = $1`, [req.user.id]);
  const authorName = (u[0] && u[0].name) || "Student";
  const { rows } = await db.query(
    `INSERT INTO senior_feedback (author_user_id, author_name, batch, company, content)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, author_name, batch, company, content, created_at`,
    [req.user.id, authorName, batch || "", company || "", String(content).trim()]
  );
  res.status(201).json(rows[0]);
});

// Eligible-students lookup for a specific job, used by the placement portal to
// build a mass-mail bcc list. Mirrors the eligibility rules in GET /jobs:
// CGPA gate, branch gate, plus the new degree-level and batch gates.
app.get("/placement/jobs/:id/eligible-students", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "invalid job id" });
  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  if (!jobRows.length) return res.status(404).json({ message: "Job not found" });
  const job = jobRows[0];

  const allowedBranches = (job.eligible_branches || "")
    .split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
  const allowedBatches = (job.eligible_batches || "")
    .split(",").map((b) => b.trim()).filter(Boolean);
  const degreeFilter = (job.degree_level || "").trim();

  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, s.branch, s.cgpa, s.degree_level, s.batch
     FROM users u JOIN students s ON s.user_id = u.id
     WHERE u.role = 'student'`
  );
  const eligible = rows.filter((s) => {
    if (Number(s.cgpa || 0) < Number(job.min_cgpa || 0)) return false;
    if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").trim().toLowerCase())) return false;
    if (degreeFilter && String(s.degree_level || "").trim() !== degreeFilter) return false;
    if (allowedBatches.length && !allowedBatches.includes(String(s.batch || "").trim())) return false;
    return true;
  });
  res.json({
    job: { id: job.id, title: job.title },
    students: eligible.map((s) => ({ id: s.id, name: s.name, email: s.email })),
  });
});

// Send a campus-drive email to all eligible students for a job, using the
// Gmail SMTP credentials in .env (SMTP_USER + SMTP_PASS). Recipients go in
// BCC so addresses aren't disclosed. Body/subject are overridable; sensible
// defaults are used otherwise.
app.post("/placement/jobs/:id/mail-eligible", authRequired, requireRole(...PLACEMENT_ROLES), async (req, res) => {
  if (!nodemailer) {
    return res.status(500).json({ message: "nodemailer not installed. Run `npm install` in backend/." });
  }
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) {
    return res.status(500).json({ message: "SMTP not configured. Set SMTP_USER and SMTP_PASS (Gmail App Password) in backend/.env." });
  }

  const jobId = Number(req.params.id);
  if (!Number.isFinite(jobId)) return res.status(400).json({ message: "invalid job id" });
  const { rows: jobRows } = await db.query(`SELECT * FROM jobs WHERE id = $1`, [jobId]);
  if (!jobRows.length) return res.status(404).json({ message: "Job not found" });
  const job = jobRows[0];

  const allowedBranches = (job.eligible_branches || "").split(",").map((b) => b.trim().toLowerCase()).filter(Boolean);
  const allowedBatches = (job.eligible_batches || "").split(",").map((b) => b.trim()).filter(Boolean);
  const degreeFilter = (job.degree_level || "").trim();

  const { rows: students } = await db.query(
    `SELECT u.email, s.branch, s.cgpa, s.degree_level, s.batch
     FROM users u JOIN students s ON s.user_id = u.id
     WHERE u.role = 'student'`
  );
  const emails = students
    .filter((s) => {
      if (Number(s.cgpa || 0) < Number(job.min_cgpa || 0)) return false;
      if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").trim().toLowerCase())) return false;
      if (degreeFilter && String(s.degree_level || "").trim() !== degreeFilter) return false;
      if (allowedBatches.length && !allowedBatches.includes(String(s.batch || "").trim())) return false;
      return true;
    })
    .map((s) => s.email)
    .filter(Boolean);

  if (!emails.length) return res.status(400).json({ message: "No eligible students for this job." });

  const subject = (req.body && req.body.subject) || `Campus Drive: ${job.title}`;
  const text = (req.body && req.body.body) ||
    `Hello,\n\nYou are eligible for the upcoming campus drive: ${job.title}.\n\n` +
    `${job.description || ""}\n\n` +
    `Please log in to the placement portal for further details.\n\n` +
    `Regards,\n${process.env.SMTP_FROM_NAME || "Placement Cell"}`;

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || "true") === "true",
      auth: { user, pass },
    });
    const fromName = process.env.SMTP_FROM_NAME || "Placement Cell";
    const fromAddr = process.env.MAIL_FROM || user;
    await transporter.sendMail({
      from: `"${fromName}" <${fromAddr}>`,
      to: fromAddr,
      bcc: emails,
      subject,
      text,
    });
    res.json({ message: `Email sent to ${emails.length} eligible student(s).`, count: emails.length });
  } catch (err) {
    res.status(500).json({ message: `SMTP send failed: ${err.message}` });
  }
});

// Bulk resume export — placement admin only. Streams a ZIP archive with one
// PDF per student. Each PDF is named "{email}_{branch}.pdf" so admins can
// scan the folder and find a candidate at a glance.
app.get("/placement/resumes/bulk", authRequired, requireRole(...PLACEMENT_ROLES), async (_req, res) => {
  let archiver, PDFDocument;
  try {
    archiver = require("archiver");
    PDFDocument = require("pdfkit");
  } catch (_) {
    return res.status(500).json({ message: "archiver/pdfkit not installed. Run `npm install` in backend/." });
  }

  const { rows } = await db.query(
    `SELECT u.name, u.email, s.branch, s.cgpa, s.skills, s.projects, s.degree_level, s.batch, s.profile_json
     FROM users u JOIN students s ON u.id = s.user_id
     WHERE u.role = 'student'
     ORDER BY u.name ASC`
  );

  // Sanitize a string for use in a filename: strip slashes, control chars,
  // collapse whitespace, fall back to "unknown" so we never produce empty
  // names. Lowercase the email side, keep the branch human-readable.
  const safe = (s, fallback = "unknown") => {
    const cleaned = String(s || "").trim().replace(/[\\/:*?"<>|\r\n]+/g, "_").replace(/\s+/g, "_");
    return cleaned || fallback;
  };

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", `attachment; filename="all_resumes_${Date.now()}.zip"`);

  const archive = archiver("zip", { zlib: { level: 9 } });
  archive.on("error", (err) => {
    console.error("[resumes/bulk] archive error:", err);
    try { res.destroy(err); } catch (_) {}
  });
  archive.pipe(res);

  // Track filename collisions (two students with same email+branch shouldn't
  // happen, but defensive) so we never silently overwrite an entry.
  const usedNames = new Set();

  for (const p of rows) {
    const baseName = `${safe(p.email, "no_email").toLowerCase()}_${safe(p.branch, "no_branch")}`;
    let fileName = `${baseName}.pdf`;
    let n = 2;
    while (usedNames.has(fileName)) {
      fileName = `${baseName}_${n}.pdf`;
      n++;
    }
    usedNames.add(fileName);

    const doc = new PDFDocument({ size: "A4", margin: 50 });
    archive.append(doc, { name: fileName });

    // Header
    doc.fontSize(20).text(p.name || "(Unnamed Student)", { underline: false });
    doc.moveDown(0.2);
    doc.fontSize(10).fillColor("#555").text(p.email || "");
    doc.moveDown(0.6);
    doc.fillColor("#000");

    // Quick facts
    doc.fontSize(11).font("Helvetica-Bold").text("Academic Details");
    doc.font("Helvetica").fontSize(10);
    doc.text(`Degree Level : ${p.degree_level || "-"}`);
    doc.text(`Batch        : ${p.batch || "-"}`);
    doc.text(`Branch       : ${p.branch || "-"}`);
    doc.text(`CGPA         : ${p.cgpa ?? "-"}`);
    doc.moveDown(0.6);

    // Skills
    doc.fontSize(11).font("Helvetica-Bold").text("Skills");
    doc.font("Helvetica").fontSize(10).text(p.skills || "-");
    doc.moveDown(0.6);

    // Projects
    doc.fontSize(11).font("Helvetica-Bold").text("Projects");
    doc.font("Helvetica").fontSize(10).text(p.projects || "-");
    doc.moveDown(0.6);

    // Any extra profile fields (phone, education, certifications, etc.)
    const extras = p.profile_json && typeof p.profile_json === "object" ? p.profile_json : {};
    const skipKeys = new Set(["name", "email", "branch", "cgpa", "skills", "projects",
      "degree_level", "batch", "passport_photo", "verification_status", "verification_notes"]);
    const extraEntries = Object.entries(extras).filter(([k, v]) =>
      !skipKeys.has(k) && v != null && String(v).trim() !== ""
    );
    if (extraEntries.length) {
      doc.fontSize(11).font("Helvetica-Bold").text("Additional Details");
      doc.font("Helvetica").fontSize(10);
      for (const [k, v] of extraEntries) {
        const label = k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
        doc.text(`${label}: ${String(v)}`);
      }
    }

    doc.end();
  }

  await archive.finalize();
});

async function startServer() {
  const target = getSafeDbTarget(process.env.DATABASE_URL);
  console.log(`[DB] Connecting to ${target}`);

  try {
    const info = await db.checkConnection();
    console.log(`[DB] Connected successfully at ${info.now}`);

    await db.query(
      `CREATE TABLE IF NOT EXISTS job_assessment_templates (
         id SERIAL PRIMARY KEY,
         job_id INTEGER UNIQUE NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
         questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
         enabled BOOLEAN NOT NULL DEFAULT false,
         source TEXT DEFAULT 'claude',
         generated_at TIMESTAMP NOT NULL DEFAULT NOW(),
         enabled_at TIMESTAMP
       )`
    );
    console.log("[DB] job_assessment_templates table is ready");

    await db.query(
      `CREATE TABLE IF NOT EXISTS interview_session_analyses (
         id SERIAL PRIMARY KEY,
         application_id INTEGER UNIQUE NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
         job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
         student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         company_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         qa_history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
         final_feedback TEXT,
         summary TEXT,
         recommendation TEXT DEFAULT 'review',
         analysis_json JSONB NOT NULL DEFAULT '{}'::jsonb,
         source TEXT DEFAULT 'claude_analysis',
         completed_at TIMESTAMP NOT NULL DEFAULT NOW()
       )`
    );
    console.log("[DB] interview_session_analyses table is ready");

    await db.query(
      `CREATE TABLE IF NOT EXISTS interview_live_sessions (
         application_id INTEGER PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
         job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
         student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
         current_question TEXT NOT NULL DEFAULT '',
         updated_at TIMESTAMP NOT NULL DEFAULT NOW()
       )`
    );
    console.log("[DB] interview_live_sessions table is ready");

    // Cache for LLM-generated semantic resume↔job matches. Keyed by
    // (student_user_id, job_id); content_hash busts the cache whenever either
    // side's inputs (student skills, job requirements/description) change.
    await db.query(
      `CREATE TABLE IF NOT EXISTS semantic_job_matches (
         student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
         content_hash TEXT NOT NULL,
         match_percent INTEGER NOT NULL DEFAULT 0,
         matched_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
         missing_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
         summary TEXT NOT NULL DEFAULT '',
         recommendation TEXT NOT NULL DEFAULT '',
         updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
         PRIMARY KEY (student_user_id, job_id)
       )`
    );
    console.log("[DB] semantic_job_matches table is ready");

    await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'approved'`);
    await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS verification_notes TEXT NOT NULL DEFAULT ''`);
    // Profile verification flow has been retired — admin-entered branch/CGPA
    // is the source of truth. Mark every student row as approved so the old
    // pending/rejected banners never fire again.
    await db.query(`UPDATE students SET verification_status = 'approved', verification_notes = ''`);
    console.log("[DB] students verification columns ready");

    // ── Jobs: CTC-based band classification + placement-approval workflow ──
    // status values: 'pending' (company submitted, awaiting placement review)
    //                'approved' (visible to students, offers count toward bands)
    //                'rejected' (placement declined, invisible to students)
    // Existing rows predate this migration, so they default to 'approved' to
    // avoid hiding jobs the placement dept has already published.
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS ctc_lpa NUMERIC(6,2) DEFAULT 0`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'approved'`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approval_notes TEXT NOT NULL DEFAULT ''`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL`);
    console.log("[DB] jobs ctc/status columns ready");

    // ── placement_bands: classify jobs by CTC, cap offers per band per student ──
    // The old schema used min_cgpa; we leave that column untouched (harmless)
    // and add CTC-based fields alongside it. A band is defined by a CTC range
    // [min_ctc, max_ctc) — max_ctc=NULL means "no upper bound".
    await db.query(`ALTER TABLE placement_bands ADD COLUMN IF NOT EXISTS min_ctc NUMERIC(6,2) NOT NULL DEFAULT 0`);
    await db.query(`ALTER TABLE placement_bands ADD COLUMN IF NOT EXISTS max_ctc NUMERIC(6,2)`);
    await db.query(`ALTER TABLE placement_bands ADD COLUMN IF NOT EXISTS offers_allowed INTEGER NOT NULL DEFAULT 1`);
    // Seed the three default bands the placement cell asked for. ON CONFLICT
    // so re-running the migration is a no-op for existing installs.
    await db.query(
      `INSERT INTO placement_bands (band_name, min_cgpa, min_ctc, max_ctc, offers_allowed)
       VALUES
         ('Below 10 LPA',  0, 0,  10,    1),
         ('10 to 20 LPA',  0, 10, 20,    1),
         ('Above 20 LPA',  0, 20, NULL,  1)
       ON CONFLICT (band_name) DO NOTHING`
    );
    console.log("[DB] placement_bands ctc columns + defaults ready");

    // Job extension fields and student profile extras (added 2026-05).
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS internship_stipend NUMERIC(10,2)`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS degree_level TEXT`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS eligible_batches TEXT`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS jd_doc TEXT`);
    await db.query(`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS jd_doc_name TEXT`);
    await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS degree_level TEXT`);
    await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS batch TEXT`);
    await db.query(`ALTER TABLE students ADD COLUMN IF NOT EXISTS passport_photo TEXT`);
    await db.query(
      `CREATE TABLE IF NOT EXISTS senior_feedback (
         id SERIAL PRIMARY KEY,
         author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
         author_name TEXT NOT NULL,
         batch TEXT,
         company TEXT,
         content TEXT NOT NULL,
         created_at TIMESTAMP DEFAULT NOW()
       )`
    );
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false`);
    await db.query(
      `CREATE TABLE IF NOT EXISTS public_feedback (
         id SERIAL PRIMARY KEY,
         author_name TEXT NOT NULL,
         email TEXT,
         batch TEXT,
         company TEXT,
         placement_rating INTEGER,
         app_rating INTEGER,
         placement_feedback TEXT,
         app_feedback TEXT,
         created_at TIMESTAMP DEFAULT NOW()
       )`
    );
    console.log("[DB] job/student extension columns + senior_feedback ready");
  } catch (err) {
    console.error(`[DB] Connection failed: ${err.message}`);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`Placemate backend running on port ${PORT}`);
  });
}

if (process.env.NODE_ENV !== "test") {
  startServer();
}

module.exports = { app, startServer };
