# Contributing

Thanks for wanting to help.

## Copyright assignment is required

Charsight is dual-licensed: AGPL-3.0-or-later for everyone, plus a commercial
licence for people who cannot accept copyleft. That arrangement only stays possible
while a single party holds the copyright in the whole codebase. The moment someone
else's copyright is in the tree without an assignment, the commercial licence can no
longer be offered.

So, by opening a pull request you agree that:

1. You assign the copyright in your contribution to Ben Richardson, and to the
   extent assignment is not possible in your jurisdiction, you grant a perpetual,
   worldwide, irrevocable, royalty-free licence to use, modify, sublicense and
   relicense it — including under proprietary terms.
2. The work is yours to give: you wrote it, and no employer or client has a claim
   on it.
3. You are happy for it to ship under both the AGPL and the commercial licence.

If you cannot agree to that, please open an issue describing the change instead of
a pull request. A clear bug report is genuinely valuable and carries no such
strings.

## Practicalities

```bash
npm install
npm test               # the unit suite
npm run dev            # vite dev server
npm run build          # tsc + vite build
npm run data           # regenerate src/data/unicode.generated.ts from the UCD
```

`npm run data` is the only script that touches the network, it is never run by CI,
and its output is committed. That is deliberate: the application itself makes no
network request at runtime, and a build that downloaded a table would make the
offline claim depend on unicode.org being up.

## Adding a detector — read this first

**Every detector must be able to say why a human should care, in one sentence, on
this specific occurrence.** "This code point is unusual" is not a finding. Three
rules follow from that and they have already cut candidates:

- **A detector that fires on ordinary international text is a bug, not a
  sensitivity setting.** ZWNJ is required to write Persian correctly, ZWJ is
  required for Indic conjuncts and for every multi-person emoji, and RTL text is
  full of legitimate bidi. Those cases are classified `expected`, not `suspicious`,
  and `expected` findings are never cleaned by default.
- **Severity is a property of the occurrence, not of the code point.** The same
  U+200D is `expected` inside an emoji ZWJ sequence and `suspicious` in the middle
  of a Latin identifier. If your rule cannot look at the neighbours, it is a
  classification, not a detection.
- **No detector may output a claim about authorship.** See the honesty gate in
  `src/copy.ts` and in ADDITIONAL-TERMS.md. A pull request that adds an
  "AI-written probability" will be closed.

## Two rules that will bite you

1. **Offsets are bytes, and the splice works on bytes.** The scanner decodes a
   *copy* of the input to find things; the cleaner splices the *original*
   `Uint8Array`. Never round-trip through `TextDecoder` + `TextEncoder` — that
   silently rewrites invalid UTF-8 as U+FFFD, and a "cleaned" file that quietly
   corrupts three unrelated bytes is worse than no tool. `src/core/bytes.ts` owns
   this and its tests are the contract.
2. **JavaScript strings are UTF-16.** `"𝐀".length` is 2. Every index that leaves
   the scanner is a code-point index *and* a byte offset, computed together in one
   pass, because deriving one from the other later is where this class of tool goes
   wrong.

## Style

- New first-party source files carry the three-line SPDX header used everywhere
  else.
- Anything that introduces a runtime backend, a tracker, telemetry, or a network
  call carrying user content is out of scope — those are the point of the project,
  not implementation details.
