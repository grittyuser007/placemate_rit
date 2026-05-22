const request = require("supertest");

jest.mock("../../src/db", () => ({
  query: jest.fn(),
  checkConnection: jest.fn(),
  pool: { connect: jest.fn() },
}));

const db = require("../../src/db");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test_secret_key";

const { app } = require("../../src/server");

describe("Auth API unit tests (mocked DB)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("POST /auth/register returns 400 on missing required fields", async () => {
    const res = await request(app).post("/auth/register").send({
      email: "user@example.com",
      password: "",
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/missing required fields/i);
  });

  test("POST /auth/register returns 400 on invalid role", async () => {
    const res = await request(app).post("/auth/register").send({
      email: "user@example.com",
      password: "password123",
      name: "User",
      role: "unknown_role",
    });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/invalid role/i);
  });

  test("POST /auth/login returns 401 when user not found", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });

    const res = await request(app).post("/auth/login").send({
      email: "missing@example.com",
      password: "password123",
    });

    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/invalid credentials/i);
  });
});
