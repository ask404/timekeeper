// The interface: draws the three tabs and turns taps into changes to the saved state.

import * as L from './logic.js';
import { loadState, saveState, requestPersistence } from './store.js';

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
const sheet = document.getElementById('sheet');
const toastEl = document.getElementById('toast');
const importInput = document.getElementById('import-file');

const COLOR_NAMES = ['Blue', 'Orange', 'Aqua', 'Yellow', 'Pink', 'Green', 'Violet', 'Red'];
const PAGE_SIZE = 50;

let state = null;

const ui = {
  tab: 'timer',
  period: 'week',
  anchor: null, // null means "the current week or month"
  selectedDay: null,
  shown: PAGE_SIZE,
  renderedDay: '',
  renderedAt: 0,
  updateReady: false,
};

// ---------- Small helpers ----------

/** Builds a DOM element. Text is always inserted as text, never as HTML. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const ICONS = {
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  close: '<path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  left: '<path d="M14.5 5.5L8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  right: '<path d="M9.5 5.5L16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
};

function icon(name, size = 20) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}

const fmt = {
  time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }),
  dayLong: new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }),
  dayShort: new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
  monthDay: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }),
  monthYear: new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }),
  weekday: new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }),
};

function formatRange(formatter, start, end) {
  try {
    return formatter.formatRange(start, end);
  } catch {
    return `${formatter.format(start)} – ${formatter.format(end)}`;
  }
}

function timeSpan(start, end) {
  if (L.dayKey(start) === L.dayKey(end)) return formatRange(fmt.time, start, end);
  // Ends on a later day: "10:30 PM – 1:30 AM +1"
  const days = Math.round((L.startOfDay(end) - L.startOfDay(start)) / 86_400_000);
  return `${fmt.time.format(start)} – ${fmt.time.format(end)} +${days}`;
}

function dayLabel(day, now) {
  const today = L.startOfDay(now);
  if (day === today) return 'Today';
  if (day === L.addDays(today, -1)) return 'Yesterday';
  return fmt.dayShort.format(day);
}

const catColor = (cat) => (cat ? `var(--c${cat.color + 1})` : 'var(--c0)');
const catName = (cat) => (cat ? cat.name : 'No category');
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const roundTo5Min = (ts) => Math.round(ts / 300_000) * 300_000;

function localeWeekStart() {
  try {
    const locale = new Intl.Locale(navigator.language);
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    if (info?.firstDay) return info.firstDay % 7 === 0 ? 0 : 1;
  } catch {
    // fall through to Monday
  }
  return 1;
}

// ---------- Saving ----------

let saveTimer = 0;

async function save() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    await saveState(state);
  } catch (err) {
    console.error(err);
    toast('Could not save. Device storage may be full or blocked.');
  }
}

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

function commit() {
  render();
  return save();
}

// ---------- Toast ----------

let toastTimer = 0;

function hideToast() {
  clearTimeout(toastTimer);
  toastEl.hidden = true;
}

function toast(message, action) {
  clearTimeout(toastTimer);
  toastEl.replaceChildren(h('span', {}, message));
  if (action) {
    toastEl.append(h('button', { type: 'button', onclick: () => (hideToast(), action.run()) }, action.label));
  }
  toastEl.hidden = false;
  if (!action?.sticky) toastTimer = setTimeout(hideToast, action ? 7000 : 3500);
}

// ---------- Timer actions ----------

function start(categoryId, note) {
  const running = L.runningEntry(state);
  const sameNote = note === undefined || note === running?.note;
  if (running && running.categoryId === categoryId && sameNote) return;
  const result = L.startTimer(state, categoryId, Date.now(), note ?? '');
  if (result.discarded) toast('The previous timer ran under 5 seconds, so it was not saved.');
  requestPersistence();
  commit();
}

function stop() {
  const result = L.stopTimer(state, Date.now());
  if (result.discarded) toast('Under 5 seconds, so it was not saved.');
  commit();
}

function deleteEntry(entry) {
  const deletedAt = Date.now();
  state.entries = state.entries.filter((e) => e !== entry);
  sheet.close();
  commit();
  toast(entry.end == null ? 'Timer discarded' : 'Entry deleted', {
    label: 'Undo',
    run: () => {
      // If another timer started in the meantime, bring this one back as finished.
      if (entry.end == null && L.runningEntry(state)) entry.end = deletedAt;
      state.entries.push(entry);
      commit();
    },
  });
}

// ---------- Timer tab ----------

function todayTotal(now) {
  const start = L.startOfDay(now);
  return L.formatDuration(L.summarize(state.entries, { start, end: L.addDays(start, 1) }, now).total);
}

function installHint() {
  const inIosBrowserTab = 'standalone' in navigator && !navigator.standalone;
  if (!inIosBrowserTab || state.settings.hideInstallHint) return null;
  return h(
    'aside',
    { class: 'card banner' },
    h(
      'p',
      {},
      h('strong', {}, 'Install this app: '),
      'tap Share, then "Add to Home Screen". Do it before you start tracking, because the Home Screen app keeps its own separate data.',
    ),
    h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': 'Dismiss',
        onclick: () => {
          state.settings.hideInstallHint = true;
          commit();
        },
      },
      icon('close'),
    ),
  );
}

function timerCard(running, now) {
  if (!running) {
    return h(
      'section',
      { class: 'card timer' },
      h('div', { class: 'clock idle' }, '0:00:00'),
      h('p', { class: 'hint' }, 'Tap a category to start the timer.'),
    );
  }
  const cat = L.categoryById(state, running.categoryId);
  return h(
    'section',
    { class: 'card timer', style: `--cat:${catColor(cat)}` },
    h(
      'div',
      { class: 'timer-top' },
      h('span', { class: 'dot' }),
      h('span', { class: 'timer-cat' }, catName(cat)),
      h(
        'button',
        { class: 'link', type: 'button', onclick: () => openEntrySheet(running) },
        `Started ${fmt.time.format(running.start)}`,
      ),
    ),
    h('div', { class: 'clock', role: 'timer', 'data-live': 'clock' }, L.formatClock(now - running.start)),
    h('input', {
      class: 'note',
      type: 'text',
      value: running.note,
      maxlength: L.NOTE_MAX,
      placeholder: 'Add a note (optional)',
      'aria-label': 'Note',
      autocomplete: 'off',
      enterkeyhint: 'done',
      oninput: (e) => {
        running.note = e.target.value;
        saveSoon();
      },
      onkeydown: (e) => e.key === 'Enter' && e.target.blur(),
    }),
    h('button', { class: 'btn stop', type: 'button', onclick: stop }, 'Stop'),
  );
}

function entryRow(entry) {
  const cat = L.categoryById(state, entry.categoryId);
  return h(
    'li',
    {},
    h(
      'button',
      {
        class: 'entry-main',
        type: 'button',
        style: `--cat:${catColor(cat)}`,
        'aria-label': `Edit ${catName(cat)}, ${L.formatDuration(entry.end - entry.start)}`,
        onclick: () => openEntrySheet(entry),
      },
      h('span', { class: 'dot' }),
      h(
        'span',
        { class: 'entry-text' },
        h('span', { class: 'entry-cat' }, catName(cat)),
        entry.note && h('span', { class: 'entry-note' }, entry.note),
      ),
      h(
        'span',
        { class: 'entry-meta' },
        h('span', { class: 'entry-dur' }, L.formatDuration(entry.end - entry.start)),
        h('span', { class: 'entry-time' }, timeSpan(entry.start, entry.end)),
      ),
    ),
    h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': `Start ${catName(cat)} again`,
        onclick: () => {
          start(entry.categoryId, entry.note);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
      },
      icon('play', 18),
    ),
  );
}

function entriesSection(now) {
  const groups = L.groupByDay(L.completedEntries(state), now);
  const visible = [];
  let count = 0;
  for (const group of groups) {
    if (count >= ui.shown) break;
    visible.push(group);
    count += group.entries.length;
  }
  return h(
    'section',
    {},
    h(
      'div',
      { class: 'row', style: 'margin-bottom:12px' },
      h('h2', { class: 'label' }, 'Entries'),
      h('button', { class: 'btn small', type: 'button', onclick: () => openEntrySheet(null) }, icon('plus', 16), 'Add'),
    ),
    visible.length === 0 && h('p', { class: 'card empty' }, 'Nothing tracked yet. Your finished timers will show up here.'),
    visible.map((group) =>
      h(
        'div',
        { class: 'day' },
        h(
          'div',
          { class: 'day-head' },
          h('h3', {}, dayLabel(group.day, now)),
          h('span', {}, L.formatDuration(group.total)),
        ),
        h('ul', { class: 'card list' }, group.entries.map(entryRow)),
      ),
    ),
    visible.length < groups.length &&
      h(
        'button',
        {
          class: 'btn wide more',
          type: 'button',
          onclick: () => {
            ui.shown += PAGE_SIZE;
            render();
          },
        },
        'Show earlier entries',
      ),
  );
}

function timerView() {
  const now = Date.now();
  const running = L.runningEntry(state);
  const active = L.activeCategories(state);
  ui.renderedDay = L.dayKey(now);
  return h(
    'div',
    { class: 'stack' },
    installHint(),
    h(
      'header',
      { class: 'page-head' },
      h('h1', {}, 'Today'),
      h(
        'p',
        { class: 'sub' },
        `${fmt.dayLong.format(now)} · `,
        h('span', { 'data-live': 'today' }, todayTotal(now)),
        ' tracked',
      ),
    ),
    timerCard(running, now),
    h(
      'section',
      {},
      h('h2', { class: 'label' }, running ? 'Switch to' : 'Start tracking'),
      active.length
        ? h(
            'div',
            { class: 'cat-grid' },
            active.map((c) =>
              h(
                'button',
                {
                  class: 'cat',
                  type: 'button',
                  style: `--cat:${catColor(c)}`,
                  'aria-pressed': String(running?.categoryId === c.id),
                  onclick: () => start(c.id),
                },
                h('span', { class: 'dot' }),
                h('span', { class: 'cat-name' }, c.name),
              ),
            ),
          )
        : h('p', { class: 'card empty' }, 'No categories yet. Add one in Settings.'),
    ),
    entriesSection(now),
  );
}

// ---------- Summary tab ----------

function summaryView() {
  const now = Date.now();
  const { period } = ui;
  const { weekStart } = state.settings;
  const range = L.rangeFor(period, ui.anchor ?? now, weekStart);
  const sum = L.summarize(state.entries, range, now);
  const today = L.startOfDay(now);
  const isCurrent = now >= range.start && now < range.end;

  if (!sum.byDay.some((d) => d.day === ui.selectedDay)) ui.selectedDay = null;
  const selected = sum.byDay.find((d) => d.day === ui.selectedDay) ?? null;

  const go = (direction) => {
    const next = L.shiftAnchor(period, ui.anchor ?? now, direction, weekStart);
    const r = L.rangeFor(period, next, weekStart);
    ui.anchor = Date.now() >= r.start && Date.now() < r.end ? null : next;
    ui.selectedDay = null;
    render();
  };

  const label =
    period === 'month' ? fmt.monthYear.format(range.start) : formatRange(fmt.monthDay, range.start, L.addDays(range.end, -1));
  const daysSoFar = sum.byDay.filter((d) => d.day <= now).length || sum.byDay.length;
  const axis = L.niceAxis(Math.max(0, ...sum.byDay.map((d) => d.total)));
  const order = [...state.categories.map((c) => c.id), ''];

  const column = (d) => {
    const text = `${fmt.dayShort.format(d.day)}: ${L.formatDuration(d.total)}`;
    return h(
      'button',
      {
        class: 'col',
        type: 'button',
        title: text,
        'aria-label': text,
        'aria-pressed': String(d === selected),
        onclick: () => {
          ui.selectedDay = d === selected ? null : d.day;
          render();
        },
      },
      h(
        'span',
        { class: 'stackbar' },
        order
          .filter((id) => d.byCategory[id] > 0)
          .map((id) =>
            h('span', {
              class: 'seg',
              style: `height:${(d.byCategory[id] / axis.max) * 100}%;background:${catColor(L.categoryById(state, id))}`,
            }),
          ),
      ),
    );
  };

  const xLabel = (day) => {
    const date = new Date(day).getDate();
    if (period === 'week') return `${fmt.weekday.format(day)}\n${date}`;
    return (date - 1) % 7 === 0 ? String(date) : '';
  };

  const scope = selected ?? sum;
  const rows = Object.entries(scope.byCategory)
    .filter(([, ms]) => ms > 0)
    .sort((a, b) => b[1] - a[1]);
  const top = rows[0]?.[1] ?? 0;

  return h(
    'div',
    { class: 'stack' },
    h(
      'header',
      { class: 'page-head row' },
      h('h1', {}, 'Summary'),
      h(
        'div',
        { class: 'segmented', role: 'group', 'aria-label': 'Period' },
        ['week', 'month'].map((p) =>
          h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(p === period),
              onclick: () => {
                ui.period = p;
                ui.selectedDay = null;
                render();
              },
            },
            p === 'week' ? 'Week' : 'Month',
          ),
        ),
      ),
    ),
    h(
      'div',
      {},
      h(
        'div',
        { class: 'period-nav' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Previous ${period}`, onclick: () => go(-1) }, icon('left')),
        h('strong', {}, label),
        h(
          'button',
          { class: 'icon-btn', type: 'button', 'aria-label': `Next ${period}`, disabled: isCurrent, onclick: () => go(1) },
          icon('right'),
        ),
      ),
      !isCurrent &&
        h(
          'p',
          { style: 'text-align:center' },
          h(
            'button',
            {
              class: 'link',
              type: 'button',
              onclick: () => {
                ui.anchor = null;
                ui.selectedDay = null;
                render();
              },
            },
            `Back to this ${period}`,
          ),
        ),
    ),
    h(
      'div',
      { class: 'hero' },
      h('div', {}, h('div', { class: 'muted' }, 'Total tracked'), h('div', { class: 'hero-num' }, L.formatDuration(sum.total))),
      h('div', { class: 'hero-side' }, 'Daily average', h('strong', {}, L.formatDuration(sum.total / daysSoFar))),
    ),
    h(
      'section',
      { class: `card chart ${period}`, 'aria-label': 'Time tracked per day. Tap a day to see its categories.' },
      h(
        'div',
        { class: 'plot' },
        axis.ticks.map((t) =>
          h(
            'div',
            { class: t ? 'grid' : 'grid base', style: `bottom:${(t / axis.max) * 100}%` },
            h('span', {}, t ? L.formatDuration(t) : '0'),
          ),
        ),
        h('div', { class: 'cols' }, sum.byDay.map(column)),
      ),
      h(
        'div',
        { class: 'x-axis', 'aria-hidden': 'true' },
        sum.byDay.map((d) => h('span', { class: d.day === today ? 'today' : null }, xLabel(d.day))),
      ),
    ),
    h(
      'section',
      {},
      h(
        'div',
        { class: 'row', style: 'margin-bottom:8px' },
        h(
          'h2',
          { class: 'label' },
          selected ? `${fmt.dayShort.format(selected.day)} · ${L.formatDuration(selected.total)}` : 'By category',
        ),
        selected &&
          h(
            'button',
            {
              class: 'link',
              type: 'button',
              onclick: () => {
                ui.selectedDay = null;
                render();
              },
            },
            `Show whole ${period}`,
          ),
      ),
      rows.length
        ? h(
            'ul',
            { class: 'card breakdown' },
            rows.map(([id, ms]) => {
              const cat = L.categoryById(state, id);
              return h(
                'li',
                { style: `--cat:${catColor(cat)}` },
                h('span', { class: 'dot' }),
                h('span', { class: 'list-name' }, catName(cat)),
                h('span', { class: 'share' }, `${Math.round((ms / scope.total) * 100)}%`),
                h('span', { class: 'dur' }, L.formatDuration(ms)),
                h('div', { class: 'meter' }, h('span', { style: `width:${(ms / top) * 100}%` })),
              );
            }),
          )
        : h('p', { class: 'card empty' }, selected ? 'Nothing tracked on this day.' : `Nothing tracked this ${period}.`),
    ),
  );
}

// ---------- Settings tab ----------

async function deliverFile(filename, text, type) {
  const file = new File([text], filename, { type });
  // On phones the share sheet is the reliable way to save a file (to Files, iCloud, AirDrop...).
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err?.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const link = h('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

async function backUp() {
  const now = Date.now();
  const saved = await deliverFile(`timekeeper-backup-${L.dayKey(now)}.json`, L.makeBackup(state, now), 'application/json');
  if (!saved) return;
  state.settings.lastBackupAt = now;
  commit();
}

function exportCsv() {
  deliverFile(`timekeeper-${L.dayKey(Date.now())}.csv`, L.toCSV(state), 'text/csv');
}

importInput.addEventListener('change', async () => {
  const file = importInput.files?.[0];
  importInput.value = '';
  if (!file) return;
  try {
    const next = L.parseBackup(await file.text());
    const question =
      'Replace everything on this device with this backup?\n\n' +
      `Backup: ${plural(next.entries.length, 'entry', 'entries')}, ${plural(next.categories.length, 'category', 'categories')}\n` +
      `On this device now: ${plural(state.entries.length, 'entry', 'entries')}`;
    if (!confirm(question)) return;
    state = next;
    ui.selectedDay = null;
    ui.shown = PAGE_SIZE;
    await commit();
    toast('Backup restored');
  } catch (err) {
    toast(err?.message || 'Could not read that file.');
  }
});

function settingsView() {
  const active = L.activeCategories(state);
  const archived = state.categories.filter((c) => c.archived);
  const { weekStart, lastBackupAt } = state.settings;
  return h(
    'div',
    { class: 'stack' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Settings')),
    h(
      'section',
      {},
      h('h2', { class: 'label' }, 'Categories'),
      h(
        'ul',
        { class: 'card list' },
        active.map((c) =>
          h(
            'li',
            {},
            h(
              'button',
              { class: 'list-main', type: 'button', style: `--cat:${catColor(c)}`, onclick: () => openCategorySheet(c) },
              h('span', { class: 'dot' }),
              h('span', { class: 'list-name' }, c.name),
              h('span', { class: 'list-aside' }, 'Edit'),
            ),
          ),
        ),
        h(
          'li',
          {},
          h(
            'button',
            { class: 'list-main', type: 'button', onclick: () => openCategorySheet(null) },
            icon('plus', 16),
            h('span', { class: 'list-name' }, 'Add category'),
          ),
        ),
      ),
    ),
    archived.length > 0 &&
      h(
        'section',
        {},
        h('h2', { class: 'label' }, 'Archived categories'),
        h(
          'ul',
          { class: 'card list' },
          archived.map((c) =>
            h(
              'li',
              { style: `--cat:${catColor(c)};align-items:center;padding-right:10px` },
              h('div', { class: 'list-main' }, h('span', { class: 'dot' }), h('span', { class: 'list-name' }, c.name)),
              h(
                'button',
                {
                  class: 'btn small',
                  type: 'button',
                  onclick: () => {
                    c.archived = false;
                    commit();
                  },
                },
                'Restore',
              ),
            ),
          ),
        ),
      ),
    h(
      'section',
      {},
      h('h2', { class: 'label' }, 'Week starts on'),
      h(
        'div',
        { class: 'segmented', role: 'group', 'aria-label': 'Week starts on' },
        [
          [0, 'Sunday'],
          [1, 'Monday'],
        ].map(([value, text]) =>
          h(
            'button',
            {
              type: 'button',
              'aria-pressed': String(weekStart === value),
              onclick: () => {
                state.settings.weekStart = value;
                commit();
              },
            },
            text,
          ),
        ),
      ),
    ),
    h(
      'section',
      {},
      h('h2', { class: 'label' }, 'Your data'),
      h(
        'div',
        { class: 'card panel' },
        h(
          'p',
          {},
          `${plural(state.entries.length, 'entry', 'entries')}, stored only on this device. Removing the app from your Home Screen deletes them, so save a backup now and then.`,
        ),
        h('p', { class: 'muted' }, lastBackupAt ? `Last backup: ${fmt.dayLong.format(lastBackupAt)}` : 'No backup saved yet.'),
        h(
          'div',
          { class: 'btns' },
          h('button', { class: 'btn primary', type: 'button', onclick: backUp }, 'Save a backup'),
          h('button', { class: 'btn', type: 'button', onclick: exportCsv }, 'Export as spreadsheet (CSV)'),
          h('button', { class: 'btn', type: 'button', onclick: () => importInput.click() }, 'Restore from a backup'),
        ),
      ),
    ),
  );
}

// ---------- Sheets ----------

let pressedBackdrop = false;
sheet.addEventListener('pointerdown', (e) => (pressedBackdrop = e.target === sheet));
sheet.addEventListener('click', (e) => {
  if (pressedBackdrop && e.target === sheet) sheet.close();
});
sheet.addEventListener('close', () => sheet.replaceChildren());

function showSheet(content) {
  if (sheet.open) sheet.close();
  sheet.replaceChildren(content);
  sheet.showModal();
}

function sheetActions(onDelete, deleteLabel) {
  return h(
    'div',
    { class: 'sheet-actions' },
    onDelete && h('button', { class: 'btn danger', type: 'button', onclick: onDelete }, deleteLabel),
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn', type: 'button', onclick: () => sheet.close() }, 'Cancel'),
    h('button', { class: 'btn primary', type: 'submit' }, 'Save'),
  );
}

/** Edits `entry`, or creates a new finished entry when it is null. */
function openEntrySheet(entry) {
  const now = Date.now();
  const isNew = !entry;
  const isRunning = !isNew && entry.end == null;
  const draft = entry ?? {
    categoryId: L.activeCategories(state)[0]?.id ?? null,
    note: '',
    start: roundTo5Min(now - 30 * 60_000),
    end: roundTo5Min(now),
  };
  const startText = L.toLocalInput(draft.start);
  const endText = isRunning ? '' : L.toLocalInput(draft.end);
  const choices = state.categories.filter((c) => !c.archived || c.id === draft.categoryId);
  const error = h('p', { class: 'error', role: 'alert', hidden: true });

  const form = h(
    'form',
    {
      class: 'sheet-body',
      method: 'dialog',
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const data = new FormData(form);
        // The pickers only hold minutes, so keep the exact original time unless it was changed.
        const read = (name, original, originalText) =>
          data.get(name) === originalText ? original : L.fromLocalInput(data.get(name));
        const next = {
          categoryId: data.get('category') ?? draft.categoryId,
          note: String(data.get('note') ?? '').trim(),
          start: read('start', draft.start, startText),
          end: isRunning ? null : read('end', draft.end, endText),
        };
        const problem = L.validateEntry(next, Date.now());
        if (problem) {
          error.textContent = problem;
          error.hidden = false;
          return;
        }
        if (isNew) state.entries.push({ id: L.uid(), ...next });
        else Object.assign(entry, next);
        sheet.close();
        commit();
      },
    },
    h('h2', {}, isNew ? 'Add entry' : isRunning ? 'Edit running timer' : 'Edit entry'),
    choices.length > 0 &&
      h(
        'fieldset',
        { class: 'field' },
        h('legend', {}, 'Category'),
        h(
          'div',
          { class: 'chips' },
          choices.map((c) =>
            h(
              'label',
              { class: 'chip', style: `--cat:${catColor(c)}` },
              h('input', { type: 'radio', name: 'category', value: c.id, checked: c.id === draft.categoryId }),
              h('span', {}, h('i', { class: 'dot' }), c.name),
            ),
          ),
        ),
      ),
    h(
      'label',
      { class: 'field' },
      h('span', {}, 'Note'),
      h('input', { type: 'text', name: 'note', value: draft.note, maxlength: L.NOTE_MAX, placeholder: 'Optional', autocomplete: 'off', enterkeyhint: 'done' }),
    ),
    h('label', { class: 'field' }, h('span', {}, 'Start'), h('input', { type: 'datetime-local', name: 'start', value: startText })),
    !isRunning &&
      h('label', { class: 'field' }, h('span', {}, 'End'), h('input', { type: 'datetime-local', name: 'end', value: endText })),
    error,
    sheetActions(!isNew && (() => deleteEntry(entry)), isRunning ? 'Discard' : 'Delete'),
  );
  showSheet(form);
}

function removeCategory(cat) {
  const used = L.countEntries(state, cat.id);
  if (used > 0) {
    const ok = confirm(
      `"${cat.name}" is used by ${plural(used, 'entry', 'entries')}.\n\n` +
        'It will be archived: hidden from the timer, with its past entries kept. You can restore it in Settings.',
    );
    if (!ok) return;
  }
  const { archived } = L.removeCategory(state, cat.id);
  sheet.close();
  commit();
  toast(`${archived ? 'Archived' : 'Removed'} "${cat.name}"`);
}

/** Edits `cat`, or creates a new category when it is null. */
function openCategorySheet(cat) {
  const isNew = !cat;
  const currentColor = cat ? cat.color : L.nextColor(state);
  const error = h('p', { class: 'error', role: 'alert', hidden: true });

  const form = h(
    'form',
    {
      class: 'sheet-body',
      method: 'dialog',
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        const data = new FormData(form);
        const name = String(data.get('name') ?? '').trim();
        const problem = L.validateCategoryName(state, name, cat?.id);
        if (problem) {
          error.textContent = problem;
          error.hidden = false;
          return;
        }
        const color = Number(data.get('color'));
        if (isNew) state.categories.push({ id: L.uid(), name, color, archived: false });
        else Object.assign(cat, { name, color });
        sheet.close();
        commit();
      },
    },
    h('h2', {}, isNew ? 'New category' : 'Edit category'),
    h(
      'label',
      { class: 'field' },
      h('span', {}, 'Name'),
      h('input', { type: 'text', name: 'name', value: cat?.name ?? '', maxlength: L.NAME_MAX, placeholder: 'For example, Reading', autocomplete: 'off', enterkeyhint: 'done' }),
    ),
    h(
      'fieldset',
      { class: 'field' },
      h('legend', {}, 'Color'),
      h(
        'div',
        { class: 'swatches' },
        COLOR_NAMES.map((label, i) =>
          h(
            'label',
            { class: 'swatch', style: `--cat:var(--c${i + 1})` },
            h('input', { type: 'radio', name: 'color', value: i, checked: i === currentColor, 'aria-label': label }),
            h('span', {}),
          ),
        ),
      ),
    ),
    error,
    sheetActions(!isNew && (() => removeCategory(cat)), 'Remove'),
  );
  showSheet(form);
  if (isNew) form.elements.name.focus();
}

