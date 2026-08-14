// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * A DIFFERENTIAL harness: every decision is checked against what real
 * `git check-ignore` says, in a real repository, on real files.
 *
 * This is the only honest way to test a gitignore implementation. A suite of
 * hand-written expectations tests what the author BELIEVES git does, which is
 * exactly the thing that is wrong. The subset implementation this replaced
 * scored 92.65% against git and, worse, 1,060 of its 1,405 disagreements LEAKED
 * a file git would have ignored — into a bundle the user then pastes into a chat
 * window.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compileGitignore, deadNegations, decide, isIgnored, type IgnoreRule } from '../src/engine/gitignore';

const workspaces: string[] = [];
afterAll(() => {
  for (const dir of workspaces) rmSync(dir, { recursive: true, force: true });
});

interface Case {
  /** `.gitignore` bodies, keyed by the directory they live in ('' = root). */
  readonly ignores: Record<string, string>;
  /** Files to create, and therefore to ask git about. */
  readonly files: readonly string[];
  readonly dirs?: readonly string[];
}

/** Build the repo, ask git, ask us, and compare every answer. */
function differential(name: string, testCase: Case): void {
  const dir = mkdtempSync(join(tmpdir(), 'unfence-ignore-'));
  workspaces.push(dir);
  // core.ignorecase is auto-detected by `git init` and is TRUE on APFS and
  // Windows — which is the majority of the machines this tool runs on, and the
  // reason the matcher defaults to case-insensitive. Reading it back rather
  // than assuming keeps this harness honest on a case-sensitive volume too.
  execFileSync('git', ['init', '-q', dir]);
  /*
   * `git config --get` EXITS 1 WHEN THE KEY IS NOT SET, and on a case-sensitive
   * filesystem git does not set `core.ignorecase` at all. On macOS (APFS) it is
   * written as `true` at init and this reads fine; on the Linux runner it threw
   * and took the whole suite down — which CI caught and the local run could not
   * have. Absent means git's default, which is case-SENSITIVE.
   */
  let ignorecase = false;
  try {
    ignorecase =
      execFileSync('git', ['-C', dir, 'config', '--get', 'core.ignorecase'], { stdio: 'pipe' })
        .toString()
        .trim() === 'true';
  } catch {
    ignorecase = false;
  }

  for (const [base, body] of Object.entries(testCase.ignores)) {
    const path = join(dir, base, '.gitignore');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  for (const file of testCase.files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), 'x\n');
  }
  for (const d of testCase.dirs ?? []) mkdirSync(join(dir, d), { recursive: true });

  const rules: IgnoreRule[] = Object.entries(testCase.ignores)
    // Shallow layers first: gitignore(5) has lower-level files OVERRIDE higher
    // ones, and "last match wins" is what implements that.
    .sort(([a], [b]) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .flatMap(([base, body]) => compileGitignore(body, base, ignorecase));

  const targets = [...testCase.files, ...(testCase.dirs ?? [])];
  const isDir = new Set(testCase.dirs ?? []);

  const disagreements: string[] = [];
  for (const target of targets) {
    let gitSays: boolean;
    try {
      execFileSync('git', ['-C', dir, 'check-ignore', '-q', '--no-index', target], { stdio: 'pipe' });
      gitSays = true;
    } catch {
      gitSays = false;
    }
    const ours = isIgnored(rules, target, isDir.has(target)).ignored;
    if (ours !== gitSays) disagreements.push(`${target}: git=${gitSays} unfence=${ours}`);
  }

  it(name, () => {
    expect(targets.length).toBeGreaterThan(0);
    expect(disagreements, disagreements.join('\n')).toEqual([]);
  });
}

