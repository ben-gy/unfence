// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { collapseDuplicates, parseReply, stripPathHeader } from '../src/engine/blocks';
import { pathlike } from '../src/engine/pathlike';

const fence = '`'.repeat(3);

describe('fence closure — the 23 controlled cases', () => {
  /*
   * The rule under test is `closed = (map[1] - map[0]) >= contentLines + 2`.
   *
   * The natural-looking alternative — regex the line at `map[1] - 1` against
   * /^ {0,3}```/ — scores 19 of 23 here, and both of its failure modes point the
   * wrong way. A closing fence indented inside a list item or a blockquote never
   * matches `^ {0,3}`, so ordinary replies grow phantom truncations; and for a
   * bare unclosed fence at the end of a reply, `lines[map[1]-1]` IS the opening
   * fence, so a real truncation reads as closed.
   */
  const cases: [string, string, boolean[]][] = [
    ['plain closed', `a\n\n${fence}ts\nconst a=1;\n${fence}\n`, [true]],
    ['plain unclosed', `a\n\n${fence}ts\nconst a=1;\n`, [false]],
    ['bare unclosed at end of reply', `Here is the file:\n${fence}\n`, [false]],
    ['bare unclosed, no trailing newline', `Here is the file:\n${fence}`, [false]],
    ['4-backtick outer wrapping 3-backtick inner', `x\n\n\`\`\`\`md\n${fence}js\nq\n${fence}\n\`\`\`\`\n`, [true]],
    ['5-backtick outer', `x\n\n\`\`\`\`\`md\n${fence}\nq\n${fence}\n\`\`\`\`\`\n`, [true]],
    ['tilde fence closed', 'x\n\n~~~ts\nconst a=1;\n~~~\n', [true]],
    ['tilde fence unclosed', 'x\n\n~~~ts\nconst a=1;\n', [false]],
    ['tilde outer, backtick inner', `x\n\n~~~md\n${fence}js\nq\n${fence}\n~~~\n`, [true]],
    ['list item, 2-space, closed', `- step\n\n  ${fence}ts\n  const a=1;\n  ${fence}\n`, [true]],
    ['list item, 2-space, unclosed', `- step\n\n  ${fence}ts\n  const a=1;\n`, [false]],
    ['ordered 10., 4-space, closed', `10. step\n\n    ${fence}ts\n    const a=1;\n    ${fence}\n`, [true]],
    ['ordered 10., 4-space, unclosed', `10. step\n\n    ${fence}ts\n    const a=1;\n`, [false]],
    ['blockquote closed', `> ${fence}js\n> const a = 1;\n>   indented\n> ${fence}\n`, [true]],
    ['blockquote unclosed', `> ${fence}js\n> const a = 1;\n`, [false]],
    ['longer closing fence', `x\n\n${fence}ts\nq\n\`\`\`\`\`\`\n`, [true]],
    ['closed then unclosed in one document', `${fence}a\n1\n${fence}\n\ntext\n\n${fence}b\n2\n`, [true, false]],
    ['trailing whitespace on the closer', `${fence}ts\nq\n${fence}   \n`, [true]],
    ['1-space indented fence', ` ${fence}ts\nq\n${fence}\n`, [true]],
    ['3-space indented fence', `   ${fence}ts\nq\n   ${fence}\n`, [true]],
    ['empty closed block', `${fence}ts\n${fence}\n`, [true]],
    ['two closed blocks', `${fence}a\n1\n${fence}\n\n${fence}b\n2\n${fence}\n`, [true, true]],
    ['nested list, unclosed, deep', `1. a\n   - b\n\n     ${fence}ts\n     q\n`, [false]],
  ];

  for (const [name, source, expected] of cases) {
    it(name, () => {
      expect(parseReply(source).map((b) => !b.truncated)).toEqual(expected);
    });
  }

  it('a 4-space-indented fence is an indented code block, not a fence', () => {
    expect(parseReply(`    ${fence}ts\n    q\n    ${fence}\n`)).toHaveLength(0);
  });

  it('a blockquote fence keeps its relative indentation once the prefix is stripped', () => {
    const [block] = parseReply(`> ${fence}js\n> const a = 1;\n>   indented\n> ${fence}\n`);
    expect(block.content).toBe('const a = 1;\n  indented\n');
  });

  it('a naive line scanner would see zero fences in the two dominant shapes', () => {
    // Kept as a standing reminder of why markdown-it is a dependency: this is
    // the whole justification, in two lines.
    const naive = (s: string) => (s.match(/^```/gm) ?? []).length;
    expect(naive(`- step\n\n  ${fence}ts\n  const a=1;\n  ${fence}\n`)).toBe(0);
    expect(naive('~~~ts\nq\n~~~\n')).toBe(0);
    expect(parseReply(`- step\n\n  ${fence}ts\n  const a=1;\n  ${fence}\n`)).toHaveLength(1);
    expect(parseReply('~~~ts\nq\n~~~\n')).toHaveLength(1);
  });
});

describe('info string unescaping', () => {
  it('resolves a backslash escape', () => {
    const [b] = parseReply(`${fence}ts title="src/app\\_v2.ts"\nq\n${fence}\n`);
    expect(b.path).toBe('src/app_v2.ts');
  });

  it('resolves an HTML entity', () => {
    const [b] = parseReply(`${fence}ts title="src&#47;app.ts"\nq\n${fence}\n`);
    expect(b.path).toBe('src/app.ts');
  });
});

describe('path recovery ladder', () => {
  const wrap = (head: string, body = 'const a = 1;') => `${head}${fence}ts\n${body}\n${fence}\n`;

  it('P1 info attribute', () => {
    const [b] = parseReply(`${fence}ts title="src/app.ts"\nq\n${fence}\n`);
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'info-attribute']);
  });

  it('P2 info string is the path', () => {
    const [b] = parseReply(`${fence}src/app.ts\nq\n${fence}\n`);
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'info-path']);
  });

  it('P3 filepath: comment — Copilot’s own convention', () => {
    const [b] = parseReply(wrap('', '// filepath: src/app.ts\nconst a = 1;'));
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'filepath-comment']);
  });

  it('P3 accepts a # prefix, which Copilot’s reader also does', () => {
    const [b] = parseReply(`${fence}py\n# filepath: app/main.py\nx = 1\n${fence}\n`);
    expect(b.path).toBe('app/main.py');
  });

  it('P4 bare path comment', () => {
    const [b] = parseReply(wrap('', '// src/util/parse.ts\nconst a = 1;'));
    expect([b.path, b.pathSource]).toEqual(['src/util/parse.ts', 'path-comment']);
  });

  it('P5d Aider’s bare first line, tagged as coming from INSIDE the block', () => {
    const [b] = parseReply(`${fence}\nsrc/app.ts\n${fence}\n`);
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'first-line']);
  });

  it('P5a bold line before the fence', () => {
    const [b] = parseReply(wrap('**src/app.ts**\n\n'));
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'bold-line']);
  });

  it('P5b backticked line before the fence', () => {
    const [b] = parseReply(wrap('`src/app.ts`\n\n'));
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'code-line']);
  });

  it('P5c heading before the fence', () => {
    const [b] = parseReply(wrap('### src/app.ts\n\n'));
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'heading-line']);
  });

  it('P5e === separator ===', () => {
    const [b] = parseReply(wrap('=== src/app.ts ===\n\n'));
    expect([b.path, b.pathSource]).toEqual(['src/app.ts', 'separator-line']);
  });

  it('a bold line is classified as bold, NOT as a separator', () => {
    /*
     * Written as `[=\-*#~]{2,}` the separator pattern swallows `**src/app.ts**`
     * and reclassifies every bold line. That is precisely how a research pass
     * came to report thirty-five separators in a corpus that contained none —
     * the delimiter class must be `=` only.
     */
    const [b] = parseReply(wrap('**src/app.ts**\n\n'));
    expect(b.pathSource).toBe('bold-line');
  });

  it('does not scan sentences for path-shaped words', () => {
    const [b] = parseReply(wrap('Then call cv2.erode on the mask.\n\n'));
    expect(b.path).toBeNull();
  });

  it('most blocks have no recoverable path, and that is the normal case', () => {
    const [b] = parseReply(`Here you go:\n\n${fence}ts\nconst a = 1;\n${fence}\n`);
    expect([b.path, b.pathSource]).toEqual([null, 'none']);
  });

  it('flags a language/extension disagreement without refusing it', () => {
    const [b] = parseReply(`**src/app.py**\n\n${fence}ts\nq\n${fence}\n`);
    expect([b.path, b.languageMismatch]).toEqual(['src/app.py', true]);
  });

  it('does not flag agreement', () => {
    const [b] = parseReply(`**src/app.ts**\n\n${fence}ts\nq\n${fence}\n`);
    expect(b.languageMismatch).toBe(false);
  });
});

