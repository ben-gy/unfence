// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Copies the three fleet-standard legal files in from an already-relicensed
 * sibling, byte for byte.
 *
 * They are COPIED rather than retyped on purpose. LICENSE must be the verbatim
 * AGPL-3.0 body or GitHub's licence detector stops matching it, and the other two
 * are the same across every tool in the fleet — retyping either is a chance to
 * introduce a difference that nobody would ever notice.
 */

import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dest = resolve(here, '..');
const source = resolve(here, '../../2026-08-12-docxray');

const FILES = ['LICENSE', 'ADDITIONAL-TERMS.md', 'CONTRIBUTING.md'];

for (const name of FILES) {
  const from = join(source, name);
  if (!existsSync(from)) {
    console.error(`missing source: ${from}`);
    process.exit(1);
  }
  copyFileSync(from, join(dest, name));
  console.log(`copied ${name}`);
}
