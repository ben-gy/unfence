// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { planChanges, type Assignment, type Project } from '../src/app';
import { parseReply } from '../src/engine/blocks';

const fence = '`'.repeat(3);

function projectOf(files: Record<string, string>): Project {
  return {
    folderName: 'demo',
    handle: null,
    files: Object.entries(files).map(([path, text]) => ({
      path, size: text.length, text, eol: '\n' as const, ignored: false, refused: null,
    })),
    rules: [], deadRules: [], truncated: false, omitted: [], leaks: [], hidDotfiles: false,
  };
}

describe('planChanges', () => {
  const project = projectOf({ 'src/app.ts': 'const a = 1;\n' });

  it('collapses two blocks placed at the SAME path, keeping the last', () => {
    /*
     * Found in the browser dry-run, not by the unit tests: `collapseDuplicates`
     * runs in the parser and therefore only sees paths a reply labelled itself.
     * Two UNLABELLED blocks that the user places at one path never went through
     * it, and the patch came out with two `+++ b/src/notes.md` CREATE stanzas —
     * which `git apply` refuses outright ("already exists in working directory").
     */
    const blocks = parseReply(`${fence}\nfirst\n${fence}\n\n${fence}\nsecond\n${fence}\n`);
    expect(blocks).toHaveLength(2);
    const assignments = new Map<number, Assignment>([
      [0, { path: 'src/notes.md', overridden: false }],
      [1, { path: 'src/notes.md', overridden: false }],
    ]);
    const plan = planChanges(project, blocks, assignments);
    expect(plan.jobs).toHaveLength(1);
    expect(plan.jobs[0].newText.trim()).toBe('second');
    // And the one that lost is REPORTED rather than silently dropped.
    expect(plan.skipped.some((s) => /Superseded/.test(s.reason))).toBe(true);
  });

  it('still refuses a case-fold collision rather than collapsing it', () => {
    const blocks = parseReply(`${fence}\na\n${fence}\n\n${fence}\nb\n${fence}\n`);
    const assignments = new Map<number, Assignment>([
      [0, { path: 'src/Notes.md', overridden: false }],
      [1, { path: 'src/notes.md', overridden: false }],
    ]);
    const plan = planChanges(project, blocks, assignments);
    expect(plan.jobs).toHaveLength(0);
    expect(plan.skipped.length).toBeGreaterThanOrEqual(2);
  });

  it('lists an unplaced block as unassigned rather than dropping it', () => {
    const blocks = parseReply(`${fence}\nx\n${fence}\n`);
    const plan = planChanges(project, blocks, new Map());
    expect(plan.unassigned).toHaveLength(1);
    expect(plan.jobs).toHaveLength(0);
  });

  it('skips a truncated block with the reason, never writing half a file', () => {
    const blocks = parseReply(`**src/app.ts**\n\n${fence}ts\nconst a = 2;\n`);
    const plan = planChanges(project, blocks, new Map());
    expect(plan.jobs).toHaveLength(0);
    expect(plan.skipped[0].reason).toContain('cut off');
  });

  it('refuses a dangerous path unless the override was typed', () => {
    const blocks = parseReply(`**.github/workflows/ci.yml**\n\n${fence}yaml\non: push\n${fence}\n`);
    expect(planChanges(project, blocks, new Map()).jobs).toHaveLength(0);
    const overridden = new Map<number, Assignment>([[0, { path: null, overridden: true }]]);
    expect(planChanges(project, blocks, overridden).jobs).toHaveLength(1);
  });
});
