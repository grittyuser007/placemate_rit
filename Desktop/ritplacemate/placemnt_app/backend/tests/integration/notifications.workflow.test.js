const request = require("supertest");
const {
  app,
  authHeader,
  registerAndLogin,
  cleanupUsersByEmail,
} = require("./helpers");

describe("Integration: updates/notifications workflow (feedback + transparency)", () => {
  const createdEmails = [];

  afterAll(async () => {
    await cleanupUsersByEmail(createdEmails);
  });

  test("company feedback appears in student transparency feed", async () => {
    const placement = await registerAndLogin({ role: "placement_dept", namePrefix: "Placement Notify" });
    const company = await registerAndLogin({ role: "company", namePrefix: "Company Notify" });
    const student = await registerAndLogin({ role: "student", namePrefix: "Student Notify" });
    createdEmails.push(placement.email, company.email, student.email);

    const createJobRes = await request(app)
      .post("/placement/jobs")
      .set(authHeader(placement.token))
      .send({
        companyUserId: company.user.id,
        title: `Notify Job ${Date.now()}`,
        description: "Integration test notification workflow",
        location: "Chennai",
        minCgpa: 6.0,
        ctcLpa: 7.2,
        eligibleBranches: "CSE,IT",
        requiredSkills: "sql,node",
      });
    expect(createJobRes.status).toBe(201);
    const jobId = createJobRes.body.id;

    await request(app)
      .put("/student/profile")
      .set(authHeader(student.token))
      .send({
        name: "Student Notify Updated",
        branch: "CSE",
        cgpa: 8.0,
        skills: "sql,node,react",
        projects: "workflow coverage project",
      });

    await request(app)
      .put(`/placement/verifications/${student.user.id}`)
      .set(authHeader(placement.token))
      .send({ action: "approve", notes: "approved for notification flow" });

    const applyRes = await request(app)
      .post(`/student/jobs/${jobId}/apply`)
      .set(authHeader(student.token))
      .send({});
    expect(applyRes.status).toBe(200);

    const companyAppsRes = await request(app)
      .get(`/company/jobs/${jobId}/applications`)
      .set(authHeader(company.token));
    expect(companyAppsRes.status).toBe(200);
    expect(companyAppsRes.body.length).toBeGreaterThan(0);
    const studentApplication = companyAppsRes.body[0];
    expect(studentApplication).toBeTruthy();

    const feedbackContent = `Integration feedback ${Date.now()}`;
    const feedbackRes = await request(app)
      .post("/company/feedback")
      .set(authHeader(company.token))
      .send({
        applicationId: studentApplication.id,
        content: feedbackContent,
      });
    expect(feedbackRes.status).toBe(201);

    const transparencyRes = await request(app)
      .get("/student/transparency")
      .set(authHeader(student.token));
    expect(transparencyRes.status).toBe(200);
    expect(Array.isArray(transparencyRes.body.feedback)).toBe(true);
    expect(transparencyRes.body.feedback.some((f) => String(f.content || "").includes(feedbackContent))).toBe(true);
  });
});
