// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * Gates over the SHIPPED bytes, plus the honesty gate over user-facing text.
 *
 * Every claim unfence makes about privacy is a claim about what is in `dist/`,
 * not about what is in `src/`. A reviewer can read the source and be satisfied
 * while a transitive dependency drags IndexedDB into the bundle — so these
 * assertions read the built output and nothing else.
 *
 * The CI workflow builds BEFORE it tests. A developer running `vitest` alone has
 * no `dist/`, and blocking them behind a two-minute build they cannot skip just
 * teaches them to ignore a red suite — so the dist gates skip with the reason in
 * the block name. The source gates need no build and always run.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const HAS_DIST = existsSync(join(DIST, 'index.html'));
const SITE_HOST = 'unfence.benrichardson.dev';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** Claims unfence must never make, in any wording. */
const BANNED_CLAIMS = [
  /\bsafe to (?:paste|share|send)\b/i,
  /\byour (?:code|folder|files) (?:is|are) (?:now )?safe\b/i,
  /\bwe guarantee\b/i,
  /\bguaranteed to\b/i,
  /\bcannot be lost\b/i,
  /\bno risk\b/i,
  /\bnothing can go wrong\b/i,
  /\bcompletely secure\b/i,
  /\ball clear\b/i,
];

/** Sentences whose whole job is to DENY one of the claims above. */
const DENIALS = [
  'Do not paste a bundle you would not email',
  'it cannot be a guarantee',
  'does not make it impossible',
  'cannot tell good code from bad',
];

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function userFacingText(): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  for (const file of walk(SRC)) {
    if (!file.endsWith('.ts')) continue;
    const where = relative(ROOT, file);
    for (const line of stripComments(readFileSync(file, 'utf8')).split('\n')) {
      const text = line.trim();
      if (text.length >= 12) out.push({ where, text });
    }
  }
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  for (const sentence of html.split(/(?<=[.!?])\s+/)) {
    const text = sentence.replace(/\s+/g, ' ').trim();
    if (text.length >= 12) out.push({ where: 'index.html', text });
  }
  return out;
}

