import nodemailer from "nodemailer";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getSmtpConfig(env = process.env) {
  const host = (env.SMTP_HOST || "").trim();
  const user = (env.SMTP_USER || "").trim();
  const pass = env.SMTP_PASS || "";
  if (!host && !user && !pass) return null;
  if (!host || !user || !pass) {
    throw new Error("Incomplete SMTP configuration: set SMTP_HOST, SMTP_USER, and SMTP_PASS together.");
  }
  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid SMTP_PORT: expected an integer between 1 and 65535.");
  }
  const secureRaw = (env.SMTP_SECURE || "").trim().toLowerCase();
  const secure = secureRaw ? secureRaw === "true" : port === 465;
  const from = (env.SMTP_FROM || "").trim() || user;
  return { host, port, secure, user, pass, from };
}

export function createPasswordResetMailer({
  env = process.env,
  createTransport = nodemailer.createTransport,
} = {}) {
  const config = getSmtpConfig(env);
  if (!config) return null;

  const transporter = createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  return async function sendPasswordResetEmail({ email, name, resetUrl }) {
    const recipientName = (name || "there").trim() || "there";
    const safeName = escapeHtml(recipientName);
    const safeUrl = escapeHtml(resetUrl);
    const info = await transporter.sendMail({
      from: config.from,
      to: email,
      subject: "Reset your Reel password",
      text: [
        `Hi ${recipientName},`,
        "",
        "We received a request to reset your password.",
        "Open this link within 15 minutes to choose a new password:",
        resetUrl,
        "",
        "If you did not request this, you can safely ignore this email.",
      ].join("\n"),
      html: `<p>Hi ${safeName},</p>
<p>We received a request to reset your password.</p>
<p><a href="${safeUrl}">Reset your password</a> (this link expires in 15 minutes).</p>
<p>If the button does not work, copy and paste this link into your browser:<br>${safeUrl}</p>
<p>If you did not request this, you can safely ignore this email.</p>`,
    });
    console.log(JSON.stringify({
      event: "password_reset_email_sent",
      accepted: info?.accepted?.length ?? 0,
      rejected: info?.rejected?.length ?? 0,
      messageId: info?.messageId || null,
    }));
  };
}

export function configurePasswordResetMailer(setMailer, options = {}) {
  const mailer = createPasswordResetMailer(options);
  setMailer(mailer);
  return Boolean(mailer);
}
