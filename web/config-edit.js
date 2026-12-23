/* Edits config.json text from the dashboard (admin only) without reformatting the rest of the file.
 *
 *   ConfigEdit.setMilestones(text, list)    → new config.json text
 *       list: [{ name, start, end, description: ['point', …] }, …] in milestone order: each milestone's first and
 *       last date and what students should submit for it (empty: no description). Only the "milestones" block is
 *       rewritten, one milestone per line as in the original file; the result is checked to parse to exactly the
 *       intended settings. Throws if the milestones no longer match.
 *
 * Works in the browser (window.ConfigEdit) and in Node (require) for the tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ConfigEdit = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  /** One-line JSON in the file's style: { "a": 1, "b": ["x", "y"] }. */
  function inline(v) {
    if (Array.isArray(v)) return `[${v.map(inline).join(', ')}]`;
    if (v && typeof v === 'object') {
      const e = Object.entries(v);
      return e.length ? `{ ${e.map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`).join(', ')} }` : '{}';
    }
    return JSON.stringify(v);
  }

  /** Index just past the JSON string that starts at i (text[i] === '"'). */
  function skipString(text, i) {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === '\\') j++;
      else if (text[j] === '"') return j + 1;
    }
    throw new Error('config.json has an unterminated string.');
  }

  /** Index just past the JSON value that starts at i. */
  function skipValue(text, i) {
    if (text[i] === '"') return skipString(text, i);
    if (text[i] === '[' || text[i] === '{') {
      let d = 0;
      for (let j = i; j < text.length; j++) {
        if (text[j] === '"') { j = skipString(text, j) - 1; continue; }
        if (text[j] === '[' || text[j] === '{') d++;
        else if (text[j] === ']' || text[j] === '}') { d--; if (d === 0) return j + 1; }
      }
      throw new Error('config.json has an unclosed bracket.');
    }
    const m = /^[^,}\]\s]+/.exec(text.slice(i));
    return i + (m ? m[0].length : 0);
  }

  /** Where a top-level key's value is: { start, end } (end exclusive), or null. */
  function findTopLevel(text, key) {
    let depth = 0;
    const want = JSON.stringify(key);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') {
        const end = skipString(text, i);
        if (depth === 1 && text.slice(i, end) === want) {
          const m = /^\s*:\s*/.exec(text.slice(end));
          if (m) { const start = end + m[0].length; return { start, end: skipValue(text, start) }; }
        }
        i = end - 1;
      } else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') depth--;
    }
    return null;
  }

  /** [open, close] indices of the brackets of the top-level "milestones" array, or null. */
  function findMilestonesArray(text) {
    const at = findTopLevel(text, 'milestones');
    return at && text[at.start] === '[' ? [at.start, at.end - 1] : null;
  }

  /** An array written one item per line, indented like the key on the line where it starts. */
  function block(text, at, items, nl) {
    const lineStart = text.lastIndexOf('\n', at - 1) + 1;
    const indent = /^[ \t]*/.exec(text.slice(lineStart))[0];
    return items.length ? `[${nl}${items.map((m) => `${indent}  ${inline(m)}`).join(`,${nl}`)}${nl}${indent}]` : '[]';
  }

  function setMilestones(text, list) {
    const cfg = JSON.parse(text);
    const ms = Array.isArray(cfg.milestones) ? cfg.milestones : [];
    const nameOf = (m) => (typeof m === 'string' ? m : m && m.name);
    if (ms.length !== list.length || ms.some((m, i) => nameOf(m) !== list[i].name)) {
      throw new Error('The milestones in config.json were changed since this page was loaded. Reload the page and try again.');
    }
    const next = ms.map((m, i) => {
      const { start, end, description } = list[i];
      const o = { ...(typeof m === 'string' ? { name: m } : m), startDate: start, endDate: end };
      if (description && description.length) o.description = description;
      else delete o.description;
      return o;
    });
    const want = { ...cfg, milestones: next };
    const nl = text.includes('\r\n') ? '\r\n' : '\n';
    const span = findMilestonesArray(text);
    if (span) {
      const out = text.slice(0, span[0]) + block(text, span[0], next, nl) + text.slice(span[1] + 1);
      try { if (JSON.stringify(JSON.parse(out)) === JSON.stringify(want)) return out; } catch { /* fall through */ }
    }
    // Unusual layout: write the whole file in the standard format instead.
    return JSON.stringify(want, null, 2).replace(/\n/g, nl) + nl;
  }

  return { setMilestones };
}));