/** Enough PNG decoding to read the alpha channel of our own icon. */
function decodePng(png: Buffer): { width: number; height: number; colourType: number; pixels: Buffer } {
  let offset = 8;
  let width = 0;
  let height = 0;
  let colourType = 0;
  let bitDepth = 8;
  const idat: Buffer[] = [];

  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colourType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') break;
    offset += 12 + length;
  }

  if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colourType as 0 | 2 | 3 | 4 | 6];
  if (!channels) throw new Error(`unsupported colour type ${colourType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    const prior = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels] : 0;
      const b = prior[x];
      const c = x >= channels ? prior[x - channels] : 0;
      let value = line[x];
      switch (filter) {
        case 0: break;
        case 1: value += a; break;
        case 2: value += b; break;
        case 3: value += (a + b) >> 1; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default: throw new Error(`unknown PNG filter ${filter}`);
      }
      out[x] = value & 0xff;
    }
  }
  return { width, height, colourType, pixels };
}

/* ── source hygiene ───────────────────────────────────────────────────── */

describe('source hygiene', () => {
  it('has no literal control byte anywhere under src/', () => {
    /*
     * This gate has already earned its place on this build. A helper script's
     * binary sniff was written by pasting the byte itself instead of an escape
     * sequence — invisible in review, in a diff and in a terminal — and it
     * silently changed what the check matched, in that case skipping every file
     * containing a space. Bytes 0-8, 11, 12 and 14-31 are forbidden; tab,
     * newline and carriage return are how source files are laid out.
     */
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const bytes = readFileSync(file);
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b < 9 || b === 11 || b === 12 || (b >= 14 && b <= 31)) {
          offenders.push(`${relative(ROOT, file)}: control byte 0x${b.toString(16).padStart(2, '0')} at offset ${i}`);
          break;
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('is actually reading files, so an empty walk cannot pass vacuously', () => {
    const files = walk(SRC);
    expect(files.length).toBeGreaterThan(10);
    expect(files.some((f) => f.endsWith('pathsafe.ts'))).toBe(true);
  });

  it('never promises that anything is safe or guaranteed', () => {
    const offenders: string[] = [];
    for (const { where, text } of userFacingText()) {
      if (DENIALS.some((denial) => text.includes(denial))) continue;
      for (const pattern of BANNED_CLAIMS) {
        if (pattern.test(text)) offenders.push(`${where}: ${text.slice(0, 140)}`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('is actually finding user-facing text, so the honesty gate cannot pass vacuously', () => {
    const all = userFacingText();
    expect(all.length).toBeGreaterThan(100);
    expect(all.some((s) => s.text.includes('never uploaded by this tool'))).toBe(true);
  });

  it('the honesty gate still catches a real claim', () => {
    // Without this the gate above could be quietly defanged by a bad regex and
    // would go on passing forever.
    const banned = /\bwe guarantee\b/i;
    expect(banned.test('Relax — we guarantee nothing will be lost.')).toBe(true);
    expect(banned.test('This check is best effort and it cannot be a guarantee.')).toBe(false);
  });

  it('says out loud that pasting the bundle into a chat window is an upload', () => {
    // The single most important sentence in the product. It is easy to drop in
    // a copy edit, and dropping it turns an honest tool into a misleading one.
    // Whitespace-normalised: the sentence is wrapped across lines in the source
    // and a literal match would break on the next reformat rather than on a
    // real regression.
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8').replace(/\s+/g, ' ');
    expect(html).toContain('is an upload');
    expect(html).toContain('Do not paste a bundle you would not email');
  });

  it('never writes with keepExistingData, which splices the old tail onto new content', () => {
    // Measured: a 27-byte file replaced by 5 bytes under that flag stays 27
    // bytes and reads `XXXXXNAL-CONTENT-1234567890`. The modal case here is a
    // reply that SHORTENS a file, so it would corrupt constantly — and
    // plausibly enough that per-hunk review would not catch it.
    // COMMENTS ARE STRIPPED FIRST. The first version of this gate fired on the
    // comment in fs/write.ts that exists to explain why the flag must never be
    // used — the gate catching the exact opposite of what it is for. A sibling
    // tool shipped that same mistake, so it is worth stating plainly: a gate
    // over source must scan code, not prose about code.
    for (const file of walk(SRC)) {
      expect(stripComments(readFileSync(file, 'utf8')), relative(ROOT, file)).not.toContain('keepExistingData');
    }
  });

  it('ships the [hidden] guard, because a display-styled overlay outranks it', () => {
    // An author `display` beats the user-agent `[hidden]{display:none}`
    // regardless of specificity, so a hidden overlay stays visible and swallows
    // every tap on a phone — while a desktop .click() sails through it and
    // reports success. This factory has shipped that twice.
    const css = readFileSync(join(SRC, 'styles/main.css'), 'utf8');
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  });

  it('renders reply content with textContent, never innerHTML', () => {
    // A reply is untrusted text this tool has to parse in order to work.
    // Rendering it as markup would turn an <img src> in a prose paragraph into
    // an exfiltration beacon that fires on paste.
    for (const file of walk(SRC)) {
      if (!file.endsWith('.ts')) continue;
      const text = stripComments(readFileSync(file, 'utf8'));
      expect(text, relative(ROOT, file)).not.toMatch(/\.innerHTML\s*=/);
      expect(text, relative(ROOT, file)).not.toMatch(/\.outerHTML\s*=/);
      expect(text, relative(ROOT, file)).not.toMatch(/insertAdjacentHTML/);
    }
  });

  it('gives every source file its SPDX header', () => {
    for (const file of walk(SRC)) {
      if (!/\.(ts|css)$/.test(file)) continue;
      expect(readFileSync(file, 'utf8').slice(0, 200), relative(ROOT, file)).toContain(
        'SPDX-License-Identifier: AGPL-3.0-or-later',
      );
    }
  });
});

/* ── dist gates ───────────────────────────────────────────────────────── */

describe.skipIf(!HAS_DIST)('dist/ gates — skipped unless `npm run build` has produced dist/index.html', () => {
  const distJs = HAS_DIST ? walk(DIST).filter((f) => f.endsWith('.js')) : [];
  const read = (rel: string) => readFileSync(join(DIST, rel), 'utf8');
  const isVendoredWorkbox = (f: string) => /^workbox-[0-9a-f]+\.js$/.test(relative(DIST, f));

  it('found the JavaScript it is supposed to be scanning', () => {
    // Every negative assertion below is vacuous if the glob missed the bundle.
    // dist/**, not dist/assets/**, because generateSW emits sw.js and
    // workbox-<hash>.js at the dist ROOT — the two most likely to pull in a
    // storage API by accident.
    expect(distJs.length).toBeGreaterThanOrEqual(4);
    expect(distJs.some((f) => relative(DIST, f) === 'sw.js')).toBe(true);
    expect(distJs.some(isVendoredWorkbox)).toBe(true);
    expect(distJs.some((f) => relative(DIST, f).startsWith('assets/index-'))).toBe(true);
    expect(distJs.some((f) => relative(DIST, f).startsWith('assets/worker-'))).toBe(true);
  });

  it('writes nothing to disk of its own: no IndexedDB, OPFS, sessionStorage or cookies', () => {
    // workbox-expiration is the specific way this breaks by accident: one
    // runtimeCaching entry drags IndexedDB into sw.js and nobody reading the
    // vite config would notice.
    // `getDirectory` is matched as a CALL, not as a substring: the OPFS entry
    // point is `navigator.storage.getDirectory()`, and a plain `includes` also
    // matches `getDirectoryHandle(` — the ordinary File System Access call this
    // whole tool is built on. Banning that would be banning the product.
    const banned: [string, RegExp][] = [
      ['indexedDB', /\bindexedDB\b/],
      ['navigator.storage.getDirectory()', /getDirectory\s*\(/],
      ['sessionStorage', /\bsessionStorage\b/],
      ['document.cookie', /document\.cookie/],
      ['storage.persist', /storage\.persist/],
    ];
    const offenders: string[] = [];
    for (const file of distJs) {
      const text = readFileSync(file, 'utf8');
      for (const [name, pattern] of banned) {
        if (pattern.test(text)) offenders.push(`${relative(DIST, file)} contains ${name}`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('makes no network request of its own beyond its own assets', () => {
    /*
     * The strongest claim unfence makes is that it sends nothing while it packs
     * a folder and diffs a reply.
     *
     * Absolute URLs are allowlisted by ORIGIN rather than forbidden outright: a
     * link in the footer is not a request. What is forbidden is anything that
     * could ISSUE one.
     */
    const appJs = distJs.filter((f) => relative(DIST, f).startsWith('assets/'));
    const text = appJs.map((f) => readFileSync(f, 'utf8')).join('\n');

    const allowed = ['https://benrichardson.dev', 'https://lab.benrichardson.dev', 'https://github.com'];
    const found = new Set<string>();
    for (const match of text.matchAll(/https?:\/\/[a-z0-9.-]+/gi)) {
      if (/www\.w3\.org|schemas\./.test(match[0])) continue; // namespace identifiers, never dereferenced
      found.add(match[0]);
    }
    expect([...found].filter((url) => !allowed.includes(url))).toEqual([]);

    expect(text).not.toContain('XMLHttpRequest');
    expect(text).not.toContain('WebSocket');
    expect(text).not.toContain('sendBeacon');
    expect(text).not.toContain('EventSource');
    // The only fetches there are point at this origin's own samples.
    expect(text).toContain('samples/small-app.zip');
    expect(text).toContain('samples/model-reply.md');
  });

  it('drops every console.* from first-party code', () => {
    const offenders: string[] = [];
    for (const file of distJs) {
      if (isVendoredWorkbox(file)) continue;
      const hits = readFileSync(file, 'utf8').match(/console\.[a-zA-Z]+/g);
      if (hits) offenders.push(`${relative(DIST, file)}: ${hits.join(', ')}`);
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('names both third-party origins in BOTH CSP directives, and keeps manifest-src', () => {
    /*
     * Naming the beacon in script-src but not connect-src is the classic version
     * of this bug: the script loads, the fetch is blocked, and analytics report
     * zero visitors with no error anybody sees.
     *
     * manifest-src is the other half. CSP3 maps the `manifest` destination to
     * manifest-src falling back to default-src, so omitting it under
     * `default-src 'self'` is fine but under a tighter default it blocks the
     * manifest and the tool silently stops being installable.
     */
    const html = read('index.html');
    const meta = /http-equiv="Content-Security-Policy"[\s\S]*?content="([^"]*)"/i.exec(html);
    expect(meta, 'no CSP meta tag in dist/index.html').toBeTruthy();
    const policy = (meta as RegExpExecArray)[1];
    const directive = (name: string) =>
      policy.split(';').map((d) => d.trim()).find((d) => d === name || d.startsWith(`${name} `)) ?? '';

    expect(directive('script-src')).toContain('https://static.cloudflareinsights.com');
    expect(directive('script-src')).toContain('https://feedback.benrichardson.dev');
    expect(directive('connect-src')).toContain('https://cloudflareinsights.com');
    expect(directive('connect-src')).toContain('https://feedback.benrichardson.dev');
    expect(directive('manifest-src')).toBe("manifest-src 'self'");
    expect(directive('worker-src')).toContain("'self'");

    // And the policy is still restrictive, or the assertions above are satisfied
    // trivially by `default-src *`.
    expect(directive('default-src')).toBe("default-src 'self'");
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(directive('script-src')).not.toContain("'unsafe-inline'");
    // frame-ancestors is inert in a meta policy and GitHub Pages cannot set
    // headers, so shipping it would be a claim with nothing behind it.
    expect(policy).not.toContain('frame-ancestors');
  });

  it('ships the beacon and the feedback widget script tags', () => {
    const html = read('index.html');
    expect(html).toContain('https://static.cloudflareinsights.com/beacon.min.js');
    expect(html).toContain('data-cf-beacon');
    expect(html).toContain('https://feedback.benrichardson.dev/w.js');
  });

  it('does not import the feedback widget as a module, which would double-mount it', () => {
    expect(existsSync(join(SRC, 'feedback.ts'))).toBe(false);
    const text = walk(SRC).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(text).not.toContain('mountFeedback');
  });

  it('ships an installable manifest with the icons iOS and Android each need', () => {
    const manifest = JSON.parse(read('manifest.webmanifest')) as {
      short_name: string; start_url: string; scope: string; display: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };
    expect(manifest.short_name).toBe('unfence');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    // Android crops a non-maskable icon into a circle; iOS ignores the manifest
    // entirely and uses the 180x180 apple-touch-icon.
    expect(manifest.icons.find((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBeTruthy();
    expect(manifest.icons.find((i) => i.sizes === '180x180')).toBeTruthy();
  });

  it('ships an apple-touch-icon with no transparent pixel, decoded not inferred', () => {
    /*
     * iOS ignores the manifest and renders this icon's transparency as BLACK, so
     * one transparent corner produces a black-cornered Home Screen tile.
     *
     * The obvious check — reject PNG colour type 6 — is wrong in the expensive
     * direction: it fails a perfectly opaque RGBA icon, which is exactly what the
     * shared generator produces. So the pixels are decoded and the alpha channel
     * examined.
     */
    const png = readFileSync(join(DIST, 'apple-touch-icon.png'));
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const image = decodePng(png);
    expect(image.width).toBe(180);
    expect(image.height).toBe(180);
    if (image.colourType === 0 || image.colourType === 2) return;
    const channels = image.colourType === 6 ? 4 : 2;
    let transparent = 0;
    for (let i = channels - 1; i < image.pixels.length; i += channels) {
      if (image.pixels[i] !== 255) transparent += 1;
    }
    expect(transparent, `${transparent} pixels are not fully opaque`).toBe(0);
  });

  it('ships both samples and precaches them, so the demo survives offline', () => {
    for (const name of ['small-app.zip', 'model-reply.md']) {
      const sample = join(DIST, 'samples', name);
      expect(existsSync(sample), `dist/samples/${name} missing`).toBe(true);
      expect(statSync(sample).size).toBeGreaterThan(1024);
      expect(read('sw.js')).toContain(`samples/${name}`);
    }
  });

  it('ships robots.txt, sitemap.xml, CNAME and the IndexNow key, all naming the same host', () => {
    const cname = read('CNAME').trim();
    expect(cname).toBe(SITE_HOST);
    expect(cname).not.toContain('/');

    const robots = read('robots.txt');
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain(`Sitemap: https://${cname}/sitemap.xml`);
    expect(robots).not.toMatch(/^\s*Disallow:\s*\/\s*$/m);
    expect(read('sitemap.xml')).toContain(`<loc>https://${cname}/</loc>`);

    // IndexNow authenticates by serving a file NAMED after the key whose
    // CONTENTS are the same key; a mismatch fails submission silently.
    const keyFiles = readdirSync(DIST).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
    expect(keyFiles.length, 'no IndexNow key file at the dist root').toBe(1);
    expect(read(keyFiles[0]).trim()).toBe(keyFiles[0].replace(/\.txt$/, ''));
  });

  it('ships the third-party notices where somebody can actually read them', () => {
    // Vite strips legal comments from the bundle, so a notices file nobody can
    // reach is not a notice.
    expect(existsSync(join(DIST, 'third-party-notices.txt'))).toBe(true);
    const notices = read('third-party-notices.txt');
    for (const pkg of ['markdown-it', 'diff', 'client-zip', 'fflate']) {
      expect(notices, pkg).toContain(pkg);
    }
  });
});
