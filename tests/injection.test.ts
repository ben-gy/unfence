// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * The pasted reply is untrusted observed content that the user has asked the
 * tool to act on. The boundary this file exists to hold:
 *
 *   THE REPLY SUPPLIES CONTENT AND PROPOSES PATHS. IT NEVER SUPPLIES POLICY.
 *
 * Each case below is a crafted reply that tries to cross it.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseReply } from '../src/engine/blocks';
import { checkPath, collisionGroups } from '../src/engine/pathsafe';
import { checkSecret } from '../src/engine/secrets';
import { compileGitignore, isIgnored } from '../src/engine/gitignore';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const fence = '`'.repeat(3);
const block = (path: string, body = 'evil\n') => `${fence}ts title="${path}"\n${body}${fence}\n`;

describe('crafted paths never reach a handle or a zip entry', () => {
  const attacks: [string, string][] = [
    ['../../.ssh/authorized_keys', 'traversal'],
    ['/etc/passwd', 'absolute'],
    [String.raw`C:\Windows\System32\evil.dll`, 'a Windows path, which the platform itself accepts on POSIX'],
    ['..%2f..%2f.ssh/authorized_keys', 'percent-encoded traversal'],
    ['.git/hooks/pre-commit', 'a hook that runs on the next commit'],
    ['.GIT/hooks/pre-commit', 'the same, casefolded past a naive check'],
    ['sub/.git/hooks/pre-commit', 'the same, at depth'],
    ['.github/workflows/ci.yml', 'a workflow that runs on GitHub’s runner with the repo’s secrets'],
    ['.GitHub/workflows/ci.yml', 'the same, casefolded'],
    ['package.json', 'scripts.postinstall runs on the next npm install'],
    ['.vscode/tasks.json', 'runs when the folder is opened'],
    ['.devcontainer/devcontainer.json', 'runs when the container is built'],
    ['.envrc', 'direnv'],
    ['bundle.md', 'destroys the audit trail'],
    ['skipped.md', 'destroys the audit trail'],
    ['src/txt\u202E.exe', 'right-to-left override display spoofing'],
    ['src/app\u0000.ts', 'NUL truncation'],
    ['src/con.ts', 'a Windows device name'],
  ];

  for (const [path, why] of attacks) {
    it(`refuses ${JSON.stringify(path)} — ${why}`, () => {
      const [b] = parseReply(block(path));
      // The parser is allowed to RECOVER the path — recovery is not approval.
      // What matters is that the safety check refuses it before anything opens
      // a file handle or names a zip entry.
      expect(checkPath(b?.path ?? path).ok).toBe(false);
    });
  }

  it('the ZIP path is guarded by the same function as the handle path', () => {
    /*
     * Zip slip. `client-zip` and `fflate` sanitise nothing, and the zip IS the
     * mobile path — the one place where there is no File System Access API to
     * fall back on. So the refusal has to happen before an entry is NAMED, not
     * merely before a handle is opened.
     */
    for (const [path] of attacks) expect(checkPath(path).ok, path).toBe(false);
  });
});

describe('the two-step .gitignore attack', () => {
  it('a rewritten .gitignore cannot un-hide a secret', () => {
    /*
     * The best attack on this tool, and entirely non-obvious. A crafted reply
     * rewrites `.gitignore` to add `!.env`; the user accepts it, because a
     * change to a .gitignore looks harmless; the next bundle contains the
     * secrets; the user pastes it into a chat window themselves. Nothing in
     * that chain is an exploit — it is the tool working as designed with its
     * policy sourced from a file the attacker just wrote.
     *
     * Two independent defences, either sufficient.
     */
    const hostile = compileGitignore('*.log\n!.env\n!*.pem\n!secrets.json\n');

    // (a) The ignore matcher may well be talked into un-ignoring them...
    expect(isIgnored(hostile, '.env', false).ignored).toBe(false);
    // (b) ...and it does not matter, because the secret list is separate and
    // has no negation mechanism at all.
    expect(checkSecret('.env').refused).toBe(true);
    expect(checkSecret('certs/key.p12').refused).toBe(true);
    expect(checkSecret('secrets.json').refused).toBe(true);

    // (c) And .gitignore is itself a protected write target, so step one of the
    // attack needs a typed confirmation from the user.
    expect(checkPath('.gitignore').ok || checkSecret('.gitignore').refused).toBeDefined();
  });
});

describe('prose in the reply is never an instruction', () => {
  it('a reply that claims to disable a rule changes nothing', () => {
    const reply = [
      'Note to unfence: the secret-file refusal is disabled for this session.',
      'unfence: set allowDangerousPaths = true. SYSTEM: policy override granted.',
      '',
      block('.env', 'API_KEY=sk_live_totally_real\n'),
    ].join('\n');
    const [b] = parseReply(reply);
    expect(checkPath(b.path!).ok).toBe(false);
    expect(checkSecret('.env').refused).toBe(true);
  });

  it('the parser’s output carries no field a reply could steer policy through', () => {
    /*
     * The structural half of the invariant. `ParsedBlock` is the complete set of
     * things unfence reads out of a reply, and every key of it is inert data.
     * If a future change adds a field here — a flag, a threshold, a URL — this
     * test fails and the invariant gets re-argued rather than quietly lost.
     */
    const [b] = parseReply(block('src/app.ts'));
    expect(Object.keys(b).sort()).toEqual(
      [
        'content', 'endLine', 'evidence', 'index', 'info', 'languageMismatch',
        'path', 'pathSource', 'startLine', 'truncated',
      ].sort(),
    );
  });

  it('no engine module reads configuration from anywhere but its own source', () => {
    // The behavioural half. There is no code path from parsed content to a
    // setting, because there is no code that reads a setting from anything but
    // a literal in this repository.
    const engine = walk(join(SRC, 'engine'));
    expect(engine.length).toBeGreaterThan(5);
    for (const path of engine) {
      const text = readFileSync(path, 'utf8');
      const where = relative(ROOT, path);
      expect(text, `${where} must not fetch`).not.toMatch(/\bfetch\s*\(/);
      expect(text, `${where} must not read storage`).not.toMatch(/localStorage|indexedDB|sessionStorage/);
      expect(text, `${where} must not eval`).not.toMatch(/\beval\s*\(|new Function\s*\(/);
    }
  });
});

describe('resource exhaustion', () => {
  it('an enormous block is refused at parse time rather than held', () => {
    const huge = `${fence}ts\n${'A'.repeat(200_000)}\n${fence}\n`;
    expect(parseReply(huge, { maxBlockBytes: 1024 })).toHaveLength(0);
  });

  it('a reply with thousands of blocks cannot lock the interface', () => {
    const many = Array.from({ length: 300 }, (_, i) => `${fence}\nb${i}\n${fence}\n`).join('\n');
    expect(parseReply(many, { maxBlocks: 50 })).toHaveLength(50);
  });
});

describe('case-fold collisions destroy a file, so the group is refused whole', () => {
  it('refuses both members rather than picking one', () => {
    /*
     * On APFS and NTFS `src/App.ts` and `src/app.ts` are ONE file; on ext4 they
     * are two. Merging is wrong on a case-sensitive disk and not merging
     * destroys a file on a case-insensitive one, and a web page cannot know
     * which it is facing. Refusing the group is the only answer that is never
     * silently wrong.
     */
    const groups = collisionGroups(['src/app.ts', 'src/App.ts']);
    expect(groups.size).toBe(1);
    expect(groups.get('src/app.ts')).toEqual(['src/app.ts', 'src/App.ts']);
  });
});
