import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';

const HOUR = 3_600_000;
const MIN = 60_000;
const at = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();

function emptyState() {
  const state = L.defaultState(1);
  return state;
}

test('startOfWeek honors the chosen first day', () => {
  const saturday = at(2026, 12, 5, 15); // Saturday 5 Dec 2026
  assert.equal(L.startOfWeek(saturday, 1), at(2026, 11, 30)); // Monday
  assert.equal(L.startOfWeek(saturday, 0), at(2026, 11, 29)); // Sunday
  assert.equal(L.startOfWeek(at(2026, 11, 30, 0, 0), 1), at(2026, 11, 30)); // already a Monday
});

test('week and month ranges are half-open and cover whole days', () => {
  const week = L.rangeFor('week', at(2026, 12, 5, 9), 1);
  assert.deepEqual(week, { start: at(2026, 11, 30), end: at(2026, 12, 7) });
  assert.equal(L.daysIn(week).length, 7);

  const month = L.rangeFor('month', at(2026, 2, 14), 1);
  assert.deepEqual(month, { start: at(2026, 2, 1), end: at(2026, 3, 1) });
  assert.equal(L.daysIn(month).length, 28);
});

test('shiftAnchor moves by one period', () => {
  const anchor = at(2026, 12, 5, 9);
  assert.equal(L.shiftAnchor('week', anchor, -1, 1), at(2026, 11, 23));
  assert.equal(L.shiftAnchor('week', anchor, 1, 1), at(2026, 12, 7));
  assert.equal(L.shiftAnchor('month', anchor, -1, 1), at(2026, 11, 1));
  assert.equal(L.shiftAnchor('month', at(2026, 12, 31), 1, 1), at(2027, 1, 1));
});

test('weeks that contain a daylight-saving change still have seven calendar days', () => {
  // 8 March 2026 and 1 November 2026 are US clock changes; in other zones this is an ordinary week.
  for (const day of [at(2026, 3, 8, 12), at(2026, 11, 1, 12)]) {
    const days = L.daysIn(L.rangeFor('week', day, 0));
    assert.equal(days.length, 7);
    for (const d of days) assert.equal(new Date(d).getHours(), 0);
  }
});

test('datetime-local values round-trip in local time', () => {
  const ts = at(2026, 12, 5, 14, 5);
  assert.equal(L.toLocalInput(ts), '2026-12-05T14:05');
  assert.equal(L.fromLocalInput('2026-12-05T14:05'), ts);
  assert.ok(Number.isNaN(L.fromLocalInput('')));
  assert.ok(Number.isNaN(L.fromLocalInput('not a date')));
});

test('formatters', () => {
  assert.equal(L.formatClock(0), '0:00:00');
  assert.equal(L.formatClock(HOUR + 5 * MIN + 9_000), '1:05:09');
  assert.equal(L.formatClock(-5), '0:00:00');
  assert.equal(L.formatDuration(0), '0m');
  assert.equal(L.formatDuration(40_000), '40s');
  assert.equal(L.formatDuration(25 * MIN + 59_000), '25m');
  assert.equal(L.formatDuration(HOUR), '1h');
  assert.equal(L.formatDuration(HOUR + 5 * MIN), '1h 5m');
});

test('niceAxis picks round steps that cover the largest value', () => {
  assert.deepEqual(L.niceAxis(0).ticks, [0, 30 * MIN, HOUR]);
  const small = L.niceAxis(50 * MIN);
  assert.equal(small.step, 15 * MIN);
  assert.equal(small.max, HOUR);
  const big = L.niceAxis(5.5 * HOUR);
  assert.equal(big.step, 2 * HOUR);
  assert.equal(big.max, 6 * HOUR);
  assert.deepEqual(big.ticks, [0, 2 * HOUR, 4 * HOUR, 6 * HOUR]);
  const huge = L.niceAxis(200 * HOUR);
  assert.ok(huge.max >= 200 * HOUR);
  assert.ok(huge.ticks.length <= 5);
});

test('starting a timer stops the one that was running', () => {
  const state = emptyState();
  const [a, b] = state.categories;
  const t0 = at(2026, 12, 5, 9);
  L.startTimer(state, a.id, t0);
  const result = L.startTimer(state, b.id, t0 + 30 * MIN, 'note');

  assert.equal(result.discarded, false);
  assert.equal(state.entries.length, 2);
  assert.equal(state.entries[0].end, t0 + 30 * MIN);
  assert.equal(L.runningEntry(state).categoryId, b.id);
  assert.equal(L.runningEntry(state).note, 'note');
});

