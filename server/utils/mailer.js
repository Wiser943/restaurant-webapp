// Sends email through Resend's HTTP API (no extra npm package needed).
// Set RESEND_API_KEY and MAIL_FROM (e.g. "VC Kitchen <hello@yourdomain.com>")
// in .env. Without them nothing is sent and the message is printed to the
// server log instead, which is handy while developing.

async function sendMail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!key || !from) {
    console.warn(`[mailer] RESEND_API_KEY / MAIL_FROM not set. Email NOT sent to ${to}: ${subject}\n${text || ''}`);
    return false;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  if (!res.ok) {
    console.error('[mailer] send failed:', res.status, (await res.text().catch(() => '')).slice(0, 200));
    return false;
  }
  return true;
}

module.exports = { sendMail };
