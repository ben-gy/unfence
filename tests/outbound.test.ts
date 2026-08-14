// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { buildBundle, buildSkipped, fenceFor, treeOf } from '../src/engine/bundle';
import { checkSecret, findLeaks, parseEnvValues } from '../src/engine/secrets';
import { estimateBundle, estimateFile, formatTokens, GLOBAL_DIVISOR } from '../src/engine/tokens';
import { parseReply } from '../src/engine/blocks';
import type { SourceFile } from '../src/types';

const file = (path: string, text: string): SourceFile => ({
  path,
  size: text.length,
  text,
  eol: '\n',
  ignored: false,
  refused: null,
});

describe('the secret refusal list', () => {
  const refused = [
    '.env', '.env.local', '.env.production', '.env.development.local',
    '.envrc', 'config/id_rsa', '.npmrc', '.netrc', '.git-credentials',
    'certs/server.key', 'keys/app.p12', 'terraform.tfstate', 'secrets.yaml',
    'client_secret_123.json', 'infra/prod.tfvars', '.aws/credentials',
    '.git/config', 'deep/.ssh/id_ed25519',
  ];
  for (const path of refused) {
    it(`refuses ${path}`, () => expect(checkSecret(path).refused, path).toBe(true));
  }

  const allowed = [
    '.env.example', '.env.local.example', '.env.development.example',
    '.env.production.sample', '.env.test.template', '.env.d.ts', 'src/env.d.ts',
    'infra/prod.example.tfvars', 'src/app.ts', 'README.md',
  ];
  for (const path of allowed) {
    it(`allows ${path}`, () => expect(checkSecret(path).refused, path).toBe(false));
  }

  it('never matches on a substring, which would silently gut the bundle', () => {
    /*
     * A `*key*` rule is the obvious first attempt and it drops six perfectly
     * ordinary files. A bundle quietly missing files is worse than no bundle at
     * all: the model then answers confidently about code it was never shown.
     */
    for (const path of ['keyboard.ts', 'src/apiKey.ts', 'keygen.rs', 'hotkey.css', 'monkey.js', 'turkey.py']) {
      expect(checkSecret(path).refused, path).toBe(false);
    }
  });

  it('decides .pem and .asc on their CONTENT, because most of them are public', () => {
    // `cacert.pem`, CA bundles, `KEYS.asc` and `RELEASE.asc` are public material
    // in the Python and Java ecosystems. Refusing them on the extension drops
    // files that were never secret, and the user never learns why.
    expect(checkSecret('certs/cacert.pem', '-----BEGIN CERTIFICATE-----\nMIIB\n').refused).toBe(false);
    expect(checkSecret('certs/server.pem', '-----BEGIN RSA PRIVATE KEY-----\nMIIB\n').refused).toBe(true);
    expect(checkSecret('KEYS.asc', 'pub rsa4096\n').refused).toBe(false);
    expect(checkSecret('leak.asc', '-----BEGIN PGP PRIVATE KEY BLOCK-----\n').refused).toBe(true);
  });

  it('excludes build output unconditionally — the trap that undoes the .env refusal', () => {
    /*
     * Vite's own documentation: VITE_* variables "should not contain sensitive
     * information such as API keys" because the values "are bundled into your
     * source code at build time". Refusing `.env` while including `dist/` ships
     * the same values as string literals in minified JavaScript, and the
     * refusal the user could see was cosmetic.
     */
    for (const path of ['dist/assets/index-abc.js', 'build/main.js', '.next/static/x.js', 'out/index.html']) {
      expect(checkSecret(path).refused, path).toBe(true);
      expect(checkSecret(path).reason).toContain('build output');
    }
  });
});

describe('the best-effort leak warning', () => {
  it('parses values worth searching for and skips the ones that are noise', () => {
    const env = [
      'API_KEY=sk_live_9a8b7c6d5e4f3g2h',
      'export DB_PASSWORD="hunter2hunter2"',
      'PORT=3000',
      'NODE_ENV=production',
      'DEBUG=true',
      'SHORT=abc',
      'DSN=https://abc123@sentry.example/1  # trailing comment',
    ].join('\n');
    const values = parseEnvValues(env);
    // Searching a bundle for `3000`, `true` or `production` produces thousands
    // of hits and teaches the user to ignore the warning entirely.
    expect(values).toContain('sk_live_9a8b7c6d5e4f3g2h');
    expect(values).toContain('hunter2hunter2');
    expect(values).not.toContain('3000');
    expect(values).not.toContain('true');
    expect(values).not.toContain('production');
    expect(values).not.toContain('abc');
  });

  it('reports WHERE a value appears and never echoes the value back', () => {
    const hits = findLeaks(
      [{ name: 'API_KEY', value: 'sk_live_9a8b7c6d5e4f3g2h' }],
      [
        { path: 'dist/app.js', text: 'const k="sk_live_9a8b7c6d5e4f3g2h";' },
        { path: 'src/app.ts', text: 'const k = import.meta.env.VITE_API_KEY;' },
      ],
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ path: 'dist/app.js', variable: 'API_KEY', length: 24 });
    expect(JSON.stringify(hits)).not.toContain('sk_live');
  });
});