test('a timer stopped within five seconds is discarded as a mis-tap', () => {
  const state = emptyState();
  const t0 = at(2026, 12, 5, 9);
  L.startTimer(state, state.categories[0].id, t0);
  assert.deepEqual(
    { ...L.stopTimer(state, t0 + 2_000), stopped: undefined },
    { stopped: undefined, discarded: true },
  );
  assert.equal(state.entries.length, 0);

  L.startTimer(state, state.categories[0].id, t0);
  assert.equal(L.stopTimer(state, t0 + L.MIN_ENTRY_MS).discarded, false);
  assert.equal(state.entries.length, 1);
  assert.equal(L.stopTimer(state, t0 + HOUR).stopped, null); // nothing left to stop
});

test('summarize splits an entry that crosses midnight between both days', () => {
  const state = emptyState();
  const sleep = state.categories[0].id;
  state.entries.push({ id: 'e1', categoryId: sleep, note: '', start: at(2026, 12, 1, 23), end: at(2026, 12, 2, 7) });
  const range = L.rangeFor('week', at(2026, 12, 2), 1);
  const sum = L.summarize(state.entries, range, at(2026, 12, 5));

  assert.equal(sum.total, 8 * HOUR);
  assert.equal(sum.byCategory[sleep], 8 * HOUR);
  assert.equal(sum.byDay[1].total, HOUR); // Tuesday 1 Dec
  assert.equal(sum.byDay[2].total, 7 * HOUR); // Wednesday 2 Dec
  assert.equal(sum.byDay.reduce((n, d) => n + d.total, 0), sum.total);
});

test('summarize clips to the range and counts a running entry up to now', () => {
  const state = emptyState();
  const [a, b] = state.categories;
  const range = L.rangeFor('week', at(2026, 12, 2), 1); // Mon 30 Nov to Sun 6 Dec
  state.entries.push(
    { id: 'before', categoryId: a.id, note: '', start: at(2026, 11, 29, 22), end: at(2026, 11, 30, 1) }, // 1h inside
    { id: 'outside', categoryId: a.id, note: '', start: at(2026, 11, 20, 9), end: at(2026, 11, 20, 10) },
    { id: 'running', categoryId: b.id, note: '', start: at(2026, 12, 3, 9), end: null },
    { id: 'none', categoryId: null, note: '', start: at(2026, 12, 4, 9), end: at(2026, 12, 4, 9, 30) },
  );
  const sum = L.summarize(state.entries, range, at(2026, 12, 3, 11));

  assert.equal(sum.byCategory[a.id], HOUR);
  assert.equal(sum.byCategory[b.id], 2 * HOUR);
  assert.equal(sum.byCategory[''], 30 * MIN);
  assert.equal(sum.total, 3.5 * HOUR);
  assert.equal(sum.byDay[0].total, HOUR);
  assert.equal(sum.byDay[3].byCategory[b.id], 2 * HOUR);
});

test('groupByDay groups finished entries under their start day, newest first', () => {
  const state = emptyState();
  const id = state.categories[0].id;
  state.entries.push(
    { id: '1', categoryId: id, note: '', start: at(2026, 12, 4, 9), end: at(2026, 12, 4, 10) },
    { id: '2', categoryId: id, note: '', start: at(2026, 12, 5, 9), end: at(2026, 12, 5, 9, 30) },
    { id: '3', categoryId: id, note: '', start: at(2026, 12, 5, 12), end: at(2026, 12, 5, 12, 15) },
    { id: '4', categoryId: id, note: '', start: at(2026, 12, 5, 13), end: null },
  );
  const groups = L.groupByDay(L.completedEntries(state), at(2026, 12, 5, 14));

  assert.equal(groups.length, 2);
  assert.equal(groups[0].day, at(2026, 12, 5));
  assert.deepEqual(groups[0].entries.map((e) => e.id), ['3', '2']);
  assert.equal(groups[0].total, 45 * MIN);
  assert.equal(groups[1].total, HOUR);
});

test('validateEntry', () => {
  const now = at(2026, 12, 5, 12);
  assert.equal(L.validateEntry({ start: now - HOUR, end: now }, now), null);
  assert.match(L.validateEntry({ start: now, end: now }, now), /after the start/);
  assert.match(L.validateEntry({ start: now, end: now - 1 }, now), /after the start/);
  assert.match(L.validateEntry({ start: NaN, end: now }, now), /start time/);
  assert.match(L.validateEntry({ start: now - HOUR, end: NaN }, now), /end time/);
  assert.equal(L.validateEntry({ start: now - HOUR, end: null }, now), null);
  assert.match(L.validateEntry({ start: now + HOUR, end: null }, now), /future/);
});

