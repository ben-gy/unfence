# Tool Plan: unfence

## Overview

- **Name:** unfence
- **Repo name:** unfence
- **Tagline:** Paste the model's reply back into your project — it finds the file paths, diffs against your folder, and refuses to overwrite a real file with `// ... rest unchanged`.

## Problem It Solves

You asked a chat assistant to change six files. It answered with six code blocks. You are on a work
laptop where you cannot install Node, a CLI or a VS Code extension, and you are about to create those
six files by hand — copy, click New File, type the path from memory, paste, repeat — with no diff, no
undo, and no way to notice that block four is only half the file because the model wrote
`// ... rest of the implementation unchanged` in the middle of it.

The outbound half of this problem is solved several times over (repomix, gitingest, uithub,
CodebaseToPrompt). **The return leg is not solved anywhere on the open web.** Every tool that does it
is a CLI, an npm package, a VS Code extension or a browser extension — the four things a locked-down
machine forbids.

## Why This Must Be Client-Side

1. **The folder is the input and the output.** A hosted service would need your source uploaded and
   your changes downloaded; the File System Access API makes the round trip local, which is the only
   version anybody should run.
2. **No-install is the entire premise.** The tool exists for the machine where you cannot install the
   CLI that would otherwise do this.
3. **Sensitive-data handling.** The bundle you are about to paste into a chat window is the leak. A
   tool that helps you decide what goes in it must not itself be a second copy of your source.
4. **Offline.** It works with the network switched off, which is a fact you can verify — the CSP sets
   `connect-src 'none'`.

## Browser APIs / Libraries Used

| API / Library | What it does for us | Fallback if unsupported |
|---|---|---|
| **File System Access** (`showDirectoryPicker`, `getAsFileSystemHandle`, `createWritable`) | Read the folder; write files back in place | ZIP + patch download — the universal path, and the only one on Safari/Firefox/iOS |
| **`showSaveFilePicker` + `WritableStream`** | Stream the backup zip straight to disk, O(1) memory, no download limiter | Single combined download |
| `<input webkitdirectory>` / `webkitGetAsEntry`+`readEntries` | Folder read on Firefox, Safari, iOS 18.4+ | Multi-file `<input multiple>` |
| **Web Workers (module)** | Fence tokenising, path recovery, diffing, gitignore matching | none — hard requirement, the diff blocks the main thread otherwise |
| **Streams + `client-zip`** | `makeZip()` → `ReadableStream`, `predictLength()` byte-exact so the backup can be *verified* | none |
| `markdown-it` | CommonMark tokenising: a naive `^```` scanner is wrong on 9 of 12 real cases | none — measured, see below |
| `diff@9` (`structuredPatch` + `formatPatch`) | Unified diff that `git apply` accepts byte-for-byte | none |
| Clipboard (`navigator.clipboard`) | Copy the bundle; read a pasted reply | `<textarea>` + manual copy |
| Service Worker (`vite-plugin-pwa`) | Installable, fully offline — and on desktop Chromium an installed PWA earns *extended* File System Access permission | works online without it |

## Workflow (input → process → output)

1. **Pick a folder** (or drop it, or drop a ZIP, or pick files). unfence walks it, applies your real
   `.gitignore` rules including nested ones, hard-refuses secrets, and shows a token estimate with a
   budget slider.
2. **Copy `bundle.md`** into your chat window. It emits its own `**path**` heading *and* a
   `// filepath:` first line on every block, so whatever comes back is easy to place.
3. **Paste the reply back.** unfence tokenises it, recovers each block's path where a convention
   allows, and puts everything else in an **assignment queue** with typeahead over the folder tree it
   already enumerated. Truncated blocks are detected and refused.
4. **Review the diff** per file, per hunk. Anything that deletes twelve or more lines and puts back
   only a comment is refused as an elision.
5. **Write** — backup zip first, verified, then the files — or **download** `changes.patch` +
   `updated.zip` and run `git apply` from your repo root.

## Non-Goals

