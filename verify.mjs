/* Re-verify the brief's load-bearing claims first-hand before building on them. */
import MarkdownIt from 'markdown-it';
import { structuredPatch, formatPatch, createTwoFilesPatch, parsePatch, applyPatch } from 'diff';
import { makeZip, predictLength } from 'client-zip';

const md = new MarkdownIt();
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };

/* ── 1. fence closure arithmetic ─────────────────────────────────────────── */
function closure(src) {
  return md.parse(src, {}).filter(t => t.type === 'fence').map(t => {
    const c = t.content;
    const n = c === '' ? 0 : c.split('\n').length - (c.endsWith('\n') ? 1 : 0);
    return { closed: (t.map[1] - t.map[0]) >= n + 2, info: t.info, content: c, map: t.map };
  });
}
const CASES = [
  ['plain closed', 'a\n\n```ts\nconst a=1;\n```\n', [true]],
  ['plain unclosed', 'a\n\n```ts\nconst a=1;\n', [false]],
  ['bare unclosed at EOF', 'Here is the file:\n```\n', [false]],
  ['bare unclosed, no trailing nl', 'Here is the file:\n```', [false]],
  ['4-backtick outer w/ 3-inner', 'x\n\n````md\n```js\nq\n```\n````\n', [true]],
  ['5-backtick outer', 'x\n\n`````md\n```\nq\n```\n`````\n', [true]],
  ['tilde fence closed', 'x\n\n~~~ts\nconst a=1;\n~~~\n', [true]],
  ['tilde fence unclosed', 'x\n\n~~~ts\nconst a=1;\n', [false]],
  ['tilde outer / backtick inner', 'x\n\n~~~md\n```js\nq\n```\n~~~\n', [true]],
  ['list item 2-space closed', '- step\n\n  ```ts\n  const a=1;\n  ```\n', [true]],
  ['list item 2-space unclosed', '- step\n\n  ```ts\n  const a=1;\n', [false]],
  ['ordered 10. 4-space closed', '10. step\n\n    ```ts\n    const a=1;\n    ```\n', [true]],
  ['ordered 10. 4-space unclosed', '10. step\n\n    ```ts\n    const a=1;\n', [false]],
  ['blockquote closed', '> ```js\n> const a = 1;\n>   indented\n> ```\n', [true]],
  ['blockquote unclosed', '> ```js\n> const a = 1;\n', [false]],
  ['longer closing fence', 'x\n\n```ts\nq\n``````\n', [true]],
  ['closed then unclosed', '```a\n1\n```\n\ntext\n\n```b\n2\n', [true, false]],
  ['trailing ws on closer', '```ts\nq\n```   \n', [true]],
  ['1-space indented fence', ' ```ts\nq\n```\n', [true]],
  ['3-space indented fence', '   ```ts\nq\n   ```\n', [true]],
  ['empty closed block', '```ts\n```\n', [true]],
  ['two closed blocks', '```a\n1\n```\n\n```b\n2\n```\n', [true, true]],
  ['nested list unclosed deep', '1. a\n   - b\n\n     ```ts\n     q\n', [false]],
];
console.log('── fence closure ──');
for (const [name, src, want] of CASES) {
  const got = closure(src).map(b => b.closed);
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

/* 4-space indented is NOT a fence */
ok('4-space indent is not a fence', md.parse('    ```ts\n    q\n    ```\n', {}).filter(t => t.type === 'fence').length === 0);
/* blockquote content preserves relative indent */
{
  const b = closure('> ```js\n> const a = 1;\n>   indented\n> ```\n')[0];
  ok('blockquote strips prefix, keeps relative indent', b.content === 'const a = 1;\n  indented\n', JSON.stringify(b.content));
}
/* naive line scanner comparison */
{
  const naive = s => (s.match(/^```/gm) || []).length;
  ok('naive scanner sees 0 fences in list-item case', naive('- step\n\n  ```ts\n  const a=1;\n  ```\n') === 0);
  ok('naive scanner sees 0 fences in tilde case', naive('~~~ts\nq\n~~~\n') === 0);
}

/* ── 2. token.info unescaping ─────────────────────────────────────────────── */
console.log('\n── info unescaping ──');
{
  const t = md.parse('```ts title="src/app\\_v2.ts"\nq\n```\n', {}).find(x => x.type === 'fence');
  ok('raw info keeps the backslash', t.info.includes('\\_'), JSON.stringify(t.info));
  ok('unescapeAll fixes it', md.utils.unescapeAll(t.info) === 'ts title="src/app_v2.ts"', JSON.stringify(md.utils.unescapeAll(t.info)));
  const e = md.parse('```ts title="src&#47;app.ts"\nq\n```\n', {}).find(x => x.type === 'fence');
  ok('unescapeAll decodes entities', md.utils.unescapeAll(e.info) === 'ts title="src/app.ts"', JSON.stringify(md.utils.unescapeAll(e.info)));
}

/* ── 3. diff@9 ────────────────────────────────────────────────────────────── */
console.log('\n── diff@9 ──');
{
  const old = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
  const neu = old.replace('line 10', 'LINE TEN');
  const dflt = structuredPatch('a.txt', 'a.txt', old, neu);
  ok('default context is 4', dflt.hunks[0].lines.filter(l => l.startsWith(' ')).length === 8, `ctx lines=${dflt.hunks[0].lines.filter(l => l.startsWith(' ')).length}`);
  const three = structuredPatch('a.txt', 'a.txt', old, neu, undefined, undefined, { context: 3 });
  ok('context:3 gives 6 context lines', three.hunks[0].lines.filter(l => l.startsWith(' ')).length === 6);

  // deletion via createTwoFilesPatch (the trap)
  const bad = createTwoFilesPatch('del.txt', 'del.txt', 'gone\n', '', undefined, undefined, { context: 3 });
  ok('createTwoFilesPatch does NOT emit +++ /dev/null for deletion', !bad.includes('+++ /dev/null'), JSON.stringify(bad.split('\n').slice(0, 3)));

  // deletion done right
  const dp = structuredPatch('del.txt', 'del.txt', 'gone\n', '', undefined, undefined, { context: 3 });
  const good = formatPatch({ ...dp, isGit: true, isDelete: true, oldFileName: 'del.txt', newFileName: '/dev/null' });
  ok('formatPatch+isDelete emits +++ /dev/null', good.includes('+++ /dev/null'), JSON.stringify(good.split('\n').slice(0, 4)));

  // no-newline marker placement
  const nn = structuredPatch('n.txt', 'n.txt', 'a\nb', 'a\nc', undefined, undefined, { context: 3 });
  const nnText = formatPatch({ ...nn, isGit: true });
  ok('no-newline marker present', nnText.includes('\\ No newline at end of file'));
  const lines = nnText.split('\n');
  const idx = lines.findIndex(l => l === '\\ No newline at end of file');
  ok('marker follows the line it describes (-b)', lines[idx - 1] === '-b', JSON.stringify(lines.slice(idx - 2, idx + 3)));

  // empty-side hunk header
  const cr = structuredPatch('new.txt', 'new.txt', '', 'x\ny\n', undefined, undefined, { context: 3 });
  const crText = formatPatch({ ...cr, isGit: true, isCreate: true, oldFileName: '/dev/null', newFileName: 'new.txt' });
  ok('create hunk header is @@ -0,0 +1,2 @@', crText.includes('@@ -0,0 +1,2 @@'), JSON.stringify(crText.split('\n').find(l => l.startsWith('@@'))));
  ok('create emits --- /dev/null', crText.includes('--- /dev/null'));

  // space in path
  const sp = formatPatch({ ...structuredPatch('with space.txt', 'with space.txt', 'a\n', 'b\n'), isGit: true });
  ok('diff@9 omits the tab for a space path', !sp.split('\n')[0].endsWith('\t'), JSON.stringify(sp.split('\n')[0]));

  // C-quoting
  const uq = formatPatch({ ...structuredPatch('café.txt', 'café.txt', 'a\n', 'b\n'), isGit: true });
  ok('C-quotes non-ASCII path', uq.split('\n')[0].includes('\\303\\251'), JSON.stringify(uq.split('\n')[0]));

  // maxEditLength / timeout return undefined
  const big1 = Array.from({ length: 400 }, (_, i) => 'a' + i).join('\n');
  const big2 = Array.from({ length: 400 }, (_, i) => 'b' + i).join('\n');
  const bail = structuredPatch('x', 'x', big1, big2, undefined, undefined, { context: 3, maxEditLength: 5 });
  ok('maxEditLength bail returns undefined (does not throw)', bail === undefined, String(bail));

  // perf
  const N = 5000;
  const base = Array.from({ length: N }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';
  const one = base.split('\n'); for (let i = 0; i < N / 100; i++) one[i * 100] = `const CHANGED${i} = ${i};`;
  let t0 = performance.now(); structuredPatch('p', 'p', base, one.join('\n'), undefined, undefined, { context: 3 }); const t1pc = performance.now() - t0;
  ok('5,000 lines @1% under 50ms', t1pc < 50, `${t1pc.toFixed(1)}ms`);
  const all = Array.from({ length: N }, (_, i) => `const w${i} = ${i};`).join('\n') + '\n';
  t0 = performance.now(); const wp = structuredPatch('p', 'p', base, all, undefined, undefined, { context: 3 }); const tall = performance.now() - t0;
  ok('5,000 lines @100% is slow and one hunk', wp.hunks.length === 1, `${tall.toFixed(0)}ms, hunks=${wp.hunks.length}`);

  // CRLF disaster
  const crlf = base.replace(/\n/g, '\r\n');
  const cp = structuredPatch('p', 'p', crlf, base, undefined, undefined, { context: 3 });
  ok('CRLF vs LF produces a whole-file hunk (so normalisation is required)', cp.hunks.length === 1 && cp.hunks[0].lines.length > 9000, `hunks=${cp.hunks.length} lines=${cp.hunks[0].lines.length}`);

  // round trip
  const rt = formatPatch({ ...structuredPatch('r.txt', 'r.txt', old, neu, undefined, undefined, { context: 3 }), isGit: true });
  ok('applyPatch round-trips', applyPatch(old, parsePatch(rt)[0]) === neu);
}

/* ── 4. client-zip ────────────────────────────────────────────────────────── */
console.log('\n── client-zip ──');
{
  const files = [
    { name: 'src/app.ts', lastModified: new Date(0), input: new Uint8Array(1000).fill(65) },
    { name: 'README.md', lastModified: new Date(0), input: new Uint8Array(2000).fill(66) },
  ];
  const predicted = predictLength(files);
  const buf = new Uint8Array(await new Response(makeZip(files)).arrayBuffer());
  ok('predictLength is byte-exact', Number(predicted) === buf.length, `predicted=${predicted} actual=${buf.length}`);
  const tail = buf.subarray(buf.length - 22);
  ok('EOCD signature PK\\x05\\x06 at tail', tail[0] === 0x50 && tail[1] === 0x4b && tail[2] === 0x05 && tail[3] === 0x06);
  const src = await import('node:fs').then(fs => fs.readFileSync('node_modules/client-zip/index.js', 'utf8'));
  ok('client-zip does not compress', !/deflate|CompressionStream/i.test(src));
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