describe('differential against real git check-ignore', () => {
  differential('the ordinary rules', {
    ignores: {
      '': [
        '# a comment',
        '',
        'node_modules/',
        '*.log',
        'dist',
        '/only-at-root.txt',
        'doc/frotz',
        'build/',
      ].join('\n'),
    },
    files: [
      'src/app.ts', 'node_modules/pkg/index.js', 'debug.log', 'src/nested/debug.log',
      'only-at-root.txt', 'sub/only-at-root.txt', 'doc/frotz/x.md', 'a/doc/frotz/x.md',
      'build/out.js', 'README.md',
    ],
    dirs: ['node_modules', 'dist', 'build', 'doc/frotz'],
  });

  differential('negation, last match wins', {
    ignores: {
      '': ['*.log', '!important.log', 'temp/*', '!temp/keep.txt'].join('\n'),
    },
    files: ['a.log', 'important.log', 'temp/drop.txt', 'temp/keep.txt', 'src/important.log'],
  });

  differential('a negation under an excluded directory is dead, and git says so', {
    // gitignore(5): "It is not possible to re-include a file if a parent
    // directory of that file is excluded." Real templates depend on this.
    ignores: { '': ['build/', '!build/keep/important.txt'].join('\n') },
    files: ['build/keep/important.txt', 'build/other.js', 'src/app.ts'],
    dirs: ['build', 'build/keep'],
  });

  differential('globstars', {
    ignores: {
      '': ['**/logs', '**/temp/*.tmp', 'foo/**', 'a/**/b'].join('\n'),
    },
    files: [
      'logs/x.txt', 'deep/nested/logs/x.txt', 'temp/one.tmp', 'x/temp/two.tmp',
      'temp/three.txt', 'foo/anything.js', 'foo/deep/anything.js', 'a/b/x.txt',
      'a/m/n/b/x.txt', 'src/app.ts',
    ],
    dirs: ['logs', 'deep/nested/logs', 'foo'],
  });

  differential('character classes, including POSIX', {
    ignores: {
      '': ['[Dd]ebug/', '*.[oa]', 'file[0-9].txt', 'x[!abc].txt', '[[:digit:]]-start.md'].join('\n'),
    },
    files: [
      'Debug/x.txt', 'debug/x.txt', 'main.o', 'main.a', 'main.c',
      'file3.txt', 'fileA.txt', 'xd.txt', 'xa.txt', '7-start.md', 'z-start.md',
    ],
    dirs: ['Debug', 'debug'],
  });

  differential('escapes and trailing whitespace', {
    ignores: {
      // A `#` at the start is a comment, `\#` is a literal hash; trailing spaces
      // are stripped unless the last one is backslash-quoted.
      '': ['\\#hash.txt', 'trailing   ', '!keep\\!.txt', 'keep\\!.txt'].join('\n'),
    },
    files: ['#hash.txt', 'trailing', 'keep!.txt', 'other.txt'],
  });

  differential('nested .gitignore files override the root', {
    // The factory's own tools/ directory holds 62 nested .gitignore files; a
    // root-only implementation is simply wrong on any monorepo.
    ignores: {
      '': '*.log\n',
      'packages/app': '!keep.log\ndrop-me/\n',
    },
    files: [
      'root.log', 'packages/app/keep.log', 'packages/app/other.log',
      'packages/app/drop-me/x.ts', 'packages/other/x.log',
    ],
    dirs: ['packages/app/drop-me'],
  });

  differential('directory-only rules do not match a file of the same name', {
    ignores: { '': 'cache/\n' },
    files: ['cache', 'sub/cache'],
  });

  differential('anchoring by an internal slash', {
    ignores: { '': ['src/generated', 'lib/*.js'].join('\n') },
    files: ['src/generated/x.ts', 'other/src/generated/x.ts', 'lib/a.js', 'lib/deep/b.js'],
    dirs: ['src/generated', 'other/src/generated'],
  });

  differential('a real-world template shape', {
    ignores: {
      '': [
        '# Logs', 'logs', '*.log', 'npm-debug.log*', '', '# Dependencies',
        'node_modules/', 'jspm_packages/', '', '# Build', 'dist/', 'build/',
        '.next/', 'out/', '', '# Env', '.env', '.env.local', '.env.*.local', '',
        '# Editors', '.vscode/*', '!.vscode/extensions.json', '.idea/', '',
        '# OS', '.DS_Store', 'Thumbs.db',
      ].join('\n'),
    },
    files: [
      'src/index.ts', 'logs/app.txt', 'npm-debug.log.1', 'node_modules/x/index.js',
      'dist/bundle.js', '.env', '.env.local', '.env.production.local', '.env.example',
      '.vscode/settings.json', '.vscode/extensions.json', '.idea/workspace.xml',
      '.DS_Store', 'src/.DS_Store', 'README.md',
    ],
    dirs: ['logs', 'node_modules', 'dist', '.vscode', '.idea'],
  });
});

describe('dead negations are reported rather than silently honoured', () => {
  it('names a negation that can never fire', () => {
    const rules = compileGitignore('build/\n!build/keep/important.txt\n');
    const dead = deadNegations(rules);
    expect(dead).toHaveLength(1);
    expect(dead[0].source).toBe('!build/keep/important.txt');
  });

  it('does not flag a negation that genuinely works', () => {
    expect(deadNegations(compileGitignore('*.log\n!important.log\n'))).toHaveLength(0);
    expect(deadNegations(compileGitignore('temp/*\n!temp/keep.txt\n'))).toHaveLength(0);
  });
});

describe('the compiler itself', () => {
  it('skips blanks and comments', () => {
    expect(compileGitignore('\n# comment\n   \n')).toHaveLength(0);
  });

  it('records the source line so a surprising exclusion is explicable', () => {
    const rules = compileGitignore('*.log\n\n!keep.log\n');
    expect(rules.map((r) => [r.source, r.line, r.negated])).toEqual([
      ['*.log', 1, false],
      ['!keep.log', 3, true],
    ]);
  });

  it('never lets * cross a separator', () => {
    const rules = compileGitignore('lib/*.js\n');
    expect(decide(rules, 'lib/a.js', false).ignored).toBe(true);
    expect(decide(rules, 'lib/deep/b.js', false).ignored).toBe(false);
  });

  it('is case-insensitive by default, matching git on APFS and Windows', () => {
    const rules = compileGitignore('umbraco/\n');
    expect(decide(rules, 'Umbraco', true).ignored).toBe(true);
    const sensitive = compileGitignore('umbraco/\n', '', false);
    expect(decide(sensitive, 'Umbraco', true).ignored).toBe(false);
  });

  it('survives a malformed character class without throwing', () => {
    expect(() => compileGitignore('bad[class\n')).not.toThrow();
    expect(() => compileGitignore('[\n')).not.toThrow();
  });
});