describe('the <pathlike> gate', () => {
  // These are the strings that make the difference between recovering a path
  // and writing a method call into somebody's project as a file.
  const negatives = [
    'cv2.erode', 'json.load', 'PIL.Image', 'Newtonsoft.Json', 'time.sleep',
    'transaction.update', 'layers.20.attention.wq.weight', 'np.array', 'os.path',
  ];
  for (const n of negatives) {
    it(`refuses ${n}`, () => expect(pathlike(n).ok).toBe(false));
  }

  const positives: [string, string][] = [
    ['src/app.ts', 'has-slash'],
    ['app.ts', 'known-extension'],
    ['.eslintrc.js', 'known-extension'],
    ['..eslintrc.js', 'known-extension'],
    ['Dockerfile', 'known-extension'],
    ['main.py', 'known-extension'],
  ];
  for (const [p, because] of positives) {
    it(`accepts ${p}`, () => expect(pathlike(p)).toMatchObject({ ok: true, because }));
  }

  it('accepts an unusual extension only when the folder actually has that file', () => {
    expect(pathlike('build.gradle').ok).toBe(false);
    expect(pathlike('build.gradle', { basenames: new Set(['build.gradle']) })).toMatchObject({
      ok: true,
      because: 'in-your-folder',
    });
  });

  it('strips one trailing colon, which real replies write', () => {
    expect(pathlike('src/app.ts:').path).toBe('src/app.ts');
  });
});

