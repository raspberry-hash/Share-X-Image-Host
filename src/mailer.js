const nodemailer = require('nodemailer');

let transporter;
let warnedMissingConfig = false;

// Lazily built so a missing/invalid config doesn't crash the server at boot —
// registration still works, it just falls back to logging the code.
function getTransporter() {
  if (transporter !== undefined) return transporter;
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
    transporter = null;
    return transporter;
  }
  transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
  return transporter;
}

// Returns true if an email was actually sent, false if it fell back to the
// console (missing config) or failed (bad credentials, network, etc).
async function sendVerificationEmail(to, code) {
  const t = getTransporter();
  if (!t) {
    if (!warnedMissingConfig) {
      console.warn('[mailer] GMAIL_USER/GMAIL_APP_PASSWORD not set in .env — verification codes will be logged here instead of emailed.');
      warnedMissingConfig = true;
    }
    console.log(`[mailer] Verification code for ${to}: ${code}`);
    return false;
  }
  try {
    await t.sendMail({
      from: `"px.host" <${process.env.GMAIL_USER}>`,
      to,
      subject: 'Verify your px.host account',
      text: `Your px.host verification code is ${code}. It expires in 15 minutes.`,
      html: `<div style="font-family:system-ui,sans-serif;padding:24px">
        <p>Your px.host verification code is:</p>
        <p style="font-size:32px;font-weight:700;letter-spacing:6px">${code}</p>
        <p style="color:#888;font-size:13px">This code expires in 15 minutes. If you didn't request this, you can ignore it.</p>
      </div>`,
    });
    return true;
  } catch (err) {
    console.error('[mailer] Failed to send verification email:', err.message);
    console.log(`[mailer] Verification code for ${to}: ${code}`);
    return false;
  }
}

// Returns true if an email was actually sent, false if it fell back to the
// console.
async function sendPasswordResetEmail(to, code) {
  const t = getTransporter();
  if (!t) {
    if (!warnedMissingConfig) {
      console.warn('[mailer] GMAIL_USER/GMAIL_APP_PASSWORD not set in .env — codes will be logged here instead of emailed.');
      warnedMissingConfig = true;
    }
    console.log(`[mailer] Password reset code for ${to}: ${code}`);
    return false;
  }
  try {
    await t.sendMail({
      from: `"px.host" <${process.env.GMAIL_USER}>`,
      to,
      subject: 'Reset your px.host password',
      text: `Your px.host password reset code is ${code}. It expires in 30 minutes. If you didn't request this, you can ignore it — your password hasn't changed.`,
      html: `<div style="font-family:system-ui,sans-serif;padding:24px">
        <p>Your px.host password reset code is:</p>
        <p style="font-size:32px;font-weight:700;letter-spacing:6px">${code}</p>
        <p style="color:#888;font-size:13px">This code expires in 30 minutes. If you didn't request this, you can ignore it — your password hasn't changed.</p>
      </div>`,
    });
    return true;
  } catch (err) {
    console.error('[mailer] Failed to send password reset email:', err.message);
    console.log(`[mailer] Password reset code for ${to}: ${code}`);
    return false;
  }
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail };
