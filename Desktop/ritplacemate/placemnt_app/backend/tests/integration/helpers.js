const request = require("supertest");
const { app } = require("../../src/server");
const db = require("../../src/db");

function uniqueEmail(prefix) {
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  return `${prefix}_${stamp}@example.com`;
}

async function registerAndLogin({ role, namePrefix }) {
  const email = uniqueEmail(role);
  const password = "Pass@12345";
  const name = `${namePrefix || role} ${Date.now()}`;

  const registerRes = await request(app).post("/auth/register").send({
    email,
    password,
    name,
    role,
  });

  if (registerRes.status !== 201) {
    throw new Error(`Registration failed (${registerRes.status}): ${JSON.stringify(registerRes.body)}`);
  }

  const loginRes = await request(app).post("/auth/login").send({ email, password });
  if (loginRes.status !== 200) {
    throw new Error(`Login failed (${loginRes.status}): ${JSON.stringify(loginRes.body)}`);
  }

  return {
    email,
    password,
    token: loginRes.body.token,
    user: loginRes.body.user,
  };
}

async function cleanupUsersByEmail(emails) {
  if (!emails.length) return;
  await db.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [emails]);
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

module.exports = {
  app,
  db,
  authHeader,
  registerAndLogin,
  cleanupUsersByEmail,
};