// ---------- Rendering ----------

const VIEWS = { timer: timerView, summary: summaryView, settings: settingsView };

function render() {
  ui.renderedAt = Date.now();
  view.replaceChildren(VIEWS[ui.tab]());
  for (const button of tabs.querySelectorAll('button')) {
    if (button.dataset.tab === ui.tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function setLive(name, text) {
  const el = view.querySelector(`[data-live="${name}"]`);
  if (el && el.textContent !== text) el.textContent = text;
}

/** Runs every second: moves the clock without redrawing the page, so typing is never interrupted. */
function tick() {
  if (!state || document.hidden) return;
  const now = Date.now();
  const running = L.runningEntry(state);
  if (ui.tab === 'timer') {
    if (L.dayKey(now) !== ui.renderedDay) return render();
    if (running) setLive('clock', L.formatClock(now - running.start));
    setLive('today', todayTotal(now));
  } else if (ui.tab === 'summary' && running && now - ui.renderedAt > 30_000) {
    render();
  }
}

tabs.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-tab]');
  if (!button || !state) return;
  if (button.dataset.tab === ui.tab) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  ui.tab = button.dataset.tab;
  render();
  window.scrollTo(0, 0);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (saveTimer) save();
  } else {
    tick();
  }
});

// ---------- Start-up ----------

