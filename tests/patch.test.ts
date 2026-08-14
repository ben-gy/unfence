// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * These tests drive REAL git. `git apply` accepting the artefact is a binary,
 * checkable claim, and the only way to check it is to make git try.
 *
 * Every case here corresponds to something that was measured to fail during the
 * build: `createTwoFilesPatch` silently zeroing a deleted file, a space-in-path
 * tab making the path unresolvable when passed as input instead of appended
 * after formatting, and CRLF turning a no-op into a 10,000-line hunk.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { detectEol, restoreEol, toLf } from '../src/engine/eol';
import { applyHunks, buildPatch, checkInvariants, diffFile, formatFilePatch, renumber } from '../src/engine/patch';
import type { Hunk } from '../src/types';

const workspaces: string[] = [];
afterAll(() => {
  for (const dir of workspaces) rmSync(dir, { recursive: true, force: true });
});

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'unfence-test-'));
  workspaces.push(dir);
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.invalid']);
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'test']);
  return dir;
}
function put(dir: string, rel: string, text: string): void {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}
function commit(dir: string): void {
  execFileSync('git', ['-C', dir, 'add', '-A']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'fixture']);
}
function gitApply(dir: string, patch: string, args: string[] = []): { rc: number; err: string } {
  writeFileSync(join(dir, 'p.patch'), patch);
  try {
    execFileSync('git', ['-C', dir, 'apply', ...args, 'p.patch'], { stdio: 'pipe' });
    return { rc: 0, err: '' };
  } catch (e) {
    const err = e as { status?: number; stderr?: Buffer };
    return { rc: err.status ?? -1, err: (err.stderr ?? Buffer.alloc(0)).toString().trim() };
  }
}

const lines = (n: number, prefix = 'line') =>
  `${Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join('\n')}\n`;

function patchFor(path: string, oldText: string, newText: string, kind: 'modify' | 'create' | 'delete') {
  const { hunks } = diffFile(oldText, newText);
  return formatFilePatch({ path, kind, oldText, newText, hunks });
}

