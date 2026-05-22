import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL, apiFetch, apiStream } from "../api";
import { Conversation } from "@elevenlabs/client";
import EmptyState from "../components/EmptyState";
import ResumeView from "../components/ResumeView";
import Sidebar from "../components/Sidebar";
import ReasoningPanel from "../components/ReasoningPanel";

const USE_ELEVENLABS_INTERVIEW = false;

function formatChatMessage(text) {
  const lines = (text || "").split("\n");
  const elements = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const clean = raw
      .replace(/\*\*(.+?)\*\*/g, "$1")   // **bold** → plain
      .replace(/\*(.+?)\*/g, "$1")        // *italic* → plain
      .replace(/^#{1,6}\s+/, "")          // # headings → plain
      .replace(/^---+$/, "")              // --- dividers → skip
      .replace(/`(.+?)`/g, "$1");         // `code` → plain

    if (!clean.trim()) { i++; continue; } // skip blank/divider lines

    // Section heading: line ends with nothing after stripping, was originally bold heading
    const isSectionHead = /^\*\*[^*]+\*\*\.?$/.test(raw.trim()) || /^\d+\.\s+\*\*/.test(raw.trim());
    if (isSectionHead) {
      const headText = raw.replace(/\*\*/g, "").replace(/^\d+\.\s+/, "").replace(/^#+\s*/, "").trim();
      elements.push(<p key={i} style={{ fontWeight: 700, marginTop: i > 0 ? "0.75rem" : 0, marginBottom: "0.1rem" }}>{headText}</p>);
      i++; continue;
    }

    // Bullet point
    if (/^[-•]\s+/.test(clean) || /^\s*[-•]\s+/.test(raw)) {
      const bulletText = clean.replace(/^[-•]\s+/, "").trim();
      elements.push(
        <div key={i} style={{ display: "flex", gap: "0.4rem", marginTop: "0.15rem" }}>
          <span style={{ color: "var(--brand)", fontWeight: 700, flexShrink: 0 }}>·</span>
          <span>{bulletText}</span>
        </div>
      );
      i++; continue;
    }

    elements.push(<p key={i} style={{ margin: elements.length === 0 ? 0 : "0.4rem 0 0" }}>{clean}</p>);
    i++;
  }
  return elements;
}

const INTERVIEW_WAIT_HINTS = [
  "Reviewing your response quality",
  "Checking technical depth and clarity",
  "Preparing the next focused question",
  "Aligning follow-up with job requirements",
];

function normalizeChatResponse(raw) {
  const asText = String(raw || "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .trim();

  let cleaned = asText
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/^\s*\*\s+/gm, "- ")
    .replace(/^\s{3,}/gm, "  ");

  const blocks = cleaned
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const dedupedBlocks = [];
  for (const block of blocks) {
    if (dedupedBlocks[dedupedBlocks.length - 1] !== block) {
      dedupedBlocks.push(block);
    }
  }

  cleaned = dedupedBlocks.join("\n\n");

  const midpoint = Math.floor(cleaned.length / 2);
  if (cleaned.length > 180 && midpoint > 0) {
    const firstHalf = cleaned.slice(0, midpoint).trim();
    const secondHalf = cleaned.slice(midpoint).trim();
    const normalizeForCompare = (value) => value.replace(/\s+/g, " ").trim().toLowerCase();
    if (normalizeForCompare(firstHalf) === normalizeForCompare(secondHalf)) {
      cleaned = firstHalf;
    }
  }

  return cleaned;
}

export default function StudentPage({ token, user, onLogout }) {
  const tabs = ["Profile", "Resume", "Jobs", "Interview Room", "Results", "Assessments", "Senior Feedback", "Chatbot", "Transparency"];
  const [active, setActive] = useState("Profile");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");

  const [profile, setProfile] = useState({ name: "", branch: "", cgpa: "", skills: "", projects: "", verification_status: "not_submitted", verification_notes: "" });
  const [profileEditMode, setProfileEditMode] = useState(false);
  const [profileDraft, setProfileDraft] = useState({});
  const [templateFields, setTemplateFields] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [results, setResults] = useState([]);
  const [seniorFeedback, setSeniorFeedback] = useState([]);
  const [seniorFeedbackForm, setSeniorFeedbackForm] = useState({ batch: "", company: "", content: "" });
  async function loadSeniorFeedback() {
    try {
      const rows = await apiFetch("/senior-feedback", { token });
      setSeniorFeedback(rows || []);
    } catch (e) {
      setToast(e.message);
    }
  }
  async function submitSeniorFeedback(e) {
    e.preventDefault();
    if (!seniorFeedbackForm.content.trim()) {
      setToast("Please enter your feedback.");
      return;
    }
    try {
      await apiFetch("/senior-feedback", { token, method: "POST", body: seniorFeedbackForm });
      setSeniorFeedbackForm({ batch: "", company: "", content: "" });
      setToast("Thanks — your feedback is now visible to juniors.");
      loadSeniorFeedback();
    } catch (err) {
      setToast(err.message);
    }
  }
  const [ask, setAsk] = useState("");
  const [chatReply, setChatReply] = useState("");
  const [chatHistory, setChatHistory] = useState([]);
  const [chatLoading, setChatLoading] = useState(false);
  const chatBottomRef = useRef(null);
  const chatTypingTimerRef = useRef(null);
  const chatTypingRunIdRef = useRef(0);
  const chatAbortRef = useRef(null);
  const [transparency, setTransparency] = useState({ results: [], stats: [], feedback: [] });
  const [assessments, setAssessments] = useState([]);
  const [activeAssessment, setActiveAssessment] = useState(null);
  const [assessmentAnswers, setAssessmentAnswers] = useState({});
  const [assessmentResult, setAssessmentResult] = useState(null);
  const [expandedJobId, setExpandedJobId] = useState(null);
  const [semanticMatches, setSemanticMatches] = useState({});   // jobId -> { matchPercent, matchedSkills, missingSkills, summary, recommendation }
  const [semanticLoading, setSemanticLoading] = useState({});   // jobId -> bool
  const semanticRunRef = useRef(0);                             // token so stale fetches can't overwrite fresh state
  const [interviewJobId, setInterviewJobId] = useState(null);
  const [interviewAiLoading, setInterviewAiLoading] = useState(false);
  const [interviewCurrentQuestion, setInterviewCurrentQuestion] = useState("");
  const [interviewDraft, setInterviewDraft] = useState("");
  const [interviewHistory, setInterviewHistory] = useState([]);
  const [interviewFinalFeedback, setInterviewFinalFeedback] = useState("");
  const [interviewDone, setInterviewDone] = useState(false);
  const [interviewWaitHintIndex, setInterviewWaitHintIndex] = useState(0);
  const [interviewVoiceSupported, setInterviewVoiceSupported] = useState(false);
  const [interviewVoiceListening, setInterviewVoiceListening] = useState(false);
  const [interviewVoiceAutoSpeak, setInterviewVoiceAutoSpeak] = useState(true);
  const [interviewVoiceOnlyMode, setInterviewVoiceOnlyMode] = useState(true);
  const [interviewUseRealVoice, setInterviewUseRealVoice] = useState(true);
  const [interviewAiSpeaking, setInterviewAiSpeaking] = useState(false);
  const [interviewVoiceInterim, setInterviewVoiceInterim] = useState("");
  const recognitionRef = useRef(null);
  const voiceAudioRef = useRef(null);
  const elConvRef = useRef(null);
  const voiceInterviewHistoryRef = useRef([]);
  const lastAgentPromptRef = useRef("");
  const suppressNextAutoSpeakRef = useRef(false);
  const pendingVoiceAnswerRef = useRef("");
  const liveInterviewStartInFlightRef = useRef(false);
  const liveInterviewTurnInFlightRef = useRef(false);

  // Voice session UI state (single-brain interview flow)
  const [elStatus, setElStatus] = useState("idle"); // idle | connecting | connected | speaking | listening | ended
  const [elError, setElError] = useState("");
  const [interviewVoiceFullscreen, setInterviewVoiceFullscreen] = useState(false);

  // Job-linked AI assessment state
  const [jobAssessView, setJobAssessView] = useState("list"); // "list" | "taking" | "result"
  const [jobAssessSelectedJob, setJobAssessSelectedJob] = useState(null);
  const [jobAssessId, setJobAssessId] = useState(null);
  const [jobAssessQuestions, setJobAssessQuestions] = useState([]);
  const [jobAssessAnswers, setJobAssessAnswers] = useState({});
  const [jobAssessResult, setJobAssessResult] = useState(null);
  const [jobAssessLoading, setJobAssessLoading] = useState(false);
  const [jobAssessReviewMode, setJobAssessReviewMode] = useState(false);

  function cancelChatTypingAnimation() {
    chatTypingRunIdRef.current += 1;
    if (chatTypingTimerRef.current) {
      clearTimeout(chatTypingTimerRef.current);
      chatTypingTimerRef.current = null;
    }
  }

  function updateLastAssistantMessage(content, isTyping = true) {
    setChatHistory((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i -= 1) {
        if (next[i].role === "assistant") {
          next[i] = { ...next[i], content, isTyping };
          break;
        }
      }
      return next;
    });
  }

  async function typeAssistantReply(fullText) {
    const text = String(fullText || "");
    if (!text.length) {
      setChatHistory((prev) => [...prev, { role: "assistant", content: "I couldn't generate a response.", isTyping: false }]);
      return;
    }

    cancelChatTypingAnimation();
    const runId = chatTypingRunIdRef.current;
    let index = 0;
    const chunk = text.length > 700 ? 8 : text.length > 350 ? 5 : 3;
    const delay = text.length > 700 ? 10 : 16;

    setChatHistory((prev) => [...prev, { role: "assistant", content: "", isTyping: true }]);

    await new Promise((resolve) => {
      const tick = () => {
        if (runId !== chatTypingRunIdRef.current) {
          resolve();
          return;
        }

        index = Math.min(index + chunk, text.length);
        const partial = text.slice(0, index);
        updateLastAssistantMessage(partial, index < text.length);
        chatBottomRef.current?.scrollIntoView({ behavior: "auto" });

        if (index >= text.length) {
          chatTypingTimerRef.current = null;
          resolve();
          return;
        }

        chatTypingTimerRef.current = setTimeout(tick, delay);
      };

      tick();
    });
  }

  // Kicks off LLM semantic matching for a list of jobs in the background,
  // bounded to 2 concurrent requests so we don't hammer the LLM endpoint when
  // the jobs board first loads. Results stream into `semanticMatches` as
  // they arrive — the job cards upgrade from keyword → semantic score
  // progressively.
  async function loadSemanticMatches(jobList) {
    if (!Array.isArray(jobList) || !jobList.length) return;
    const runToken = ++semanticRunRef.current;
    const queue = jobList.map((j) => j.id).filter((id) => Number.isFinite(id));
    const CONCURRENCY = 2;

    setSemanticLoading((prev) => {
      const next = { ...prev };
      for (const id of queue) next[id] = true;
      return next;
    });

    const worker = async () => {
      while (queue.length) {
        if (runToken !== semanticRunRef.current) return;  // newer run supersedes us
        const jobId = queue.shift();
        try {
          const data = await apiFetch(`/student/jobs/${jobId}/semantic-match`, {
            token, method: "POST", body: {},
          });
          if (runToken !== semanticRunRef.current) return;
          setSemanticMatches((prev) => ({
            ...prev,
            [jobId]: {
              matchPercent: Number(data?.matchPercent ?? 0),
              matchedSkills: Array.isArray(data?.matchedSkills) ? data.matchedSkills : [],
              missingSkills: Array.isArray(data?.missingSkills) ? data.missingSkills : [],
              summary: String(data?.summary || ""),
              recommendation: String(data?.recommendation || ""),
              source: data?.source || "llm",
            },
          }));
        } catch (err) {
          console.warn(`[semantic-match] job ${jobId} failed:`, err?.message || err);
        } finally {
          setSemanticLoading((prev) => {
            const next = { ...prev };
            delete next[jobId];
            return next;
          });
        }
      }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  }

  async function load() {
    setLoading(true);
    try {
      const [p, j, r, t, tmpl, a] = await Promise.all([
        apiFetch("/student/profile", { token }),
        apiFetch("/jobs", { token }),
        apiFetch("/student/results", { token }),
        apiFetch("/student/transparency", { token }),
        apiFetch("/resume-template", { token }),
        apiFetch("/student/assessments", { token }),
      ]);

      setProfile(p || {});
      setTemplateFields(tmpl || []);
      setJobs(j);
      setResults(r);
      setTransparency(t);
      setAssessments(a || []);
      setExpandedJobId((current) => current ?? j?.[0]?.id ?? null);
      // Upgrade each keyword match to an LLM semantic match in the background.
      loadSemanticMatches(Array.isArray(j) ? j : []);
      // Auto-open edit mode for first-time / incomplete profile
      const profileComplete = (p?.name || "").trim().length >= 2 &&
        (tmpl || []).filter((f) => f.required).every((f) => {
          const v = p?.[f.field_key];
          return v != null && String(v).trim() !== "" && !(f.field_type === "number" && Number(v) <= 0);
        });
      if (!profileComplete) {
        setProfileDraft(p || {});
        setProfileEditMode(true);
      }
    } catch (e) {
      setToast(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const metrics = useMemo(() => {
    return {
      jobs: jobs.length,
      results: results.length,
    };
  }, [jobs, results]);

  const applicationUpdates = useMemo(() => {
    return (jobs || [])
      .filter((job) => job.hasApplied)
      .map((job) => ({
        id: job.id,
        title: job.title,
        company: job.company_name,
        status: String(job.application_status || "applied"),
        updatedAt: job.application_created_at,
      }));
  }, [jobs]);

  const isProfileComplete = useMemo(() => {
    if (!templateFields.length) return false;
    if ((profile.name || "").trim().length < 2) return false;
    for (const f of templateFields) {
      if (f.required) {
        const val = profile[f.field_key];
        if (val == null || String(val).trim() === "") return false;
        if (f.field_type === "number" && Number(val) <= 0) return false;
      }
    }
    return true;
  }, [profile, templateFields]);

  const jobInsights = useMemo(() => {
    const total = jobs.length;
    const eligible = jobs.filter((job) => job.isEligible !== false).length;
    const strongMatches = jobs.filter((job) => Number(job.matchPercentage || 0) >= 75).length;
    const topMatch = jobs.reduce((best, job) => Math.max(best, Number(job.matchPercentage || 0)), 0);

    return {
      total,
      eligible,
      ineligible: Math.max(0, total - eligible),
      strongMatches,
      topMatch,
    };
  }, [jobs]);

  function parseList(value) {
    return String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  useEffect(() => {
    if (!isProfileComplete && active !== "Profile") {
      setActive("Profile");
    }
  }, [isProfileComplete, active]);

  useEffect(() => {
    async function refreshResultsView() {
      if (active !== "Results") return;
      try {
        const [j, r] = await Promise.all([
          apiFetch("/jobs", { token }),
          apiFetch("/student/results", { token }),
        ]);
        setJobs(j || []);
        setResults(r || []);
      } catch (e) {
        setToast(e.message);
      }
    }
    refreshResultsView();
  }, [active, token]);

  useEffect(() => {
    if (!interviewAiLoading) {
      setInterviewWaitHintIndex(0);
      return;
    }

    const intervalId = setInterval(() => {
      setInterviewWaitHintIndex((current) => (current + 1) % INTERVIEW_WAIT_HINTS.length);
    }, 1600);

    return () => clearInterval(intervalId);
  }, [interviewAiLoading]);

  useEffect(() => {
    if (interviewAiLoading || interviewDone) return;
    const queuedAnswer = String(pendingVoiceAnswerRef.current || "").trim();
    if (!queuedAnswer) return;
    pendingVoiceAnswerRef.current = "";
    sendLiveInterviewAnswer(queuedAnswer);
  }, [interviewAiLoading, interviewDone]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hasRecognition = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    const hasTts = Boolean(window.speechSynthesis);
    const supported = hasRecognition && hasTts;
    setInterviewVoiceSupported(supported);
    setInterviewVoiceOnlyMode(supported);
  }, []);

  useEffect(() => {
    if (!interviewVoiceAutoSpeak) return;
    // In fullscreen with the browser-voice fallback flow, we still must
    // auto-speak each next question; otherwise the interview appears stuck.
    if (interviewVoiceFullscreen && USE_ELEVENLABS_INTERVIEW) return;
    if (!interviewCurrentQuestion || interviewDone) return;
    if (interviewAiLoading) return;
    if (suppressNextAutoSpeakRef.current) {
      suppressNextAutoSpeakRef.current = false;
      return;
    }
    playInterviewAiVoice(interviewCurrentQuestion, {
      // Fullscreen mode uses explicit Mic + Send controls (manual flow).
      startListeningAfter: !interviewVoiceFullscreen && interviewVoiceOnlyMode && !interviewAiLoading,
    });
  }, [interviewCurrentQuestion, interviewVoiceAutoSpeak, interviewVoiceOnlyMode, interviewDone, interviewAiLoading, interviewUseRealVoice]);

  useEffect(() => {
    if (!interviewVoiceOnlyMode) return;
    if (interviewVoiceFullscreen) return; // fullscreen is manual Mic + Send
    if (interviewVoiceFullscreen && USE_ELEVENLABS_INTERVIEW) return;
    if (interviewDone || interviewAiLoading || !interviewCurrentQuestion) return;
    if (interviewVoiceAutoSpeak) return; // auto-listen starts after TTS completes
    startInterviewVoiceInput();
  }, [interviewVoiceOnlyMode, interviewDone, interviewAiLoading, interviewCurrentQuestion, interviewVoiceAutoSpeak, interviewVoiceFullscreen]);

  useEffect(() => {
    return () => {
      cancelChatTypingAnimation();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch (_e) {
          // no-op cleanup
        }
      }
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      if (voiceAudioRef.current) {
        try {
          voiceAudioRef.current.pause();
        } catch (_e) {
          // no-op cleanup
        }
      }
    };
  }, []);

  async function saveProfile(e) {
    e.preventDefault();
    try {
      const { email: _e, ...profileData } = profileDraft;
      await apiFetch("/student/profile", {
        token,
        method: "PUT",
        body: { ...profileData, cgpa: profileData.cgpa === "" ? 0 : Number(profileData.cgpa || 0) },
      });
      const updated = await apiFetch("/student/profile", { token });
      setProfile(updated || {});
      setProfileEditMode(false);
      setToast("Profile updated successfully");
    } catch (e) {
      setToast(e.message);
    }
  }

  function startEditProfile() {
    setProfileDraft({ ...profile });
    setProfileEditMode(true);
  }

  function cancelEditProfile() {
    setProfileDraft({});
    setProfileEditMode(false);
  }

async function applyJob(id) {
    try {
      const data = await apiFetch(`/student/jobs/${id}/apply`, { token, method: "POST" });
      // Band-limit policy block: backend returns 200 with blocked=true +
      // a human-readable reason so we don't trigger browser HTTP error noise.
      if (data?.blocked) {
        setToast(data.reason || "You can't apply to this job right now.");
        return;
      }
      setToast(`Application submitted. Match: ${data.matchPercentage}%`);
      await load();
    } catch (e) {
      setToast(e.message);
    }
  }

  async function submitAssessment() {
    try {
      const data = await apiFetch(`/student/assessments/${activeAssessment.id}/attempt`, {
        token,
        method: "POST",
        body: { answers: assessmentAnswers },
      });
      setAssessmentResult(data);
    } catch (e) {
      setToast(e.message);
    }
  }

  async function generateJobAssessment(job) {
    setJobAssessSelectedJob(job);
    setJobAssessQuestions([]);
    setJobAssessAnswers({});
    setJobAssessResult(null);
    setJobAssessId(null);
    setJobAssessReviewMode(false);
    setJobAssessLoading(true);
    setJobAssessView("taking");
    try {
      const data = await apiFetch(`/student/jobs/${job.id}/assessment/generate`, {
        token,
        method: "POST",
      });
      setJobAssessQuestions(data.questions || []);
      setJobAssessId(data.assessmentId || null);
      setJobAssessAnswers(data.answers || {});
      if (data.isSubmitted) {
        setJobAssessReviewMode(true);
        setJobAssessResult({
          score: Number(data.score || 0),
          total: (data.questions || []).length,
          breakdown: data.breakdown || [],
          isSubmitted: true,
        });
        setJobAssessView("result");
      }
    } catch (e) {
      setToast(e.message);
      setJobAssessView("list");
    } finally {
      setJobAssessLoading(false);
    }
  }

  async function submitJobAssessment() {
    if (!jobAssessSelectedJob || !jobAssessId) return;
    try {
      const data = await apiFetch(`/student/jobs/${jobAssessSelectedJob.id}/assessment/submit`, {
        token,
        method: "POST",
        body: { assessmentId: jobAssessId, answers: jobAssessAnswers },
      });
      setJobAssessResult(data);
      setJobAssessReviewMode(true);
      await load();
      setJobAssessView("result");
    } catch (e) {
      setToast(e.message);
    }
  }

  async function askBot(e) {
    e?.preventDefault();
    if (!ask.trim()) return;
    const question = ask.trim();
    setAsk("");
    cancelChatTypingAnimation();

    // Abort any in-flight stream so a new question can't race with an old one.
    if (chatAbortRef.current) {
      try { chatAbortRef.current.abort(); } catch (_) {}
    }
    const abortController = new AbortController();
    chatAbortRef.current = abortController;

    // Finalize any previously-streaming assistant bubble so its ReasoningPanel
    // collapses and the blinking cursor stops when a new question interrupts it.
    const finalizedHistory = chatHistory.map((m) =>
      m.role === "assistant" && m.isStreaming ? { ...m, isStreaming: false } : m
    );
    const nextHistory = [...finalizedHistory, { role: "user", content: question }];
    setChatHistory([
      ...nextHistory,
      { role: "assistant", content: "", reasoning: "", isStreaming: true, isTyping: false },
    ]);
    setChatLoading(true);
    setTimeout(() => chatBottomRef.current?.scrollIntoView({ behavior: "smooth" }), 50);

    const patchLastAssistant = (patch) => {
      setChatHistory((prev) => {
        const next = [...prev];
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (next[i].role === "assistant") {
            next[i] = { ...next[i], ...patch };
            break;
          }
        }
        return next;
      });
    };

    let contentAcc = "";       // full text received from the backend so far
    let reasoningAcc = "";
    let displayedLen = 0;      // characters already rendered to the bubble
    let streamEnded = false;
    let typerTimer = null;

    // The backend tends to deliver whole sentences in one SSE frame, which
    // makes the bubble "pop" instead of typing. We drain `contentAcc` into
    // the rendered state a few chars at a time on a short timer so the user
    // sees a smooth typing animation. Step size scales with backlog so we
    // never fall meaningfully behind the stream.
    const typerDone = new Promise((resolve) => {
      const tick = () => {
        typerTimer = null;
        if (abortController.signal.aborted) {
          resolve();
          return;
        }
        const remaining = contentAcc.length - displayedLen;
        if (remaining <= 0) {
          if (streamEnded) { resolve(); return; }
          typerTimer = setTimeout(tick, 35);
          return;
        }
        let step = 1;
        if (remaining > 40) step = 2;
        if (remaining > 120) step = 4;
        if (remaining > 300) step = 8;
        if (remaining > 800) step = Math.max(16, Math.ceil(remaining / 40));
        displayedLen = Math.min(contentAcc.length, displayedLen + step);
        patchLastAssistant({ content: contentAcc.slice(0, displayedLen) });
        chatBottomRef.current?.scrollIntoView({ behavior: "auto" });
        typerTimer = setTimeout(tick, 22);
      };
      typerTimer = setTimeout(tick, 0);
    });

    try {
      const apiHistory = nextHistory.slice(-10).map((m) => ({ role: m.role, content: m.content }));
      await apiStream("/chatbot/ask-stream", {
        token,
        method: "POST",
        body: { question, history: apiHistory },
        signal: abortController.signal,
        onReasoning: (delta) => {
          reasoningAcc += delta;
          patchLastAssistant({ reasoning: reasoningAcc });
        },
        onChunk: (delta) => {
          // Append to the target; the typer loop is what actually renders.
          contentAcc += delta;
        },
      });

      streamEnded = true;
      await typerDone;

      const finalContent = normalizeChatResponse(contentAcc) || "I couldn't generate a response.";
      patchLastAssistant({ content: finalContent, isStreaming: false });
    } catch (err) {
      streamEnded = true;
      if (typerTimer) { clearTimeout(typerTimer); typerTimer = null; }
      if (abortController.signal.aborted) return;
      patchLastAssistant({
        content: `Sorry, I couldn't process that. ${err.message}`,
        isStreaming: false,
      });
    } finally {
      if (chatAbortRef.current === abortController) chatAbortRef.current = null;
      setChatLoading(false);
      setTimeout(() => chatBottomRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  }

  function startInterviewRoom(jobId) {
    stopInterviewVoiceInput();
    stopInterviewAiVoicePlayback();
    suppressNextAutoSpeakRef.current = false;
    setInterviewVoiceAutoSpeak(true);
    setInterviewUseRealVoice(true);
    setInterviewVoiceOnlyMode(interviewVoiceSupported);
    setInterviewJobId(jobId);
    setInterviewCurrentQuestion("");
    setInterviewDraft("");
    setInterviewHistory([]);
    setInterviewFinalFeedback("");
    setInterviewDone(false);
    pendingVoiceAnswerRef.current = "";
    setActive("Interview Room");
    startLiveInterviewForJob(jobId);
  }

  async function startLiveInterviewForJob(jobId, { forceNew = false } = {}) {
    if (!jobId) {
      setToast("Choose an interview job first.");
      return null;
    }
    if (liveInterviewStartInFlightRef.current) {
      return null;
    }
    try {
      liveInterviewStartInFlightRef.current = true;
      setInterviewAiLoading(true);
      const data = await apiFetch("/student/interview/live", {
        token,
        method: "POST",
        body: {
          jobId,
          history: [],
          forceNew,
        },
      });
      setInterviewJobId(jobId);
      setInterviewCurrentQuestion(data.nextQuestion || "");
      setInterviewHistory(Array.isArray(data.history) ? data.history : []);
      setInterviewDraft("");
      setInterviewFinalFeedback(data.finalFeedback || "");
      const isDone = Boolean(data.done);
      setInterviewDone(isDone);
      if (isDone) pendingVoiceAnswerRef.current = "";
      if (!isDone && String(data.nextQuestion || "").trim() && interviewVoiceFullscreen) {
        // Ensure the first/next question is actually spoken in fullscreen mode.
        await playInterviewAiVoice(String(data.nextQuestion || "").trim(), { startListeningAfter: false });
      }
      if (forceNew && !isDone) {
        setToast("Interview restarted from the beginning.");
      }
      if (isDone) {
        await stopElevenLabsInterview();
        setInterviewVoiceFullscreen(false);
        setToast("Interview completed. Thank you for your time.");
      }
      return data;
    } catch (e) {
      const msg = String(e?.message || "");
      if (msg.toLowerCase().includes("already completed")) {
        setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, interviewCompleted: true } : j)));
        setInterviewDone(true);
      }
      setToast(e.message);
      return null;
    } finally {
      liveInterviewStartInFlightRef.current = false;
      setInterviewAiLoading(false);
    }
  }

  async function sendLiveInterviewAnswer(answerText) {
    if (liveInterviewTurnInFlightRef.current) {
      return;
    }
    if (!interviewCurrentQuestion.trim()) {
      setToast("Select an interview job first.");
      return;
    }
    if (interviewDone) {
      setToast("Interview is complete for this job.");
      return;
    }

    if (!String(answerText || "").trim()) {
      setToast("Type your answer before sending.");
      return;
    }

    const cleanedAnswer = String(answerText || "").trim();
    stopInterviewVoiceInput();
    const nextHistory = [
      ...interviewHistory,
      {
        question: interviewCurrentQuestion,
        answer: cleanedAnswer,
      },
    ];

    try {
      liveInterviewTurnInFlightRef.current = true;
      setInterviewAiLoading(true);
      const data = await apiFetch("/student/interview/live", {
        token,
        method: "POST",
        body: {
          jobId: interviewJobId,
          history: nextHistory,
        },
      });
      setInterviewHistory(Array.isArray(data.history) ? data.history : nextHistory);
      setInterviewDraft("");
      setInterviewCurrentQuestion(data.nextQuestion || "");
      setInterviewFinalFeedback(data.finalFeedback || "");
      const isDone = Boolean(data.done);
      setInterviewDone(isDone);
      if (isDone) pendingVoiceAnswerRef.current = "";
      if (isDone) {
        await stopElevenLabsInterview();
        setInterviewVoiceFullscreen(false);
        setToast("Interview completed. Thank you for your time.");
      }
    } catch (e) {
      const msg = String(e?.message || "");
      if (msg.toLowerCase().includes("already completed")) {
        setJobs((prev) => prev.map((j) => (j.id === interviewJobId ? { ...j, interviewCompleted: true } : j)));
        setInterviewDone(true);
      }
      setToast(e.message);
    } finally {
      liveInterviewTurnInFlightRef.current = false;
      setInterviewAiLoading(false);
    }
  }

  async function sendLiveInterviewMessage(e) {
    e?.preventDefault();
    await sendLiveInterviewAnswer(interviewDraft);
  }

  async function resumeInterviewSession() {
    if (!interviewJobId) {
      setToast("Choose an interview job first.");
      return;
    }
    await startLiveInterviewForJob(interviewJobId, { forceNew: false });
  }

  async function restartInterviewSession() {
    if (!interviewJobId) {
      setToast("Choose an interview job first.");
      return;
    }
    setInterviewCurrentQuestion("");
    setInterviewDraft("");
    setInterviewHistory([]);
    setInterviewFinalFeedback("");
    setInterviewDone(false);
    suppressNextAutoSpeakRef.current = false;
    pendingVoiceAnswerRef.current = "";
    await startLiveInterviewForJob(interviewJobId, { forceNew: true });
  }

  function speakInterviewQuestion() {
    if (!interviewCurrentQuestion.trim()) {
      setToast("No current AI question to speak.");
      return;
    }
    playInterviewAiVoice(interviewCurrentQuestion, { startListeningAfter: false });
  }

  function stopInterviewAiVoicePlayback() {
    if (voiceAudioRef.current) {
      try {
        voiceAudioRef.current.pause();
      } catch (_e) {
        // no-op
      }
      voiceAudioRef.current = null;
    }
    setInterviewAiSpeaking(false);
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }

  async function playInterviewAiVoice(text, { startListeningAfter = false } = {}) {
    if (!String(text || "").trim()) return;

    stopInterviewAiVoicePlayback();

    if (interviewUseRealVoice) {
      try {
        const response = await fetch(`${API_URL}/voice/interview-tts`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text, voiceProfile: "indian_female" }),
        });

        if (response.ok) {
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          voiceAudioRef.current = audio;
          setInterviewAiSpeaking(true);
          if (interviewVoiceFullscreen) setElStatus("speaking");
          audio.onended = () => {
            URL.revokeObjectURL(url);
            voiceAudioRef.current = null;
            setInterviewAiSpeaking(false);
            if (interviewVoiceFullscreen && !interviewDone) {
              setElStatus(startListeningAfter ? "listening" : "connected");
            }
            if (startListeningAfter && !interviewDone && !interviewAiLoading) {
              setTimeout(() => startInterviewVoiceInput(), 120);
            }
          };
          await audio.play();
          return;
        }
        // Backend returned non-OK (likely 502 — Riva function-id 404 for this
        // account). Disable real-voice for the rest of this session so we
        // don't burn fetch latency on every question, and surface it once so
        // the user knows the browser voice is kicking in as a fallback.
        let reason = "";
        try {
          const errBody = await response.json();
          reason = errBody?.message || `HTTP ${response.status}`;
        } catch (_) {
          reason = `HTTP ${response.status}`;
        }
        console.warn("[interview-tts] Riva failed, falling back to browser voice:", reason);
        setInterviewUseRealVoice(false);
        setToast("Using browser voice — server TTS unavailable. Check NVIDIA_TTS_FUNCTION_ID.");
      } catch (err) {
        console.warn("[interview-tts] Riva fetch error, falling back:", err?.message || err);
        setInterviewUseRealVoice(false);
        setToast("Using browser voice — server TTS unreachable.");
      }
    }

    if (typeof window === "undefined" || !window.speechSynthesis) {
      setToast("Voice playback is not supported in this browser.");
      return;
    }

    // On first page load Chrome returns [] from getVoices() until the async
    // voice catalog finishes loading. If that happens, wait briefly for the
    // voiceschanged event — otherwise we end up picking no voice and some
    // browsers stay silent.
    const ensureVoicesLoaded = () => new Promise((resolve) => {
      const have = window.speechSynthesis.getVoices?.() || [];
      if (have.length) { resolve(have); return; }
      let settled = false;
      const onChange = () => {
        if (settled) return;
        settled = true;
        window.speechSynthesis.removeEventListener?.("voiceschanged", onChange);
        resolve(window.speechSynthesis.getVoices?.() || []);
      };
      window.speechSynthesis.addEventListener?.("voiceschanged", onChange);
      setTimeout(() => { if (!settled) { settled = true; resolve(window.speechSynthesis.getVoices?.() || []); } }, 500);
    });

    const voices = await ensureVoicesLoaded();
    const femaleNameMatch = /(female|woman|zira|heera|neha|priya|veena|raveena|samantha|susan|rachel|aria)/i;
    const chosenVoice = (
      voices.find((v) => /en-IN/i.test(v.lang) && femaleNameMatch.test(v.name))
      || voices.find((v) => /en-IN/i.test(v.lang))
      || voices.find((v) => femaleNameMatch.test(v.name))
      || voices.find((v) => /^en/i.test(v.lang))
      || voices[0]
      || null
    );

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.pitch = 1;
    if (chosenVoice) utterance.voice = chosenVoice;
    utterance.lang = chosenVoice?.lang || "en-IN";
    setInterviewAiSpeaking(true);
    if (interviewVoiceFullscreen) setElStatus("speaking");
    utterance.onend = () => {
      setInterviewAiSpeaking(false);
      if (interviewVoiceFullscreen && !interviewDone) {
        setElStatus(startListeningAfter ? "listening" : "connected");
      }
      if (startListeningAfter && !interviewDone && !interviewAiLoading) {
        setTimeout(() => startInterviewVoiceInput(), 120);
      }
    };
    utterance.onerror = (ev) => {
      console.warn("[interview-tts] browser TTS error:", ev.error || ev);
      setInterviewAiSpeaking(false);
    };
    window.speechSynthesis.cancel();
    // Chrome has a stale-queue quirk where a speak() issued immediately after
    // cancel() can be dropped. A 0ms timeout pushes it to the next tick.
    setTimeout(() => window.speechSynthesis.speak(utterance), 0);
  }

  function startInterviewVoiceInput() {
    if (typeof window === "undefined") return;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setToast("Voice input is not supported in this browser.");
      return;
    }
    if (interviewVoiceListening) return;

    const recognition = new SpeechRecognition();
    const browserLang = String((typeof navigator !== "undefined" && navigator.language) || "").trim();
    // Prefer Indian English for this audience; fallback to browser language.
    recognition.lang = browserLang || "en-IN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let silenceStopTimer = null;
    let hardStopTimer = null;
    const manualFullscreenMode = Boolean(interviewVoiceFullscreen);

    const resetSilenceTimer = () => {
      if (manualFullscreenMode) return;
      if (silenceStopTimer) clearTimeout(silenceStopTimer);
      silenceStopTimer = setTimeout(() => {
        try {
          recognition.stop();
        } catch (_e) {
          // no-op
        }
      }, 2800);
    };

    recognition.onstart = () => {
      setInterviewVoiceListening(true);
      setInterviewVoiceInterim("");
      if (interviewVoiceFullscreen && !interviewDone) setElStatus("listening");
      resetSilenceTimer();
      if (!manualFullscreenMode) {
        hardStopTimer = setTimeout(() => {
          try {
            recognition.stop();
          } catch (_e) {
            // no-op
          }
        }, 45000);
      }
    };

    let accumulatedFinal = "";
    let latestLiveText = "";

    recognition.onresult = (event) => {
      let finalChunk = "";
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const txt = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalChunk += txt;
        else interimText += txt;
      }
      if (finalChunk.trim()) {
        accumulatedFinal = `${accumulatedFinal} ${finalChunk}`.trim();
      }
      const liveText = `${accumulatedFinal} ${interimText}`.trim();
      latestLiveText = liveText;
      if (liveText) setInterviewDraft(liveText);
      setInterviewVoiceInterim(interimText.trim());
      resetSilenceTimer();
    };

    recognition.onerror = (event) => {
      if (silenceStopTimer) clearTimeout(silenceStopTimer);
      if (hardStopTimer) clearTimeout(hardStopTimer);
      setInterviewVoiceListening(false);
      if (interviewVoiceFullscreen && !interviewDone) setElStatus("connected");
      const reason = String(event?.error || "").toLowerCase();
      if (reason === "no-speech") {
        setToast("No speech detected. Please speak a little louder and try again.");
      } else if (reason && reason !== "aborted") {
        setToast(`Voice capture issue: ${reason}. Please try again.`);
      }
    };

    recognition.onnomatch = () => {
      setToast("Could not clearly understand the answer. Please repeat slowly.");
    };

    recognition.onend = () => {
      if (silenceStopTimer) clearTimeout(silenceStopTimer);
      if (hardStopTimer) clearTimeout(hardStopTimer);
      setInterviewVoiceListening(false);
      setInterviewVoiceInterim("");
      if (interviewVoiceFullscreen && !interviewDone) setElStatus("connected");
      const autoAnswer = String(accumulatedFinal || latestLiveText || interviewDraft || "").trim();
      if (autoAnswer && interviewAiLoading && !interviewDone) {
        pendingVoiceAnswerRef.current = autoAnswer;
        setToast("Answer captured. Sending to AI in a moment...");
      } else if (autoAnswer && !interviewAiLoading && !interviewDone && !interviewVoiceFullscreen) {
        sendLiveInterviewAnswer(autoAnswer);
      } else if (!autoAnswer && !interviewDone) {
        setToast("No answer was captured. Please speak again.");
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  function stopInterviewVoiceInput() {
    if (!recognitionRef.current) return;
    try {
      recognitionRef.current.stop();
    } catch (_e) {
      // no-op
    }
    setInterviewVoiceListening(false);
    setInterviewVoiceInterim("");
  }

  async function startElevenLabsInterview() {
    if (!interviewJobId) {
      setToast("Select an interview job first.");
      return;
    }
    setElError("");
    setElStatus("connecting");
    stopInterviewVoiceInput();
    stopInterviewAiVoicePlayback();

    if (!USE_ELEVENLABS_INTERVIEW) {
      try {
        let openingQuestion = String(interviewCurrentQuestion || "").trim();
        if (!openingQuestion && !interviewDone) {
          suppressNextAutoSpeakRef.current = true;
          const data = await startLiveInterviewForJob(interviewJobId);
          openingQuestion = String(data?.nextQuestion || "").trim();
        }

        if (interviewDone) {
          setElStatus("ended");
          return;
        }

        setElStatus("connected");
        if (openingQuestion) {
          await playInterviewAiVoice(openingQuestion, { startListeningAfter: false });
        }
      } catch (err) {
        setElError(err.message || "Failed to start interview voice mode");
        setElStatus("idle");
      }
      return;
    }

    voiceInterviewHistoryRef.current = [];
    lastAgentPromptRef.current = "";

    try {
      const data = await apiFetch("/voice/interview-conv-url", {
        token,
        method: "POST",
        body: { jobId: interviewJobId },
      });

      const pickText = (payload) => {
        const candidates = [
          payload?.message,
          payload?.text,
          payload?.transcript,
          payload?.content,
          payload?.utterance,
          payload?.event?.text,
          payload?.event?.message,
        ];
        for (const c of candidates) {
          const t = String(c || "").trim();
          if (t) return t;
        }
        return "";
      };

      const pickRole = (payload) => {
        const raw = `${payload?.role || payload?.source || payload?.speaker || payload?.type || ""}`.toLowerCase();
        if (/(agent|assistant|ai|bot)/.test(raw)) return "agent";
        if (/(user|human|student|candidate|client)/.test(raw)) return "user";
        return "unknown";
      };

      const conv = await Conversation.startSession({
        signedUrl: data.signedUrl,
        onConnect: () => setElStatus("connected"),
        onDisconnect: () => {
          elConvRef.current = null;
          setElStatus("ended");
        },
        onModeChange: ({ mode }) => {
          setElStatus(mode === "speaking" ? "speaking" : "listening");
        },
        onMessage: (payload) => {
          const text = pickText(payload);
          const role = pickRole(payload);
          if (!text) return;

          if (role === "agent") {
            lastAgentPromptRef.current = text;
            return;
          }

          if (role === "user") {
            const q = String(lastAgentPromptRef.current || "").trim();
            if (q) {
              voiceInterviewHistoryRef.current = [
                ...voiceInterviewHistoryRef.current,
                { question: q, answer: text },
              ].slice(0, 12);
            }
          }
        },
        onError: (msg) => {
          setElError(String(msg || "Voice agent error"));
          setElStatus("idle");
        },
      });

      elConvRef.current = conv;
    } catch (err) {
      setElError(err.message || "Failed to start interview voice mode");
      setElStatus("idle");
    }
  }

  async function stopElevenLabsInterview({ saveAnalysis = false } = {}) {
    if (!USE_ELEVENLABS_INTERVIEW) {
      stopInterviewVoiceInput();
      stopInterviewAiVoicePlayback();
      setElStatus("idle");
      setElError("");
      return;
    }

    if (elConvRef.current) {
      try { await elConvRef.current.endSession(); } catch (_e) { /* no-op */ }
      elConvRef.current = null;
    }
    stopInterviewVoiceInput();
    stopInterviewAiVoicePlayback();

    if (saveAnalysis && interviewJobId) {
      try {
        const capturedHistory = Array.isArray(voiceInterviewHistoryRef.current)
          ? voiceInterviewHistoryRef.current
          : [];

        const data = await apiFetch("/voice/interview/finalize", {
          token,
          method: "POST",
          body: {
            jobId: interviewJobId,
            history: capturedHistory,
            finalFeedback: "Voice interview completed. Thank you for your time.",
          },
        });

        setInterviewHistory(capturedHistory);
        setInterviewFinalFeedback("Voice interview completed. Thank you for your time.");
        setInterviewDone(true);
        if (data?.saved) {
          setToast("Interview analysis saved via Claude SDK.");
        }
      } catch (err) {
        setToast(err.message || "Failed to save interview analysis.");
      }
    }

    setElStatus("idle");
    setElError("");
  }

  async function beginFullscreenVoiceSession() {
    setInterviewVoiceFullscreen(true);
    await startElevenLabsInterview();
  }

  async function closeFullscreenVoiceSession() {
    setInterviewVoiceFullscreen(false);
    await stopElevenLabsInterview({ saveAnalysis: true });
  }

  useEffect(() => {
    if (!interviewVoiceFullscreen) return;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        closeFullscreenVoiceSession();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [interviewVoiceFullscreen]);

  useEffect(() => {
    if (active === "Interview Room") return;
    setInterviewVoiceFullscreen(false);
    stopInterviewVoiceInput();
    stopInterviewAiVoicePlayback();
    stopElevenLabsInterview();
  }, [active]);

  useEffect(() => {
    if (!interviewJobId) return;
    const selected = jobs.find((j) => j.id === interviewJobId);
    if (!selected) return;
    if (!selected.interviewCompleted) return;
    setInterviewJobId(null);
    setInterviewCurrentQuestion("");
    setInterviewDraft("");
    setInterviewHistory([]);
    setInterviewFinalFeedback("");
    setInterviewDone(false);
    setInterviewVoiceFullscreen(false);
  }, [jobs, interviewJobId]);

  const interviewOpenJobs = jobs.filter(
    (j) => String(j.application_status || "").toLowerCase() === "interview" && !Boolean(j.interviewCompleted)
  );

  const latestInterviewAnswer = String(
    interviewHistory.length ? interviewHistory[interviewHistory.length - 1]?.answer || "" : ""
  ).trim();
  const liveInterviewAnswer = String(interviewVoiceInterim || interviewDraft || "").trim();
  const interviewAnswerLabel = liveInterviewAnswer
    ? (interviewVoiceListening ? "Your answer (live)" : "Your answer")
    : (latestInterviewAnswer ? "Your last answer" : "");
  const interviewAnswerText = liveInterviewAnswer || latestInterviewAnswer;

  return (
    <div className="app-bg">
      <div className="page-grid">
        <Sidebar label="Student Panel" user={user} onLogout={onLogout}>
          {tabs.map((tab) => (
            <button
              key={tab}
              className={active === tab ? "tab active" : "tab"}
              onClick={() => {
                if (!isProfileComplete && tab !== "Profile") {
                  setToast("Complete your profile first to unlock other sections.");
                  return;
                }
                setActive(tab);
              }}
              disabled={!isProfileComplete && tab !== "Profile"}
            >
              {tab}
            </button>
          ))}
        </Sidebar>

        <section className="content panel">
          {toast && <p className="toast">{toast}</p>}
          {!loading && !isProfileComplete && (
            <p className="toast">Complete your profile details to access jobs, results, and chatbot.</p>
          )}
          {loading ? (
            <p className="sub">Loading data...</p>
          ) : (
            <>
              {active === "Profile" && (
                <div className="stack" style={{ gap: "1.25rem" }}>

                  {/* ── Header card ── */}
                  <div style={{
                    background: "linear-gradient(135deg, var(--brand) 0%, var(--brand-2) 100%)",
                    borderRadius: "var(--radius-lg)",
                    padding: "1.75rem",
                    display: "flex",
                    alignItems: "center",
                    gap: "1.25rem",
                    color: "#fff",
                  }}>
                    <div style={{
                      width: 64, height: 64, borderRadius: "50%",
                      background: "rgba(255,255,255,0.2)",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: "1.5rem", fontWeight: 700, flexShrink: 0,
                      backdropFilter: "blur(4px)",
                    }}>
                      {(profile.name || user.name || "?")[0].toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <h2 style={{ color: "#fff", margin: 0, fontSize: "1.25rem" }}>{profile.name || "—"}</h2>
                      <p style={{ color: "rgba(255,255,255,0.8)", fontSize: "0.875rem", marginTop: "0.2rem" }}>{user.email}</p>
                      {profile.branch && (
                        <p style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.8rem", marginTop: "0.15rem" }}>
                          {profile.branch}{profile.cgpa ? ` · CGPA ${Number(profile.cgpa).toFixed(2)}` : ""}
                        </p>
                      )}
                    </div>
                    {/* Verification badge */}
                    {profile.verification_status === "approved" && (
                      <div style={{ background: "rgba(5,150,105,0.25)", border: "1px solid rgba(5,150,105,0.5)", borderRadius: "999px", padding: "0.35rem 0.9rem", fontSize: "0.78rem", fontWeight: 700, color: "#d1fae5", flexShrink: 0 }}>
                        ✓ Verified
                      </div>
                    )}
                    {profile.verification_status === "pending" && (
                      <div style={{ background: "rgba(217,119,6,0.25)", border: "1px solid rgba(217,119,6,0.5)", borderRadius: "999px", padding: "0.35rem 0.9rem", fontSize: "0.78rem", fontWeight: 700, color: "#fef3c7", flexShrink: 0 }}>
                        ⏳ Pending
                      </div>
                    )}
                    {(profile.verification_status === "rejected" || profile.verification_status === "not_submitted") && (
                      <div style={{ background: "rgba(220,38,38,0.2)", border: "1px solid rgba(220,38,38,0.4)", borderRadius: "999px", padding: "0.35rem 0.9rem", fontSize: "0.78rem", fontWeight: 700, color: "#fecaca", flexShrink: 0 }}>
                        {profile.verification_status === "rejected" ? "✕ Declined" : "○ Not Verified"}
                      </div>
                    )}
                  </div>

                  {/* ── Verification notice (only when not approved) ── */}
                  {profile.verification_status !== "approved" && (
                    <div style={{
                      borderRadius: "var(--radius)",
                      padding: "0.875rem 1.1rem",
                      fontSize: "0.875rem",
                      display: "flex", alignItems: "flex-start", gap: "0.6rem",
                      ...(profile.verification_status === "pending"
                        ? { background: "var(--warning-soft)", border: "1px solid #fde68a", color: "#92400e" }
                        : profile.verification_status === "rejected"
                        ? { background: "var(--danger-soft)", border: "1px solid #fca5a5", color: "#991b1b" }
                        : { background: "var(--brand-soft)", border: "1px solid #bfdbfe", color: "#1e40af" }),
                    }}>
                      <span style={{ fontSize: "1rem", flexShrink: 0 }}>
                        {profile.verification_status === "pending" ? "⏳" : profile.verification_status === "rejected" ? "✕" : "ℹ"}
                      </span>
                      <div>
                        {profile.verification_status === "pending" && <><strong>Awaiting verification.</strong> The placement department will review your CGPA and branch.</>}
                        {profile.verification_status === "rejected" && <><strong>Profile declined.</strong>{profile.verification_notes ? ` Reason: ${profile.verification_notes}.` : ""} Update your CGPA or branch and save to re-submit.</>}
                        {profile.verification_status === "not_submitted" && <><strong>Not yet verified.</strong> Fill in your Branch and CGPA then save — it will be sent for approval automatically.</>}
                      </div>
                    </div>
                  )}

                  {/* ── Stats row ── */}
                  <div className="metric-grid">
                    <div className="metric-card"><p>Open Jobs</p><h3>{metrics.jobs}</h3></div>
                    <div className="metric-card"><p>Results</p><h3>{metrics.results}</h3></div>
                    <div className="metric-card"><p>Profile</p><h3>{isProfileComplete ? "Complete" : "Incomplete"}</h3></div>
                  </div>

                  {/* ── View mode ── */}
                  {!profileEditMode && (
                    <div style={{ background: "var(--panel)", border: "1px solid var(--stroke)", borderRadius: "var(--radius-lg)", overflow: "hidden" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "1rem 1.25rem", borderBottom: "1px solid var(--stroke)" }}>
                        <h3 style={{ margin: 0 }}>Profile Details</h3>
                        <button className="btn" onClick={startEditProfile} style={{ gap: "0.4rem" }}>
                          ✏ Edit Profile
                        </button>
                      </div>
                      {profile.passport_photo && (
                        <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid var(--stroke)" }}>
                          <img src={profile.passport_photo} alt="Passport"
                            style={{ width: 96, height: 120, objectFit: "cover", border: "1px solid var(--stroke)", borderRadius: 6 }} />
                        </div>
                      )}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 0 }}>
                        {[
                          { label: "Full Name", value: profile.name },
                          { label: "Email", value: user.email },
                          { label: "Degree Level", value: profile.degree_level },
                          { label: "Batch", value: profile.batch },
                          ...templateFields.map((f) => ({ label: f.field_label, value: profile[f.field_key] })),
                        ].map((item, idx) => (
                          <div key={idx} style={{
                            padding: "0.875rem 1.25rem",
                            borderRight: "1px solid var(--stroke)",
                            borderBottom: "1px solid var(--stroke)",
                          }}>
                            <p style={{ fontSize: "0.72rem", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--muted)", marginBottom: "0.3rem" }}>{item.label}</p>
                            <p style={{ fontSize: "0.9375rem", color: item.value ? "var(--ink)" : "var(--muted)", wordBreak: "break-word", whiteSpace: "pre-wrap" }}>
                              {item.value || "—"}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ── Edit mode ── */}
                  {profileEditMode && (
                    <div style={{ background: "var(--panel)", border: "1px solid var(--stroke)", borderRadius: "var(--radius-lg)", overflow: "hidden" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "1rem 1.25rem", borderBottom: "1px solid var(--stroke)" }}>
                        <h3 style={{ margin: 0 }}>Edit Profile</h3>
                        <button className="btn" onClick={cancelEditProfile}>✕ Cancel</button>
                      </div>
                      <form onSubmit={saveProfile} style={{ padding: "1.25rem", display: "grid", gap: "1rem" }}>
                        <div className="input-grid">
                          <label>
                            Full Name *
                            <input
                              value={profileDraft.name || ""}
                              onChange={(e) => setProfileDraft({ ...profileDraft, name: e.target.value })}
                              required
                            />
                          </label>
                          <label>
                            Email
                            <input value={user.email || ""} readOnly style={{ opacity: 0.6 }} />
                          </label>
                          <label>
                            Degree Level
                            <select
                              value={profileDraft.degree_level || ""}
                              onChange={(e) => setProfileDraft({ ...profileDraft, degree_level: e.target.value })}
                            >
                              <option value="">Select</option>
                              <option value="UG">UG (Undergraduate)</option>
                              <option value="PG">PG (Postgraduate)</option>
                            </select>
                          </label>
                          <label>
                            Batch (graduation year)
                            <input
                              type="text"
                              placeholder="e.g. 2026"
                              value={profileDraft.batch || ""}
                              onChange={(e) => setProfileDraft({ ...profileDraft, batch: e.target.value })}
                            />
                          </label>
                          <label style={{ gridColumn: "1 / -1" }}>
                            Passport-size Photo
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                const f = e.target.files && e.target.files[0];
                                if (!f) return;
                                if (f.size > 5 * 1024 * 1024) {
                                  setToast("Photo too large (max 5 MB).");
                                  return;
                                }
                                const reader = new FileReader();
                                reader.onload = () => {
                                  setProfileDraft({ ...profileDraft, passport_photo: String(reader.result || "") });
                                };
                                reader.readAsDataURL(f);
                              }}
                            />
                            {profileDraft.passport_photo && (
                              <img
                                src={profileDraft.passport_photo}
                                alt="Passport preview"
                                style={{ marginTop: "0.5rem", width: 96, height: 120, objectFit: "cover", border: "1px solid var(--stroke)", borderRadius: 6 }}
                              />
                            )}
                          </label>
                        </div>
                        <div className="input-grid">
                          {templateFields.map((f) => {
                            // Branch and CGPA are set by the placement admin
                            // when the student is on-boarded — students should
                            // not be able to edit them. Email is already
                            // readonly above.
                            const locked = f.field_key === "branch" || f.field_key === "cgpa";
                            return (
                              <label
                                key={f.field_key}
                                style={f.field_type === "textarea" ? { gridColumn: "1 / -1" } : {}}
                              >
                                {f.field_label}{f.required && " *"}{locked && " (set by placement)"}
                                {f.field_type === "textarea" ? (
                                  <textarea
                                    value={profileDraft[f.field_key] || ""}
                                    onChange={(e) => setProfileDraft({ ...profileDraft, [f.field_key]: e.target.value })}
                                    readOnly={locked}
                                    style={locked ? { opacity: 0.6, cursor: "not-allowed" } : undefined}
                                  />
                                ) : (
                                  <input
                                    type={f.field_type === "number" ? "number" : "text"}
                                    step={f.field_type === "number" ? "0.01" : undefined}
                                    value={profileDraft[f.field_key] || ""}
                                    onChange={(e) => setProfileDraft({ ...profileDraft, [f.field_key]: e.target.value })}
                                    readOnly={locked}
                                    style={locked ? { opacity: 0.6, cursor: "not-allowed" } : undefined}
                                  />
                                )}
                              </label>
                            );
                          })}
                        </div>
                        <div style={{ display: "flex", gap: "0.75rem", paddingTop: "0.25rem" }}>
                          <button type="submit" className="btn btn-main">Save Changes</button>
                          <button type="button" className="btn" onClick={cancelEditProfile}>Cancel</button>
                        </div>
                      </form>
                    </div>
                  )}

                </div>
              )}

              {active === "Resume" && (
                <ResumeView
                  fields={templateFields}
                  profileData={{ ...profile, email: user.email }}
                />
              )}

              {active === "Senior Feedback" && (
                <div className="stack" onMouseEnter={() => { if (!seniorFeedback.length) loadSeniorFeedback(); }}>
                  <div className="card stack">
                    <h3>Share feedback for juniors</h3>
                    <p className="sub">Seniors who interviewed or got placed: leave tips for the next batch.</p>
                    <form className="stack" onSubmit={submitSeniorFeedback}>
                      <div className="grid-2">
                        <input
                          placeholder="Your batch (e.g. 2025)"
                          value={seniorFeedbackForm.batch}
                          onChange={(e) => setSeniorFeedbackForm({ ...seniorFeedbackForm, batch: e.target.value })}
                        />
                        <input
                          placeholder="Company (optional)"
                          value={seniorFeedbackForm.company}
                          onChange={(e) => setSeniorFeedbackForm({ ...seniorFeedbackForm, company: e.target.value })}
                        />
                      </div>
                      <textarea
                        rows={4}
                        placeholder="Interview experience, prep tips, what to expect…"
                        value={seniorFeedbackForm.content}
                        onChange={(e) => setSeniorFeedbackForm({ ...seniorFeedbackForm, content: e.target.value })}
                      />
                      <button className="btn btn-main">Post Feedback</button>
                    </form>
                  </div>
                  <div className="card stack">
                    <div className="section-head">
                      <h3>Feedback from seniors</h3>
                      <button className="btn" onClick={loadSeniorFeedback}>Refresh</button>
                    </div>
                    {!seniorFeedback.length && <p className="sub">No feedback yet. Be the first to share.</p>}
                    {seniorFeedback.map((f) => (
                      <article key={f.id} className="card" style={{ background: "var(--panel-2, #fafafa)" }}>
                        <p style={{ margin: 0 }}><strong>{f.author_name}</strong>
                          {f.batch ? ` · Batch ${f.batch}` : ""}
                          {f.company ? ` · ${f.company}` : ""}
                        </p>
                        <p style={{ whiteSpace: "pre-wrap", marginTop: "0.5rem" }}>{f.content}</p>
                        <p className="sub" style={{ marginTop: "0.4rem" }}>
                          {new Date(f.created_at).toLocaleString()}
                        </p>
                      </article>
                    ))}
                  </div>
                </div>
              )}

              {active === "Jobs" && (
                <div className="jobs-shell stack">
                  {profile.verification_status !== "approved" && (
                    <div style={{ background: "#fff3cd", border: "1px solid #ffc107", borderRadius: "8px", padding: "0.75rem 1rem", marginBottom: "0.5rem" }}>
                      <strong>Profile not verified.</strong> The placement department must approve your CGPA and branch before you can apply for any job.
                      {profile.verification_status === "not_submitted" && " Go to the Profile tab and request verification."}
                      {profile.verification_status === "pending" && " Your request is pending approval."}
                      {profile.verification_status === "rejected" && " Your profile was rejected. Check the Profile tab for details and re-submit."}
                    </div>
                  )}
                  <div className="jobs-hero">
                    <div className="jobs-hero-copy">
                      <p className="eyebrow">Student Opportunity Board</p>
                      <h3>Jobs matched to your profile</h3>
                      <p className="sub">
                        Review eligibility first, then prioritize roles with the strongest match score and the smallest skill gap.
                      </p>
                    </div>

                    <div className="jobs-summary-grid">
                      <article className="jobs-summary-card jobs-summary-card-primary">
                        <span>Total Openings</span>
                        <strong>{jobInsights.total}</strong>
                        <small>Roles currently published for students.</small>
                      </article>
                      <article className="jobs-summary-card">
                        <span>Eligible Now</span>
                        <strong>{jobInsights.eligible}</strong>
                        <small>{jobInsights.ineligible} roles need profile or criteria improvement.</small>
                      </article>
                      <article className="jobs-summary-card">
                        <span>Top Match</span>
                        <strong>{jobInsights.topMatch}%</strong>
                        <small>{jobInsights.strongMatches} roles are at or above 75% match.</small>
                      </article>
                    </div>
                  </div>

                  {!jobs.length && <EmptyState title="No jobs right now" subtitle="New company postings will appear here." />}
                  {!!jobs.length && (
                    <div className="jobs-board">
                      {jobs.map((job) => {
                        const semantic = semanticMatches[job.id];
                        const semanticPending = Boolean(semanticLoading[job.id]);
                        const matchScore = Math.max(
                          0,
                          Math.min(100, Number(semantic?.matchPercent ?? job.matchPercentage ?? 0)),
                        );
                        const matchSource = semantic ? "ai" : "keyword";
                        const isEligible = job.isEligible !== false;
                        const hasApplied = job.hasApplied === true;
                        const applicationStatusRaw = hasApplied ? String(job.application_status || "applied") : "";
                        const applicationStatusLabel = applicationStatusRaw
                          ? applicationStatusRaw.charAt(0).toUpperCase() + applicationStatusRaw.slice(1)
                          : "";
                        const interviewCompleted = Boolean(job.interviewCompleted);
                        const applicationStatusTone = applicationStatusRaw === "selected"
                          ? "job-status-notice-selected"
                          : applicationStatusRaw === "rejected"
                          ? "job-status-notice-rejected"
                          : applicationStatusRaw === "shortlisted" || applicationStatusRaw === "interview"
                          ? "job-status-notice-progress"
                          : "job-status-notice-applied";
                        const requiredSkills = parseList(job.required_skills);
                        const eligibleBranches = parseList(job.eligible_branches);
                        const skillGap = semantic?.missingSkills?.length
                          ? semantic.missingSkills
                          : (Array.isArray(job.skillGap) ? job.skillGap : []);
                        const matchedSkills = Array.isArray(semantic?.matchedSkills) ? semantic.matchedSkills : [];
                        const semanticSummary = semantic?.summary || "";
                        const semanticRecommendation = semantic?.recommendation || "";
                        const shortDescription = String(job.description || "")
                          .replace(/\s+/g, " ")
                          .trim()
                          .slice(0, 120);
                        const isExpanded = expandedJobId === job.id;

                        return (
                          <article
                            key={job.id}
                            className={isEligible ? "job-card-spotlight" : "job-card-spotlight job-card-blocked"}
                          >
                            <button
                              type="button"
                              className={isExpanded ? "job-card-toggle job-card-toggle-expanded" : "job-card-toggle"}
                              onClick={() => setExpandedJobId((current) => (current === job.id ? null : job.id))}
                              aria-expanded={isExpanded}
                            >
                              <div className="job-card-topline">
                                <span className="job-company-chip">{job.company_name}</span>
                                <span className={hasApplied ? "job-status job-status-applied" : isEligible ? "job-status job-status-open" : "job-status job-status-closed"}>
                                  {hasApplied ? applicationStatusLabel : isEligible ? "Eligible" : "Not Eligible"}
                                </span>
                              </div>

                              {hasApplied && (
                                <div className={`job-status-notice ${applicationStatusTone}`}>
                                  Application Status: {applicationStatusLabel}
                                </div>
                              )}

                              <div className="job-card-head">
                                <div className="job-card-titleblock">
                                  <h4>{job.title}</h4>
                                  <p>{job.location || "Location not specified"}</p>
                                </div>

                                <div
                                  className="job-score-box job-score-box--tooltippable"
                                  tabIndex={matchSource === "ai" ? 0 : -1}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span>
                                    Match
                                    {matchSource === "ai" && <span className="job-match-ai-tag">AI</span>}
                                    {semanticPending && <span className="job-match-ai-tag job-match-ai-tag--pending" title="Computing semantic match…">…</span>}
                                  </span>
                                  <strong>{matchScore}%</strong>
                                  {matchSource === "ai" && (semantic?.missingSkills?.length || semanticSummary || semanticRecommendation) && (
                                    <div className="job-match-popover" role="tooltip">
                                      {semanticSummary && (
                                        <p className="job-match-popover__summary">{semanticSummary}</p>
                                      )}
                                      {!!semantic.missingSkills?.length && (
                                        <>
                                          <p className="job-match-popover__label">Skill gap ({semantic.missingSkills.length})</p>
                                          <div className="job-match-popover__chips">
                                            {semantic.missingSkills.slice(0, 8).map((s) => (
                                              <span key={`pop-${job.id}-${s}`} className="job-match-popover__chip">{s}</span>
                                            ))}
                                            {semantic.missingSkills.length > 8 && (
                                              <span className="job-match-popover__more">+{semantic.missingSkills.length - 8} more</span>
                                            )}
                                          </div>
                                        </>
                                      )}
                                      {semanticRecommendation && (
                                        <p className="job-match-popover__reco">{semanticRecommendation}</p>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="job-score-track" aria-hidden="true">
                                <div className="job-score-fill" style={{ width: `${matchScore}%` }} />
                              </div>

                              <p className="job-summary-line">
                                {shortDescription ? `${shortDescription}${job.description?.length > 120 ? "..." : ""}` : "Click to view full job description and details."}
                              </p>

                              <div className="job-expand-row">
                                <span className="job-expand-copy">{isExpanded ? "Hide details" : "View details"}</span>
                                <span className={isExpanded ? "job-expand-icon job-expand-icon-open" : "job-expand-icon"}>⌄</span>
                              </div>
                            </button>

                            {isExpanded && (
                              <div className="job-card-details">
                                <p className="job-description">{job.description}</p>

                                <div className="job-meta-grid">
                                  <div className="job-meta-card">
                                    <span>Minimum CGPA</span>
                                    <strong>{Number(job.min_cgpa || 0).toFixed(2)}</strong>
                                  </div>
                                  <div className="job-meta-card">
                                    <span>CTC (LPA)</span>
                                    <strong>
                                      {job.ctc_lpa == null || Number(job.ctc_lpa) === 0
                                        ? "—"
                                        : Number(job.ctc_lpa)}
                                    </strong>
                                  </div>
                                  <div className="job-meta-card">
                                    <span>Eligible Branches</span>
                                    <strong>{eligibleBranches.length ? eligibleBranches.length : "All"}</strong>
                                  </div>
                                  <div className="job-meta-card">
                                    <span>Skill Gap</span>
                                    <strong>{skillGap.length || 0}</strong>
                                  </div>
                                </div>

                                <div className="job-detail-block">
                                  <p className="job-detail-label">Required skills</p>
                                  <div className="job-chip-row">
                                    {requiredSkills.length ? (
                                      requiredSkills.map((skill) => (
                                        <span key={`${job.id}-${skill}`} className="job-chip">{skill}</span>
                                      ))
                                    ) : (
                                      <span className="job-empty-note">No specific skills listed</span>
                                    )}
                                  </div>
                                </div>

                                <div className="job-detail-block">
                                  <p className="job-detail-label">Eligibility</p>
                                  <div className="job-chip-row">
                                    <span className="job-chip job-chip-soft">CGPA {Number(job.min_cgpa || 0).toFixed(2)}+</span>
                                    <span className="job-chip job-chip-soft">
                                      {eligibleBranches.length ? eligibleBranches.join(" • ") : "All branches can apply"}
                                    </span>
                                  </div>
                                </div>

                                {!isEligible && !!job.ineligibilityReasons?.length && (
                                  <div className="job-alert-box">
                                    {job.ineligibilityReasons.map((reason, idx) => (
                                      <p key={`${job.id}-reason-${idx}`}>{reason}</p>
                                    ))}
                                  </div>
                                )}

                                {!!matchedSkills.length && (
                                  <div className="job-detail-block">
                                    <p className="job-detail-label">
                                      Matched skills
                                      <span className="job-match-ai-tag" style={{ marginLeft: 6 }}>AI</span>
                                    </p>
                                    <div className="job-chip-row">
                                      {matchedSkills.map((s) => (
                                        <span key={`${job.id}-match-${s}`} className="job-chip job-chip-soft">{s}</span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {(semanticSummary || semanticRecommendation) && (
                                  <div className="job-ai-brief">
                                    {semanticSummary && (
                                      <p className="job-ai-brief__summary"><strong>AI summary:</strong> {semanticSummary}</p>
                                    )}
                                    {semanticRecommendation && (
                                      <p className="job-ai-brief__reco"><strong>Recommendation:</strong> {semanticRecommendation}</p>
                                    )}
                                  </div>
                                )}

                                {!!skillGap.length && (
                                  <div className="job-gap-box">
                                    <p className="job-detail-label">Priority skills to improve</p>
                                    <div className="job-chip-row">
                                      {skillGap.map((gap) => (
                                        <span key={`${job.id}-gap-${gap}`} className="job-chip job-chip-warning">{gap}</span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                <div className="job-card-actions">
                                  <button
                                    className={hasApplied || !isEligible || profile.verification_status !== "approved" ? "btn" : "btn btn-main"}
                                    onClick={() => applyJob(job.id)}
                                    disabled={!isEligible || hasApplied || profile.verification_status !== "approved"}
                                  >
                                    {hasApplied ? "Already Applied" : profile.verification_status !== "approved" ? "Verification required" : isEligible ? "Apply for this role" : "Criteria not met"}
                                  </button>
                                  {applicationStatusRaw === "interview" && (
                                    <button
                                      className={interviewCompleted ? "btn" : "btn btn-main"}
                                      onClick={() => {
                                        if (interviewCompleted) {
                                          setToast("Interview already completed for this application.");
                                          return;
                                        }
                                        startInterviewRoom(job.id);
                                      }}
                                      disabled={interviewCompleted}
                                    >
                                      {interviewCompleted ? "Interview Completed" : "Start Interview"}
                                    </button>
                                  )}
                                  <p className="job-footnote">
                                    {hasApplied
                                      ? `Current application status: ${applicationStatusLabel}.`
                                      : profile.verification_status !== "approved"
                                      ? "Get your profile verified by the placement department to apply."
                                      : isEligible
                                      ? "Your profile currently meets the required criteria."
                                      : "Update your profile or target other roles with better fit."}
                                  </p>
                                </div>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {active === "Interview Room" && (
                <div className="stack">
                  {interviewVoiceFullscreen && !!interviewJobId && (() => {
                    const job = jobs.find((j) => j.id === interviewJobId);
                    if (!job) return null;
                    return (
                      <div className="ir-fullscreen-overlay" role="dialog" aria-modal="true" aria-label="Voice interview session">
                        <button className="ir-fullscreen-close" type="button" onClick={closeFullscreenVoiceSession}>
                          Close
                        </button>
                        <div className="ir-fullscreen-inner">
                          <p className="ir-kicker">Live Voice Session</p>
                          <h4 className="ir-room-title">{job.title}</h4>
                          <p className="sub ir-room-sub">{job.company_name}{job.location ? ` · ${job.location}` : ""}</p>

                          <div className="ir-voice-card ir-voice-card--fullscreen">
                            <div className="ir-voice-badge">
                              <span className="ir-voice-badge-dot" />
                              AI Voice Interviewer
                            </div>

                            <div className="ir-orb-wrap">
                              <div className={[
                                "ir-orb",
                                elStatus === "speaking"   ? "ir-orb--speaking"   : "",
                                elStatus === "listening"  ? "ir-orb--listening"  : "",
                                elStatus === "connecting" ? "ir-orb--connecting" : "",
                                elStatus === "connected"  ? "ir-orb--connected"  : "",
                              ].filter(Boolean).join(" ")}>
                                <div className="ir-orb-ring ir-orb-ring--1" />
                                <div className="ir-orb-ring ir-orb-ring--2" />
                                <div className="ir-orb-core">
                                  {elStatus === "speaking"  && <span className="ir-orb-icon">SPK</span>}
                                  {elStatus === "listening" && <span className="ir-orb-icon">LST</span>}
                                  {(elStatus === "idle" || elStatus === "ended") && <span className="ir-orb-icon">MIC</span>}
                                  {elStatus === "connecting" && <span className="ir-orb-icon ir-spin">SYNC</span>}
                                  {elStatus === "connected" && <span className="ir-orb-icon">LIVE</span>}
                                </div>
                              </div>
                            </div>

                            <div className={["ir-voice-bars", (elStatus === "speaking" || elStatus === "listening") ? "is-active" : ""].filter(Boolean).join(" ")} aria-hidden="true">
                              <span /><span /><span /><span /><span />
                            </div>

                            <div className="ir-voice-status">
                              {interviewDone && <><strong>Interview completed</strong><br /><span className="sub">Thank you for your time.</span></>}
                              {!interviewDone && elStatus === "idle"       && <><strong>Ready to start interview</strong><br /><span className="sub">Your AI interviewer is ready. Click below to begin.</span></>}
                              {!interviewDone && elStatus === "connecting" && <><strong>Connecting…</strong><br /><span className="sub">Setting up your AI interviewer</span></>}
                              {!interviewDone && elStatus === "connected"  && <><strong>Connected</strong><br /><span className="sub">Interviewer is ready — listen for the first question</span></>}
                              {!interviewDone && elStatus === "speaking"   && <><strong>Interviewer is speaking</strong><br /><span className="sub">Listen carefully and prepare your answer</span></>}
                              {!interviewDone && elStatus === "listening"  && <><strong>Your turn to speak</strong><br /><span className="sub">Speak clearly — your answer is being recorded</span></>}
                              {!interviewDone && elStatus === "ended"      && <><strong>Voice session disconnected</strong><br /><span className="sub">Your interview is still active. Click below to reconnect and continue.</span></>}
                            </div>

                            {!interviewDone && !!interviewCurrentQuestion && (
                              <div className="ir-current-question">
                                <p className="ir-current-question__label">Current AI Question</p>
                                <p className="ir-current-question__text">{interviewCurrentQuestion}</p>
                              </div>
                            )}

                            {!!interviewAnswerText && (
                              <div className="ir-candidate-answer">
                                <p className="ir-candidate-answer__label">{interviewAnswerLabel}</p>
                                <p className="ir-candidate-answer__text">{interviewAnswerText}</p>
                              </div>
                            )}

                            {!!elError && (
                              <div className="ir-error-box">
                                <span>⚠ {elError}</span>
                              </div>
                            )}

                            {!interviewDone && (
                              <div className="ir-fullscreen-answer-controls">
                                <button
                                  type="button"
                                  className={interviewVoiceListening ? "btn interview-mic-btn interview-mic-btn--active" : "btn interview-mic-btn"}
                                  onClick={() => {
                                    if (interviewVoiceListening) stopInterviewVoiceInput();
                                    else startInterviewVoiceInput();
                                  }}
                                  disabled={interviewAiLoading}
                                >
                                  {interviewVoiceListening ? "Stop Mic" : "Mic"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-main"
                                  onClick={() => sendLiveInterviewAnswer(interviewDraft)}
                                  disabled={interviewAiLoading || !String(interviewDraft || "").trim()}
                                >
                                  {interviewAiLoading ? "Sending..." : "Send"}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {!interviewVoiceFullscreen && (
                    <>
                  <div className="ir-header">
                    <div>
                      <h3 style={{ margin: 0 }}>AI Interview Room</h3>
                      <p className="sub" style={{ margin: "0.25rem 0 0" }}>Real-time voice AI interview powered by your profile</p>
                    </div>
                  </div>

                  {/* Job selector */}
                  <div className="ir-job-select-card card">
                    <label className="ir-job-label">
                      <span className="ir-job-label-text">Select Interview Job</span>
                      <select
                        className="ir-job-select"
                        value={interviewJobId || ""}
                        onChange={(e) => {
                          const selectedJobId = e.target.value ? Number(e.target.value) : null;
                          setInterviewJobId(selectedJobId);
                          setInterviewVoiceFullscreen(false);
                          setInterviewCurrentQuestion("");
                          setInterviewDraft("");
                          setInterviewHistory([]);
                          setInterviewFinalFeedback("");
                          setInterviewDone(false);
                          stopInterviewAiVoicePlayback();
                          stopElevenLabsInterview();
                        }}
                      >
                        <option value="">— choose a job —</option>
                        {interviewOpenJobs.map((j) => (
                            <option key={j.id} value={j.id}>
                              {j.title} · {j.company_name}
                            </option>
                          ))}
                      </select>
                    </label>
                    {!interviewOpenJobs.length && (
                      <p className="sub" style={{ margin: "0.5rem 0 0", color: "var(--warning)" }}>
                        No pending interview jobs right now.
                      </p>
                    )}
                  </div>

                  {!interviewJobId && (
                    <div className="ir-empty">
                      <div className="ir-empty-orb" />
                      <p className="ir-empty-title">Select a job above to begin your interview</p>
                      <p className="sub">Your profile and skills will be loaded automatically for the AI interviewer.</p>
                    </div>
                  )}

                  {!!interviewJobId && (() => {
                    const job = jobs.find((j) => j.id === interviewJobId);
                    if (!job) return null;
                    const selectedJobInterviewCompleted = Boolean(job.interviewCompleted);
                    return (
                      <div className="stack ir-room-shell">
                        <div className="ir-room-head">
                          <p className="ir-kicker">Interview Room</p>
                          <h4 className="ir-room-title">Executive Voice Suite</h4>
                          <p className="sub ir-room-sub">Practice with a premium AI interviewer configured for this role.</p>
                        </div>

                        <div className="ir-assignment-card">
                          <p className="ir-assignment-label">Voice Assignment</p>
                          <p className="ir-assignment-title">{job.title} simulation</p>
                          <div className="ir-assignment-tags">
                            <span>{job.company_name}</span>
                            <span>Behavioral + Technical</span>
                            <span>Live scoring enabled</span>
                          </div>
                          <div className="ir-session-controls">
                            <button
                              type="button"
                              className="btn"
                              onClick={resumeInterviewSession}
                              disabled={interviewAiLoading || selectedJobInterviewCompleted}
                            >
                              Resume
                            </button>
                            <button
                              type="button"
                              className="btn btn-main"
                              onClick={restartInterviewSession}
                              disabled={interviewAiLoading || selectedJobInterviewCompleted}
                            >
                              Restart
                            </button>
                          </div>
                          {selectedJobInterviewCompleted && (
                            <p className="sub" style={{ marginTop: "0.5rem" }}>
                              Interview already completed for this application.
                            </p>
                          )}
                        </div>

                        <div className="ir-job-meta">
                          <span className="ir-job-meta-title">{job.title}</span>
                          <span className="ir-meta-sep">·</span>
                          <span className="pill">{job.company_name}</span>
                          {job.location && <><span className="ir-meta-sep">·</span><span className="sub">{job.location}</span></>}
                        </div>

                        {/* ── ElevenLabs Voice Agent ── */}
                        <div className="ir-voice-card">
                          <div className="ir-voice-badge">
                            <span className="ir-voice-badge-dot" />
                            AI Voice Interviewer
                          </div>

                          <div className="ir-orb-wrap">
                            <div className={[
                              "ir-orb",
                              elStatus === "speaking"   ? "ir-orb--speaking"   : "",
                              elStatus === "listening"  ? "ir-orb--listening"  : "",
                              elStatus === "connecting" ? "ir-orb--connecting" : "",
                              elStatus === "connected"  ? "ir-orb--connected"  : "",
                            ].filter(Boolean).join(" ")}>
                              <div className="ir-orb-ring ir-orb-ring--1" />
                              <div className="ir-orb-ring ir-orb-ring--2" />
                              <div className="ir-orb-core">
                                {elStatus === "speaking"  && <span className="ir-orb-icon">SPK</span>}
                                {elStatus === "listening" && <span className="ir-orb-icon">LST</span>}
                                {(elStatus === "idle" || elStatus === "ended") && <span className="ir-orb-icon">MIC</span>}
                                {elStatus === "connecting" && <span className="ir-orb-icon ir-spin">SYNC</span>}
                                {elStatus === "connected" && <span className="ir-orb-icon">LIVE</span>}
                              </div>
                            </div>
                          </div>

                          <div className={["ir-voice-bars", (elStatus === "speaking" || elStatus === "listening") ? "is-active" : ""].filter(Boolean).join(" ")} aria-hidden="true">
                            <span /><span /><span /><span /><span />
                          </div>

                          <div className="ir-voice-status">
                            {interviewDone && <><strong>Interview completed</strong><br /><span className="sub">Thank you for your time.</span></>}
                            {!interviewDone && elStatus === "idle"       && <><strong>Ready to start interview</strong><br /><span className="sub">Your AI interviewer is ready. Click below to begin.</span></>}
                            {!interviewDone && elStatus === "connecting" && <><strong>Connecting…</strong><br /><span className="sub">Setting up your AI interviewer</span></>}
                            {!interviewDone && elStatus === "connected"  && <><strong>Connected</strong><br /><span className="sub">Interviewer is ready — listen for the first question</span></>}
                            {!interviewDone && elStatus === "speaking"   && <><strong>Interviewer is speaking</strong><br /><span className="sub">Listen carefully and prepare your answer</span></>}
                            {!interviewDone && elStatus === "listening"  && <><strong>Your turn to speak</strong><br /><span className="sub">Speak clearly — your answer is being recorded</span></>}
                            {!interviewDone && elStatus === "ended"      && <><strong>Voice session disconnected</strong><br /><span className="sub">Your interview is still active. Click below to reconnect and continue.</span></>}
                          </div>

                          {!interviewDone && !!interviewCurrentQuestion && (
                            <div className="ir-current-question">
                              <p className="ir-current-question__label">Current AI Question</p>
                              <p className="ir-current-question__text">{interviewCurrentQuestion}</p>
                            </div>
                          )}

                          {!!interviewAnswerText && (
                            <div className="ir-candidate-answer">
                              <p className="ir-candidate-answer__label">{interviewAnswerLabel}</p>
                              <p className="ir-candidate-answer__text">{interviewAnswerText}</p>
                            </div>
                          )}

                          {!!elError && (
                            <div className="ir-error-box">
                              <span>⚠ {elError}</span>
                            </div>
                          )}

                          <div className="ir-voice-actions">
                            {(elStatus === "idle" || elStatus === "ended") ? (
                              <button className="ir-btn-start" type="button" onClick={beginFullscreenVoiceSession} disabled={selectedJobInterviewCompleted}>
                                <span></span> {elStatus === "ended" && !interviewDone ? "Reconnect Voice Interview" : "Start AI Interview"}
                              </button>
                            ) : (
                              <button className="ir-btn-end" type="button" onClick={() => stopElevenLabsInterview({ saveAnalysis: true })} disabled={elStatus === "connecting"}>
                                <span>STOP</span> End Interview
                              </button>
                            )}
                          </div>
                        </div>

                        {/* ── Text fallback ── */}
                        <details className="ir-text-details">
                          <summary>Text Interview (Fallback)</summary>
                          <div className="ir-text-body stack">
                            {!interviewCurrentQuestion && !interviewAiLoading && !interviewHistory.length && (
                              <button className="btn btn-main" type="button" onClick={() => startLiveInterviewForJob(interviewJobId)}>
                                Start Text Interview
                              </button>
                            )}
                            <div className="interview-chat-window">
                              {!interviewHistory.length && !interviewCurrentQuestion && !interviewAiLoading && (
                                <p className="sub">Click above to begin the text-based interview.</p>
                              )}
                              {interviewHistory.map((qa, idx) => (
                                <div key={`qa-${idx + 1}`} className="interview-message-group">
                                  <article className="interview-msg interview-msg-ai">
                                    <p className="interview-msg-role">AI Interviewer</p>
                                    <p>{qa.question}</p>
                                  </article>
                                  <article className="interview-msg interview-msg-user">
                                    <p className="interview-msg-role">You</p>
                                    <p>{qa.answer}</p>
                                  </article>
                                </div>
                              ))}
                              {!!interviewCurrentQuestion && !interviewDone && (
                                <article className="interview-msg interview-msg-ai">
                                  <p className="interview-msg-role">AI Interviewer</p>
                                  <p>{interviewCurrentQuestion}</p>
                                </article>
                              )}
                              {interviewDone && !!interviewFinalFeedback && (
                                <article className="interview-msg interview-msg-ai">
                                  <p className="interview-msg-role">AI Interviewer</p>
                                  <p>{interviewFinalFeedback}</p>
                                </article>
                              )}
                              {interviewAiLoading && (
                                <article className="interview-msg interview-msg-ai interview-msg-thinking">
                                  <p className="interview-msg-role">AI Interviewer</p>
                                  <p className="interview-thinking-line">
                                    Thinking
                                    <span className="interview-typing-dots" aria-hidden="true">
                                      <span /><span /><span />
                                    </span>
                                  </p>
                                  <p className="interview-thinking-sub">{INTERVIEW_WAIT_HINTS[interviewWaitHintIndex]}</p>
                                </article>
                              )}
                            </div>
                            {!interviewDone && interviewCurrentQuestion ? (
                              <form className="interview-chat-composer" onSubmit={sendLiveInterviewMessage}>
                                <textarea
                                  value={interviewDraft}
                                  onChange={(e) => setInterviewDraft(e.target.value)}
                                  placeholder="Type your answer… (Enter to send, Shift+Enter for newline)"
                                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendLiveInterviewMessage(); } }}
                                  disabled={interviewAiLoading}
                                />
                                <div className="interview-mic-row">
                                  <button
                                    type="button"
                                    className={interviewVoiceListening ? "btn interview-mic-btn interview-mic-btn--active" : "btn interview-mic-btn"}
                                    onClick={() => {
                                      if (interviewVoiceListening) stopInterviewVoiceInput();
                                      else startInterviewVoiceInput();
                                    }}
                                    disabled={interviewAiLoading}
                                  >
                                    {interviewVoiceListening ? "Stop Mic" : "Mic"}
                                  </button>
                                  <span className="interview-mic-hint">
                                    {interviewVoiceListening ? "Listening..." : "Click mic, speak, then send"}
                                  </span>
                                </div>
                                <button className="btn btn-main" type="submit" disabled={interviewAiLoading}>
                                  {interviewAiLoading ? "Sending…" : "Send Answer"}
                                </button>
                              </form>
                            ) : interviewDone ? (
                              <p className="sub">Interview completed. Thank you for your time.</p>
                            ) : null}
                          </div>
                        </details>
                      </div>
                    );
                  })()}
                    </>
                  )}
                </div>
              )}

              {active === "Results" && (
                <div className="stack">
                  <h3>Results and Shortlists</h3>

                  <div className="card stack">
                    <h4>Your Application Status Updates</h4>
                    {!applicationUpdates.length && (
                      <EmptyState
                        title="No application updates yet"
                        subtitle="Apply to jobs to start seeing shortlist/result status updates here."
                      />
                    )}
                    {applicationUpdates.map((u) => (
                      <article key={`status-${u.id}`} className="card">
                        <div className="card-top">
                          <h4>{u.title}</h4>
                          <span className="pill">{u.status}</span>
                        </div>
                        <p>{u.company}</p>
                      </article>
                    ))}
                  </div>

                  {!!results.length && (
                    <div className="card stack">
                      <h4>Placement Notices</h4>
                      {results.map((r) => (
                        <article key={r.id} className="card">
                          <div className="card-top">
                            <h4>{r.title}</h4>
                            <span className="pill">{r.type}</span>
                          </div>
                          <p>{r.content}</p>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {active === "Assessments" && (
                <div className="stack">
                  <div>
                    <h3>Job Assessments</h3>
                    <p className="sub">Take the AI-generated assessment for your applied jobs. Assessments are made available by the placement department.</p>
                  </div>

                  {jobAssessView === "list" && (
                    <>
                      {jobs.filter((j) => j.hasApplied && j.assessmentEnabled).length === 0 && (
                        <EmptyState title="No active assessments" subtitle="Assessments will appear here only after placement department marks them Active." />
                      )}
                      {jobs.filter((j) => j.hasApplied && j.assessmentEnabled).map((j) => (
                        <article key={j.id} className="card">
                          <div className="card-top">
                            <div>
                              <h4>{j.title}</h4>
                              <p className="sub" style={{ marginTop: "0.15rem" }}>{j.company_name}</p>
                            </div>
                            <span className="pill pill-green">{String(j.application_status || "Applied")}</span>
                          </div>
                          {j.assessmentSubmitted && (
                            <p className="sub" style={{ marginTop: "0.2rem" }}>
                              Attempted: <b>{j.assessmentScore ?? 0}</b>
                            </p>
                          )}
                          <p className="sub" style={{ fontSize: "0.8rem" }}>
                            {j.skills_required ? `Skills: ${j.skills_required}` : ""}
                          </p>
                          <button
                            className="btn btn-main"
                            style={{ marginTop: "0.5rem" }}
                            onClick={() => generateJobAssessment(j)}
                          >
                            {j.assessmentSubmitted ? "Review Assessment" : "Start Assessment"}
                          </button>
                        </article>
                      ))}
                    </>
                  )}

                  {jobAssessView === "taking" && (
                    <div className="stack">
                      <div className="section-head">
                        <div>
                          <h3>{jobAssessSelectedJob?.title}</h3>
                          <p className="sub">{jobAssessSelectedJob?.company_name}</p>
                        </div>
                        <button className="btn" onClick={() => setJobAssessView("list")}>← Back</button>
                      </div>

                      {jobAssessLoading && (
                        <div className="card" style={{ textAlign: "center", padding: "2rem" }}>
                          <div className="interview-typing-dots" style={{ justifyContent: "center", marginBottom: "0.75rem" }}>
                            <span /><span /><span />
                          </div>
                          <p className="sub">Loading assessment for {jobAssessSelectedJob?.title}...</p>
                        </div>
                      )}

                      {!jobAssessLoading && jobAssessQuestions.length > 0 && (
                        <>
                          <p className="sub">Answer all {jobAssessQuestions.length} questions. MCQs are auto-scored; written answers receive partial credit.</p>
                          {jobAssessQuestions.map((q, i) => (
                            <div key={q.id || i} className="card stack">
                              <p style={{ fontWeight: 600 }}>Q{i + 1}. <span style={{ fontWeight: 400 }}>{q.question}</span></p>
                              {q.type === "mcq" && (
                                <div className="rule-list" style={{ marginTop: "0.25rem" }}>
                                  {(q.options || []).map((opt) => (
                                    <label key={opt} style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer", fontWeight: 400 }}>
                                      <input
                                        type="radio"
                                        name={`ja-${q.id || i}`}
                                        value={opt}
                                        style={{ width: "auto" }}
                                        checked={jobAssessAnswers[q.id || i] === opt}
                                        disabled={jobAssessReviewMode}
                                        onChange={() => setJobAssessAnswers({ ...jobAssessAnswers, [q.id || i]: opt })}
                                      />
                                      {opt}
                                    </label>
                                  ))}
                                </div>
                              )}
                              {(q.type === "short_answer" || q.type === "coding") && (
                                <div>
                                  <span className="pill" style={{ marginBottom: "0.4rem", display: "inline-block" }}>
                                    {q.type === "coding" ? "Coding" : "Short Answer"}
                                  </span>
                                  <textarea
                                    rows={q.type === "coding" ? 5 : 3}
                                    placeholder={q.type === "coding" ? "Write your solution or explain your approach..." : "Write a concise answer..."}
                                    value={jobAssessAnswers[q.id || i] || ""}
                                    readOnly={jobAssessReviewMode}
                                    onChange={(e) => setJobAssessAnswers({ ...jobAssessAnswers, [q.id || i]: e.target.value })}
                                  />
                                </div>
                              )}
                            </div>
                          ))}
                          {!jobAssessReviewMode && <button className="btn btn-main" onClick={submitJobAssessment}>Submit Assessment</button>}
                        </>
                      )}
                    </div>
                  )}

                  {jobAssessView === "result" && jobAssessResult && (
                    <div className="card stack">
                      <h3>Assessment Complete — {jobAssessSelectedJob?.title}</h3>
                      <div className="metric-grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", marginTop: "0.5rem" }}>
                        <div className="metric-card">
                          <p>Score</p>
                          <h3>{jobAssessResult.score}</h3>
                        </div>
                        <div className="metric-card">
                          <p>Total</p>
                          <h3>{jobAssessResult.total}</h3>
                        </div>
                        <div className="metric-card">
                          <p>Percentage</p>
                          <h3>{jobAssessResult.total > 0 ? Math.round((jobAssessResult.score / jobAssessResult.total) * 100) : 0}%</h3>
                        </div>
                      </div>
                      <p className="sub" style={{ marginTop: "0.5rem" }}>
                        {jobAssessResult.score >= jobAssessResult.total * 0.8
                          ? "Excellent! You're well prepared for this role."
                          : jobAssessResult.score >= jobAssessResult.total * 0.5
                          ? "Good attempt. Review the areas you found tricky."
                          : "Keep practising. Focus on the skills and topics for this role."}
                      </p>
                      {jobAssessResult.breakdown && jobAssessResult.breakdown.length > 0 && (
                        <div className="stack" style={{ marginTop: "0.5rem" }}>
                          <h4>Per-Question Breakdown</h4>
                          {jobAssessResult.breakdown.map((b, i) => (
                            <div key={i} className="card" style={{ padding: "0.75rem", backgroundColor: b.correct ? "var(--success-bg, #f0fdf4)" : "var(--danger-bg, #fef2f2)" }}>
                              <p style={{ fontWeight: 600, marginBottom: "0.25rem" }}>Q{i + 1}. {b.question}</p>
                              <p className="sub">Your answer: {b.studentAnswer || <em>No answer</em>}</p>
                              {b.correctAnswer && <p className="sub">Correct: {b.correctAnswer}</p>}
                              {b.correctAnswerExplanation && <p className="sub">Why correct: {b.correctAnswerExplanation}</p>}
                              <span className="pill" style={{ marginTop: "0.25rem" }}>{b.points} / {b.maxPoints} pts</span>
                            </div>
                          ))}
                        </div>
                      )}
                      <button className="btn" style={{ marginTop: "0.5rem" }} onClick={() => { setJobAssessView("list"); setJobAssessResult(null); }}>
                        ← Back to Jobs
                      </button>
                      <button className="btn" style={{ marginTop: "0.5rem" }} onClick={() => setJobAssessView("taking")}>
                        Review Answers
                      </button>
                    </div>
                  )}


                </div>
              )}

              {active === "Chatbot" && (
                <div className="stack">
                  <div>
                    <h3 style={{ margin: 0 }}>Placement Assistant</h3>
                    <p className="sub" style={{ margin: "0.25rem 0 0" }}>Ask about jobs, resume tips, skill roadmaps, or company prep</p>
                  </div>

                  <div className="chatbot-shell">
                    <div className="chatbot-window">
                      {!chatHistory.length && (
                        <div className="chatbot-empty">
                          <p className="chatbot-empty-title">Hi {profile.name?.split(" ")[0] || "there"}! I'm your placement assistant.</p>

                          <p className="sub" style={{ marginBottom: "0.25rem" }}>Quick questions:</p>
                          <div className="chatbot-suggestions">
                            {[
                              "Which jobs am I eligible for?",
                              "How can I improve my resume?",
                              "What skills am I missing?",
                              "Give me interview preparation tips",
                            ].map((s) => (
                              <button key={s} className="chatbot-suggestion-chip" onClick={() => setAsk(s)}>
                                {s}
                              </button>
                            ))}
                          </div>

                          {(() => {
                            const companies = [...new Set(
                              jobs
                                .filter((j) => j.company_name)
                                .map((j) => j.company_name)
                            )];
                            if (!companies.length) return null;
                            return (
                              <>
                                <p className="sub" style={{ margin: "0.85rem 0 0.25rem" }}>Companies hiring now — click to ask:</p>
                                <div className="chatbot-suggestions">
                                  {companies.map((c) => (
                                    <button
                                      key={c}
                                      className="chatbot-suggestion-chip chatbot-suggestion-chip--company"
                                      onClick={() => setAsk(`How should I prepare for ${c}?`)}
                                    >
                                      {c}
                                    </button>
                                  ))}
                                </div>
                              </>
                            );
                          })()}
                        </div>
                      )}

                      {chatHistory.map((msg, i) => {
                        const isAssistant = msg.role === "assistant";
                        const streaming = Boolean(msg.isStreaming);
                        const hasReasoning = Boolean(msg.reasoning);
                        const showCursor = Boolean(msg.isTyping) || streaming;
                        return (
                          <div key={i} className={`chatbot-msg chatbot-msg--${msg.role}`}>
                            {isAssistant && <span className="chatbot-avatar">PM</span>}
                            <div className="chatbot-bubble">
                              {isAssistant ? (
                                <>
                                  {(hasReasoning || streaming) && (
                                    <ReasoningPanel
                                      content={msg.reasoning || ""}
                                      isStreaming={streaming}
                                    />
                                  )}
                                  {msg.content
                                    ? formatChatMessage(msg.content)
                                    : streaming && !hasReasoning
                                      ? <p style={{ margin: 0, color: "var(--muted)" }}>Thinking…</p>
                                      : null}
                                  {showCursor && msg.content && (
                                    <span className="chatbot-type-cursor" aria-hidden="true" />
                                  )}
                                </>
                              ) : <p style={{ margin: 0 }}>{msg.content}</p>}
                            </div>
                          </div>
                        );
                      })}
                      <div ref={chatBottomRef} />
                    </div>

                    <form className="chatbot-composer" onSubmit={askBot}>
                      <input
                        className="chatbot-input"
                        placeholder="Ask about jobs, skills, resume, companies…"
                        value={ask}
                        onChange={(e) => setAsk(e.target.value)}
                        disabled={chatLoading}
                      />
                      <button className="chatbot-send btn btn-main" type="submit" disabled={chatLoading || !ask.trim()}>
                        {chatLoading ? "…" : "Send"}
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {active === "Transparency" && (
                <div className="stack">
                  <h3>Transparency Hub</h3>
                  <div className="grid-2">
                    <div className="card">
                      <h4>Placement Statistics</h4>
                      {!transparency.stats.length && <p className="sub">No data available.</p>}
                      {transparency.stats.map((s) => (
                        <p key={s.id}>{s.year}: {s.placed}/{s.total_students} placed · {s.top_companies}</p>
                      ))}
                    </div>
                    <div className="card">
                      <h4>Company Interview Feedback</h4>
                      {!transparency.feedback.length && <p className="sub">No feedback yet.</p>}
                      {transparency.feedback.map((f) => (
                        <p key={f.id}><b>{f.student_name}</b>: {f.content}</p>
                      ))}
                    </div>
                  </div>

                  <div className="card">
                    <h4>Published Results and Shortlists</h4>
                    {!transparency.results.length && <p className="sub">No results published yet.</p>}
                    {transparency.results.map((r) => (
                      <p key={r.id}><b>{r.title}</b> ({r.type}) · {r.content}</p>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
