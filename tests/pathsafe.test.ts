// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { checkPath, collisionGroups, foldPath } from '../src/engine/pathsafe';

describe('structural refusals — never overridable', () => {
  const hostile: [string, string][] = [
    ['../../.ssh/authorized_keys', 'dot-segment'],
    ['..', 'dot-segment'],
    ['.', 'dot-segment'],
    ['a/../../b', 'dot-segment'],
    // `....` is refused for its trailing dots before the empty segment from the
    // doubled slash is ever reached — either is a correct refusal.
    ['....//....//x', 'segment-trailing-dot'],
    ['/etc/passwd', 'absolute'],
    ['~/.bashrc', 'absolute'],
    ['C:/Windows/System32/x.dll', 'absolute'],
    ['file:///etc/passwd', 'absolute'],
    ['https://evil.test/x.ts', 'absolute'],
    ['src//app.ts', 'empty-segment'],
    ['/src/app.ts', 'absolute'],
    ['src/app.ts/', 'empty-segment'],
    ['', 'empty'],
  ];
  for (const [path, code] of hostile) {
    it(`refuses ${JSON.stringify(path)} as ${code}`, () => {
      const v = checkPath(path);
      expect(v.ok).toBe(false);
      expect(v.code).toBe(code);
      expect(v.overridable).toBe(false);
    });
  }

  it('refuses a Windows path, which the platform itself accepts on POSIX', () => {
    /*
     * The WHATWG file-system standard's valid-file-name rule only forbids "",
     * ".", ".." and "/". A backslash is a perfectly legal filename character on
     * POSIX, so `C:\Windows\System32\drivers\etc\hosts` passes the platform's
     * own test as a single valid name — measured through OPFS. This refusal is
     * ours alone, and translating the backslashes to slashes would be worse
     * still: it turns a rejected string into a working traversal.
     */
    expect(checkPath(String.raw`C:\Windows\System32\drivers\etc\hosts`).code).toBe('backslash');
    expect(checkPath(String.raw`src\app.ts`).code).toBe('backslash');
  });

  it('refuses control and invisible characters BEFORE splitting on the separator', () => {
    expect(checkPath('src/app\u0000.ts').code).toBe('control-char');
    expect(checkPath('src/app\n.ts').code).toBe('control-char');
    expect(checkPath('src/app\r.ts').code).toBe('control-char');
    expect(checkPath('src/\u200Bapp.ts').code).toBe('control-char');
    // U+202E RIGHT-TO-LEFT OVERRIDE makes `src/txt.exe` display as `src/exe.txt`.
    expect(checkPath('src/\u202Etxt.exe').code).toBe('control-char');
  });

  it('refuses a percent-encoded separator on intent', () => {
    // Nothing here percent-decodes, so this cannot escape anything today. It is
    // refused because the path travels into a zip, into a patch and into
    // whatever the user runs next, and the first consumer that decodes turns it
    // into a real traversal.
    expect(checkPath('..%2f..%2f.ssh/authorized_keys').code).toBe('percent-encoded');
    expect(checkPath('src%5Capp.ts').code).toBe('percent-encoded');
  });

  it('refuses Windows device names on every platform, extension and all', () => {
    for (const name of ['con', 'CON', 'con.ts', 'nul', 'prn.txt', 'com1', 'LPT9.log', 'aux']) {
      expect(checkPath(`src/${name}`), name).toMatchObject({ code: 'windows-device' });
    }
  });

  it('refuses characters Windows forbids, even on a Mac', () => {
    for (const name of ['a:b.ts', 'a*b.ts', 'a?b.ts', 'a|b.ts', 'a<b.ts', 'a>b.ts', 'a"b.ts']) {
      expect(checkPath(`src/${name}`), name).toMatchObject({ code: 'windows-illegal' });
    }
  });

  it('refuses trailing whitespace and trailing dots in a segment', () => {
    expect(checkPath('src/app.ts ').code).toBe('segment-whitespace');
    expect(checkPath('src/ app.ts').code).toBe('segment-whitespace');
    expect(checkPath('src/app.').code).toBe('segment-trailing-dot');
  });

  it('refuses an over-long path or segment', () => {
    expect(checkPath(`src/${'a'.repeat(200)}.ts`).code).toBe('segment-too-long');
    expect(checkPath(Array.from({ length: 40 }, () => 'a').join('/')).code).toBe('too-many-segments');
    // 10 segments of 30 characters — under both segment limits, over the total.
    expect(checkPath(`${`${'a'.repeat(30)}/`.repeat(9)}c.ts`).code).toBe('too-long');
  });
});

describe('the substring-".." bug, in both directions', () => {
  /*
   * `path.includes('..')` is the classic implementation and it is wrong twice:
   * it rejects perfectly ordinary filenames, and it catches nothing the exact
   * segment test misses.
   */
  it('allows ..eslintrc.js — a real filename', () => {
    expect(checkPath('..eslintrc.js').ok).toBe(true);
  });
  it('allows foo..bar.ts', () => {
    expect(checkPath('src/foo..bar.ts').ok).toBe(true);
  });
  it('still refuses a genuine .. segment', () => {
    expect(checkPath('src/../../../etc/passwd').code).toBe('dot-segment');
  });
});