function fatal(title, detail) {
  tabs.hidden = true;
  view.replaceChildren(h('div', { class: 'fatal' }, h('h1', {}, title), h('p', { class: 'muted' }, detail)));
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // On your own computer the offline cache is off, so edits show up on a plain reload.
  // Add ?sw to the address to test it locally.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (local && !new URLSearchParams(location.search).has('sw')) return;
  navigator.serviceWorker.register('./sw.js').catch(console.error);
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'update' || ui.updateReady) return;
    ui.updateReady = true;
    toast('A new version is ready.', { label: 'Reload', sticky: true, run: () => location.reload() });
  });
}

async function init() {
  let saved;
  try {
    saved = await loadState();
  } catch (err) {
    console.error(err);
    return fatal(
      'Storage is not available',
      'Timekeeper saves your entries in this browser, and it could not open that storage. If you are in Private Browsing, switch to a normal window and try again.',
    );
  }
  try {
    state = saved ? L.normalizeState(saved) : L.defaultState(localeWeekStart());
  } catch (err) {
    console.error(err);
    return fatal('Saved data could not be read', 'Your saved data looks damaged, so Timekeeper stopped rather than overwrite it.');
  }
  render();
  setInterval(tick, 1000);
}

// Registered first, so an "update ready" message that arrives early is not missed.
registerServiceWorker();
init();
