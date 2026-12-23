/* The milestone schedule — one rule for the bot (scripts/lib/core.js), the dashboard and the printed reports.
 *
 * config.json:
 *   milestones: [{ "name", "short", "maxMarks", "startDate", "endDate", "description" }, …]
 *     For each milestone a group submits one group report and every student one individual task. A milestone
 *     opens on startDate; its endDate is the deadline, and teachers assess it by then. Two milestones may share
 *     days (say, M1 runs to 26 Dec and M2 starts on 24 Dec): both are open then.
 *
 *   Schedule.milestones(config)       → [{ n, name, short, max, start, end, description }] (ISO dates; n = 1, 2, …)
 *   Schedule.current(config, now)     → the current milestone's number, 0 before the first one starts: the earliest
 *                                       one still running; in a gap between two milestones, the one before the gap
 *   Schedule.complete(config, now)    → true once the last milestone's endDate has passed
 *   Schedule.validate(list)           → problems with proposed dates ([{ n, start, end }, …] in milestone order)
 *   Schedule.descriptionLines(text)   → list of points: a list, or text with one point per line
 *
 * Works in the browser (window.Schedule) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Schedule = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const isIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

  /** Points of a description; a leading "-", "•" or "1." is dropped. */
  function descriptionLines(text) {
    const list = Array.isArray(text) ? text : String(text == null ? '' : text).split(/\r?\n/);
    return list.map((x) => String(x == null ? '' : x).replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '').trim()).filter(Boolean);
  }

  /** A milestone without valid dates (or a plain name) has start and end null: it is always open and never due. */
  function milestones(config) {
    return (config.milestones || []).map((x, i) => {
      const m = typeof x === 'string' ? { name: x } : x;
      return {
        n: i + 1, name: m.name, short: m.short || m.name, max: Number(m.maxMarks) || 0,
        start: isIso(m.startDate) ? m.startDate : null, end: isIso(m.endDate) ? m.endDate : null,
        description: descriptionLines(m.description),
      };
    });
  }

  /** Today's date in the semester's timezone ("+05:30", "Z"). */
  function today(tz, now = new Date()) {
    const m = /^([+-])(\d{2}):?(\d{2})$/.exec(String(tz || ''));
    const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
    return new Date(now.getTime() + off * 60000).toISOString().slice(0, 10);
  }

  function current(config, now = new Date()) {
    const d = today(config.timezone, now);
    const started = milestones(config).filter((m) => m.start && m.end && m.start <= d);
    if (!started.length) return 0;
    return (started.find((m) => d <= m.end) || started[started.length - 1]).n;
  }

  function complete(config, now = new Date()) {
    const ends = milestones(config).map((m) => m.end).filter(Boolean).sort();
    return ends.length > 0 && today(config.timezone, now) > ends[ends.length - 1];
  }

  function validate(list) {
    const problems = [];
    for (const x of list) {
      if (!isIso(x.start) || !isIso(x.end)) problems.push(`M${x.n}: choose both dates`);
      else if (x.start > x.end) problems.push(`M${x.n}: the last date is before the first date`);
    }
    if (problems.length) return problems;
    for (let i = 1; i < list.length; i++) {
      if (list[i].start < list[i - 1].start) problems.push(`M${list[i].n} starts before M${list[i - 1].n} starts`);
      if (list[i].end < list[i - 1].end) problems.push(`M${list[i].n} ends before M${list[i - 1].n} ends`);
    }
    return problems;
  }

  return { milestones, current, complete, validate, descriptionLines, today, isIso };
}));
