// Automatic check of a customer's transfer screenshot.
//
// Two halves:
//   1. extractReceipt()  - asks Gemini to READ the screenshot and return the
//      facts on it (amount, recipient, time, reference...). It decides nothing.
//   2. evaluateReceipt() - plain code that compares those facts with the
//      order. Pure and deterministic, so the rules are easy to read and test.
//
// The AI can only ever APPROVE. If anything is missing, unclear or doesn't
// match, the order simply stays "waiting for admin" exactly as before.

const crypto = require('crypto');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const ALLOWED_IMAGE_HOSTS = ['i.ibb.co', 'ibb.co', 'i.ibb.co.com', 'ibb.co.com'];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const NIGERIA_UTC_OFFSET_MIN = 60; // Nigeria is UTC+1 all year, no daylight saving

function isConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

// ---------- 1. Reading the screenshot ----------

async function fetchProofImage(url) {
  let parsed;
  try { parsed = new URL(url); } catch (e) { throw new Error('Screenshot link is not a valid URL.'); }
  if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.includes(parsed.hostname)) {
    // Stops the server being used to fetch arbitrary internal/external URLs.
    throw new Error('Screenshot was not uploaded through the app.');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(parsed.href, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Could not download the screenshot (${res.status}).`);
    const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!mimeType.startsWith('image/')) throw new Error('That file is not an image.');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES) throw new Error('Screenshot is too large to check automatically.');
    return { buffer, mimeType, hash: crypto.createHash('sha256').update(buffer).digest('hex') };
  } finally {
    clearTimeout(timer);
  }
}

const RECEIPT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    isTransferReceipt: { type: 'BOOLEAN' },
    status: { type: 'STRING', enum: ['successful', 'pending', 'failed', 'unknown'] },
    amount: { type: 'NUMBER', nullable: true },
    currency: { type: 'STRING', nullable: true },
    recipientName: { type: 'STRING', nullable: true },
    recipientAccount: { type: 'STRING', nullable: true },
    recipientBank: { type: 'STRING', nullable: true },
    senderName: { type: 'STRING', nullable: true },
    transactionTime: { type: 'STRING', nullable: true },
    reference: { type: 'STRING', nullable: true },
    looksEdited: { type: 'BOOLEAN' },
    confidence: { type: 'NUMBER' },
  },
  required: ['isTransferReceipt', 'status', 'looksEdited', 'confidence'],
};

async function extractReceipt(image, now = new Date()) {
  if (!isConfigured()) throw new Error('GEMINI_API_KEY is not set.');

  const todayLagos = new Date(now.getTime() + NIGERIA_UTC_OFFSET_MIN * 60000).toISOString().slice(0, 10);
  const prompt = [
    'You read screenshots of Nigerian bank-transfer receipts (bank apps, OPay, Kuda, PalmPay, Moniepoint, etc).',
    'Return ONLY what is visibly printed on the image. Never guess or invent a value; use null when it is not shown.',
    `Today's date in Nigeria is ${todayLagos}. If the receipt shows a date without a year, use the year that makes the date closest to today.`,
    'Fields:',
    '- isTransferReceipt: true only if this is a completed or attempted money-transfer receipt.',
    '- status: "successful" only if the receipt clearly says successful/completed/approved. "pending" for processing/pending, "failed" for failed/reversed, otherwise "unknown".',
    '- amount: the amount transferred as a plain number in Naira (no symbol, no commas). Exclude fees.',
    '- currency: e.g. NGN.',
    '- recipientName / recipientAccount / recipientBank: the beneficiary (the person RECEIVING money). Keep account digits exactly as shown, including any masking characters like * or X.',
    '- senderName: the person who sent it.',
    '- transactionTime: the date and time printed on the receipt, as local Nigeria time in the format YYYY-MM-DDTHH:mm:ss. Use null if no time is shown.',
    '- reference: the transaction reference / session ID / transaction number, exactly as printed.',
    '- looksEdited: true if the image shows signs of tampering (mismatched fonts, misaligned or pasted text, inconsistent digits, odd artifacts around amounts or dates). Otherwise false.',
    '- confidence: 0 to 1, how sure you are that you read every field above correctly.',
  ].join('\n');

  const body = {
    contents: [{
      parts: [
        { text: prompt },
        { inline_data: { mime_type: image.mimeType, data: image.buffer.toString('base64') } },
      ],
    }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: RECEIPT_SCHEMA,
    },
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      }
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Gemini ${res.status}: ${detail.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 2. Judging it ----------

// Receipt time is local Nigeria time with no zone; turn it into a real instant.
function parseNigeriaTime(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(str || ''));
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s || 0) - NIGERIA_UTC_OFFSET_MIN * 60000);
}

