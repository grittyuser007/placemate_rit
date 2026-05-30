const { Router } = require("express");
const path = require("path");
const db = require("../db");
const { authRequired } = require("../middleware");
const { matchResumeToJob, skillGap } = require("../ai");
const { runClaudeAI } = require("../utils/python");
const { buildChatbotContext } = require("../services/chatbot.service");

const router = Router();

router.post("/chatbot/ask", authRequired, async (req, res) => {
  const { question, history = [] } = req.body;
  if (!String(question || "").trim()) {
    return res.status(400).json({ message: "question is required" });
  }

  try {
    const ctx = await buildChatbotContext(req.user.id);

    const result = await runClaudeAI({
      task: "chatbot",
      question,
      history,
      student: ctx.student,
      jobs: ctx.jobs,
      drives: ctx.drives,
      stats: ctx.stats,
      applications: ctx.applications,
    });

    if (result.error) return res.status(500).json({ message: result.error });
    return res.json({ reply: result.reply });
  } catch (err) {
    console.error("[Chatbot] Error:", err.message);
    return res.status(500).json({ message: `Chatbot error: ${err.message}` });
  }
});

router.post("/chatbot/ask-stream", authRequired, async (req, res) => {
  const { question, history = [] } = req.body;
  if (!String(question || "").trim()) {
    return res.status(400).json({ message: "question is required" });
  }

  let child = null;
  let clientClosed = false;

  try {
    const ctx = await buildChatbotContext(req.user.id);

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
      student: ctx.student,
      jobs: ctx.jobs,
      drives: ctx.drives,
      stats: ctx.stats,
      applications: ctx.applications,
    };

    const { spawn } = require("child_process");
    const scriptPath = path.join(__dirname, "..", "..", "..", "claude_ai.py");
    child = spawn("python", [scriptPath], {
      cwd: path.join(__dirname, "..", "..", ".."),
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

module.exports = router;