test('category names must be present and unique among active categories', () => {
  const state = emptyState();
  const [first, second] = state.categories;
  assert.match(L.validateCategoryName(state, '   '), /name/);
  assert.match(L.validateCategoryName(state, first.name.toUpperCase()), /already/);
  assert.equal(L.validateCategoryName(state, first.name, first.id), null); // renaming to itself
  assert.equal(L.validateCategoryName(state, 'Reading'), null);
  second.archived = true;
  assert.equal(L.validateCategoryName(state, second.name), null); // archived names are free again
});

test('nextColor hands out unused colors first', () => {
  const state = emptyState();
  assert.equal(L.nextColor(state), 3);
  state.categories[1].archived = true;
  assert.equal(L.nextColor(state), 1);
});

test('removing a category archives it when entries use it, otherwise deletes it', () => {
  const state = emptyState();
  const [used, unused] = state.categories;
  state.entries.push({ id: 'e', categoryId: used.id, note: '', start: 1, end: 2 });

  assert.deepEqual(L.removeCategory(state, used.id), { archived: true });
  assert.equal(L.categoryById(state, used.id).archived, true);
  assert.deepEqual(L.removeCategory(state, unused.id), { archived: false });
  assert.equal(L.categoryById(state, unused.id), null);
  assert.equal(state.categories.length, 2);
});

test('a backup round-trips', () => {
  const state = emptyState();
  state.entries.push({ id: 'e', categoryId: state.categories[0].id, note: 'hello', start: 1000, end: 9000 });
  state.settings.weekStart = 0;
  const restored = L.parseBackup(L.makeBackup(state, at(2026, 12, 5)));
  assert.deepEqual(restored, state);
});

test('parseBackup rejects other files and cleans up damaged data', () => {
  assert.throws(() => L.parseBackup('not json'), /not a Timekeeper backup/);
  assert.throws(() => L.parseBackup('{"hello":"world"}'), /not a Timekeeper backup/);

  const restored = L.parseBackup(
    JSON.stringify({
      categories: [
        { id: 'a', name: '  Reading  ', color: 11 },
        { id: 'a', name: 'Duplicate id', color: 1 },
        { id: 'b', name: '', color: 'red' },
        { name: 'No id' },
      ],
      entries: [
        { id: '1', categoryId: 'a', note: 'ok', start: 100, end: 200 },
        { id: '1', categoryId: 'a', note: 'duplicate id', start: 100, end: 200 },
        { id: '2', categoryId: 'gone', start: 100, end: 200 },
        { id: '3', categoryId: 'a', start: 300, end: 200 },
        { id: '4', categoryId: 'a', start: 'yesterday', end: 200 },
        { id: '5', categoryId: 'a', start: 400, end: null },
        { id: '6', categoryId: 'a', start: 500 },
      ],
    }),
  );

  assert.deepEqual(restored.categories, [
    { id: 'a', name: 'Reading', color: 3, archived: false },
    { id: 'b', name: 'Untitled', color: 0, archived: false },
  ]);
  assert.deepEqual(
    restored.entries.map((e) => e.id),
    ['1', '2', '5'],
  );
  assert.equal(restored.entries[1].categoryId, null); // unknown category becomes "No category"
  assert.equal(restored.entries[1].note, '');
  assert.equal(restored.entries.filter((e) => e.end == null).length, 1); // one running timer at most
  assert.equal(restored.settings.weekStart, 1);
});

test('CSV export quotes text and neutralizes spreadsheet formulas', () => {
  const state = emptyState();
  const [a] = state.categories;
  a.name = 'Deep, focused work';
  state.entries.push(
    { id: '2', categoryId: a.id, note: 'said "hi"', start: at(2026, 12, 5, 9), end: at(2026, 12, 5, 10, 30) },
    { id: '1', categoryId: null, note: '=SUM(A1:A9)', start: at(2026, 12, 4, 9), end: at(2026, 12, 4, 9, 20) },
    { id: '3', categoryId: a.id, note: 'still running', start: at(2026, 12, 5, 11), end: null },
  );
  const lines = L.toCSV(state).trimEnd().split('\r\n');

  assert.deepEqual(lines, [
    'Start,End,Minutes,Hours,Category,Note',
    "2026-12-04 09:00,2026-12-04 09:20,20,0.33,,'=SUM(A1:A9)",
    '2026-12-05 09:00,2026-12-05 10:30,90,1.50,"Deep, focused work","said ""hi"""',
  ]);
});
