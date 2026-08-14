// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { detectElision, foldEllipses, isElisionMarker, MIN_DELETED_LINES } from '../src/engine/elision';
import { diffFile } from '../src/engine/patch';

describe('the marker vocabulary — what may be flagged', () => {
  const safe = [
    '// ... existing code ...',
    '# ... (unchanged code)',
    '//... same as before',
    '<!-- ... -->',
    '/* ... */',
    '// snip',
    '# <snip>',
    '// truncated for brevity',
    '// ... (the rest of the code remains unchanged)',
    '  // ... rest of file unchanged',
    '// ...existing code...',
    '# ... remaining implementation omitted',
  ];
  for (const line of safe) {
    it(`flags ${JSON.stringify(line)}`, () => expect(isElisionMarker(line)).toBe(true));
  }

  const unsafe: [string, string][] = [
    ['    ...', 'bare ... is the Python Ellipsis stub body — 92% of marker-shaped lines, and valid code'],
    ['...args', 'a spread element'],
    ['...state', 'a spread element'],
    ['arr[..., 0]', 'NumPy indexing'],
    ['"Loading..."', 'a string literal'],
    ['content: "..."', 'a CSS value'],
    ['// TODO: rename this variable', 'a task, not an elision'],
    ['// TODO: ... rest of the implementation', 'still a task — every corpus instance was real'],
    ['// your code here', 'a template, often exactly what was asked for'],
    ['// The ETag is unchanged when the body is identical', 'a real comment containing "unchanged"'],
    ['// ... but see RFC 7231 for the rest of the story', 'prose containing dots and "rest"'],
    ['// the rest.', 'a real repository comment'],
    ['const rest = existing.code;', 'not a comment at all'],
    ['// existing behaviour is documented in ADR-004 and stays as it was described', 'too many words'],
  ];
  for (const [line, why] of unsafe) {
    it(`does NOT flag ${JSON.stringify(line)} — ${why}`, () => expect(isElisionMarker(line)).toBe(false));
  }

  it('folds every ellipsis character a model might emit', () => {
    // NFKC handles U+2026 and U+2025 for free and will NEVER reach U+22EF or
    // U+22EE, so those two are mapped explicitly before normalising.
    expect(foldEllipses('// … rest unchanged')).toContain('...');
    expect(foldEllipses('// ⋯ rest unchanged')).toContain('...');
    expect(foldEllipses('// ⋮ rest unchanged')).toContain('...');
    expect(isElisionMarker('// ⋯ rest unchanged')).toBe(true);
    expect(isElisionMarker('// … existing code …')).toBe(true);
  });
});

describe('the gate is the shape of the diff, not the wording', () => {
  const body = (n: number, prefix = '  doWork') =>
    Array.from({ length: n }, (_, i) => `${prefix}${i}();`).join('\n');

  const whole = `function big() {\n${body(40)}\n}\n`;

  it('catches an elision phrased in a way nobody has ever seen', () => {
    // The whole point: the gate never reads the words. A marker in Hungarian,
    // or a bare `/* */`, is caught identically.
    const elided = 'function big() {\n  /* a többi változatlan */\n}\n';
    const { hunks } = diffFile(whole, elided);
    const verdict = detectElision(hunks);
    expect(verdict.elided).toBe(true);
    expect(verdict.deleted).toBeGreaterThanOrEqual(MIN_DELETED_LINES);
  });

  it('quotes the marker back when there is one, as the explanation', () => {
    const elided = 'function big() {\n  // ... rest of the implementation unchanged\n}\n';
    const verdict = detectElision(diffFile(whole, elided).hunks);
    expect(verdict.elided).toBe(true);
    expect(verdict.marker).toBe('// ... rest of the implementation unchanged');
  });

  it('does not fire on a genuine edit that replaces code with code', () => {
    const rewritten = `function big() {\n${body(40, '  doBetterWork')}\n}\n`;
    expect(detectElision(diffFile(whole, rewritten).hunks).elided).toBe(false);
  });

  it('does not fire on a small deletion', () => {
    const trimmed = `function big() {\n${body(35)}\n}\n`;
    expect(detectElision(diffFile(whole, trimmed).hunks).elided).toBe(false);
  });

  it('does not fire when the deletion is large but real code replaces it', () => {
    const replaced = `function big() {\n${body(6, '  newImplementation')}\n}\n`;
    expect(detectElision(diffFile(whole, replaced).hunks).elided).toBe(false);
  });

  it('the size-ratio heuristic that everyone reaches for would miss this entirely', () => {
    /*
     * Simulating the modal case — a model reproduces a file but elides one
     * middle block, roughly 30% of the lines — over 359 real source files, a
     * "new file is under half the size" rule caught ONE of them. Mean surviving
     * size ratio is 0.70. This fixture is that shape: clearly elided, and
     * nowhere near half the size.
     */
    const all = Array.from({ length: 100 }, (_, i) => `  const a${i} = ${i};`);
    const long = `${all.join('\n')}\n`;
    const middleElided = `${[...all.slice(0, 35), '  // ... unchanged ...', ...all.slice(65)].join('\n')}\n`;
    expect(middleElided.length / long.length).toBeGreaterThan(0.5); // ratio rule: no alarm
    expect(detectElision(diffFile(long, middleElided).hunks).elided).toBe(true); // shape rule: caught
  });

  it('ignores hunks the user has already rejected', () => {
    // Rejecting the offending hunk in review is itself a resolution; continuing
    // to refuse the file afterwards would be refusing a change already declined.
    const elided = 'function big() {\n  // ... rest unchanged\n}\n';
    const hunks = diffFile(whole, elided).hunks.map((h) => ({ ...h, accepted: false }));
    expect(detectElision(hunks).elided).toBe(false);
  });

  it('reports nothing for an empty hunk list', () => {
    expect(detectElision([])).toMatchObject({ elided: false, deleted: 0, marker: null });
  });
});