- **No three-way merge, no `--3way`, no conflict markers.** Measured: `--3way` implies `--index`,
  which refuses the dirty working tree this tool's premise guarantees, and on conflict it writes
  merge markers unfence has no git with which to clean up.
- **No binary patches**, no rename detection, no `index` lines.
- **No language→extension inference.** 44.8% of real blocks have no info string and the mapping is
  not injective; inventing `script.sh` and writing it is invention.
- **No OPFS staging.** OPFS is case-sensitive where APFS and NTFS are not, so staging would *create*
  a collision class the real disk then resolves by destroying a file.
- **No runtime tokenizer download.** See below.
- **No cloud sync, no accounts, no telemetry. Ever.**

## Target Audience

Someone using a chat assistant rather than an agent CLI, on a machine where they cannot install one —
a contractor on a client laptop, a student on a lab machine, a data analyst whose IT department
ships a locked SOE, a hobbyist on a Chromebook. Emotional context: mildly resentful, doing clerical
work a computer should be doing, and quietly worried they are about to paste half a file over a
working one.

## Style Direction

**Tone:** calm and exact. The product's personality is *refusal* — it is at its best when it declines
to do something and explains why in one sentence.
**Colour palette:** warm off-white surfaces with a deep teal accent, amber for refusals, red reserved
for genuine danger. Light rather than dark: this is a tool that is about to write to your disk, and
it should read like a receipt, not a terminal.
**UI density:** balanced. Paths are monospace everywhere, always.
**Dark/light:** light.
**Reference tools for feel:** GitHub's own diff view; Stripe's dashboard receipts.

## Technical Architecture

- **Stack:** Vanilla TypeScript + Vite 7. No framework.
- **Key libraries:** `markdown-it` 15, `diff` 9, `client-zip` 2.5. Three, all MIT/BSD, all measured.
- **Worker strategy:** one dedicated module worker holding the parse, the gitignore matcher and every
  diff. The main thread never diffs.
- **Storage:** none. No IndexedDB, no OPFS, no cookies. One `localStorage` key for UI preferences.

## Measured facts this build rests on

Every one of these was re-measured in this run rather than taken from the research brief.

- **Fence closure must be computed from markdown-it's own token map**, never by looking back at raw
  document lines: `closed = (tok.map[1] - tok.map[0]) >= n + 2`. 23/23 on a controlled set including
  list-item, ordered-list, blockquote, tilde, 4- and 5-backtick and bare-unclosed-at-EOF cases. A
  naive line scanner sees **zero** fences in the list-item case, which is the dominant shape of a
  multi-file reply, and zero in every tilde case.
