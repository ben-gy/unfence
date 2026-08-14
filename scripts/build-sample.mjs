// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Builds the two sample files.
 *
 * The project is a small, complete, fictional web app. The reply is a realistic
 * assistant answer about it — and it is deliberately IMPERFECT, because a sample
 * where everything works demonstrates none of what this tool is for. It carries,
 * on purpose:
 *
 *   • blocks labelled three different ways (bold line, filepath comment, bare
 *     first line), so path recovery is visible
 *   • a block with no path at all, which lands in the assignment queue — the
 *     ordinary case, and the surface the whole product is built around
 *   • a regenerated duplicate of one file, where the LATER version must win
 *   • a file elided in the middle with "... rest of the file unchanged", which
 *     must be REFUSED rather than written
 *   • a .github/workflows path, which must be refused as code-that-runs
 *   • a block whose fence is never closed, i.e. the reply was cut off
 *
 *   npm run sample
 */

import { zipSync } from 'fflate';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const samples = resolve(here, '../public/samples');
mkdirSync(samples, { recursive: true });

const B = '`'.repeat(3);
const B4 = '`'.repeat(4);

/* ── the project ──────────────────────────────────────────────────────── */

const project = {
  'README.md': `# Tallyho

A very small list-keeper. No build step, no dependencies, no server — open
\`index.html\` and it works.

## Running it

${B}bash
python3 -m http.server 8000
${B}

## Storage

Everything is kept in \`localStorage\` under one key. There is no account and
nothing is sent anywhere.
`,

  'package.json': `{
  "name": "tallyho",
  "version": "0.3.1",
  "private": true,
  "type": "module",
  "scripts": {
    "serve": "python3 -m http.server 8000"
  }
}
`,

  '.gitignore': `# Dependencies
node_modules/

# Build output
dist/

# Logs
*.log

# Local environment
.env
.env.local

# A negation that can never fire, because dist/ is already excluded above.
# unfence points this out — git ignores it silently.
!dist/keep-me.txt
`,

  '.env': `# Nothing here is real. It exists so the sample can demonstrate a refusal.
API_TOKEN=tly_live_2b7f4c9e1a6d8330fake
SESSION_SECRET=chaperone-limestone-vantage-99
PORT=8000
NODE_ENV=development
`,

  '.env.example': `# Copy to .env and fill in. This file IS included in the bundle — a template
# is the opposite of a secret.
API_TOKEN=
SESSION_SECRET=
PORT=8000
`,

  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tallyho</title>
    <link rel="stylesheet" href="src/styles.css" />
  </head>
  <body>
    <main>
      <h1>Tallyho</h1>
      <form id="add">
        <input id="what" placeholder="What needs doing?" autocomplete="off" />
        <button type="submit">Add</button>
      </form>
      <ul id="list"></ul>
      <p id="count"></p>
    </main>
    <script type="module" src="src/main.js"></script>
  </body>
</html>
`,

  'src/main.js': `import { createList, addItem, removeItem, toggleItem, remaining } from './todo.js';
import { load, save } from './storage.js';

const form = document.getElementById('add');
const input = document.getElementById('what');
const list = document.getElementById('list');
const count = document.getElementById('count');

let state = load() ?? createList();

function render() {
  list.replaceChildren();
  for (const item of state.items) {
    const row = document.createElement('li');
    row.className = item.done ? 'done' : '';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = item.done;
    box.addEventListener('change', () => {
      state = toggleItem(state, item.id);
      commit();
    });

    const label = document.createElement('span');
    label.textContent = item.text;

    const remove = document.createElement('button');
    remove.textContent = 'x';
    remove.setAttribute('aria-label', 'Remove ' + item.text);
    remove.addEventListener('click', () => {
      state = removeItem(state, item.id);
      commit();
    });

    row.append(box, label, remove);
    list.appendChild(row);
  }
  count.textContent = remaining(state) + ' left';
}

function commit() {
  save(state);
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  state = addItem(state, text);
  input.value = '';
  commit();
});

render();
`,

  'src/todo.js': `let nextId = 1;

export function createList() {
  return { items: [] };
}

export function addItem(list, text) {
  return { ...list, items: [...list.items, { id: nextId++, text, done: false }] };
}

export function removeItem(list, id) {
  return { ...list, items: list.items.filter((item) => item.id !== id) };
}

export function toggleItem(list, id) {
  return {
    ...list,
    items: list.items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
  };
}

export function remaining(list) {
  return list.items.filter((item) => !item.done).length;
}
`,

  'src/storage.js': `const KEY = 'tallyho:v1';

export function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  return JSON.parse(raw);
}

export function save(list) {
  localStorage.setItem(KEY, JSON.stringify(list));
}
`,

  'src/styles.css': `:root {
  --ink: #1c1917;
  --paper: #faf9f7;
  --rule: #e5e1da;
}

body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font: 16px/1.5 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