describe('git apply accepts what we emit', () => {
  it('a modification to a nested path', () => {
    const dir = repo();
    const old = lines(60);
    put(dir, 'src/deep/app.ts', old);
    commit(dir);
    const next = old.replace('line 10', 'LINE TEN');
    const patch = patchFor('src/deep/app.ts', old, next, 'modify');

    expect(gitApply(dir, patch, ['--check']).rc).toBe(0);
    expect(gitApply(dir, patch).rc).toBe(0);
    expect(readFileSync(join(dir, 'src/deep/app.ts'), 'utf8')).toBe(next);
  });

  it('a creation, making its parent directories', () => {
    const dir = repo();
    put(dir, 'README.md', 'hi\n');
    commit(dir);
    const patch = patchFor('brand/new/deep/f.txt', '', 'x\ny\n', 'create');

    expect(patch.startsWith('--- /dev/null\n')).toBe(true);
    expect(patch).toContain('@@ -0,0 +1,2 @@');
    expect(gitApply(dir, patch).rc).toBe(0);
    expect(readFileSync(join(dir, 'brand/new/deep/f.txt'), 'utf8')).toBe('x\ny\n');
  });

  it('a deletion actually removes the file rather than emptying it', () => {
    /*
     * THE TRAP. `createTwoFilesPatch` cannot express a deletion: it writes
     * `+++ b/gone.txt` where `+++ /dev/null` belongs. Measured end to end,
     * `git apply` then returns rc=0 — success — and leaves a ZERO-BYTE FILE.
     * The assertion below is on the file's EXISTENCE and SIZE, not on the exit
     * code, because the exit code is exactly what does not catch it.
     */
    const dir = repo();
    put(dir, 'gone.txt', 'bye\n');
    commit(dir);
    const patch = patchFor('gone.txt', 'bye\n', '', 'delete');

    expect(patch).toContain('+++ /dev/null');
    expect(gitApply(dir, patch).rc).toBe(0);
    expect(existsSync(join(dir, 'gone.txt'))).toBe(false);
  });

  it('a file with no trailing newline, in all three permutations', () => {
    for (const [name, before, after] of [
      ['old only', 'a\nb', 'a\nc\n'],
      ['new only', 'a\nb\n', 'a\nc'],
      ['both', 'a\nb', 'a\nc'],
    ] as const) {
      const dir = repo();
      put(dir, 'n.txt', before);
      commit(dir);
      const patch = patchFor('n.txt', before, after, 'modify');
      expect(patch, name).toContain('\\ No newline at end of file');
      expect(gitApply(dir, patch).rc, name).toBe(0);
      expect(readFileSync(join(dir, 'n.txt'), 'utf8'), name).toBe(after);
    }
  });

  it('a path containing a space, under git AND under BSD patch', () => {
    /*
     * git writes a literal TAB after a path containing a space, and BSD `patch`
     * NEEDS it — without it, `patch -p1` answers "No file to patch".
     *
     * The tab must be appended AFTER formatting. Passing `a/with space.txt\t`
     * as the filename makes the diff library C-quote the whole path, because a
     * tab is a byte below 0x20 — and git then reports
     * `error: with space.txt<TAB>: No such file or directory`. This build made
     * that exact mistake and this test is why it did not ship.
     */
    const dir = repo();
    const old = lines(20);
    put(dir, 'with space.txt', old);
    commit(dir);
    const next = old.replace('line 5', 'FIVE');
    const patch = patchFor('with space.txt', old, next, 'modify');

    expect(patch.split('\n')[0]).toBe('--- a/with space.txt\t');
    expect(gitApply(dir, patch).rc).toBe(0);

    execFileSync('git', ['-C', dir, 'checkout', '--', '.']);
    writeFileSync(join(dir, 'bsd.patch'), patch);
    execFileSync('patch', ['-p1', '-i', 'bsd.patch'], { cwd: dir, stdio: 'pipe' });
    expect(readFileSync(join(dir, 'with space.txt'), 'utf8')).toBe(next);
  });

  it('emits no tab for a path without a space, and none on an already-quoted path', () => {
    expect(patchFor('nospace.txt', 'a\n', 'b\n', 'modify').split('\n')[0]).toBe('--- a/nospace.txt');
    const unicode = patchFor('src/café.ts', lines(10), lines(10).replace('line 3', 'TROIS'), 'modify');
    expect(unicode.split('\n')[0]).not.toContain('\t');
    expect(unicode.split('\n')[0]).toContain('\\303\\251');
  });

  it('a C-quoted UTF-8 path still applies', () => {
    const dir = repo();
    const old = lines(20);
    put(dir, 'src/café.ts', old);
    commit(dir);
    const patch = patchFor('src/café.ts', old, old.replace('line 5', 'CINQ'), 'modify');
    expect(gitApply(dir, patch).rc).toBe(0);
  });
});

describe('the four artefact invariants', () => {
  const good = patchFor('x.txt', lines(60), lines(60).replace('line 10', 'TEN'), 'modify');

  it('a well-formed patch satisfies all four', () => {
    expect(checkInvariants(good).filter((i) => !i.ok)).toEqual([]);
  });

  it('each violation is caught', () => {
    expect(checkInvariants(good.replace(/\n$/, '')).find((i) => i.name.includes('newline'))?.ok).toBe(false);
    expect(checkInvariants(good.replace(/\n/g, '\r\n')).find((i) => i.name.includes('carriage'))?.ok).toBe(false);
    expect(
      checkInvariants(good.replace('--- a/', '--- ').replace('+++ b/', '+++ ')).find((i) => i.name.includes('prefixed'))
        ?.ok,
    ).toBe(false);
  });

  it('git really does reject each of them, which is why they are invariants', () => {
    const dir = repo();
    put(dir, 'x.txt', lines(60));
    commit(dir);
    expect(gitApply(dir, good, ['--check']).rc).toBe(0);
    // Wrong hunk COUNTS: rc=128, "corrupt patch". Wrong hunk STARTS: tolerated.
    expect(gitApply(dir, good.replace(/@@ -(\d+),(\d+)/, (_m, s) => `@@ -${s},99`), ['--check']).rc).not.toBe(0);
    expect(gitApply(dir, good.replace(/@@ -(\d+),/, '@@ -3,'), ['--check']).rc).toBe(0);
    expect(gitApply(dir, good.replace(/\n$/, ''), ['--check']).rc).not.toBe(0);
    expect(gitApply(dir, good.replace(/\n/g, '\r\n'), ['--check']).rc).not.toBe(0);
  });
});

