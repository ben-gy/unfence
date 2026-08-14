# unfence

**Paste the model's reply back into your project — it finds the file paths, diffs against your folder,
and refuses to overwrite a real file with `// ... rest unchanged`.**

Live: https://unfence.benrichardson.dev

---

## what it is

You asked a chat assistant to change six files and it answered with six code blocks. Now you are going
to create them by hand — copy, New File, type the path from memory, paste, repeat — with no diff, no
undo, and no way to notice that block four is only half the file because the model wrote
`// ... rest of the implementation unchanged` in the middle of it.

The outbound half of that problem is solved several times over: repomix, gitingest, uithub,
code2prompt and a couple of hosted pages will all pack a folder into one paste-ready blob. **The
return leg is not solved anywhere on the open web.** Every tool that does it is a CLI, an npm package,
a VS Code extension or a browser extension — the four things a locked-down work laptop forbids, which
is exactly the machine where copying six files by hand is most likely.

unfence does the round trip in a browser tab. It walks your folder, applies your real `.gitignore`
rules, refuses files that hold secrets, and hands you one bundle. Then it takes the reply back, works
out which file each code block is, diffs it against what is actually on your disk hunk by hunk, and —
on Chromium — writes the parts you accept, after a backup zip has been written and verified.

## how it works

```
  folder ──► ignore rules ──► secret refusal ──► bundle.md ──► [ you paste it into a chat ]
                                                                          │
                                                                          ▼
  your folder ◄── verified backup ◄── review ◄── diff ◄── path recovery ◄── the reply
        │                                                       │
        └──────────► changes.patch + updated.zip ◄──────────────┘
                     (every browser, including iOS)
```

### the inbound half, which is the product

Measured over 10,988 fenced code blocks in real multi-block programming answers, **3.82% carry a
recoverable file path and 96.18% do not.** unfence is therefore not a path *recovery* tool with an
assignment fallback — it is a path *assignment* tool with recovery as an accelerator, and the
assignment queue, with typeahead over the folder tree it has already enumerated, is the main surface.

Where recovery is possible it runs a six-rung ladder, first match wins, every rule strict and
whole-line:

