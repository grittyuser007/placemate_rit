const jwt = require("jsonwebtoken");
const { authRequired, requireRole } = require("../../src/middleware");

describe("authRequired middleware", () => {
  const OLD_ENV = process.env.JWT_SECRET;

  beforeAll(() => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test_secret_key";
  });

  afterAll(() => {
    process.env.JWT_SECRET = OLD_ENV;
  });

  function makeRes() {
    return {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
  }

  test("returns 401 when token is missing", () => {
    const req = { headers: {} };
    const res = makeRes();
    const next = jest.fn();

    authRequired(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test("calls next for valid bearer token", () => {
    const token = jwt.sign({ id: 42, role: "student" }, process.env.JWT_SECRET);
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = makeRes();
    const next = jest.fn();

    authRequired(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ id: 42, role: "student" });
  });
});

describe("requireRole middleware", () => {
  function makeRes() {
    return {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
  }

  test("returns 403 for disallowed role", () => {
    const req = { user: { id: 1, role: "student" } };
    const res = makeRes();
    const next = jest.fn();

    requireRole("admin")(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  test("calls next for allowed role", () => {
    const req = { user: { id: 1, role: "admin" } };
    const res = makeRes();
    const next = jest.fn();

    requireRole("admin", "placement_dept")(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });
});