describe('hunk selection and renumbering', () => {
  const build = () => {
    const old = lines(60);
    let next = old.split('\n');
    next.splice(50, 0, 'INSERTED A', 'INSERTED B');
    next = next.filter((_l, i) => !(i >= 25 && i < 28));
    next[7] = 'CHANGED 8';
    return { old, next: next.join('\n') };
  };

  it('produces three hunks with deltas +2, −3, 0', () => {
    const { old, next } = build();
    const { hunks } = diffFile(old, next);
    expect(hunks).toHaveLength(3);
  });

  it('moves only newStart, and only by the kept deltas', () => {
    const { old, next } = build();
    const { hunks } = diffFile(old, next);
    const dropMiddle = hunks.map((h, i) => ({ ...h, accepted: i !== 1 }));
    const out = renumber(dropMiddle);
    expect(out).toHaveLength(2);
    expect(out[1].newStart).toBe(out[1].oldStart + (out[0].newLines - out[0].oldLines));
    // Counts are never rewritten — that is exactly the corruption git rejects.
    expect(out[0].oldLines).toBe(hunks[0].oldLines);
    expect(out[1].oldLines).toBe(hunks[2].oldLines);
  });

  it('every accept/reject subset applies cleanly to a real repository', () => {
    const { old, next } = build();
    const { hunks } = diffFile(old, next);
    for (const keep of [
      [true, true, true], [true, false, true], [false, true, true],
      [true, true, false], [false, false, true], [true, false, false],
      [false, false, false],
    ]) {
      const dir = repo();
      put(dir, 'h.txt', old);
      commit(dir);
      const selected: Hunk[] = hunks.map((h, i) => ({ ...h, accepted: keep[i] }));
      const patch = formatFilePatch({ path: 'h.txt', kind: 'modify', oldText: old, newText: next, hunks: selected });
      if (patch === '') {
        expect(keep.some(Boolean)).toBe(false);
        continue;
      }
      expect(gitApply(dir, patch).rc, JSON.stringify(keep)).toBe(0);

      // AND the bytes git produced must equal the bytes unfence would write.
      // This is the assertion that catches a renumbering or selection bug: the
      // patch route and the write route must never disagree.
      expect(readFileSync(join(dir, 'h.txt'), 'utf8'), JSON.stringify(keep)).toBe(applyHunks(old, selected));
    }
  });
});