| | convention | example |
|---|---|---|
| P1 | info-string attribute | ` ```ts title="src/app.ts" ` |
| P2 | the info string *is* the path | ` ```src/app.ts ` |
| P3 | a `filepath:` comment | `// filepath: src/app.ts` — GitHub Copilot Chat's own mandated convention |
| P4 | a bare path comment | `// src/app.ts` |
| P5 | the line before the fence | `**src/app.ts**`, `` `src/app.ts` ``, `### src/app.ts`, a bare path line (Aider's convention), `=== src/app.ts ===` |
| P6 | none — the assignment queue | |

A candidate must also pass a shape gate: it has to contain a `/`, end in a known code extension, or
name a file that is genuinely in your folder. That gate is the whole difference between recovering a
path and writing `cv2.erode`, `json.load`, `PIL.Image` and `Newtonsoft.Json` into somebody's project
as files.

## browser APIs used

- **File System Access** (`showDirectoryPicker`, `getAsFileSystemHandle`, `createWritable`) — reading
  the folder and writing it back. The picker is opened in its **default read mode**: Chromium only
  consults the write guard for a readwrite picker, so under an IT policy that blocks File System
  writes the whole read-only product still works.
- **`showSaveFilePicker` + `WritableStream`** — the backup zip streams straight to a location you
  choose, in constant memory, and never touches the download limiter.
- **`<input webkitdirectory>` / `webkitGetAsEntry` + `readEntries`** — the folder-reading path on
  Firefox, Safari and iOS 18.4+.
- **Web Workers** — every diff and every parse. The cost of a diff is its edit distance, so one
  badly-behaved block would otherwise freeze the interface mid-review.
- **Streams + `client-zip`** — `makeZip()` returns a `ReadableStream` and `predictLength()` is
  byte-exact, which is what makes the backup *verifiable* rather than merely written.
- **Clipboard** — `ClipboardItem` with a Blob, so a large bundle never has to exist as one string.
- **Service Worker** — installable and fully offline. On desktop Chromium an installed PWA also earns
  *extended* File System Access permission.

## what this build measured for itself

Every number here was produced during the build rather than recalled.

- **A naive `/^```/m` fence scanner is wrong on nine of twelve real CommonMark cases.** It sees zero
  fences in a fence inside a list item — the dominant shape of a multi-file answer — and zero in any
  `~~~` block, silently dropping the whole file. `markdown-it` is a dependency for that reason.
- **Truncation must be computed inside markdown-it's own coordinate system**:
  `closed = (map[1] − map[0]) >= contentLines + 2`, verified 23/23 across list items, ordered lists,
  blockquotes, tilde fences, 4- and 5-backtick fences and a bare unclosed fence at end of reply. The
  natural-looking alternative — regex the line at `map[1] − 1` — scores 19/23 and fails in both
  directions.
- **`createTwoFilesPatch` cannot express a deletion.** It emits `+++ b/del.txt` where `+++ /dev/null`
  belongs; `git apply` then returns **rc=0** and leaves a **zero-byte file**. `formatPatch` with an
  explicit `isDelete` is the only correct route, and the test asserts on file size rather than exit
  code because the exit code is exactly what does not catch it.
- **The space-in-path tab is a post-process, not an input.** Passing `a/with space.txt\t` as the
  filename makes the diff library C-quote the whole path (a tab is a byte below 0x20) and git reports
  `No such file or directory`. Appended after formatting — and never to an already-quoted path — it
  applies under both `git apply` and BSD `patch -p1`; without it BSD patch answers "No file to patch".
- **git's strictness boundary**: wrong hunk *counts* → rc=128; wrong hunk *starts* → tolerated;
  missing final newline → rc=128; CRLF patch file → rc=1; zero context → rc=1. Hence the four
  artefact invariants, asserted on every patch this tool emits.
- **`git apply` refuses `../../escape.txt`, `.git/hooks/pre-commit` and `.GIT/hooks/pre-commit`
  (rc=128) but accepts `.github/workflows/ci.yml` (rc=0).** The workflow refusal is unfence's alone.
- **A CRLF file against an LF reply of identical text** produces one hunk of ten thousand lines on a
  5,000-line file, and turns a 4 ms diff into a two-second one. Both sides are normalised to LF before
  diffing and the file's own ending is restored on write.
- **Elision cannot be detected from the block's wording.** Simulating the modal case over 359 real
  source files, a "new file is under half the size" rule catches 1 of them. The signal is the shape of
  the *diff*: a hunk that deletes ≥12 lines while adding ≤2 comment-only lines catches 97.5% at a
  2.56% false-alarm rate — phrasing-independent and language-independent.
- **A `.gitignore` subset leaks.** Measured against real `git check-ignore`, a full matcher agrees on
  99.95% of decisions and a documented subset on 92.65% — and 1,060 of the subset's 1,405
  disagreements *include* a file git would have ignored, into a bundle the user then pastes into a
  chat window. The full matcher is about ninety lines. This repository's suite checks it
  differentially against real git.
- **The token divisor table was fitted for this build** over 2,170 hand-written files across eighteen
  repositories and six languages — 27.4 MB, 8,184,534 real o200k tokens. Bundle-level error over 500
  simulated 200-file bundles: bytes ÷ 4 median **−16.1%** (worst 29.3%); a single global divisor
  +0.3% (worst 15.5%); this per-extension table **−1.4%** (p5 −9.0%, p95 +5.2%, worst 12.6%). `.json`
  needs splitting by kind — a lockfile is 2.60 bytes per token where authored data is 3.18.
- **`{keepExistingData: true}` is corrupting.** A 27-byte file rewritten with 5 bytes under that flag
  stays 27 bytes: `XXXXXNAL-CONTENT-1234567890`. The modal case here is a reply that *shortens* a
  file, so it would splice the old tail on constantly — and plausibly enough that per-hunk review
  would not catch it.

## security / privacy model

**Protected**

- Your folder is never uploaded by this tool. No server, no account, no telemetry, no error reporting.
  A build gate asserts the shipped JavaScript contains no `XMLHttpRequest`, `WebSocket`, `sendBeacon`
  or `EventSource`, and no absolute URL outside a three-entry allowlist.
- Nothing is written to disk of unfence's own: no IndexedDB, no Origin Private File System, no
  cookies. A build gate over `dist/**` asserts it.
- Every file written is backed up first, and the backup is re-opened and verified — byte length
  against the exact predicted length, and the end-of-archive signature — before one byte changes.
- Nothing is written outside the folder you picked. Paths are refused, never repaired.
- Nothing in the reply can change any of these rules. `ParsedBlock` — the complete set of things
  unfence reads out of a reply — carries a path, some text and line numbers, and a test asserts no
  field is ever added to it.

**Not protected**

- **Pasting the bundle into a chat window is an upload.** It is the point of the tool and it is a real
  disclosure of source code to whoever runs that service. unfence does not perform it; you do.
- A build folder can carry the values the `.env` refusal caught, baked in as string literals. `dist/`,
  `build/`, `out/` and `.next/` are excluded unconditionally for that reason, and unfence warns if it
  finds a refused value inside an included file — best effort, never a guarantee.
- Symlinks can escape the folder and the API provides no way to see them.
- A crash mid-run leaves the folder half-updated. The backup makes that recoverable, not impossible.
- Whether the model's code is any good.

**Trust model**

- The static bundle served by GitHub Pages, and the TLS chain to it.
- A Cloudflare Web Analytics beacon (anonymous page views, no cookies) and the feedback widget, which
  sends only what you type into it, only when you press Send.
- Your browser's File System Access implementation. Note that it does **not** protect
  `.git/hooks/pre-commit` — Chromium's only rule there is inside `#if BUILDFLAG(IS_WIN)` and is
  further gated on a user action this API never passes. That refusal is unfence's.
- Explicitly **not** trusted: the model's reply, in any part, and the contents of your folder.

## stack

- Vite 7 + vanilla TypeScript
- `markdown-it` (MIT), `diff` (BSD-3-Clause), `client-zip` (MIT), `fflate` (MIT) — four runtime
  dependencies, each chosen against a measured alternative
- Vitest — 316 tests, including a differential gitignore harness and a patch suite that drives real
  `git apply`
- GitHub Pages, deployed by GitHub Actions

No cookies, no fingerprinting, no third-party fonts. Anonymous, cookie-less page-view counts via
Cloudflare Web Analytics — no personal data, no cross-site tracking.

## local development

```bash
npm install
npm run dev      # vite dev server on :5173
npm test         # 316 tests; the patch suite needs git on PATH
npm run build    # produce dist/ for deploy
npm run preview  # serve dist/ locally
npm run sample   # regenerate public/samples/
npm run notices  # regenerate the third-party notices from what is in the build
```

## deploying

A push to `main` triggers `.github/workflows/deploy.yml`, which **builds before it tests** — several
tests are gates over `dist/` and would silently skip on a missing directory — then deploys `dist/` to
GitHub Pages. The custom domain is pinned by `public/CNAME`; point a `CNAME` record for
`unfence.benrichardson.dev` at `ben-gy.github.io`.

## license

[GNU Affero General Public License v3.0 or later](./LICENSE), with an attribution requirement added
under section 7(b) — see [ADDITIONAL-TERMS.md](./ADDITIONAL-TERMS.md).

In short: you may run, modify, redistribute and even sell this, but if you distribute it — or run a
modified version where other people can reach it — you have to publish your source under the same
licence and keep the attribution. A separate commercial licence without those obligations is available
on request: <hi@ben.gy>.

Third-party components keep their own licences — see [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
