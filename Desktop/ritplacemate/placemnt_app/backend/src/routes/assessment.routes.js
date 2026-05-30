const { Router } = require("express");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");
const { enrichAssessmentQuestionsWithClaude } = require("../services/interview.service");

const router = Router();

router.get("/student/assessments", authRequired, requireRole("student"), async (_req, res) => {
  const { rows } = await db.query(`SELECT id, title, questions_json FROM assessments ORDER BY created_at DESC`);
  return res.json(rows);
});

router.post("/student/jobs/:id/assessment/generate", authRequired, requireRole("student"), async (req, res) => {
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
          id: q.id, question: q.question, studentAnswer: givenRaw,
          correctAnswer: q.type === "mcq" ? q.answer : null,
          correctAnswerExplanation: q.explanation || "",
          correct, points, maxPoints,
        };
      });
    }

    return res.json({
      assessmentId: attempt.id, questions: attemptQuestions,
      answers: attemptAnswers, score: attempt.score,
      submittedAt: attempt.submitted_at, isSubmitted, breakdown, source: "cached",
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

router.post("/student/jobs/:id/assessment/submit", authRequired, requireRole("student"), async (req, res) => {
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
      points = 0.5;
      score += 0.5;
      correct = true;
    }
    breakdown.push({
      id: q.id, question: q.question, studentAnswer: answers[q.id] || "",
      correctAnswer: q.type === "mcq" ? q.answer : null,
      correctAnswerExplanation: q.explanation || "",
      correct, points, maxPoints,
    });
  }

  const finalScore = Math.round(score);

  await db.query(
    `UPDATE job_assessments SET submitted_at = NOW(), score = $1, answers_json = $2::jsonb WHERE id = $3`,
    [finalScore, JSON.stringify(answers), assessmentId]
  );

  return res.json({ score: finalScore, total: questions.length, breakdown, isSubmitted: true });
});

router.post("/student/assessments/:id/attempt", authRequired, requireRole("student"), async (req, res) => {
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

module.exports = router;
