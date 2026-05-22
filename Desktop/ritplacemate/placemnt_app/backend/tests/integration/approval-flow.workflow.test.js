const request = require("supertest");
const {
  app,
  authHeader,
  registerAndLogin,
  cleanupUsersByEmail,
} = require("./helpers");

describe("Integration: company request -> placement approval -> student visibility", () => {
  const createdEmails = [];

  afterAll(async () => {
    await cleanupUsersByEmail(createdEmails);
  });

  test("pending company job becomes visible after placement approval", async () => {
    const placement = await registerAndLogin({ role: "placement_dept", namePrefix: "Placement Approval" });
    const company = await registerAndLogin({ role: "company", namePrefix: "Company Approval" });
    const student = await registerAndLogin({ role: "student", namePrefix: "Student Approval" });
    createdEmails.push(placement.email, company.email, student.email);

    const requestTitle = `Approval Flow Job ${Date.now()}`;

    const companyJobRes = await request(app)
      .post("/company/jobs")
      .set(authHeader(company.token))
      .send({
        title: requestTitle,
        description: "Recruitment request created by company",
        location: "Remote",
        minCgpa: 6.5,
        ctcLpa: 9.5,
        eligibleBranches: "CSE,IT",
        requiredSkills: "node,react",
      });

    expect(companyJobRes.status).toBe(201);

    const placementJobsRes = await request(app)
      .get("/placement/jobs")
      .set(authHeader(placement.token));
    expect(placementJobsRes.status).toBe(200);

    const pendingJob = placementJobsRes.body.find((j) => j.title === requestTitle);
    expect(pendingJob).toBeTruthy();
    expect(String(pendingJob.status).toLowerCase()).toBe("pending");

    const approveRes = await request(app)
      .put(`/placement/jobs/${pendingJob.id}/approval`)
      .set(authHeader(placement.token))
      .send({ action: "approve" });
    expect(approveRes.status).toBe(200);
    expect(String(approveRes.body.job?.status).toLowerCase()).toBe("approved");

    const studentJobsRes = await request(app)
      .get("/jobs")
      .set(authHeader(student.token));
    expect(studentJobsRes.status).toBe(200);

    const visibleApprovedJob = studentJobsRes.body.find((j) => j.id === pendingJob.id);
    expect(visibleApprovedJob).toBeTruthy();
  });
});