- **`token.info` is not unescaped by markdown-it.** ```` ```ts title="src/app\_v2.ts" ```` yields a
  literal backslash; `md.utils.unescapeAll` is required.
- **`createTwoFilesPatch` on a deletion is a silent data bug.** Measured against real git 2.50.1: it
  emits `+++ b/del.txt` instead of `+++ /dev/null`, `git apply` returns **rc=0**, and the file is left
  **zero bytes**. `formatPatch` + `isDelete` + `newFileName:'/dev/null'` is the only correct route.
- **The space-in-path tab is a post-process, not an input.** Passing `a/with space.txt\t` as
  `oldFileName` makes diff@9 C-quote the whole path (a tab is a byte < 0x20) and git then cannot find
  the file at all — measured `error: with space.txt<TAB>: No such file or directory`. Appended after
  formatting, and never to an already-C-quoted path, it applies under both `git apply` and BSD
  `patch -p1`; without it BSD patch fails with `No file to patch`.
- **`git apply` strictness, measured:** wrong hunk *counts* → rc=128; wrong hunk *starts* → tolerated;
  missing final newline → rc=128; CRLF patch file → rc=1; zero-context → rc=1. So the four artefact
  invariants are: ends with `\n`, contains no `\r`, every hunk has ≥1 context line, every path is
  `a/`/`b/`-prefixed.
- **`git apply` refuses `../../escape.txt`, `.git/hooks/pre-commit` and `.GIT/hooks/pre-commit`
  (rc=128) but accepts `.github/workflows/ci.yml` (rc=0).** The workflow refusal is ours alone, and
  it is the highest-severity path in the tool, because a written workflow runs on GitHub's runner
  with the repo's secrets and unrestricted network egress — the one path that fully defeats "zero
  backend".
- **CRLF-on-disk vs LF-from-the-model** produces a 10,000-line whole-file hunk on a 5,000-line file
  with zero semantic change. EOL is normalised to LF before diffing and restored on write.
- **`diff@9`'s default context is 4, not git's 3** — measured 8 context lines vs 6.
- **`maxEditLength` returns `undefined` rather than throwing**, so the bail-out path must check for it.
- **`client-zip`'s `predictLength()` is byte-exact** (3,244 predicted = 3,244 actual) and it does not
  compress. That exactness is what lets the backup be *verified* rather than assumed.
- **The token divisor table was re-fit for this build** over 2,170 hand-written files (minified and
  vendored excluded) across 18 repositories and six languages — 27.4 MB, 8.18 M real o200k tokens.
  Bundle-level error over 500 simulated 200-file bundles: **bytes/4 p50 −16.1%, worst 29.3%**;
  a single global divisor p50 +0.3%, worst 15.5%; **the per-extension table p50 −1.4%, p5 −9.0%,
  p95 +5.2%, worst 12.6%**. `.json` genuinely needs splitting: lockfile 2.60 vs data 3.18 vs config.

## Why no runtime tokenizer

Exact o200k counting costs ~800 KB brotli by any route (`gpt-tokenizer` 3.4.0 is 53 MB unpacked and
its `encoding/` subpath is byte-identical to the bare import in v3). That is a large payment on the
*plumbing* half of the tool. The per-extension table above is ~19 numbers, ~400 bytes, and lands
within ±9% at the 90% level. It ships labelled `≈` with its measured error band shown in the
interface, and the number is never presented as exact. `countTokens` would also have to be called
with `disallowedSpecial: new Set()` or it throws on any repo containing the literal text
`<|im_start|>` — measured.

## Privacy & Trust Model

**Protected**
- The folder is never uploaded. `connect-src 'none'` makes the page structurally incapable of it.
- Every file written is backed up first, and the backup is re-opened and verified — byte length
  against `predictLength()` and the `PK\x05\x06` end-of-directory signature — before one byte changes.
- Nothing is written outside the picked folder. Paths from the reply are refused, never repaired.
- No configuration is ever read out of the reply, out of the folder, or out of anything the reply can
  write. The secret-refusal list cannot be switched off by a `!` negation in a rewritten `.gitignore`.

**Not protected**
- **Pasting the bundle into a chat window is an upload.** It is the point of the tool and it is a
  real disclosure of source code to whoever runs that service.
- Symlinks inside the folder can escape it, and the API provides no way to see them.
- A crash mid-run leaves the folder half-updated; the backup makes that recoverable, not impossible.
- Whether the model's code is any good. unfence checks the path and the shape, never the meaning.

**Trust surface**
- The static bundle on GitHub Pages and the TLS chain to it.
- The Cloudflare Web Analytics beacon (anonymous page views, no cookies) and the feedback widget,
  which sends only what you type into it, only when you press Send.
- The browser's own File System Access implementation.
- Explicitly **not** trusted: the model's reply, in any part, and the contents of your folder.

## UX Required Surfaces

- Folder drop zone + ZIP drop + file picker, with the capability ladder chosen automatically
- "Try a sample" loading `small-app.zip` + `model-reply.md` through the real ingestion paths
- Determinate progress for the walk, the parse and the diff
- The **assignment queue** — the primary surface, typeahead over the enumerated tree
- Per-file, per-hunk diff review
- Event log drawer with in-drawer `×` and Escape
- How it works / Privacy / About modals, all four dismissal exits
- Output: copy to clipboard, one download per gesture, Web Share where present
- Sticky footer with the benrichardson.dev + lab.benrichardson.dev attribution
