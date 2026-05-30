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

module.exports = { tokenizeForRelevance, nonGenericQuestionTokens };