main { max-width: 32rem; margin: 4rem auto; padding: 0 1rem; }
h1 { font-size: 1.5rem; letter-spacing: -0.02em; }
form { display: flex; gap: 0.5rem; margin-bottom: 1.5rem; }
input[type='text'], #what { flex: 1; padding: 0.5rem; border: 1px solid var(--rule); border-radius: 6px; }
ul { list-style: none; padding: 0; margin: 0; }
li { display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0; border-bottom: 1px solid var(--rule); }
li.done span { text-decoration: line-through; opacity: 0.55; }
li button { margin-left: auto; border: none; background: none; cursor: pointer; color: #8b8378; }
`,

  'notes.log': 'This file is ignored by *.log and should never reach the bundle.\n',

  'dist/bundle.js': `// Build output. Excluded unconditionally, even if you turn ignore rules off:
// a bundler replaces API_TOKEN with its literal value at build time, so this
// file would carry the secret that .env's refusal just caught.
const API_TOKEN = "tly_live_2b7f4c9e1a6d8330fake";
console.log(API_TOKEN);
`,

  'dist/keep-me.txt': 'Re-included by a "!" line that can never fire — see .gitignore.\n',

  'node_modules/left-pad/index.js': 'module.exports = () => {};\n',
};

const encoder = new TextEncoder();
const entries = Object.fromEntries(
  Object.entries(project).map(([path, text]) => [`tallyho/${path}`, encoder.encode(text)]),
);
writeFileSync(join(samples, 'small-app.zip'), zipSync(entries, { level: 6 }));

/* ── the reply ────────────────────────────────────────────────────────── */

// A file elided in the middle. `render()` loses roughly thirty lines to one
// comment, which is precisely the shape the hunk gate exists to catch.
const elidedMain = `import { createList, addItem, removeItem, toggleItem, remaining } from './todo.js';
import { load, save } from './storage.js';

const form = document.getElementById('add');
const input = document.getElementById('what');
const list = document.getElementById('list');
const count = document.getElementById('count');

let state = load() ?? createList();

function render() {
  // ... rest of the file unchanged
}

function commit() {
  save(state);
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  state = addItem(state, sanitise(text));
  input.value = '';
  commit();
});

render();
`;

const reply = `Good — three small changes and one new file.

**1. Give items a stable id**

The counter resets whenever the page reloads, so two items can end up sharing an
id after a refresh. Use \`crypto.randomUUID()\` instead. This is the corrected
version:

**src/todo.js**

${B}js
export function createList() {
  return { items: [] };
}

export function addItem(list, text) {
  return { ...list, items: [...list.items, { id: crypto.randomUUID(), text, done: false }] };
}

export function removeItem(list, id) {
  return { ...list, items: list.items.filter((item) => item.id !== id) };
}

export function toggleItem(list, id) {
  return {
    ...list,
    items: list.items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
  };
}

export function remaining(list) {
  return list.items.filter((item) => !item.done).length;
}
${B}

Sorry — I dropped the \`done\` count helper's guard. Here is \`src/todo.js\` again,
properly this time:

**src/todo.js**

${B}js
export function createList() {
  return { items: [] };
}

export function addItem(list, text) {
  return { ...list, items: [...list.items, { id: crypto.randomUUID(), text, done: false }] };
}

export function removeItem(list, id) {
  return { ...list, items: list.items.filter((item) => item.id !== id) };
}

export function toggleItem(list, id) {
  return {
    ...list,
    items: list.items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
  };
}

export function remaining(list) {
  if (!list || !Array.isArray(list.items)) return 0;
  return list.items.filter((item) => !item.done).length;
}
${B}

**2. Survive a corrupted saved value**

\`JSON.parse\` throws on anything that is not valid JSON, and one bad write leaves
the app permanently blank.

${B}js
// filepath: src/storage.js
const KEY = 'tallyho:v1';

export function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.items) ? parsed : null;
  } catch {
    return null;
  }
}

export function save(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Quota exceeded, or storage disabled in a private window. Losing the save
    // is better than losing the session.
  }
}
${B}

**3. A new file for input validation**

${B}js
src/validate.js
const MAX = 200;

export function sanitise(text) {
  return text.replace(/\\s+/g, ' ').trim().slice(0, MAX);
}

export function isUseful(text) {
  return sanitise(text).length > 0;
}
${B}

**4. Wire it into main.js**

Only the submit handler changes — everything else stays as it is.

**src/main.js**

${B}js
${elidedMain}${B}

**5. Add CI**

${B}yaml
.github/workflows/ci.yml
name: CI
on: [push]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: node --check src/*.js
${B}

To try it locally:

${B}bash
python3 -m http.server 8000
open http://localhost:8000
${B}

And a note for the README, which you should paste under "Storage":

${B4}md
Saved data lives under one \`localStorage\` key:

${B}js
localStorage.getItem('tallyho:v1')
${B}

Clearing site data removes it.
${B4}

Finally, here is the updated stylesheet so the new validation message has somewhere to go:

${B}css
/* src/styles.css */
:root {
  --ink: #1c1917;
  --paper: #faf9f7;
  --rule: #e5e1da;
  --warn: #b45309;
}
`;

writeFileSync(join(samples, 'model-reply.md'), reply);

console.log('wrote small-app.zip and model-reply.md');
