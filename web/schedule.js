/* The semester's week-by-week schedule — one rule for the bot (scripts/lib/core.js), the dashboard and the
 * printed reports.
 *
 * config.json:
 *   semesterStart, semesterEnd, totalWeeks, graceDays   — the automatic weeks: 7 days each from semesterStart,
 *                                                          the last one stretched to semesterEnd; due at the end
 *                                                          of the week + graceDays.
 *   weekSchedule: [{ "week": 1, "start": "2026-12-15", "end": "2026-12-23" }, …]
 *                                                        — weeks the admin set: they run start–end and are due
 *                                                          on their last day. The weeks after a set week follow
 *                                                          on from the day after it ends. An optional
 *                                                          "due": "2026-12-26" gives the week a deadline other
 *                                                          than its last day; no other date changes.
 *
 *   Schedule.weeks(config)            → [{ week, start, end, due, set }]  (ISO dates, week 1…totalWeeks)
 *   Schedule.weekOf(config, iso)      → the week a date belongs to (in a break: the week before it), 1…totalWeeks
 *   Schedule.current(config, now)     → the current week (0 before the semester starts)
 *   Schedule.validate(config, list)   → problems with a proposed weekSchedule (list of { week, start, end, due? })
 *
 * Works in the browser (window.Schedule) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Schedule = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const DAY = 86400000;
  const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

  /** The weeks the admin set: week number → { start, end, due } (invalid entries are ignored). */
  function setWeeks(config) {
    const n = Number(config.totalWeeks) || 0;
    const out = new Map();
    for (const x of Array.isArray(config.weekSchedule) ? config.weekSchedule : []) {
      const w = Number(x && x.week);
      if (Number.isInteger(w) && w >= 1 && w <= n && isIso(x.start) && isIso(x.end) && x.start <= x.end) out.set(w, { start: x.start, end: x.end, due: isIso(x.due) && x.due >= x.start ? x.due : x.end });
    }
    return out;
  }

  function weeks(config) {
    const n = Number(config.totalWeeks) || 0;
    const grace = Number(config.graceDays) || 0;
    const set = setWeeks(config);
    const out = [];
    let next = isIso(config.semesterStart) ? config.semesterStart : null;
    for (let w = 1; w <= n; w++) {
      const s = set.get(w);
      if (s) {
        out.push({ week: w, start: s.start, end: s.end, due: s.due, set: true });
        next = addDays(s.end, 1);
        continue;
      }
      if (!next) { out.push({ week: w, start: null, end: null, due: null, set: false }); continue; }
      const start = next;
      let end = addDays(start, 6);
      if (w === n && isIso(config.semesterEnd) && config.semesterEnd > end) end = config.semesterEnd;
      out.push({ week: w, start, end, due: addDays(end, grace), set: false });
      next = addDays(end, 1);
    }
    return out;
  }

  function weekOf(config, iso) {
    if (!isIso(iso)) return null;
    const list = weeks(config).filter((x) => x.start);
    if (!list.length) return null;
    let w = 1;
    for (const x of list) if (x.start <= iso) w = x.week;
    return w;
  }

  /** Today's date in the semester's timezone ("+05:30", "Z"). */
  function today(tz, now = new Date()) {
    const m = /^([+-])(\d{2}):?(\d{2})$/.exec(String(tz || ''));
    const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
    return new Date(now.getTime() + off * 60000).toISOString().slice(0, 10);
  }

  function current(config, now = new Date()) {
    const list = weeks(config).filter((x) => x.start);
    if (!list.length) return 0;
    const d = today(config.timezone, now);
    if (d < list[0].start) return 0;
    return weekOf(config, d);
  }

  function validate(config, list) {
    const n = Number(config.totalWeeks) || 0;
    const problems = [];
    const seen = new Set();
    for (const x of list) {
      const w = Number(x.week);
      if (!(Number.isInteger(w) && w >= 1 && w <= n)) { problems.push(`week ${x.week} is not between 1 and ${n}`); continue; }
      if (seen.has(w)) problems.push(`week ${w} is listed twice`);
      seen.add(w);
      if (!isIso(x.start) || !isIso(x.end)) problems.push(`week ${w}: choose both dates`);
      else if (x.start > x.end) problems.push(`week ${w}: the last day is before the first day`);
      else if (x.due && !isIso(x.due)) problems.push(`week ${w}: the deadline is not a date`);
      else if (x.due && x.due < x.start) problems.push(`week ${w}: the deadline is before the first day`);
    }
    if (problems.length) return problems;
    const all = weeks({ ...config, weekSchedule: list });
    for (let i = 1; i < all.length; i++) {
      if (all[i].start && all[i - 1].end && all[i].start <= all[i - 1].end) problems.push(`week ${all[i].week} starts on or before the last day of week ${all[i - 1].week}`);
    }
    return problems;
  }

  return { weeks, weekOf, current, validate, today, addDays, isIso };
}));
