// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * THE INVARIANT THIS FILE EXISTS TO ENFORCE.
 *
 * The pasted reply is untrusted observed content. It supplies CONTENT and it
 * PROPOSES paths. It never supplies policy. `ParsedBlock` is therefore the
 * complete set of things unfence reads out of a reply — a path candidate, some
 * text, and positional bookkeeping. There is deliberately no field here through
 * which a reply could reach a setting, a threshold, a refusal list or a URL,
 * and `tests/injection.test.ts` asserts that no such field is ever added.
 */

/** How a block's path was arrived at. Shown to the user as evidence, never hidden. */
export type PathSource =
  | 'info-attribute' /* P1  ```ts title="src/app.ts"           */
  | 'info-path' /*      P2  ```src/app.ts                      */
  | 'filepath-comment' /* P3 // filepath: src/app.ts           */
  | 'path-comment' /*   P4  // src/app.ts                      */
  | 'first-line' /*     P5d the block's OWN first line, bare   */
  | 'bold-line' /*      P5a **src/app.ts**                     */
  | 'code-line' /*      P5b `src/app.ts`                       */
  | 'heading-line' /*   P5c ### src/app.ts                     */
  | 'bare-line' /*      P5  a bare path line BEFORE the fence  */
  | 'separator-line' /* P5e === src/app.ts ===                 */
  | 'assigned' /*       the user chose it                      */
  | 'none';

export interface ParsedBlock {
  /** Index in document order. Stable across re-renders; the queue is keyed on it. */
  readonly index: number;
  /** The fence's info string, unescaped. Display only — never used to infer a filename. */
  readonly info: string;
  /** The block's literal content, exactly as the model wrote it. */
  readonly content: string;
  /** The recovered path, raw and unvalidated. `null` until assigned. */
  readonly path: string | null;
  readonly pathSource: PathSource;
  /** The literal line the path was recovered from, quoted back as evidence. */
  readonly evidence: string | null;
  /**
   * True when the fence was never closed — the reply was cut off mid-file.
   * Computed from markdown-it's token map, never by re-reading document lines.
   */
  readonly truncated: boolean;
  /**
   * Set when the recovered path's extension disagrees with the declared
   * language. Not an error; it downgrades the assignment to needing a look.
   */
  readonly languageMismatch: boolean;
  /** Line span in the source document, for "show me where this came from". */
  readonly startLine: number;
  readonly endLine: number;
}

export type RefusalCode =
  | 'empty'
  | 'too-long'
  | 'control-char'
  | 'backslash'
  | 'absolute'
  | 'percent-encoded'
  | 'too-many-segments'
  | 'empty-segment'
  | 'dot-segment'
  | 'segment-whitespace'
  | 'segment-trailing-dot'
  | 'segment-too-long'
  | 'windows-illegal'
  | 'windows-device'
  | 'sensitive-directory'
  | 'credential-file'
  | 'executes-code'
  | 'executable-file'
  | 'own-artefact'
  | 'case-collision'
  | 'truncated'
  | 'elided'
  | 'unassigned'
  | 'duplicate-path'
  | 'oversize';

export interface PathVerdict {
  readonly ok: boolean;
  readonly code: RefusalCode | null;
  /** One sentence, written for the user, naming what and why. */
  readonly reason: string | null;
  /**
   * A refusal the user may override by typing the confirmation. Structural
   * refusals (traversal, control characters, a Windows device name) are never
   * overridable; policy refusals (a file that runs code) are.
   */
  readonly overridable: boolean;
  /** Path segments that mix Unicode scripts — surfaced, never refused. */
  readonly mixedScriptSegments: readonly string[];
}

/** A file read out of the user's folder. `text` is null for anything not decodable as UTF-8. */
export interface SourceFile {
  readonly path: string;
  readonly size: number;
  readonly text: string | null;
  /** The file's own dominant line ending, restored verbatim when we write it back. */
  readonly eol: '\n' | '\r\n';
  readonly ignored: boolean;
  readonly refused: string | null;
}

export type ChangeKind = 'modify' | 'create' | 'delete';

export interface Hunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly string[];
  /** Whether this hunk is included in the write and in the emitted patch. */
  accepted: boolean;
}

export interface FileChange {
  readonly path: string;
  readonly kind: ChangeKind;
  readonly blockIndex: number;
  readonly oldText: string;
  readonly newText: string;
  readonly eol: '\n' | '\r\n';
  readonly hunks: Hunk[];
  /** Set when the change looks like a partial file being written over a whole one. */
  readonly elision: ElisionVerdict;
  /** Refusal from the path rules, if any. */
  readonly verdict: PathVerdict;
  /** The user typed the confirmation for this file's refusal. */
  overridden: boolean;
  /** Hash of the on-disk bytes at plan time, re-checked immediately before writing. */
  readonly planHash: string;
}

export interface ElisionVerdict {
  readonly elided: boolean;
  /** Lines deleted and lines added by the worst offending hunk. */
  readonly deleted: number;
  readonly added: number;
  /** The marker line, quoted, when one was found. Explanation only — never the gate. */
  readonly marker: string | null;
}

export interface EventEntry {
  readonly at: string;
  readonly level: 'info' | 'good' | 'warn' | 'bad';
  readonly text: string;
}
