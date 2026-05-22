const request = require("supertest");
const { app, cleanupUsersByEmail } = require("./helpers");

describe("Integration: registration + login + profile identity workflow", () => {
  const createdEmails = [];

  afterAll(async () => {
    await cleanupUsersByEmail(createdEmails);
  });

  test("student can register, login, and access /me", async () => {
    const email = `student_flow_${Date.now()}@example.com`;
    const password = "Pass@12345";
    createdEmails.push(email);

    const registerRes = await request(app).post("/auth/register").send({
      email,
      password,
      name: "Student Flow",
      role: "student",
    });

    expect(registerRes.status).toBe(201);
    expect(registerRes.body).toHaveProperty("token");
    expect(registerRes.body.user.role).toBe("student");

    const loginRes = await request(app).post("/auth/login").send({ email, password });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.email).toBe(email);

    const meRes = await request(app)
      .get("/me")
      .set("Authorization", `Bearer ${loginRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.email).toBe(email);
    expect(meRes.body.role).toBe("student");
  });
});
