const { matchResumeToJob, skillGap, chatbotReply } = require("../../src/ai");

describe("AI business logic utils", () => {
  test("matchResumeToJob computes deterministic percentage and keywords", () => {
    const out = matchResumeToJob(
      "React, Node, SQL",
      "Need React engineers with SQL and communication"
    );

    expect(out).toHaveProperty("percent");
    expect(out).toHaveProperty("matchedKeywords");
    expect(out.matchedKeywords).toEqual(expect.arrayContaining(["react", "sql"]));
    expect(out.percent).toBeGreaterThanOrEqual(0);
    expect(out.percent).toBeLessThanOrEqual(100);
  });

  test("skillGap returns missing job skills", () => {
    const out = skillGap("react,node", "react,node,postgres,docker");
    expect(out).toEqual(["postgres", "docker"]);
  });

  test("chatbotReply returns context-driven sections", () => {
    const knowledge = {
      drives: [{ title: "ABC Drive", drive_date: "2026-06-01" }],
      stats: [{ year: 2025, placed: 100, total_students: 120 }],
      tips: ["Revise DSA", "Practice communication"],
    };

    const reply = chatbotReply("show upcoming drives", knowledge);
    expect(reply).toContain("Upcoming Drives");
    expect(reply).toContain("ABC Drive");
  });
});
