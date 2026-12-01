/* ---------- time zones (IANA ids; offsets computed live, so daylight saving is always right) ---------- */
export const TIMEZONES = [
  ['Asia/Kolkata', 'India (IST) — Kolkata, Mumbai, Delhi, Bengaluru, Chennai'],
  ['Australia/Perth', 'Australia — Perth (AWST)'],
  ['Australia/Darwin', 'Australia — Darwin (ACST)'],
  ['Australia/Adelaide', 'Australia — Adelaide (ACST/ACDT)'],
  ['Australia/Brisbane', 'Australia — Brisbane (AEST)'],
  ['Australia/Sydney', 'Australia — Sydney, Canberra (AEST/AEDT)'],
  ['Australia/Melbourne', 'Australia — Melbourne (AEST/AEDT)'],
  ['Australia/Hobart', 'Australia — Hobart (AEST/AEDT)'],
  ['Australia/Lord_Howe', 'Australia — Lord Howe Island'],
  ['America/Los_Angeles', 'Pacific Time — Los Angeles, San Francisco'],
  ['America/New_York', 'Eastern Time — New York'],
  ['Europe/London', 'London'],
  ['Europe/Berlin', 'Berlin'],
  ['Asia/Singapore', 'Singapore'],
];

/** Labels saved by earlier versions ("(GMT-08:00) Pacific Time") → IANA ids. */
const LEGACY = {
  'Pacific Time': 'America/Los_Angeles',
  'Eastern Time': 'America/New_York',
  London: 'Europe/London',
  Berlin: 'Europe/Berlin',
  Singapore: 'Asia/Singapore',
};

/** Older zone names some systems still report → the current IANA id. */
const ALIAS = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Australia/ACT': 'Australia/Sydney',
  'Australia/Canberra': 'Australia/Sydney',
  'Australia/NSW': 'Australia/Sydney',
  'Australia/Victoria': 'Australia/Melbourne',
  'Australia/Queensland': 'Australia/Brisbane',
  'Australia/West': 'Australia/Perth',
  'Australia/North': 'Australia/Darwin',
  'Australia/South': 'Australia/Adelaide',
  'Australia/Tasmania': 'Australia/Hobart',
  'Australia/LHI': 'Australia/Lord_Howe',
  'US/Pacific': 'America/Los_Angeles',
  'US/Eastern': 'America/New_York',
};
const canon = z => ALIAS[z] || z;

export function browserTz() {
  try {
    return canon(Intl.DateTimeFormat().resolvedOptions().timeZone) || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}

export function normalizeTz(v) {
  if (!v || v === '—') return browserTz();
  if (v.startsWith('(GMT')) return LEGACY[v.replace(/^\([^)]*\)\s*/, '')] || browserTz();
  return canon(v);
}

/** Minutes east of UTC for `zone` right now (e.g. Asia/Kolkata → 330). */
export function tzMinutes(zone, at = new Date()) {
  try {
    const part =
      new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at).find(p => p.type === 'timeZoneName')?.value || 'GMT';
    const m = part.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0)) : 0;
  } catch {
    return 0;
  }
}

export function tzOffsetLabel(zone, at = new Date()) {
  const min = tzMinutes(zone, at);
  const a = Math.abs(min);
  return `GMT${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

/** [id, "(GMT+05:30) India (IST) — …"] sorted by current offset; the selected/browser zone is always included. */
export function tzOptions(selected) {
  const list = [...TIMEZONES];
  for (const z of [selected, browserTz()]) if (z && !list.some(([id]) => id === z)) list.push([z, z.replace(/_/g, ' ').replace('/', ' — ')]);
  return list
    .map(([id, name]) => ({ id, name, min: tzMinutes(id) }))
    .sort((a, b) => a.min - b.min || a.name.localeCompare(b.name))
    .map(z => [z.id, `(${tzOffsetLabel(z.id)}) ${z.name}`]);
}

export function localTime(zone, at = new Date()) {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: 'numeric', minute: '2-digit', weekday: 'short' }).format(at);
  } catch {
    return '';
  }
}
