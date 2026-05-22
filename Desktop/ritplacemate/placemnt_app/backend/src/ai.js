function normalizeSkills(raw) {
  return (raw || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function matchResumeToJob(studentSkillsRaw, jobDescriptionRaw) {
  const studentSkills = new Set(normalizeSkills(studentSkillsRaw));
  const words = (jobDescriptionRaw || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);

  const uniqueWords = [...new Set(words)];
  const matched = uniqueWords.filter((w) => studentSkills.has(w));
  const percent = uniqueWords.length
    ? Math.round((matched.length / uniqueWords.length) * 100)
    : 0;

  return { percent, matchedKeywords: matched };
}

function skillGap(studentSkillsRaw, jobSkillsRaw) {
  const studentSkills = new Set(normalizeSkills(studentSkillsRaw));
  const jobSkills = normalizeSkills(jobSkillsRaw);
  return jobSkills.filter((skill) => !studentSkills.has(skill));
}

function chatbotReply(question, knowledge) {
  const q = (question || "").toLowerCase();

  if (q.includes("drive") || q.includes("upcoming")) {
    return `Upcoming Drives:\n${knowledge.drives
      .map((d) => `- ${d.title} (${d.drive_date})`) 
      .join("\n") || "- No drives scheduled"}`;
  }

  if (q.includes("stat") || q.includes("placement")) {
    return `Placement Stats:\n${knowledge.stats
      .map((s) => `- ${s.year}: ${s.placed}/${s.total_students} placed`) 
      .join("\n") || "- No stats available"}`;
  }

  if (q.includes("tip") || q.includes("interview")) {
    return `Interview Tips:\n${knowledge.tips.length ? knowledge.tips.map((t) => `- ${t}`).join("\n") : "- Practice DSA basics and communication."}`;
  }

  return "I can help with upcoming drives, placement statistics, and interview tips.";
}

const interviewQuestions = [
  "Tell me about yourself.",
  "Describe a challenging project you worked on.",
  "Why should we hire you for this role?",
  "How do you approach debugging a difficult issue?",
];

module.exports = {
  matchResumeToJob,
  skillGap,
  chatbotReply,
  interviewQuestions,
};
