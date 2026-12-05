// Pure time-tracking logic: no DOM and no storage, so all of it can be unit-tested.
// Every date calculation uses the device's local time zone.

export const COLOR_COUNT = 8;
export const MIN_ENTRY_MS = 5000;
export const STATE_VERSION = 1;
export const NAME_MAX = 40;
export const NOTE_MAX = 200;

const MINUTE = 60_000;
const pad = (n) => String(n).padStart(2, '0');

export function uid() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  );
}

// ---------- Dates ----------

export function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Adds calendar days (not 24-hour blocks), so it stays correct across daylight-saving changes. */
export function addDays(ts, n) {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** weekStart: 0 = Sunday, 1 = Monday. */
export function startOfWeek(ts, weekStart = 1) {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() - ((d.getDay() - weekStart + 7) % 7));
  return d.getTime();
}

export function startOfMonth(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

export function addMonths(ts, n) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
}

/** "2026-12-05" in local time. */
export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Value for <input type="datetime-local">: "2026-12-05T14:05" in local time. */
export function toLocalInput(ts) {
  const d = new Date(ts);
  return `${dayKey(ts)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parses a datetime-local value as local time. Returns NaN when it is not valid. */
export function fromLocalInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value ?? ''));
  if (!m) return NaN;
  const [y, mo, d, hh, mm] = m.slice(1).map(Number);
  return new Date(y, mo - 1, d, hh, mm).getTime();
}

/** A half-open range { start, end } for the week or month containing `anchor`. */
export function rangeFor(period, anchor, weekStart = 1) {
  if (period === 'month') {
    const start = startOfMonth(anchor);
    return { start, end: addMonths(start, 1) };
  }
  const start = startOfWeek(anchor, weekStart);
  return { start, end: addDays(start, 7) };
}

/** Moves an anchor one period back (-1) or forward (+1). */
export function shiftAnchor(period, anchor, direction, weekStart = 1) {
  const { start } = rangeFor(period, anchor, weekStart);
  return period === 'month' ? addMonths(start, direction) : addDays(start, 7 * direction);
}

export function daysIn(range) {
  const days = [];
  for (let t = range.start; t < range.end; t = addDays(t, 1)) days.push(t);
  return days;
}

// ---------- Formatting ----------

/** "1:05:09" for the running clock. */
export function formatClock(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/** "1h 5m", "25m", or "40s" for anything under a minute. */
export function formatDuration(ms) {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  if (totalSec === 0) return '0m';
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** Picks round axis ticks (in ms) that cover `maxMs` with at most four steps. */
export function niceAxis(maxMs) {
  if (!(maxMs > 0)) return { step: 30 * MINUTE, max: 60 * MINUTE, ticks: [0, 30 * MINUTE, 60 * MINUTE] };
  const steps = [5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1440].map((m) => m * MINUTE);
  const day = 1440 * MINUTE;
  const step = steps.find((s) => maxMs / s <= 4) ?? day * Math.ceil(maxMs / (4 * day));
  const count = Math.max(1, Math.ceil(maxMs / step));
  const ticks = Array.from({ length: count + 1 }, (_, i) => i * step);
  return { step, max: count * step, ticks };
}

// ---------- State ----------

export function defaultState(weekStart = 1) {
  return {
    version: STATE_VERSION,
    categories: ['Journaling', 'Exercise', 'Family time'].map((name, color) => ({
      id: uid(),
      name,
      color,
      archived: false,
    })),
    entries: [],
    settings: { weekStart: weekStart === 0 ? 0 : 1, lastBackupAt: null, hideInstallHint: false },
  };
}

/**
 * Returns a clean copy of saved or imported data, dropping anything malformed.
 * Throws when the data is not recognizable at all.
 */
export function normalizeState(data) {
  if (!data || !Array.isArray(data.categories) || !Array.isArray(data.entries)) {
    throw new Error('That file is not a Timekeeper backup.');
  }
  const categoryIds = new Set();
  const categories = [];
  for (const c of data.categories) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string' || categoryIds.has(c.id)) continue;
    categoryIds.add(c.id);
    categories.push({
      id: c.id,
      name: c.name.trim().slice(0, NAME_MAX) || 'Untitled',
      color: Number.isInteger(c.color) ? ((c.color % COLOR_COUNT) + COLOR_COUNT) % COLOR_COUNT : 0,
      archived: c.archived === true,
    });
  }
  const entryIds = new Set();
  const entries = [];
  let hasRunning = false;
  for (const e of data.entries) {
    if (!e || typeof e.id !== 'string' || entryIds.has(e.id) || !Number.isFinite(e.start)) continue;
    const running = e.end == null;
    if (!running && !(Number.isFinite(e.end) && e.end >= e.start)) continue;
    if (running && hasRunning) continue; // only one timer can run at a time
    hasRunning ||= running;
    entryIds.add(e.id);
    entries.push({
      id: e.id,
      categoryId: categoryIds.has(e.categoryId) ? e.categoryId : null,
      note: typeof e.note === 'string' ? e.note.slice(0, NOTE_MAX) : '',
      start: e.start,
      end: running ? null : e.end,
    });
  }
  const s = data.settings ?? {};
  return {
    version: STATE_VERSION,
    categories,
    entries,
    settings: {
      weekStart: s.weekStart === 0 ? 0 : 1,
      lastBackupAt: Number.isFinite(s.lastBackupAt) ? s.lastBackupAt : null,
      hideInstallHint: s.hideInstallHint === true,
    },
  };
}

export function makeBackup(state, now) {
  return JSON.stringify({ app: 'timekeeper', version: STATE_VERSION, exportedAt: new Date(now).toISOString(), data: state }, null, 2);
}

export function parseBackup(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file is not a Timekeeper backup.');
  }
  return normalizeState(raw?.app === 'timekeeper' ? raw.data : raw);
}

// ---------- Categories ----------

export function categoryById(state, id) {
  return state.categories.find((c) => c.id === id) ?? null;
}

export function activeCategories(state) {
  return state.categories.filter((c) => !c.archived);
}

/** The first color no active category uses yet; wraps around once all are taken. */
export function nextColor(state) {
  const used = new Set(activeCategories(state).map((c) => c.color));
  for (let i = 0; i < COLOR_COUNT; i++) if (!used.has(i)) return i;
  return state.categories.length % COLOR_COUNT;
}

/** Returns a message describing the problem, or null when the name is fine. */
export function validateCategoryName(state, name, ignoreId = null) {
  const clean = String(name ?? '').trim();
  if (!clean) return 'Give the category a name.';
  if (clean.length > NAME_MAX) return `Keep the name under ${NAME_MAX} characters.`;
  const clash = activeCategories(state).some(
    (c) => c.id !== ignoreId && c.name.toLowerCase() === clean.toLowerCase(),
  );
  return clash ? 'You already have a category with that name.' : null;
}

export function countEntries(state, categoryId) {
  return state.entries.filter((e) => e.categoryId === categoryId).length;
}

/** Deletes an unused category; one with entries is archived so history keeps its name and color. */
export function removeCategory(state, id) {
  const cat = categoryById(state, id);
  if (!cat) return { archived: false };
  if (countEntries(state, id) > 0) {
    cat.archived = true;
    return { archived: true };
  }
  state.categories = state.categories.filter((c) => c.id !== id);
  return { archived: false };
}

// ---------- Timer and entries ----------

export function runningEntry(state) {
  return state.entries.find((e) => e.end == null) ?? null;
}

/** Stops the running timer. Anything shorter than MIN_ENTRY_MS is treated as a mis-tap and dropped. */
export function stopTimer(state, now) {
  const entry = runningEntry(state);
  if (!entry) return { stopped: null, discarded: false };
  if (now - entry.start < MIN_ENTRY_MS) {
    state.entries = state.entries.filter((e) => e !== entry);
    return { stopped: entry, discarded: true };
  }
  entry.end = now;
  return { stopped: entry, discarded: false };
}

/** Starts a timer, stopping whichever one was running. */
export function startTimer(state, categoryId, now, note = '') {
  const previous = stopTimer(state, now);
  const entry = { id: uid(), categoryId, note, start: now, end: null };
  state.entries.push(entry);
  return { entry, ...previous };
}

/** Returns a message describing the problem, or null when the times are fine. */
export function validateEntry(entry, now) {
  if (!Number.isFinite(entry.start)) return 'Pick a start time.';
  if (entry.end == null) return entry.start > now ? 'A running timer cannot start in the future.' : null;
  if (!Number.isFinite(entry.end)) return 'Pick an end time.';
  return entry.end > entry.start ? null : 'The end time must be after the start time.';
}

export function entryDuration(entry, now) {
  return Math.max(0, (entry.end ?? now) - entry.start);
}

/** Finished entries, newest first. */
export function completedEntries(state) {
  return state.entries.filter((e) => e.end != null).sort((a, b) => b.start - a.start);
}

/** Groups entries (already sorted) under the day they started on. */
export function groupByDay(entries, now) {
  const groups = [];
  for (const e of entries) {
    const day = startOfDay(e.start);
    let group = groups.at(-1);
    if (!group || group.day !== day) groups.push((group = { day, entries: [], total: 0 }));
    group.entries.push(e);
    group.total += entryDuration(e, now);
  }
  return groups;
}

/**
 * Totals for a range, per category and per day. An entry that crosses midnight is split
 * between the days it touches, and a running entry counts up to `now`.
 */
export function summarize(entries, range, now) {
  const days = daysIn(range);
  const byDay = days.map((day) => ({ day, total: 0, byCategory: {} }));
  const byCategory = {};
  let total = 0;
  for (const e of entries) {
    const from = Math.max(e.start, range.start);
    const to = Math.min(e.end ?? now, range.end);
    if (to <= from) continue;
    const key = e.categoryId ?? '';
    for (let i = 0; i < days.length; i++) {
      const dayEnd = i + 1 < days.length ? days[i + 1] : range.end;
      if (dayEnd <= from) continue;
      if (days[i] >= to) break;
      const part = Math.min(to, dayEnd) - Math.max(from, days[i]);
      byDay[i].total += part;
      byDay[i].byCategory[key] = (byDay[i].byCategory[key] ?? 0) + part;
    }
    byCategory[key] = (byCategory[key] ?? 0) + (to - from);
    total += to - from;
  }
  return { total, byCategory, byDay };
}

// ---------- CSV ----------

function csvText(value) {
  let s = String(value ?? '');
  // A leading =, +, - or @ would be run as a formula by spreadsheet apps.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function toCSV(state) {
  const names = new Map(state.categories.map((c) => [c.id, c.name]));
  const stamp = (ts) => toLocalInput(ts).replace('T', ' ');
  const rows = [['Start', 'End', 'Minutes', 'Hours', 'Category', 'Note']];
  for (const e of completedEntries(state).reverse()) {
    const ms = e.end - e.start;
    rows.push([
      stamp(e.start),
      stamp(e.end),
      Math.round(ms / MINUTE),
      (ms / 3_600_000).toFixed(2),
      csvText(names.get(e.categoryId) ?? ''),
      csvText(e.note),
    ]);
  }
  return rows.map((r) => r.join(',')).join('\r\n') + '\r\n';
}
