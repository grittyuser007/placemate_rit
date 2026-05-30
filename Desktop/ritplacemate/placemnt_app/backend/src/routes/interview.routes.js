const { Router } = require("express");
const path = require("path");
const db = require("../db");
const { authRequired, requireRole } = require("../middleware");
const { interviewQuestions } = require("../ai");
const { CLAUDE_TURN_TIMEOUT_MS, MAX_LIVE_INTERVIEW_HISTORY_TURNS } = require("../config/constants");
const { aiInterviewLog } = require("../utils/logging");
const { runClaudeInterviewer, synthesizeWithRiva } = require("../utils/python");
const { withTimeout } = require("../utils/concurrency");
const {
  getStudentInterviewJob,
  isInterviewAlreadyCompleted,
  normalizeInterviewHistory,
  getLiveInterviewSession,
  upsertLiveInterviewSession,
  deleteLiveInterviewSession,
  normalizeInterviewAnalysis,
  buildFastFallbackInterviewReply,
  evaluateInterviewAnswerQuality,
  buildWeakAnswerFollowup,
} = require("../services/interview.service");

const router = Router();

router.post("/voice/interview-conv-url", authRequired, requireRole("student"), async (req, res) => {
  return res.status(501).json({
    message: "Realtime conversation URL is disabled. This deployment uses Gemini text interview + Gemini TTS voice.",
  });
});

router.post("/voice/interview-tts", authRequired, requireRole("student"), async (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ message: "text is required" });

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

router.post("/voice/interview/finalize", authRequired, requireRole("student"), async (req, res) => {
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

router.get("/student/interview/questions", authRequired, requireRole("student"), (_req, res) => {
  res.json({ questions: interviewQuestions });
});

router.post("/student/interview/submit", authRequired, requireRole("student"), (req, res) => {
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

router.post("/student/interview/session", authRequired, requireRole("student"), async (req, res) => {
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

router.post("/student/interview/live", authRequired, requireRole("student"), async (req, res) => {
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
        id: job.id, title: job.title, company_name: job.company_name,
        location: job.location, required_skills: job.required_skills,
        description: job.description, status: job.status,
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
      userId: req.user.id, jobId, applicationId: job.application_id, turns,
    });
    return res.json({
      job: {
        id: job.id, title: job.title, company_name: job.company_name,
        location: job.location, required_skills: job.required_skills,
        description: job.description, status: job.status,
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
          id: job.id, title: job.title, company_name: job.company_name,
          location: job.location, required_skills: job.required_skills,
          description: job.description,
        },
        studentProfile: {
          name: job.student_name, branch: job.branch,
          skills: job.skills, projects: job.projects,
          profile_json: job.profile_json || {},
        },
        history,
      }),
      CLAUDE_TURN_TIMEOUT_MS,
      () => {
        aiInterviewLog("WARN", "Claude turn timeout; serving fast fallback question", {
          userId: req.user.id, jobId, turns: history.length, timeoutMs: CLAUDE_TURN_TIMEOUT_MS,
        });
        return buildFastFallbackInterviewReply(history, job.student_name, job.required_skills);
      }
    );

    const sourceName = String(claudeReply.source || "");
    const fallbackUsed = sourceName.startsWith("fallback") || sourceName === "sdk_error" || sourceName === "timeout_fallback";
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
        userId: req.user.id, jobId, applicationId: job.application_id,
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
            id: job.id, title: job.title, company_name: job.company_name,
            location: job.location, required_skills: job.required_skills,
            description: job.description,
          },
          studentProfile: {
            name: job.student_name, branch: job.branch,
            skills: job.skills, projects: job.projects,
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
            job.application_id, job.id, req.user.id, job.company_user_id,
            JSON.stringify(history), finalFeedback,
            interviewAnalysis.summary, interviewAnalysis.recommendation,
            JSON.stringify(interviewAnalysis),
            String(analysisReply.source || "claude_analysis"),
          ]
        );

        aiInterviewLog("INFO", "Interview analysis saved", {
          userId: req.user.id, jobId, applicationId: job.application_id,
          historyTurns: history.length, finalFeedbackChars: finalFeedback.length,
          saveMode: "primary", recommendation: interviewAnalysis.recommendation,
        });
        analysisSaved = true;
      } catch (analysisErr) {
        aiInterviewLog("ERROR", "Interview analysis generation failed", {
          userId: req.user.id, jobId, applicationId: job.application_id,
          error: analysisErr.message,
        });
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
              job.application_id, job.id, req.user.id, job.company_user_id,
              JSON.stringify(history), finalFeedback,
              fallbackAnalysis.summary, fallbackAnalysis.recommendation,
              JSON.stringify(fallbackAnalysis), "fallback_analysis_error",
            ]
          );
          analysisSaved = true;
          interviewAnalysis = fallbackAnalysis;
          aiInterviewLog("WARN", "Interview analysis fallback saved", {
            userId: req.user.id, jobId, applicationId: job.application_id,
            historyTurns: history.length, saveMode: "fallback",
            recommendation: fallbackAnalysis.recommendation,
          });
        } catch (dbErr) {
          aiInterviewLog("ERROR", "Fallback analysis save failed", {
            userId: req.user.id, jobId, applicationId: job.application_id,
            error: dbErr.message,
          });
        }
      }
    } else if (done) {
      aiInterviewLog("WARN", "Interview completed without analysis save because history was empty", {
        userId: req.user.id, jobId, applicationId: job.application_id,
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
      userId: req.user.id, jobId, source: claudeReply.source || "unknown",
      fallbackUsed, done, analysisSaved,
      analysisRecommendation: interviewAnalysis?.recommendation || null,
    });

    return res.json({
      job: {
        id: job.id, title: job.title, company_name: job.company_name,
        location: job.location, required_skills: job.required_skills,
        description: job.description, status: job.status,
      },
      done, nextQuestion, finalFeedback, history,
      aiSource: String(claudeReply.source || "unknown"),
      aiFallback: fallbackUsed,
      interviewAnalysis,
    });
  } catch (err) {
    aiInterviewLog("ERROR", "Live interview failed", {
      userId: req.user.id, jobId, error: err.message,
    });
    return res.status(500).json({ message: `Claude live interview failed: ${err.message}` });
  }
});

module.exports = router;
