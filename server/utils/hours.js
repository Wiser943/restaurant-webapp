// Opening-hours maths. Pure functions (no DB), so they are easy to test.
// Everything is evaluated in the kitchen's own timezone, not the server's
// (Vercel servers run in UTC, which would make "9am" mean 10am in Lagos).

const TZ = process.env.KITCHEN_TIMEZONE || 'Africa/Lagos';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function partsInTz(date) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { day, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function pretty(hhmm) {
  const m = toMinutes(hhmm);
  if (m == null) return hhmm;
  const h24 = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const h12 = ((h24 + 11) % 12) + 1;
  return `${h12}${mm === '00' ? '' : ':' + mm}${h24 < 12 ? 'am' : 'pm'}`;
}

// Is the schedule "open" at this moment? (Ignores the manual pause switch.)
function isWithinSchedule(hours, date = new Date()) {
  if (!hours || !hours.enabled) return true;
  const { day, minutes } = partsInTz(date);
  const today = hours.days?.[day];
  if (!today || today.closed) return false;
  const open = toMinutes(today.open);
  const close = toMinutes(today.close);
  if (open == null || close == null) return false;
  // close <= open means it runs past midnight, e.g. 18:00 -> 02:00
  return close > open ? minutes >= open && minutes < close : minutes >= open || minutes < close;
}

// "Opens today at 9am" / "Opens Monday at 9am" / null when nothing is scheduled.
function nextOpeningText(hours, date = new Date()) {
  if (!hours || !hours.enabled) return null;
  const { day, minutes } = partsInTz(date);
  for (let offset = 0; offset < 7; offset++) {
    const d = hours.days?.[(day + offset) % 7];
    if (!d || d.closed) continue;
    const open = toMinutes(d.open);
    if (open == null) continue;
    if (offset === 0 && open <= minutes) continue; // already passed today
    const label = offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : DAY_NAMES[(day + offset) % 7];
    return `Opens ${label} at ${pretty(d.open)}`;
  }
  return null;
}

// What the public site needs to know right now.
function describeStatus(settings, date = new Date()) {
  const paused = Boolean(settings.ordersPaused);
  const inSchedule = isWithinSchedule(settings.hours, date);
  const open = !paused && inSchedule;
  let message = null;
  if (paused) message = settings.pausedMessage || "We're not taking orders right now.";
  else if (!inSchedule) message = nextOpeningText(settings.hours, date) || "We're closed right now.";
  return { open, paused, message, nextOpen: open ? null : nextOpeningText(settings.hours, date) };
}

module.exports = { TZ, isWithinSchedule, nextOpeningText, describeStatus, toMinutes, pretty };