// Does the account number on the receipt match ours?
//  'match'    - same 10 digits, or a masked number (012****789) that fits ours
//  'mismatch' - shows an account that cannot be ours
//  'unknown'  - nothing usable shown
function compareAccount(shown, actual) {
  const want = String(actual || '').replace(/\D/g, '');
  const raw = String(shown || '').replace(/[\s-]/g, '');
  if (!want || !raw) return 'unknown';
  const digitsOnly = raw.replace(/\D/g, '');
  if (digitsOnly.length === raw.length) {
    return digitsOnly === want ? 'match' : digitsOnly.length >= 6 ? 'mismatch' : 'unknown';
  }
  // masked: any non-digit counts as one hidden digit
  if (raw.length !== want.length) return 'unknown';
  const visible = digitsOnly.length;
  if (visible < 4) return 'unknown';
  for (let i = 0; i < raw.length; i++) {
    if (/\d/.test(raw[i]) && raw[i] !== want[i]) return 'mismatch';
  }
  return 'match';
}

function nameTokens(s) {
  const stop = new Set(['ltd', 'limited', 'enterprises', 'enterprise', 'nig', 'nigeria', 'and', 'the', 'of', 'mr', 'mrs', 'miss']);
  return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !stop.has(t));
}

function compareName(shown, actual) {
  const a = nameTokens(shown);
  const b = nameTokens(actual);
  if (!a.length || !b.length) return 'unknown';
  const shared = a.filter((t) => b.includes(t)).length;
  const needed = Math.min(2, b.length);
  return shared >= needed ? 'match' : 'mismatch';
}

/**
 * @returns {{ approved: boolean, reasons: string[] }}  reasons are plain
 * English, shown to the admin when the order is left for manual checking.
 */
function evaluateReceipt({ receipt, order, paymentInfo, settings, now = new Date(), approvedAt, duplicateOf }) {
  const reasons = [];
  const cfg = settings.autoVerify || {};

  if (!receipt) return { approved: false, reasons: ['The screenshot could not be read.'] };

  if (cfg.maxAmount != null && order.totalAmount > cfg.maxAmount) {
    reasons.push(`Order is over the automatic limit of ₦${Number(cfg.maxAmount).toLocaleString('en-NG')}.`);
  }
  if (!receipt.isTransferReceipt) reasons.push("The image doesn't look like a transfer receipt.");
  if (receipt.status !== 'successful') reasons.push(`The receipt does not clearly say the transfer was successful (it says: ${receipt.status}).`);
  if (receipt.looksEdited) reasons.push('The image shows possible signs of editing.');
  if (!(receipt.confidence >= 0.85)) reasons.push('The text was hard to read with confidence.');

  // Amount: must be exactly what is owed
  if (receipt.amount == null) reasons.push('No amount could be read.');
  else if (Math.round(receipt.amount * 100) !== Math.round(order.totalAmount * 100)) {
    reasons.push(`Amount on receipt is ₦${Number(receipt.amount).toLocaleString('en-NG')} but the order is ₦${Number(order.totalAmount).toLocaleString('en-NG')}.`);
  }
  if (receipt.currency && !/^(ngn|₦|naira)$/i.test(receipt.currency.trim())) {
    reasons.push(`Currency is ${receipt.currency}, not Naira.`);
  }

  // Recipient: must be our account
  if (!paymentInfo) {
    reasons.push('No bank account is set up to compare against.');
  } else {
    const acct = compareAccount(receipt.recipientAccount, paymentInfo.accountNumber);
    const name = compareName(receipt.recipientName, paymentInfo.accountName);
    const fullNumberShown = acct === 'match' && /^\d+$/.test(String(receipt.recipientAccount || '').replace(/[\s-]/g, ''));
    if (acct === 'mismatch') reasons.push('The receiving account number is not ours.');
    else if (acct === 'match' && !fullNumberShown && name === 'mismatch') reasons.push('Partly hidden account number matches, but the receiving name does not.');
    else if (acct === 'unknown' && name !== 'match') reasons.push('Could not confirm the receiving account from the receipt.');
  }

  // Time: after we approved the order, recent, not in the future
  const when = parseNigeriaTime(receipt.transactionTime);
  if (!when) {
    reasons.push('No transaction date and time could be read.');
  } else {
    const slackMs = 2 * 60 * 1000;
    const maxAgeMs = (cfg.maxAgeMinutes || 30) * 60 * 1000;
    if (when.getTime() > now.getTime() + 5 * 60 * 1000) reasons.push('The transaction time is in the future.');
    else if (now.getTime() - when.getTime() > maxAgeMs) reasons.push(`The transfer is older than ${cfg.maxAgeMinutes || 30} minutes.`);
    if (approvedAt && when.getTime() < new Date(approvedAt).getTime() - slackMs) {
      reasons.push('The transfer was made before this order was approved.');
    }
  }

  // Reference: needed, and must not belong to another order
  const ref = String(receipt.reference || '').trim();
  if (ref.length < 6) reasons.push('No transaction reference could be read.');
  if (duplicateOf) reasons.push(`This receipt was already used for order #${duplicateOf}.`);

  return { approved: reasons.length === 0, reasons };
}

module.exports = {
  isConfigured, fetchProofImage, extractReceipt, evaluateReceipt,
  parseNigeriaTime, compareAccount, compareName,
};
