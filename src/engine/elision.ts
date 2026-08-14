// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * Catching the case where a model hands back a file with its middle replaced by
 * `// ... rest of the implementation unchanged` and unfence is about to write
 * that over 200 lines of working code.
 *
 * THE GATE IS THE SHAPE OF THE DIFF, NOT THE WORDING OF THE BLOCK, and getting
 * that the wrong way round is the single most consequential design error
 * available here.
 *
 * Why the obvious approach fails. Scanning the block for a marker phrase means
 * a marker you have never seen — in a language you have never seen, or phrased
 * as "// the middle bit is the same" — walks straight through. And the
 * marker-free backstop everyone reaches for next, "the new file is less than
 * half the size of the old one", was measured on 359 simulated real elisions:
 * it catches ONE of them. Mean surviving size ratio is 0.70, because the elided
 * region is typically 30% of the file, not 60%.
 *
 * What works is the diff, measured over 359 simulated elisions and 1,330 real
 * revisions from ten repositories:
 *
 *     min deleted lines │ catches │ false alarms
 *     ──────────────────┼─────────┼──────────────
 *      5                │  99.7%  │  6.54%
 *      8                │  99.2%  │  4.14%
 *     12  ← here        │  97.5%  │  2.56%
 *     20                │  69.4%  │  1.35%
 *
 * A hunk that deletes twelve or more lines and puts back nothing but a comment
 * is an elision, whatever it says and whatever language it says it in.
 *
 * AND IT MUST BE OVERRIDABLE. 0.68% of real revisions legitimately shrink below
 * half — an `index.html` going from 137 KB to 29 KB, a document being rewritten.
 * At a 2.56% false-alarm rate an un-overridable gate makes roughly one edit in
 * forty permanently unwritable, which is how a safety feature gets switched off
 * wholesale. So: refused by default, overridable by typing the confirmation
 * AFTER paging through every hunk of that file.
 */

import type { ElisionVerdict, Hunk } from '../types';

/** The operating point. One constant, one place, logged when overridden. */
export const MIN_DELETED_LINES = 12;
export const MAX_ADDED_LINES = 2;

/**
 * The closed vocabulary an elision marker may be built from.
 *
 * A marker qualifies only if EVERY word in it is in this set. That is what keeps
 * `// The ETag is unchanged when the body is identical` out — a real comment
 * from a real repository that any keyword-anywhere rule flags.
 */
const MARKER_WORDS = new Set([
  'existing', 'code', 'rest', 'of', 'the', 'remaining', 'previous', 'unchanged',
  'omitted', 'snip', 'snipped', 'same', 'as', 'before', 'above', 'below', 'elided',
  'truncated', 'etc', 'more', 'file', 'implementation', 'implementations', 'changes',
  'no', 'remains', 'remain', 'unmodified', 'untouched', 'brevity', 'for', 'and',
  'here', 'this', 'part', 'section', 'lines', 'body', 'content', 'omitting', 'keep',
  'keeping', 'kept', 'stays', 'stay', 'identical', 'unaltered',
]);

/** At least one of these must be present, or a marker is just a short comment. */
const MARKER_ANCHORS = /(\.{2,})|(\bunchanged\b)|(\bomitted\b)|(\bexisting\b)|(\bremains?\b)|(\bsnip(?:ped)?\b)|(\belided\b)|(\btruncated\b)|(\bunmodified\b)|(\buntouched\b)/;

const MAX_MARKER_WORDS = 10;

/** Comment openers, plus the closers a block comment or an HTML comment carries. */
const COMMENT_LINE = /^\s*(?:\/\/+|#+|--|;+|%+|<!--|\/\*+|\*+|"""|''')\s*(.*?)\s*(?:-->|\*\/|"""|''')?\s*$/;

/**
 * Fold the ellipsis characters a model may emit into plain dots.
 *
 * NFKC does U+2026 HORIZONTAL ELLIPSIS and U+2025 TWO DOT LEADER for free, and
 * does NOT do U+22EF MIDLINE HORIZONTAL ELLIPSIS or U+22EE VERTICAL ELLIPSIS —
 * both of which appear in real answers. Those two are mapped explicitly, before
 * normalising, because NFKC will never reach them.
 */
export function foldEllipses(line: string): string {
  return line.replace(/[⋯⋮⋰⋱]/g, '...').normalize('NFKC');
}

/** Is this line ENTIRELY a comment whose whole body is elision vocabulary? */
export function isElisionMarker(line: string): boolean {
  const folded = foldEllipses(line);
  const m = COMMENT_LINE.exec(folded);
  if (!m) return false;
  const body = m[1] ?? '';

  if (body === '') return false;
  if (!MARKER_ANCHORS.test(body)) return false;

  // A bare dot run INSIDE A COMMENT — `// ...`, `<!-- ... -->`, `/* ... */`.
  //
  // A bare `...` is 92% of all marker-shaped lines in the wild and is also the
  // Python `Ellipsis` stub body, the standard form of a `.pyi` signature, an
  // `@overload` and a `Protocol` method. That ambiguity is real but it is
  // resolved one step earlier: `    ...` in Python is not a comment, so it never
  // reaches this function at all. Once we know the line IS a comment, dots alone
  // are unambiguous.
  //
  // It costs little to be wrong here in either direction: this function only
  // supplies the SENTENCE shown to the user. The refusal itself is decided by
  // the shape of the diff in `detectElision`, which never reads a word.
  if (/^[.\s]*$/.test(body)) return true;

  const words = body
    .replace(/[.,;:!?()[\]{}<>"'`|_*~-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > MAX_MARKER_WORDS) return false;

  // A TODO is a task, not an elision — every corpus instance of `// TODO: ...`
  // was a genuine task comment.
  if (/\btodo\b/i.test(body)) return false;

  return words.every((w) => MARKER_WORDS.has(w.toLowerCase()));
}

/** A line that carries no code: blank, or entirely a comment. */
function isInert(line: string): boolean {
  const t = line.trim();
  if (t === '') return true;
  return COMMENT_LINE.test(t);
}

/**
 * Decide whether a set of hunks represents a partial file being written over a
 * whole one.
 *
 * Only ACCEPTED hunks are considered: rejecting the offending hunk in the review
 * UI is itself a valid resolution, and continuing to refuse the file afterwards
 * would be refusing a change the user has already declined.
 */
export function detectElision(hunks: readonly Hunk[]): ElisionVerdict {
  let worst: ElisionVerdict = { elided: false, deleted: 0, added: 0, marker: null };

  for (const hunk of hunks) {
    if (!hunk.accepted) continue;
    const removed = hunk.lines.filter((l) => l.startsWith('-'));
    const added = hunk.lines.filter((l) => l.startsWith('+')).map((l) => l.slice(1));
    if (removed.length < MIN_DELETED_LINES) continue;
    if (added.length > MAX_ADDED_LINES) continue;
    if (!added.every(isInert)) continue;

    // The marker is the EXPLANATION, never the gate. When one of the added
    // lines happens to be recognisable vocabulary we quote it back, because
    // "we refused this because the model wrote `// ... rest unchanged`" is a
    // far better sentence than "we refused this because of hunk shape".
    const marker = added.find((l) => isElisionMarker(l))?.trim() ?? null;
    if (removed.length > worst.deleted) {
      worst = { elided: true, deleted: removed.length, added: added.length, marker };
    }
  }
  return worst;
}
