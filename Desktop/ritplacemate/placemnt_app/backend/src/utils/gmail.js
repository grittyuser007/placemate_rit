// Gmail OAuth + send helper.
// Uses googleapis when GOOGLE_CLIENT_ID/SECRET are set; gracefully no-ops otherwise.
// Sender resolution order (per spec):
//   1) Specified user's stored Gmail credentials
//   2) Placement admin's stored Gmail credentials
//   3) Fallback to legacy SMTP (utils/email.js sendMail)
const db = require("../db");

let _googleapis = null;
function loadGoogle() {
  if (_googleapis) return _googleapis;
  try {
    _googleapis = require("googleapis");
  } catch (e) {
    _googleapis = null;
  }
  return _googleapis;
}

function getOAuth2Client() {
  const g = loadGoogle();
  if (!g) return null;
  const { google } = g;
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT || "http://localhost:5000/auth/gmail/callback";
  if (!clientId || !clientSecret) return null;
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

function getAuthUrl(state) {
  const oauth = getOAuth2Client();
  if (!oauth) return null;
  return oauth.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
    state,
  });
}

async function exchangeCodeForTokens(code) {
  const oauth = getOAuth2Client();
  if (!oauth) throw new Error("Gmail OAuth not configured");
  const { tokens } = await oauth.getToken(code);
  oauth.setCredentials(tokens);
  const g = loadGoogle();
  const oauth2 = g.google.oauth2({ version: "v2", auth: oauth });
  const profile = await oauth2.userinfo.get();
  return { tokens, email: profile.data.email };
}

async function saveCredentials(userId, email, tokens) {
  await db.query(
    `INSERT INTO gmail_credentials (user_id, email, access_token, refresh_token, scope, token_type, expiry_date, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       email=EXCLUDED.email,
       access_token=EXCLUDED.access_token,
       refresh_token=COALESCE(EXCLUDED.refresh_token, gmail_credentials.refresh_token),
       scope=EXCLUDED.scope,
       token_type=EXCLUDED.token_type,
       expiry_date=EXCLUDED.expiry_date,
       updated_at=NOW()`,
    [userId, email, tokens.access_token || null, tokens.refresh_token || null, tokens.scope || null, tokens.token_type || null, tokens.expiry_date || null]
  );
}

async function getCredentialsRow(userId) {
  const { rows } = await db.query(`SELECT * FROM gmail_credentials WHERE user_id=$1`, [userId]);
  return rows[0] || null;
}

async function getPlacementAdminCredentials() {
  const { rows } = await db.query(
    `SELECT gc.* FROM gmail_credentials gc
       JOIN users u ON u.id = gc.user_id
      WHERE u.role IN ('admin','placement_dept')
      ORDER BY u.role='admin' DESC, gc.updated_at DESC
      LIMIT 1`
  );
  return rows[0] || null;
}

function makeAuthedClient(row) {
  const g = loadGoogle();
  if (!g || !row) return null;
  const oauth = getOAuth2Client();
  if (!oauth) return null;
  oauth.setCredentials({
    access_token: row.access_token,
    refresh_token: row.refresh_token,
    scope: row.scope,
    token_type: row.token_type,
    expiry_date: row.expiry_date ? Number(row.expiry_date) : undefined,
  });
  return oauth;
}

function buildRawMessage({ from, to, subject, html, text }) {
  const boundary = "ph_b_" + Date.now();
  const headers = [
    `From: ${from}`,
    `To: ${Array.isArray(to) ? to.join(", ") : to}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "",
    text || (html ? html.replace(/<[^>]+>/g, "") : ""),
    "",
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "",
    html || `<pre>${text || ""}</pre>`,
    "",
    `--${boundary}--`,
  ].join("\r\n");
  return Buffer.from(headers).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sendViaGmail(authedOAuth, fromEmail, { to, subject, html, text }) {
  const g = loadGoogle();
  if (!g) throw new Error("googleapis not installed");
  const gmail = g.google.gmail({ version: "v1", auth: authedOAuth });
  const raw = buildRawMessage({ from: fromEmail, to, subject, html, text });
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

// Public API: sends an email on behalf of `senderUserId` if possible, with fallbacks.
async function sendMailAs(senderUserId, opts) {
  const tryRow = async (row) => {
    if (!row) return false;
    const client = makeAuthedClient(row);
    if (!client) return false;
    try {
      await sendViaGmail(client, row.email, opts);
      return true;
    } catch (e) {
      console.warn(`[Gmail] send failed for ${row.email}:`, e.message);
      return false;
    }
  };

  if (senderUserId) {
    const own = await getCredentialsRow(senderUserId);
    if (await tryRow(own)) return { delivered: true, via: "user_gmail" };
  }
  const admin = await getPlacementAdminCredentials();
  if (await tryRow(admin)) return { delivered: true, via: "admin_gmail" };

  // Fallback: legacy nodemailer SMTP
  try {
    const { sendMail } = require("./email");
    await sendMail({ to: opts.to, subject: opts.subject, html: opts.html, text: opts.text });
    return { delivered: true, via: "smtp_fallback" };
  } catch (e) {
    console.warn(`[Mail] all senders failed:`, e.message);
    return { delivered: false, via: "none", error: e.message };
  }
}

module.exports = {
  getAuthUrl,
  exchangeCodeForTokens,
  saveCredentials,
  getCredentialsRow,
  getPlacementAdminCredentials,
  sendMailAs,
};
