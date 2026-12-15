/*!
 * PixelPeek – batch.js
 *
 * Several files at once, as plain data:
 *   takeBatch(files)          which files fit the limits (200 files, 2 GB)
 *   listRow(file, result, report)   a row of the file list
 *   flatten(exported)         one export (view.js) as "path: value" fields
 *   compare(entries)          fields side by side, the differing ones marked
 *   csvSummary(rows)          one row per file, safe to open in a spreadsheet
 *   skippedText(skipped)      the skipped.txt of a cleaned batch
 *
 * Pure: data in, data out. No DOM, no network access, nothing is persisted.
 * Global: PixelPeekBatch (also module.exports in Node).
 */
(function pixelPeekBatch(global) {
  'use strict';

  const { fmtInt } = global.PixelPeekBytes || require('./bytes.js');
  const { LEVELS, LEVEL_WORDS } = global.PixelPeekPrivacy || require('./privacy.js');

  const MAX_FILES = 200;
  const MAX_BYTES = 2 * 1024 * 1024 * 1024;
  const LIMIT_TEXT = `up to ${MAX_FILES} files and 2 GB in all`;
  // Without a file to write the ZIP into as it grows, a batch this large is held in memory.
  const LARGE_BATCH = 500 * 1024 * 1024;
  const LARGE_BATCH_TEXT = 'This batch is large. Your browser will keep the cleaned files in memory until the ZIP is saved.';

  /** The warning before cleaning a batch of `totalBytes`, or null: none when the ZIP can be written straight to a file. */
  const memoryWarning = (totalBytes, canStream) => (!canStream && totalBytes > LARGE_BATCH ? LARGE_BATCH_TEXT : null);

  /**
   * The files that fit the limits, in order, and what was left out.
   * @returns {{ files: File[], left: number, message: string|null }}
   */
  function takeBatch(files) {
    const taken = [];
    let total = 0;
    for (const f of files) {
      if (taken.length >= MAX_FILES || total + f.size > MAX_BYTES) break;
      taken.push(f);
      total += f.size;
    }
    const left = files.length - taken.length;
    const message = left
      ? `Only the first ${fmtInt(taken.length)} of ${fmtInt(files.length)} files were added: a batch holds ${LIMIT_TEXT}.`
      : null;
    return { files: taken, left, message };
  }

  /** The highest level among a report's findings that say something personal; else 'info'. */
  function highestLevel(report) {
    if (!report) return null;
    return LEVELS.find((l) => report.findings.some((f) => f.level === l)) || 'info';
  }

  /** A row of the file list. `result` and `report` are null for a file that couldn't be read. */
  function listRow(file, result, report, camera) {
    const level = highestLevel(report);
    const f = result && result.exif ? result.exif.fields : {};
    return {
      name: file.name,
      size: file.size,
      format: result ? result.format : null,
      level,
      levelWord: level ? LEVEL_WORDS[level] : null,
      date: f.dateTaken || (result && result.iptc && result.iptc.fields.dateCreated) || null,
      camera: camera || null,
      location: !!(result && result.gps && result.gps.coordinates),
    };
  }

  // Parts of an export that say nothing about the file itself.
  const SKIP = new Set(['generator', 'generatedAt', 'note']);

  /** An export as ordered [path, text] pairs: nested objects joined with " › ", lists joined with ", ". */
  function flatten(exported) {
    const out = [];
    const walk = (value, path) => {
      if (value === null || value === undefined) return;
      if (Array.isArray(value)) {
        if (value.every((v) => v === null || typeof v !== 'object')) out.push([path, value.join(', ')]);
        else value.forEach((v, i) => walk(v, `${path} › ${i + 1}`));
      } else if (typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) if (!SKIP.has(k)) walk(v, path ? `${path} › ${k}` : k);
      } else {
        out.push([path, String(value)]);
      }
    };
    walk(exported, '');
    return out;
  }

  /**
   * Fields side by side.
   * @param {{ name: string, exported: object }[]} entries
   * @returns {{ names: string[], rows: { field: string, values: (string|null)[], differs: boolean }[] }}
   *   rows in the order fields first appear; a field missing from a file has null there
   */
  function compare(entries) {
    const maps = entries.map((e) => new Map(flatten(e.exported)));
    const fields = [];
    const seen = new Set();
    for (const m of maps) for (const k of m.keys()) if (!seen.has(k)) seen.add(k) && fields.push(k);
    const rows = fields.map((field) => {
      const values = maps.map((m) => (m.has(field) ? m.get(field) : null));
      return { field, values, differs: values.some((v) => v !== values[0]) };
    });
    return { names: entries.map((e) => e.name), rows };
  }

  /**
   * A CSV cell: quoted when needed, and with ' before text a spreadsheet
   * would run as a formula (=, +, -, @, tab or carriage return first).
   */
  function csvCell(value) {
    if (value === null || value === undefined) return '';
    let s = String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  const CSV_COLUMNS = [
    ['File name', (r) => r.name], ['Format', (r) => r.format], ['Size (bytes)', (r) => r.size], ['Highest privacy level', (r) => r.levelWord],
    ['Date taken', (r) => r.date], ['Camera', (r) => r.camera], ['Location', (r) => (r.format ? (r.location ? 'Yes' : 'No') : null)],
    ['Problem', (r) => r.problem],
  ];

  /** One row per file, with a header row; CRLF line ends, as RFC 4180 has them. */
  function csvSummary(rows) {
    const lines = [CSV_COLUMNS.map(([h]) => csvCell(h)).join(',')];
    for (const r of rows) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(r))).join(','));
    return `${lines.join('\r\n')}\r\n`;
  }

  /** skipped.txt: why each file was left out of a cleaned batch. */
  function skippedText(skipped) {
    return [
      'These files were not cleaned, and are not in this archive:',
      '',
      ...skipped.map((s) => `${s.name}: ${s.reason}`),
      '',
    ].join('\r\n');
  }

  const api = {
    MAX_FILES, MAX_BYTES, LIMIT_TEXT, LARGE_BATCH, LARGE_BATCH_TEXT, memoryWarning, takeBatch, highestLevel, listRow, flatten, compare, csvCell, CSV_COLUMNS, csvSummary, skippedText,
  };

  // A worker can't load script files from file://, so it is built from this source (see worker.js).
  Object.defineProperty(api, 'moduleSource', { value: `(${pixelPeekBatch})` });

  global.PixelPeekBatch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
