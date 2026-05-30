const db = require("../db");
const { MAX_LIVE_INTERVIEW_HISTORY_TURNS } = require("../config/constants");
const { aiInterviewLog } = require("../utils/logging");
const { runClaudeInterviewer } = require("../utils/python");
const { tokenizeForRelevance, nonGenericQuestionTokens } = require("../utils/text");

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
    "yes", "no", "ok", "okay", "sure", "fine", "yep", "yeah",
    "nah", "maybe", "idk", "i dont know", "i don't know", "not sure",
  ]);
  return weakSet.has(compact);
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

module.exports = {
  getStudentInterviewJob,
  isInterviewAlreadyCompleted,
  normalizeInterviewHistory,
  getLiveInterviewSession,
  upsertLiveInterviewSession,
  deleteLiveInterviewSession,
  normalizeInterviewAnalysis,
  buildFastFallbackInterviewReply,
  isWeakInterviewAnswer,
  evaluateInterviewAnswerQuality,
  buildWeakAnswerFollowup,
  enrichAssessmentQuestionsWithClaude,
};
