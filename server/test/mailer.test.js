import assert from "node:assert/strict";
import test from "node:test";
import {
  configurePasswordResetMailer,
  createPasswordResetMailer,
  getSmtpConfig,
} from "../src/services/mailer.js";

test("getSmtpConfig returns null when SMTP is unset", () => {
  assert.equal(getSmtpConfig({}), null);
  assert.equal(createPasswordResetMailer({ env: {} }), null);
});

test("getSmtpConfig rejects partial config and invalid ports", () => {
  assert.throws(() => getSmtpConfig({ SMTP_HOST: "smtp.gmail.com" }), /Incomplete SMTP/);
  assert.throws(
    () => getSmtpConfig({ SMTP_HOST: "smtp.gmail.com", SMTP_USER: "a@b.com", SMTP_PASS: "pw", SMTP_PORT: "99999" }),
    /Invalid SMTP_PORT/,
  );
});

test("createPasswordResetMailer sends escaped HTML and text email via Nodemailer", async () => {
  let transportOpts;
  let sent;
  const mailer = createPasswordResetMailer({
    env: {
      SMTP_HOST: "smtp.gmail.com",
      SMTP_PORT: "465",
      SMTP_USER: "sender@example.com",
      SMTP_PASS: "app-password",
      SMTP_FROM: "Reel <sender@example.com>",
    },
    createTransport: (opts) => {
      transportOpts = opts;
      return {
        async sendMail(message) {
          sent = message;
        },
      };
    },
  });

  assert.equal(transportOpts.host, "smtp.gmail.com");
  assert.equal(transportOpts.port, 465);
  assert.equal(transportOpts.secure, true);
  assert.deepEqual(transportOpts.auth, { user: "sender@example.com", pass: "app-password" });

  await mailer({
    email: "user@example.com",
    name: "<script>alert(1)</script>",
    resetUrl: "http://localhost:5173/reset-password?token=abc&x=1",
  });

  assert.equal(sent.from, "Reel <sender@example.com>");
  assert.equal(sent.to, "user@example.com");
  assert.match(sent.subject, /reset/i);
  assert.ok(sent.text.includes("http://localhost:5173/reset-password?token=abc&x=1"));
  assert.ok(sent.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!sent.html.includes("<script>"));
});

test("configurePasswordResetMailer registers the created mailer", () => {
  let registered = "unset";
  const enabled = configurePasswordResetMailer((fn) => { registered = fn; }, { env: {} });
  assert.equal(enabled, false);
  assert.equal(registered, null);
});
