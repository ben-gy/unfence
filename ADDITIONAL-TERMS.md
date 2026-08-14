# Additional terms

These terms are the "additional terms" referred to in section 7 of the GNU Affero
General Public License version 3, which governs this work (see [LICENSE](./LICENSE)).

## Attribution requirement — AGPL-3.0 section 7(b)

As permitted by section 7(b) of the AGPL, you must preserve reasonable legal
notices and author attributions in the work and in the material it displays.

Concretely, if you convey this work — or run a modified version of it where other
people can interact with it over a network — you must keep visible in the user
interface an attribution reading substantially:

> Built by benrichardson.dev

with a working link to <https://benrichardson.dev/>, and you must retain the
copyright notices in the source files.

You may add your own attribution alongside it. You may not remove or obscure this
one.

## What the licence does not cover

Charsight reads text and files you supply and writes files back out. **The outputs
are yours.** Nothing about the AGPL reaches `cleaned.*`, `findings.csv`,
`charsight-report.html` or any other artefact Charsight produces from your input —
they are derived from your data, not from Charsight's source, and you may do
anything you like with them.

The Unicode Character Database and the UTS #39 security data compiled into
`src/data/` are published by Unicode, Inc. under the Unicode licence, not by us.
They are reproduced under that licence — see
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md). The underlying facts they
record — that U+200B is named ZERO WIDTH SPACE, that Cyrillic а is confusable with
Latin a — are not ours and cannot be licensed by anyone.

## Commercial licence

A separate commercial licence, without the copyleft and attribution obligations
above, is available on request: <hi@ben.gy>.

## Warranty

There is none. See sections 15 and 16 of the AGPL.

Two limits are worth stating in the same breath as the warranty disclaimer, because
they are the ways this tool can mislead you:

1. **A clean result means nothing matched the rules in this build.** It is not a
   statement that the file is safe. New smuggling techniques appear faster than
   detector tables are updated, and a file can carry perfectly visible instructions
   that are every bit as dangerous as hidden ones.
2. **Charsight cannot tell you who or what wrote a piece of text, and never claims
   to.** Non-breaking spaces, narrow no-break spaces, curly quotes and soft hyphens
   come from word processors, keyboard layouts, content management systems and
   ordinary non-English typing. Using a count of them as evidence about a person is
   not a use this tool supports.
