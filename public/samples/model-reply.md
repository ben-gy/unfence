Good — three small changes and one new file.

**1. Give items a stable id**

The counter resets whenever the page reloads, so two items can end up sharing an
id after a refresh. Use `crypto.randomUUID()` instead. This is the corrected
version:

**src/todo.js**

```js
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
```

Sorry — I dropped the `done` count helper's guard. Here is `src/todo.js` again,
properly this time:

**src/todo.js**

```js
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
```

**2. Survive a corrupted saved value**

`JSON.parse` throws on anything that is not valid JSON, and one bad write leaves
the app permanently blank.

```js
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
```

**3. A new file for input validation**

```js
src/validate.js
const MAX = 200;

export function sanitise(text) {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX);
}

export function isUseful(text) {
  return sanitise(text).length > 0;
}
```

**4. Wire it into main.js**

Only the submit handler changes — everything else stays as it is.

**src/main.js**

```js
import { createList, addItem, removeItem, toggleItem, remaining } from './todo.js';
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
```

**5. Add CI**

```yaml
.github/workflows/ci.yml
name: CI
on: [push]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: node --check src/*.js
```

To try it locally:

```bash
python3 -m http.server 8000
open http://localhost:8000
```

And a note for the README, which you should paste under "Storage":

````md
Saved data lives under one `localStorage` key:

```js
localStorage.getItem('tallyho:v1')
```

Clearing site data removes it.
````

Finally, here is the updated stylesheet so the new validation message has somewhere to go:

```css
/* src/styles.css */
:root {
  --ink: #1c1917;
  --paper: #faf9f7;
  --rule: #e5e1da;
  --warn: #b45309;
}