describe('token estimation', () => {
  it('splits .json by kind, which matters more than the gap between languages', () => {
    // Measured on the fitting corpus: a lockfile is 2.60 bytes per token where
    // authored JSON data is 3.18 — a wider spread than most cross-language gaps.
    const lock = estimateFile('package-lock.json', 10_000);
    const data = estimateFile('src/data/cities.json', 10_000);
    const config = estimateFile('tsconfig.json', 10_000);
    expect(lock).toBeGreaterThan(data);
    expect(config).toBeGreaterThan(data);
  });

  it('falls back to the global divisor for an extension it never measured', () => {
    expect(estimateFile('weird.qqq', 3350)).toBeCloseTo(3350 / GLOBAL_DIVISOR, 5);
  });

  it('bytes ÷ 4 undercounts, which is the direction that hurts', () => {
    /*
     * Measured over 2,170 hand-written files across 18 repositories: bytes ÷ 4
     * has a median error of −16.1% at bundle level. It says "97k, you fit in
     * 128k" for a bundle that is really 113k — silently overflowing the window
     * this feature exists to keep the user inside.
     */
    const files = [
      { path: 'src/app.ts', bytes: 40_000 },
      { path: 'main.py', bytes: 20_000 },
      { path: 'README.md', bytes: 10_000 },
    ];
    const total = files.reduce((s, f) => s + f.bytes, 0);
    const ours = estimateBundle(files).tokens;
    expect(ours).toBeGreaterThan(total / 4);
  });

  it('reports a band rather than a false point estimate', () => {
    const e = estimateBundle([{ path: 'src/app.ts', bytes: 100_000 }]);
    expect(e.low).toBeLessThan(e.tokens);
    expect(e.high).toBeGreaterThan(e.tokens);
  });

  it('formats readably', () => {
    expect(formatTokens(842)).toBe('842');
    expect(formatTokens(9_400)).toBe('9.4k');
    expect(formatTokens(128_000)).toBe('128k');
    expect(formatTokens(2_400_000)).toBe('2.4M');
  });
});

describe('the bundle', () => {
  it('escapes the fence so a file containing three backticks survives', () => {
    /*
     * Every README in the world contains a fenced block. Wrapped in three
     * backticks it splits into two blocks and corrupts its own content.
     */
    const readme = '# Title\n\n```js\nconst a = 1;\n```\n';
    expect(fenceFor(readme)).toBe('````');
    expect(fenceFor('plain text')).toBe('```');
    expect(fenceFor('````\nfour\n````')).toBe('`````');
  });

  it('round-trips through its own parser as ONE block per file', () => {
    // If the bundle emitted bare fences it would inherit this tool's own
    // inbound ambiguity. This is the assertion that the format is coherent.
    const files = [
      file('src/app.ts', 'export const a = 1;\n'),
      file('README.md', '# Title\n\n```js\nconst a = 1;\n```\n'),
      file('src/data.json', '{"a":1}\n'),
    ];
    const text = buildBundle(files, { folderName: 'demo', omitted: [] }).join('');
    const blocks = parseReply(text);
    const byPath = new Map(blocks.filter((b) => b.path).map((b) => [b.path!, b]));
    for (const f of files) expect(byPath.has(f.path), f.path).toBe(true);
    expect(byPath.get('README.md')!.content).toContain('```js');
    expect(blocks.every((b) => !b.truncated)).toBe(true);
  });

  it('emits both signals — a bold path line and a filepath comment', () => {
    const text = buildBundle([file('src/app.ts', 'x\n')], { folderName: 'd', omitted: [] }).join('');
    expect(text).toContain('**src/app.ts**');
    expect(text).toContain('// filepath: src/app.ts');
  });

  it('uses a comment syntax that does not break the file', () => {
    const py = buildBundle([file('main.py', 'x = 1\n')], { folderName: 'd', omitted: [] }).join('');
    expect(py).toContain('# filepath: main.py');
    const json = buildBundle([file('a.json', '{}\n')], { folderName: 'd', omitted: [] }).join('');
    // JSON has no comment syntax, so no marker is emitted rather than an invalid one.
    expect(json).not.toContain('filepath: a.json\n{');
    const html = buildBundle([file('i.html', '<p></p>\n')], { folderName: 'd', omitted: [] }).join('');
    expect(html).toContain('<!-- filepath: i.html -->');
  });

  it('tells the model what was left out, so it does not reason about a project it half-saw', () => {
    const text = buildBundle([file('src/app.ts', 'x\n')], {
      folderName: 'demo',
      omitted: [{ path: '.env', reason: 'an environment file' }],
    }).join('');
    expect(text).toContain('Not included');
    expect(text).toContain('.env');
  });

  it('asks for whole files back, in the words the refusal will use', () => {
    const text = buildBundle([file('a.ts', 'x\n')], { folderName: 'd', omitted: [] }).join('');
    expect(text).toContain('rest unchanged');
  });

  it('returns parts rather than one string, so the caller can build a Blob', () => {
    const parts = buildBundle([file('a.ts', 'x\n')], { folderName: 'd', omitted: [] });
    expect(Array.isArray(parts)).toBe(true);
    expect(parts.length).toBeGreaterThan(4);
  });

  it('draws a tree', () => {
    expect(treeOf(['src/a.ts', 'src/b/c.ts', 'README.md'])).toBe(
      ['README.md', 'src/', '  a.ts', '  b/', '    c.ts'].join('\n'),
    );
  });
});

describe('skipped.md is the audit trail', () => {
  it('lists every refusal with its reason', () => {
    const text = buildSkipped(
      [{ label: 'Block 3 — .github/workflows/ci.yml', reason: 'Refused: this file runs code.' }],
      '1 of 4 blocks was not written.',
    );
    expect(text).toContain('.github/workflows/ci.yml');
    expect(text).toContain('runs code');
    expect(text).toContain('Nothing listed here was written');
  });

  it('says so plainly when nothing was skipped', () => {
    expect(buildSkipped([], 'All 4 blocks were written.')).toContain('Nothing was skipped.');
  });
});
