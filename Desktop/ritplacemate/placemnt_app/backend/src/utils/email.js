let nodemailer = null;
try { nodemailer = require("nodemailer"); } catch (_) { nodemailer = null; }

async function sendMail({ to, subject, text, html }) {
  if (!nodemailer) return { ok: false, message: "nodemailer not installed" };
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return { ok: false, message: "SMTP not configured" };
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || "true") === "true",
      auth: { user, pass },
    });
    const fromName = process.env.SMTP_FROM_NAME || "Placement Cell";
    const fromAddr = process.env.MAIL_FROM || user;
    await transporter.sendMail({
      from: `"${fromName}" <${fromAddr}>`,
      to, subject, text, html,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

function getNodemailer() {
  return nodemailer;
}

module.exports = { sendMail, getNodemailer };
