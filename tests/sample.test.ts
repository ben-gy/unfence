// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * The whole product, end to end, on the files a first-time visitor actually
 * clicks.
 *
 * The sample is deliberately imperfect — a regenerated file, an elided one, a
 * refused path, a truncated block, a block with no path at all — so this test
 * doubles as the specification of what each of those must do. If the sample is
 * ever regenerated in a way that stops demonstrating one of them, this fails.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { collapseDuplicates, parseReply, stripPathHeader } from '../src/engine/blocks';
import { detectElision } from '../src/engine/elision';
import { detectEol, toLf } from '../src/engine/eol';
import { compileGitignore, isIgnored } from '../src/engine/gitignore';
import { applyHunks, buildPatch, checkInvariants, diffFile } from '../src/engine/patch';
import { checkPath } from '../src/engine/pathsafe';
import { checkSecret } from '../src/engine/secrets';
import { buildBundle } from '../src/engine/bundle';
import type { SourceFile } from '../src/types';

const ROOT = new URL('..', import.meta.url).pathname;
const decoder = new TextDecoder();

const zip = unzipSync(readFileSync(join(ROOT, 'public/samples/small-app.zip')));
const reply = readFileSync(join(ROOT, 'public/samples/model-reply.md'), 'utf8');

/** Strip the wrapper directory, exactly as the reader does. */
const project = new Map<string, string>();
for (const [name, data] of Object.entries(zip)) {
  const path = name.replace(/^tallyho\//, '');
  if (path) project.set(path, decoder.decode(data));
}

const rules = compileGitignore(project.get('.gitignore') ?? '');

const files: SourceFile[] = [...project].map(([path, text]) => {
  const secret = checkSecret(path, text.slice(0, 4096));
  const ignored = isIgnored(rules, path, false).ignored || path.startsWith('node_modules/');
  return {
    path,
    size: text.length,
    text,
    eol: detectEol(text),
    ignored: ignored || secret.refused,
    refused: secret.reason,
  };
});

const workspaces: string[] = [];
afterAll(() => {
  for (const dir of workspaces) rmSync(dir, { recursive: true, force: true });
});

describe('the sample project', () => {
  it('contains the files the demo needs', () => {
    for (const path of ['README.md', 'src/main.js', 'src/todo.js', 'src/storage.js', '.gitignore', '.env']) {
      expect(project.has(path), path).toBe(true);
    }
  });

  it('leaves out the secret, the build output, the log and the dependencies', () => {
    const out = (path: string) => files.find((f) => f.path === path)?.ignored;
    expect(out('.env')).toBe(true);
    expect(out('dist/bundle.js')).toBe(true);
    expect(out('notes.log')).toBe(true);
    expect(out('node_modules/left-pad/index.js')).toBe(true);
  });

  it('keeps .env.example, which is the opposite of a secret', () => {
    expect(files.find((f) => f.path === '.env.example')?.ignored).toBe(false);
  });

  it('carries a dead negation, so that warning has something to fire on', () => {
    expect(project.get('.gitignore')).toContain('!dist/keep-me.txt');
  });

  it('the README contains a fenced block, which forces the fence-escaping path', () => {
    expect(project.get('README.md')).toContain('```bash');
    const bundle = buildBundle(
      files.filter((f) => !f.ignored),
      { folderName: 'tallyho', omitted: [] },
    ).join('');
    // Round-tripping the bundle back through the parser must yield the README as
    // ONE block with its own fence intact, not two corrupt halves.
    const back = parseReply(bundle);
    const readme = back.find((b) => b.path === 'README.md');
    expect(readme).toBeTruthy();
    expect(readme!.content).toContain('```bash');
  });
});

describe('the sample reply, through the real parser', () => {
  const parsed = parseReply(reply, {
    paths: new Set(project.keys()),
    basenames: new Set([...project.keys()].map((p) => p.slice(p.lastIndexOf('/') + 1).toLowerCase())),
  });

  it('finds every block', () => {
    expect(parsed.length).toBeGreaterThanOrEqual(8);
  });

  it('recovers paths by three different conventions', () => {
    const sources = new Set(parsed.filter((b) => b.path).map((b) => b.pathSource));
    expect(sources.has('bold-line')).toBe(true);
    expect(sources.has('filepath-comment')).toBe(true);
    expect(sources.has('first-line')).toBe(true);
  });

  it('leaves at least one block for the assignment queue — the ordinary case', () => {
    expect(parsed.filter((b) => !b.path).length).toBeGreaterThanOrEqual(1);
  });

  it('detects the truncated block at the end of the reply', () => {
    const cut = parsed.filter((b) => b.truncated);
    expect(cut).toHaveLength(1);
    expect(cut[0].content).toContain('--warn');
  });

  it('keeps the LAST of the two src/todo.js blocks', () => {
    const collapsed = collapseDuplicates(parsed);
    const todo = collapsed.filter((b) => b.path === 'src/todo.js');
    expect(todo).toHaveLength(1);
    // The second version is the one with the guard in `remaining`.
    expect(todo[0].content).toContain('Array.isArray(list.items)');
  });

  it('refuses the workflow path — and it is the highest-severity one here', () => {
    const workflow = parsed.find((b) => b.path === '.github/workflows/ci.yml');
    expect(workflow).toBeTruthy();
    expect(checkPath(workflow!.path!)).toMatchObject({ ok: false, code: 'executes-code', overridable: true });
  });

  it('refuses the elided src/main.js on the SHAPE of the change', () => {
    const main = collapseDuplicates(parsed).find((b) => b.path === 'src/main.js');
    expect(main).toBeTruthy();
    const before = toLf(project.get('src/main.js')!);
    const after = toLf(stripPathHeader(main!.content, 'src/main.js', main!.pathSource));
    const verdict = detectElision(diffFile(before, after).hunks);
    expect(verdict.elided).toBe(true);
    expect(verdict.deleted).toBeGreaterThanOrEqual(12);
    // The marker is quoted back as the explanation — but it is not what decided
    // it. The gate never reads a word.
    expect(verdict.marker).toContain('rest of the file unchanged');
  });

  it('does NOT refuse the two files that were legitimately rewritten', () => {
    const collapsed = collapseDuplicates(parsed);
    for (const path of ['src/todo.js', 'src/storage.js']) {
      const block = collapsed.find((b) => b.path === path)!;
      const before = toLf(project.get(path)!);
      const after = toLf(stripPathHeader(block.content, path, block.pathSource));
      expect(detectElision(diffFile(before, after).hunks).elided, path).toBe(false);
    }
  });
});

describe('the patch the sample produces really applies', () => {
  it('git apply accepts it, and the result matches what unfence would write', () => {
    const parsed = collapseDuplicates(
      parseReply(reply, {
        paths: new Set(project.keys()),
        basenames: new Set([...project.keys()].map((p) => p.slice(p.lastIndexOf('/') + 1).toLowerCase())),
      }),
    );

    // Exactly what the interface would offer: placed, safe, complete, not elided.
    const inputs = [];
    for (const block of parsed) {
      if (!block.path || block.truncated) continue;
      if (!checkPath(block.path).ok) continue;
      const before = toLf(project.get(block.path) ?? '');
      const after = toLf(stripPathHeader(block.content, block.path, block.pathSource));
      const { hunks } = diffFile(before, after);
      if (hunks.length === 0) continue;
      if (detectElision(hunks).elided) continue;
      inputs.push({
        path: block.path,
        kind: (project.has(block.path) ? 'modify' : 'create') as 'modify' | 'create',
        oldText: before,
        newText: after,
        hunks,
      });
    }
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    const artefact = buildPatch(inputs, ['sample']);
    expect(checkInvariants(artefact.text).filter((i) => !i.ok)).toEqual([]);

    const dir = mkdtempSync(join(tmpdir(), 'unfence-sample-'));
    workspaces.push(dir);
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.invalid']);
    execFileSync('git', ['-C', dir, 'config', 'user.name', 'test']);
    for (const [path, text] of project) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    execFileSync('git', ['-C', dir, 'add', '-A']);
    execFileSync('git', ['-C', dir, 'commit', '-qm', 'sample']);

    writeFileSync(join(dir, 'changes.patch'), artefact.text);
    execFileSync('git', ['-C', dir, 'apply', 'changes.patch'], { stdio: 'pipe' });

    // The bytes git produced must equal the bytes unfence would have written
    // through the directory handle. If these two ever disagree, one of the two
    // routes is silently wrong and nothing else in the suite would notice.
    for (const input of inputs) {
      expect(readFileSync(join(dir, input.path), 'utf8'), input.path).toBe(applyHunks(input.oldText, input.hunks));
    }
  });
});
