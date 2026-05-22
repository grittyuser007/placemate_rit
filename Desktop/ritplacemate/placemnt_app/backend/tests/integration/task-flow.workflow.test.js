const request = require("supertest");
const {
  app,
  authHeader,
  registerAndLogin,
  cleanupUsersByEmail,
} = require("./helpers");

describe("Integration: student task flow (profile -> approval -> job apply)", () => {
  const createdEmails = [];

  afterAll(async () => {
    await cleanupUsersByEmail(createdEmails);
  });

  test("student can complete profile, get approved, and apply to an approved job", async () => {
    const placement = await registerAndLogin({ role: "placement_dept", namePrefix: "Placement QA" });
    const company = await registerAndLogin({ role: "company", namePrefix: "Company QA" });
    const student = await registerAndLogin({ role: "student", namePrefix: "Student QA" });
    createdEmails.push(placement.email, company.email, student.email);

    const createJobRes = await request(app)
      .post("/placement/jobs")
      .set(authHeader(placement.token))
      .send({
        companyUserId: company.user.id,
        title: "QA Backend Intern",
        description: "Node.js, SQL and testing skills",
        location: "Bengaluru",
        minCgpa: 7.0,
        ctcLpa: 8.0,
        eligibleBranches: "CSE,IT",
        requiredSkills: "node,sql,jest",
      });

    expect(createJobRes.status).toBe(201);
    expect(createJobRes.body).toHaveProperty("id");
    const jobId = createJobRes.body.id;

    const updateProfileRes = await request(app)
      .put("/student/profile")
      .set(authHeader(student.token))
      .send({
        name: "Student QA Updated",
        branch: "CSE",
        cgpa: 8.2,
        skills: "node,sql,jest,react",
        projects: "Placement automation project",
      });
    expect(updateProfileRes.status).toBe(200);

    const approveRes = await request(app)
      .put(`/placement/verifications/${student.user.id}`)
      .set(authHeader(placement.token))
      .send({ action: "approve", notes: "Verified for test flow" });
    expect(approveRes.status).toBe(200);

    const jobsRes = await request(app)
      .get("/jobs")
      .set(authHeader(student.token));
    expect(jobsRes.status).toBe(200);
    const targetJob = jobsRes.body.find((j) => j.id === jobId);
    expect(targetJob).toBeTruthy();

    const applyRes = await request(app)
      .post(`/student/jobs/${jobId}/apply`)
      .set(authHeader(student.token))
      .send({});

    expect(applyRes.status).toBe(200);
    expect(applyRes.body).toHaveProperty("message");
    expect(applyRes.body).toHaveProperty("matchPercentage");
  });
});