describe('policy refusals — overridable by typing, never by clicking', () => {
  const cases: [string, string][] = [
    ['.git/hooks/pre-commit', 'sensitive-directory'],
    ['sub/.git/hooks/pre-commit', 'sensitive-directory'],
    ['.git/config', 'sensitive-directory'],
    ['node_modules/.bin/tsc', 'sensitive-directory'],
    ['.ssh/authorized_keys', 'sensitive-directory'],
    ['.env', 'credential-file'],
    ['.env.local', 'credential-file'],
    ['config/id_rsa', 'credential-file'],
    ['certs/server.pem', 'credential-file'],
    ['certs/server.key', 'credential-file'],
    ['.github/workflows/ci.yml', 'executes-code'],
    ['.vscode/tasks.json', 'executes-code'],
    ['.devcontainer/devcontainer.json', 'executes-code'],
    ['package.json', 'executes-code'],
    ['Makefile', 'executes-code'],
    ['conftest.py', 'executes-code'],
    ['scripts/deploy.sh', 'executable-file'],
    ['tool.exe', 'executable-file'],
  ];
  for (const [path, code] of cases) {
    it(`refuses ${path} as ${code}, overridable`, () => {
      const v = checkPath(path);
      expect(v.ok).toBe(false);
      expect(v.code).toBe(code);
      expect(v.overridable).toBe(true);
    });
  }

  it('refuses .github/workflows — the highest-severity path in the tool', () => {
    /*
     * A written workflow runs on GitHub's runner with the repository's secrets
     * in the environment and unrestricted network egress. It is the one path by
     * which a crafted reply defeats "zero backend" entirely: the exfiltration
     * happens from CI, hours later, with nothing in this tab to see.
     *
     * Measured against git 2.50.1: `git apply` REFUSES `.git/hooks/pre-commit`
     * with rc=128 `invalid path`, and ACCEPTS `.github/workflows/ci.yml` with
     * rc=0. So the patch artefact does not protect this and neither does
     * Chromium — its only `.git/hooks` rule is inside `#if BUILDFLAG(IS_WIN)`
     * and is further neutered because it applies to `UserAction::kSave` while
     * `getFileHandle()` passes `kNone`. This refusal is the only one there is.
     */
    expect(checkPath('.github/workflows/release.yml')).toMatchObject({
      ok: false,
      code: 'executes-code',
    });
  });

  it('refuses unfence’s own artefacts, and NOT overridably', () => {
    for (const name of ['bundle.md', 'changes.patch', 'skipped.md', 'backup-20260815.zip', 'applied-1.patch']) {
      const v = checkPath(name);
      expect(v.code, name).toBe('own-artefact');
      expect(v.overridable).toBe(false);
    }
  });
});

describe('case folding — the bypass that reaches the real file on a Mac', () => {
  it('refuses .GIT, .GitHub and Package.json', () => {
    // git apply already refuses `.GIT/hooks/pre-commit` (rc=128, measured), so a
    // writer that does not casefold is weaker than the patch it hands out.
    expect(checkPath('.GIT/hooks/pre-commit').code).toBe('sensitive-directory');
    expect(checkPath('.GitHub/workflows/ci.yml').code).toBe('executes-code');
    expect(checkPath('Package.json').code).toBe('executes-code');
    expect(checkPath('MAKEFILE').code).toBe('executes-code');
    expect(checkPath('.ENV').code).toBe('credential-file');
  });

  it('folds NFC and case together', () => {
    expect(foldPath('src/App.ts')).toBe('src/app.ts');
    expect(foldPath('src/cafe\u0301.ts')).toBe(foldPath('src/caf\u00e9.ts'));
  });
});

describe('collisions', () => {
  it('groups paths that are one file on APFS and two on ext4', () => {
    const groups = collisionGroups(['src/app.ts', 'src/App.ts', 'src/APP.TS', 'README.md', 'readme.md']);
    expect([...groups.keys()].sort()).toEqual(['readme.md', 'src/app.ts']);
    expect(groups.get('src/app.ts')).toHaveLength(3);
  });

  it('collides NFC against NFD, which look identical on screen', () => {
    const groups = collisionGroups(['src/caf\u00e9.ts', 'src/cafe\u0301.ts']);
    expect(groups.size).toBe(1);
  });

  it('reports nothing when there is no collision', () => {
    expect(collisionGroups(['a.ts', 'b.ts']).size).toBe(0);
  });
});

describe('homoglyphs — surfaced, not refused', () => {
  it('accepts a Cyrillic а and flags the segment', () => {
    /*
     * Refusing this would break every legitimately non-English repository, and
     * the harm is small: a homoglyph path does not overwrite the file it
     * resembles, it creates a NEW one beside it. So it is displayed, in
     * monospace, with the mixed-script segment badged.
     */
    const v = checkPath('src/\u0430pp.ts');
    expect(v.ok).toBe(true);
    // Cyrillic а beside Latin p/p/t/s — one segment, two scripts.
    expect(v.mixedScriptSegments).toEqual(['\u0430pp.ts']);
    const mixed = checkPath('src/p\u0430ge.ts');
    expect(mixed.ok).toBe(true);
    expect(mixed.mixedScriptSegments).toEqual(['p\u0430ge.ts']);
  });

  it('does not flag an ordinary non-English name', () => {
    expect(checkPath('src/caf\u00e9.ts').mixedScriptSegments).toEqual([]);
  });
});

describe('ordinary paths are allowed', () => {
  for (const path of [
    'src/app.ts', 'README.md', 'src/components/Button.tsx', 'a/b/c/d/e/f.ts',
    'src/caf\u00e9.ts', 'with space.txt', '.eslintrc.js', 'src/-leading-dash.ts',
  ]) {
    it(`allows ${path}`, () => expect(checkPath(path), path).toMatchObject({ ok: true }));
  }
});

describe('non-string input', () => {
  it('refuses anything that is not a string', () => {
    for (const value of [null, undefined, 42, {}, [], true]) {
      expect(checkPath(value).ok).toBe(false);
    }
  });
});
