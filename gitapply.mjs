/* Build patches EXACTLY the way unfence will, then make real git apply them. */
import { structuredPatch, formatPatch } from 'diff';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

let pass = 0, fail = 0;
const ok = (n, c, e = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${e ? '  ' + e : ''}`); };

console.log('git', execFileSync('git', ['--version']).toString().trim());

/** unfence's patch writer, as it will actually be implemented. */
function makeFilePatch(path, oldText, newText, kind /* 'modify'|'create'|'delete' */) {
  const p = structuredPatch(path, path, oldText, newText, undefined, undefined, { context: 3 });
  if (!p || p.hunks.length === 0) return '';
  const patch = formatPatch({
    ...p,
    oldFileName: kind === 'create' ? '/dev/null' : `a/${path}`,
    newFileName: kind === 'delete' ? '/dev/null' : `b/${path}`,
    oldHeader: undefined,
    newHeader: undefined,
  });
  // formatPatch without isGit prepends "Index:"/"===" only via createTwoFilesPatch;
  // strip any leading non---- lines defensively.
  let lines = patch.split('\n');
  const start = lines.findIndex((l) => l.startsWith('--- '));
  lines = lines.slice(start);
  // THE TAB IS A POST-PROCESS, NOT AN INPUT. Passing it in oldFileName makes
  // diff@9 C-quote the whole path (a tab is a byte < 0x20), which git then
  // cannot resolve at all. And a path git has already C-quoted is delimited by
  // its own quotes, so it must NOT also get a tab.
  const addTab = (l, pre) => {
    if (!l.startsWith(pre)) return l;
    const rest = l.slice(pre.length);
    if (rest.startsWith('"') || rest === '/dev/null' || !rest.includes(' ')) return l;
    return l + '\t';
  };
  lines = lines.map((l) => addTab(addTab(l, '--- '), '+++ '));
  return lines.join('\n');
}

function repo() {
  const d = mkdtempSync(join(tmpdir(), 'unfence-'));
  execFileSync('git', ['init', '-q', d]);
  execFileSync('git', ['-C', d, 'config', 'user.email', 't@t'], {});
  execFileSync('git', ['-C', d, 'config', 'user.name', 't'], {});
  return d;
}
function put(d, p, s) { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), s); }
function commit(d) { execFileSync('git', ['-C', d, 'add', '-A']); execFileSync('git', ['-C', d, 'commit', '-qm', 'x']); }
function apply(d, patch, extraArgs = []) {
  writeFileSync(join(d, 'p.patch'), patch);
  try {
    execFileSync('git', ['-C', d, 'apply', ...extraArgs, 'p.patch'], { stdio: 'pipe' });
    return { rc: 0, err: '' };
  } catch (e) { return { rc: e.status, err: (e.stderr || Buffer.from('')).toString().trim() }; }
}
function check(d, patch) {
  writeFileSync(join(d, 'p.patch'), patch);
  try { execFileSync('git', ['-C', d, 'apply', '--check', 'p.patch'], { stdio: 'pipe' }); return { rc: 0, err: '' }; }
  catch (e) { return { rc: e.status, err: (e.stderr || Buffer.from('')).toString().trim() }; }
}

const L = (n, pre = 'line') => Array.from({ length: n }, (_, i) => `${pre} ${i + 1}`).join('\n') + '\n';

/* 1 — modify, nested path */
{
  const d = repo(); const old = L(60); put(d, 'src/deep/app.ts', old); commit(d);
  const neu = old.replace('line 10', 'LINE TEN');
  const patch = makeFilePatch('src/deep/app.ts', old, neu, 'modify');
  const c = check(d, patch); const a = apply(d, patch);
  ok('modify nested path applies', a.rc === 0 && readFileSync(join(d, 'src/deep/app.ts'), 'utf8') === neu, `check=${c.rc} apply=${a.rc} ${a.err}`);
  ok('--check agrees with apply', c.rc === a.rc);
  ok('patch has a/ and b/ prefixes', /^--- a\/src\/deep\/app\.ts$/m.test(patch) && /^\+\+\+ b\/src\/deep\/app\.ts$/m.test(patch), JSON.stringify(patch.split('\n').slice(0, 2)));
  ok('patch ends with newline', patch.endsWith('\n'));
  ok('patch has no CR', !patch.includes('\r'));
  ok('every hunk has >=1 context line', patch.split('\n').filter(l => l.startsWith(' ')).length > 0);
  rmSync(d, { recursive: true, force: true });
}

/* 2 — create, deep new dirs */
{
  const d = repo(); put(d, 'README.md', 'hi\n'); commit(d);
  const patch = makeFilePatch('brand/new/deep/f.txt', '', 'x\ny\n', 'create');
  const a = apply(d, patch);
  ok('create auto-makes parent dirs', a.rc === 0 && readFileSync(join(d, 'brand/new/deep/f.txt'), 'utf8') === 'x\ny\n', `${a.rc} ${a.err}`);
  ok('create header is --- /dev/null', patch.startsWith('--- /dev/null\n'), JSON.stringify(patch.split('\n')[0]));
  ok('create hunk is @@ -0,0 +1,2 @@', patch.includes('@@ -0,0 +1,2 @@'));
  rmSync(d, { recursive: true, force: true });
}

/* 3 — delete */
{
  const d = repo(); put(d, 'gone.txt', 'bye\n'); commit(d);
  const patch = makeFilePatch('gone.txt', 'bye\n', '', 'delete');
  const a = apply(d, patch);
  ok('delete removes the file', a.rc === 0 && !existsSync(join(d, 'gone.txt')), `${a.rc} ${a.err} exists=${existsSync(join(d, 'gone.txt'))}`);
  ok('delete header is +++ /dev/null', patch.includes('+++ /dev/null'));
  rmSync(d, { recursive: true, force: true });
}

/* 3b — the createTwoFilesPatch trap: rc=0 but a ZERO-BYTE file */
{
  const { createTwoFilesPatch } = await import('diff');
  const d = repo(); put(d, 'gone.txt', 'bye\n'); commit(d);
  let bad = createTwoFilesPatch('a/gone.txt', 'b/gone.txt', 'bye\n', '', undefined, undefined, { context: 3 });
  bad = bad.split('\n').slice(bad.split('\n').findIndex(l => l.startsWith('--- '))).join('\n');
  const a = apply(d, bad);
  const size = existsSync(join(d, 'gone.txt')) ? readFileSync(join(d, 'gone.txt')).length : -1;
  ok('TRAP CONFIRMED: createTwoFilesPatch deletion leaves a 0-byte file at rc=0', a.rc === 0 && size === 0, `rc=${a.rc} size=${size}`);
  rmSync(d, { recursive: true, force: true });
}

/* 4 — no trailing newline, all three permutations */
for (const [name, o, n] of [['old only', 'a\nb', 'a\nc\n'], ['new only', 'a\nb\n', 'a\nc'], ['both', 'a\nb', 'a\nc']]) {
  const d = repo(); put(d, 'n.txt', o); commit(d);
  const patch = makeFilePatch('n.txt', o, n, 'modify');
  const a = apply(d, patch);
  ok(`no-newline (${name}) applies byte-exactly`, a.rc === 0 && readFileSync(join(d, 'n.txt'), 'utf8') === n, `${a.rc} ${a.err} got=${JSON.stringify(existsSync(join(d,'n.txt'))?readFileSync(join(d,'n.txt'),'utf8'):null)}`);
  rmSync(d, { recursive: true, force: true });
}

/* 5 — space in path (git apply + BSD patch) */
{
  const d = repo(); const old = L(20); put(d, 'with space.txt', old); commit(d);
  const neu = old.replace('line 5', 'FIVE');
  const patch = makeFilePatch('with space.txt', old, neu, 'modify');
  ok('space path emits exactly one tab on ---', /^--- a\/with space\.txt\t$/m.test(patch), JSON.stringify(patch.split('\n')[0]));
  const a = apply(d, patch);
  ok('space path applies under git', a.rc === 0 && readFileSync(join(d, 'with space.txt'), 'utf8') === neu, `${a.rc} ${a.err}`);
  // BSD patch
  writeFileSync(join(d, 'p2.patch'), patch);
  execFileSync('git', ['-C', d, 'checkout', '--', '.']);
  let prc = 0, perr = '';
  try { execFileSync('patch', ['-p1', '-i', 'p2.patch'], { cwd: d, stdio: 'pipe' }); } catch (e) { prc = e.status; perr = (e.stdout||Buffer.from('')).toString() + (e.stderr||Buffer.from('')).toString(); }
  ok('space path applies under BSD patch -p1 (the tab is why)', prc === 0, `rc=${prc} ${perr.slice(0,120)}`);
  rmSync(d, { recursive: true, force: true });
}

/* 5b — no tab when there is no space */
{
  const patch = makeFilePatch('nospace.txt', 'a\n', 'b\n', 'modify');
  ok('no tab emitted for a path without spaces', !patch.split('\n')[0].includes('\t'), JSON.stringify(patch.split('\n')[0]));
}

/* 6 — unicode path */
{
  const d = repo(); const old = L(20); put(d, 'src/café.ts', old); commit(d);
  const patch = makeFilePatch('src/café.ts', old, old.replace('line 5', 'CINQ'), 'modify');
  const a = apply(d, patch);
  ok('C-quoted UTF-8 path applies', a.rc === 0, `${a.rc} ${a.err} hdr=${JSON.stringify(patch.split('\n')[0])}`);
  rmSync(d, { recursive: true, force: true });
}

/* 7 — hunk selection + renumbering */
{
  const d = repo();
  const old = L(60); put(d, 'h.txt', old); commit(d);
  let n = old.split('\n');
  n.splice(50, 0, 'INSERTED A', 'INSERTED B');      // +2 near line 51
  n = n.filter((l, i) => !(i >= 25 && i < 28));      // -3 near line 26
  n[7] = 'CHANGED 8';                                // +0 at line 8
  const neu = n.join('\n');
  const p = structuredPatch('h.txt', 'h.txt', old, neu, undefined, undefined, { context: 3 });
  ok('fixture produced 3 hunks', p.hunks.length === 3, `hunks=${p.hunks.length} ${JSON.stringify(p.hunks.map(h=>[h.oldStart,h.oldLines,h.newStart,h.newLines]))}`);

  // unfence's renumbering: newStart_i = oldStart_i + sum of kept deltas before i
  const renumber = (hunks, keep) => {
    let delta = 0; const out = [];
    for (let i = 0; i < hunks.length; i++) {
      if (!keep[i]) continue;
      const h = hunks[i];
      out.push({ ...h, newStart: h.oldStart + delta });
      delta += h.newLines - h.oldLines;
    }
    return out;
  };
  const emit = (hunks) => formatPatch({ oldFileName: 'a/h.txt', newFileName: 'b/h.txt', hunks });
  // full
  const full = emit(renumber(p.hunks, [true, true, true]));
  let a = apply(d, full);
  ok('renumbered FULL patch applies', a.rc === 0 && readFileSync(join(d, 'h.txt'), 'utf8') === neu, `${a.rc} ${a.err}`);
  // subsets
  execFileSync('git', ['-C', d, 'checkout', '--', '.']);
  for (const keep of [[true, false, true], [false, true, true], [true, true, false], [false, false, true], [true, false, false]]) {
    execFileSync('git', ['-C', d, 'checkout', '--', '.']);
    const sub = emit(renumber(p.hunks, keep));
    const r = apply(d, sub);
    ok(`hunk subset ${JSON.stringify(keep)} applies`, r.rc === 0, `${r.rc} ${r.err}`);
  }
  rmSync(d, { recursive: true, force: true });
}

/* 8 — the strictness boundary, so we know what we must never emit */
{
  const d = repo(); const old = L(60); put(d, 'x.txt', old); commit(d);
  const neu = old.replace('line 10', 'TEN');
  const good = makeFilePatch('x.txt', old, neu, 'modify');
  ok('baseline good patch checks clean', check(d, good).rc === 0);
  ok('wrong oldLines is REJECTED', check(d, good.replace(/@@ -(\d+),(\d+)/, (m, s) => `@@ -${s},99`)).rc !== 0);
  ok('wrong oldStart is TOLERATED', check(d, good.replace(/@@ -(\d+),/, '@@ -3,')).rc === 0);
  ok('missing final newline is REJECTED', check(d, good.replace(/\n$/, '')).rc !== 0);
  ok('CRLF patch file is REJECTED', check(d, good.replace(/\n/g, '\r\n')).rc !== 0);
  ok('bare paths (no a/ b/) are REJECTED', check(d, good.replace('--- a/', '--- ').replace('+++ b/', '+++ ')).rc !== 0);
  const zero = formatPatch({ oldFileName: 'a/x.txt', newFileName: 'b/x.txt', hunks: structuredPatch('x','x',old,neu,undefined,undefined,{context:0}).hunks });
  ok('zero-context patch is REJECTED (so context must be >=1)', check(d, zero).rc !== 0, `rc=${check(d, zero).rc}`);
  // subdirectory silent partial application
  const two = makeFilePatch('x.txt', old, neu, 'modify') + makeFilePatch('src/deep/app.ts', '', 'new\n', 'create');
  put(d, 'sub/keep.txt', 'k\n'); commit(d);
  writeFileSync(join(d, 'p.patch'), two);
  let subrc = 0;
  try { execFileSync('git', ['apply', '../p.patch'], { cwd: join(d, 'sub'), stdio: 'pipe' }); } catch (e) { subrc = e.status; }
  ok('running from a subdirectory SILENTLY skips outside paths (rc=0)', subrc === 0 && !existsSync(join(d, 'src/deep/app.ts')), `rc=${subrc} created=${existsSync(join(d, 'src/deep/app.ts'))}`);
  rmSync(d, { recursive: true, force: true });
}

/* 9 — dangerous paths git itself refuses */
{
  const d = repo(); put(d, 'a.txt', 'a\n'); commit(d);
  for (const bad of ['../../escape.txt', '.git/hooks/pre-commit', '.GIT/hooks/pre-commit', 'sub/.git/hooks/pre-commit']) {
    const p = makeFilePatch(bad, '', 'evil\n', 'create');
    const r = apply(d, p);
    ok(`git apply refuses ${bad}`, r.rc !== 0, `rc=${r.rc} ${r.err.slice(0, 60)}`);
  }
  const wf = makeFilePatch('.github/workflows/ci.yml', '', 'on: push\n', 'create');
  const r = apply(d, wf);
  ok('git apply ACCEPTS .github/workflows (so rule 15 is ours alone)', r.rc === 0, `rc=${r.rc}`);
  rmSync(d, { recursive: true, force: true });
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
