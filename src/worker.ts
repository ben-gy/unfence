// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * The CPU-bound half, off the main thread.
 *
 * Diffing is where the time goes and it is spiky in a way that would be very
 * visible: the cost of a diff is its EDIT DISTANCE, not its size, so a
 * 5,000-line file with 1% changed takes 4 ms and the same file fully rewritten
 * takes two seconds. One badly-behaved block would freeze the interface mid
 * review. Parsing is cheaper but runs on every keystroke of a paste, so it lives
 * here too.
 *
 * Only aggregates and hunks cross back. No file is ever posted whole.
 */

import { collapseDuplicates, parseReply, stripPathHeader } from './engine/blocks';
import { detectElision } from './engine/elision';
import { toLf } from './engine/eol';
import { diffFile, MAX_DIFF_BYTES } from './engine/patch';
import type { ElisionVerdict, Hunk, ParsedBlock } from './types';

export interface ParseRequest {
  readonly type: 'parse';
  readonly id: number;
  readonly reply: string;
  readonly basenames: string[];
  readonly paths: string[];
}

export interface DiffJob {
  readonly path: string;
  readonly blockIndex: number;
  readonly oldText: string;
  readonly newText: string;
  readonly kind: 'modify' | 'create' | 'delete';
}

export interface DiffRequest {
  readonly type: 'diff';
  readonly id: number;
  readonly jobs: DiffJob[];
}

export type WorkerRequest = ParseRequest | DiffRequest;

export interface ParseResponse {
  readonly type: 'parse';
  readonly id: number;
  readonly blocks: ParsedBlock[];
}

export interface DiffOutcome {
  readonly path: string;
  readonly blockIndex: number;
  readonly kind: 'modify' | 'create' | 'delete';
  readonly hunks: Hunk[];
  readonly elision: ElisionVerdict;
  readonly wholeFile: boolean;
  readonly tooLarge: boolean;
  readonly identical: boolean;
}

export interface DiffResponse {
  readonly type: 'diff';
  readonly id: number;
  readonly results: DiffOutcome[];
}

export type WorkerResponse = ParseResponse | DiffResponse;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;

  if (request.type === 'parse') {
    const blocks = collapseDuplicates(
      parseReply(request.reply, {
        basenames: new Set(request.basenames),
        paths: new Set(request.paths),
      }),
    );
    const response: ParseResponse = { type: 'parse', id: request.id, blocks };
    self.postMessage(response);
    return;
  }

  const results: DiffOutcome[] = [];
  for (const job of request.jobs) {
    // A file this size in a chat reply is not a real edit, and attempting it
    // buys an unresponsive tab rather than a diff.
    if (job.oldText.length + job.newText.length > MAX_DIFF_BYTES * 2) {
      results.push({
        path: job.path,
        blockIndex: job.blockIndex,
        kind: job.kind,
        hunks: [],
        elision: { elided: false, deleted: 0, added: 0, marker: null },
        wholeFile: false,
        tooLarge: true,
        identical: false,
      });
      continue;
    }

    // BOTH SIDES NORMALISED TO LF BEFORE DIFFING. Without it, a CRLF repository
    // against an LF reply produces one hunk of ten thousand lines on a file with
    // no semantic change — and turns a 4 ms diff into a two-second one.
    const oldText = toLf(job.oldText);
    const newText = toLf(job.newText);
    const { hunks, wholeFile } = diffFile(oldText, newText);
    results.push({
      path: job.path,
      blockIndex: job.blockIndex,
      kind: job.kind,
      hunks,
      elision: detectElision(hunks),
      wholeFile,
      tooLarge: false,
      identical: hunks.length === 0,
    });
  }

  const response: DiffResponse = { type: 'diff', id: request.id, results };
  self.postMessage(response);
};

// Re-exported so the main thread and the worker cannot drift apart on how a
// block's content becomes a file's content.
export { stripPathHeader };