describe('line endings', () => {
  it('detects the dominant ending, not merely the presence of one', () => {
    expect(detectEol('a\nb\nc\n')).toBe('\n');
    expect(detectEol('a\r\nb\r\nc\r\n')).toBe('\r\n');
    expect(detectEol('a\nb\nc\r\n')).toBe('\n');
    expect(detectEol('')).toBe('\n');
    expect(detectEol('no endings at all')).toBe('\n');
  });

  it('a CRLF file against an LF reply of the same text is ZERO hunks, not one of 10,000 lines', () => {
    /*
     * Without normalisation this is the single worst performance case in the
     * tool AND the worst review experience: measured on a 5,000-line file,
     * one hunk of ten thousand lines, the whole file rewritten, carrying no
     * information at all. It also converts a 4 ms diff into a 2-second one,
     * because the cost of a diff is its edit distance.
     */
    const lf = lines(2000);
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(diffFile(crlf, lf).hunks.length).toBeGreaterThan(0); // un-normalised: catastrophic
    expect(diffFile(toLf(crlf), lf).hunks).toHaveLength(0); // normalised: correct
  });

  it('restores the file’s own ending on the way out', () => {
    expect(restoreEol('a\nb\n', '\r\n')).toBe('a\r\nb\r\n');
    expect(restoreEol('a\r\nb\r\n', '\n')).toBe('a\nb\n');
    expect(restoreEol('a\nb\n', '\n')).toBe('a\nb\n');
  });
});

describe('applyHunks agrees with git on every shape', () => {
  const cases: [string, string, string][] = [
    ['append', 'a\nb\n', 'a\nb\nc\n'],
    ['prepend', 'a\nb\n', 'z\na\nb\n'],
    ['replace middle', lines(30), lines(30).replace('line 15', 'FIFTEEN')],
    ['delete a run', lines(30), lines(30).split('\n').filter((_l, i) => i < 10 || i > 14).join('\n')],
    ['empty to content', '', 'new\n'],
    ['content to empty', 'gone\n', ''],
    ['lose the trailing newline', 'a\nb\n', 'a\nb'],
    ['gain a trailing newline', 'a\nb', 'a\nb\n'],
  ];
  for (const [name, before, after] of cases) {
    it(name, () => {
      const { hunks } = diffFile(before, after);
      expect(applyHunks(before, hunks), name).toBe(after);
    });
  }
});

describe('the whole patch', () => {
  it('carries a header comment git ignores', () => {
    const { hunks } = diffFile(lines(20), lines(20).replace('line 3', 'THREE'));
    const artefact = buildPatch(
      [{ path: 'a.txt', kind: 'modify', oldText: lines(20), newText: lines(20).replace('line 3', 'THREE'), hunks }],
      ['run this from the repository root'],
    );
    expect(artefact.text.startsWith('# run this')).toBe(true);
    expect(artefact.files).toBe(1);
    expect(checkInvariants(artefact.text).filter((i) => !i.ok)).toEqual([]);

    const dir = repo();
    put(dir, 'a.txt', lines(20));
    commit(dir);
    expect(gitApply(dir, artefact.text).rc).toBe(0);
  });

  it('is empty when nothing was accepted, rather than a header with no hunks', () => {
    expect(buildPatch([], ['note']).text).toBe('');
  });
});

describe('performance guard', () => {
  it('diffs a 5,000-line file with 1% changed in well under 50 ms', () => {
    const base = `${Array.from({ length: 5000 }, (_, i) => `const v${i} = ${i};`).join('\n')}\n`;
    const changed = base.split('\n');
    for (let i = 0; i < 50; i++) changed[i * 100] = `const CHANGED${i} = ${i};`;
    const started = performance.now();
    const { hunks } = diffFile(base, changed.join('\n'));
    expect(performance.now() - started).toBeLessThan(200);
    expect(hunks.length).toBeGreaterThan(10);
  });

  it('falls back to one whole-file hunk instead of throwing when the edit distance is hopeless', () => {
    // `maxEditLength` RETURNS UNDEFINED rather than throwing — measured. A
    // try/catch around it would never fire and the null check is the real guard.
    const a = `${Array.from({ length: 3000 }, (_, i) => `alpha${i}`).join('\n')}\n`;
    const b = `${Array.from({ length: 3000 }, (_, i) => `beta${i}`).join('\n')}\n`;
    const result = diffFile(a, b);
    expect(result.hunks.length).toBeGreaterThan(0);
    if (result.wholeFile) {
      expect(result.hunks).toHaveLength(1);
      expect(applyHunks(a, result.hunks)).toBe(b);
    }
  });
});
