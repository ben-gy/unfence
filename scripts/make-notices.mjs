// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Assembles THIRD-PARTY-NOTICES.md and public/third-party-notices.txt.
 *
 * The component list is derived from what is ACTUALLY IN THE BUILD OUTPUT — the
 * `sources` arrays of dist/(**)/*.js.map — rather than from `npm ls`, which
 * over-reports by an order of magnitude because it includes every build-time
 * tool. Licence bodies are COPIED from each package's own file on disk; nothing
 * here retypes a licence.
 *
 *   npm run build && npm run notices
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = join(root, 'dist');
const modules = join(root, 'node_modules');

const LICENCE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'COPYING', 'COPYING.md'];
const NOTICE_FILES = ['NOTICE', 'NOTICE.md', 'NOTICE.txt'];

function walk(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** Every `node_modules/<pkg>` that appears in a shipped source map. */
function bundledPackages() {
  const names = new Set();
  for (const file of walk(dist)) {
    if (!file.endsWith('.js.map') && !file.endsWith('.mjs.map')) continue;
    let map;
    try {
      map = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    for (const source of map.sources ?? []) {
      const m = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(source);
      if (m) names.add(m[1]);
    }
  }
  return [...names].sort();
}

function readFirst(dir, candidates) {
  for (const name of candidates) {
    const full = join(dir, name);
    if (existsSync(full)) return { name, text: readFileSync(full, 'utf8').trimEnd() };
  }
  return null;
}

const INTRO = `# Third-party notices

unfence is licensed under the GNU Affero General Public License v3.0 or later,
with an attribution requirement added under section 7(b) — see LICENSE and
ADDITIONAL-TERMS.md.

The components below are third-party works that are present in the built output,
and they keep their own licences. The list is derived from the \`sources\` arrays
of the shipped source maps rather than from the dependency tree, so it names what
is actually in the bundle and not what was merely installed to build it.

unfence fetches nothing at runtime: there is no model, no CDN asset and no remote
data file, so there is no runtime-component section here.
`;

const packages = bundledPackages();
const sections = [];
const missing = [];

for (const name of packages) {
  const dir = join(modules, name);
  if (!existsSync(dir)) continue;
  let pkg = {};
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  } catch {
    /* a package with no manifest still gets a stub entry */
  }
  const licence = readFirst(dir, LICENCE_FILES);
  const notice = readFirst(dir, NOTICE_FILES);
  const header = [
    `## ${name}${pkg.version ? ` ${pkg.version}` : ''}`,
    '',
    pkg.license ? `SPDX: ${pkg.license}` : 'SPDX: see the licence text below',
    pkg.homepage || pkg.repository?.url ? `Home: ${pkg.homepage ?? pkg.repository.url}` : null,
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');

  if (!licence) {
    missing.push(name);
    sections.push(`${header}This package ships no licence file. See its repository for terms.\n`);
    continue;
  }
  sections.push(`${header}\`\`\`\n${licence.text}\n\`\`\`\n`);
  if (notice) sections.push(`### NOTICE (${name})\n\n\`\`\`\n${notice.text}\n\`\`\`\n`);
}

const body = `${INTRO}\n---\n\n${sections.join('\n')}`;
writeFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), body);
// Served as well as committed, because Vite strips legal comments from the bundle
// and a notices file nobody can reach is not a notice.
writeFileSync(join(root, 'public', 'third-party-notices.txt'), body.replace(/```/g, ''));

console.log(`bundled packages: ${packages.join(', ') || '(none)'}`);
if (missing.length) console.log(`no licence file found for: ${missing.join(', ')}`);