describe('duplicates and the filepath header', () => {
  it('keeps the LAST block for a path, not the first', () => {
    const reply =
      `**src/a.ts**\n\n${fence}ts\nfirst\n${fence}\n\n` +
      `Oops, corrected:\n\n**src/a.ts**\n\n${fence}ts\nsecond\n${fence}\n`;
    const kept = collapseDuplicates(parseReply(reply));
    expect(kept).toHaveLength(1);
    expect(kept[0].content.trim()).toBe('second');
  });

  it('keeps every unassigned block, since they are not duplicates of anything', () => {
    const reply = `${fence}\na\n${fence}\n\n${fence}\nb\n${fence}\n`;
    expect(collapseDuplicates(parseReply(reply))).toHaveLength(2);
  });

  it('strips the filepath marker it emitted itself, so it cannot accumulate', () => {
    expect(stripPathHeader('// filepath: src/a.ts\nconst a = 1;\n', 'src/a.ts', 'filepath-comment')).toBe('const a = 1;\n');
    expect(stripPathHeader('# filepath: a.py\n\nx = 1\n', 'a.py', 'filepath-comment')).toBe('x = 1\n');
  });

  it('leaves a comment that merely mentions a different file exactly where it was', () => {
    const content = '// filepath: src/other.ts\nconst a = 1;\n';
    expect(stripPathHeader(content, 'src/a.ts', 'filepath-comment')).toBe(content);
  });

  it('strips a BARE first-line path, which is a syntax error in every language', () => {
    /*
     * Aider's convention is "First line: the filename with any originally
     * provided path; no extra markup, punctuation, comments, etc." — so the line
     * is metadata and is NOT part of the file. Leaving it writes a file whose
     * first line is a syntax error, and the browser dry-run produced exactly
     * that: a created `src/validate.js` beginning with the text
     * `src/validate.js`.
     */
    expect(stripPathHeader('src/validate.js\nconst MAX = 200;\n', 'src/validate.js', 'first-line')).toBe('const MAX = 200;\n');
  });

  it('LEAVES an ordinary path comment alone, because that is somebody’s code', () => {
    // `// src/app.ts` is legal in its language and people write it deliberately.
    // Removing it would be editing the file rather than placing it.
    const commented = '// src/app.ts\nconst a = 1;\n';
    expect(stripPathHeader(commented, 'src/app.ts', 'path-comment')).toBe(commented);
  });
});

describe('resource limits', () => {
  it('refuses a block larger than the cap rather than holding it', () => {
    const huge = 'A'.repeat(2000);
    const reply = `${fence}ts\n${huge}\n${fence}\n`;
    expect(parseReply(reply, { maxBlockBytes: 100 })).toHaveLength(0);
    expect(parseReply(reply, { maxBlockBytes: 10_000 })).toHaveLength(1);
  });

  it('caps the number of blocks, so a 5,000-block reply cannot lock the interface', () => {
    const reply = Array.from({ length: 60 }, (_, i) => `${fence}\nb${i}\n${fence}\n`).join('\n');
    expect(parseReply(reply, { maxBlocks: 10 })).toHaveLength(10);
  });
});
