// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/**
 * The gate that decides whether a string is a FILE PATH or merely a dotted
 * identifier that looks like one.
 *
 * This is the whole difference between a tool that recovers paths and a tool
 * that writes `cv2.erode`, `json.load`, `PIL.Image`, `time.sleep` and
 * `layers.20.attention.wq.weight` into somebody's project as files. Every one of
 * those matches "word characters and dots" — the obvious first attempt — and
 * every one appears in ordinary prose about code.
 */

/**
 * Extensions unfence is willing to believe in without any other evidence.
 *
 * Deliberately not exhaustive. An unknown extension does not mean the path is
 * refused — it means the path needs a `/` in it, or needs to match something
 * that is genuinely in the user's folder. Under-listing costs an assignment
 * click; over-listing writes a file nobody asked for.
 */
export const KNOWN_CODE_EXTENSIONS = new Set([
  // web
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro',
  'html', 'htm', 'css', 'scss', 'sass', 'less', 'styl',
  // data + config
  'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
  'xml', 'csv', 'tsv', 'properties', 'webmanifest', 'graphql', 'gql', 'proto',
  // systems + application
  'py', 'pyi', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'clj', 'cljs',
  'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'm', 'mm', 'swift', 'php', 'cs',
  'fs', 'fsx', 'ex', 'exs', 'erl', 'hs', 'lua', 'pl', 'pm', 'r', 'jl', 'dart',
  'zig', 'nim', 'v', 'sol', 'sql',
  // prose + docs
  'md', 'mdx', 'markdown', 'rst', 'txt', 'adoc',
  // shell (recognised so it can be REFUSED by name later, not so it can be written)
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd',
]);

/**
 * Basenames that are real files with no extension at all. Without these, a
 * perfectly ordinary `Dockerfile` or `Makefile` fails the gate.
 */
export const KNOWN_EXTENSIONLESS = new Set([
  'dockerfile', 'makefile', 'gnumakefile', 'justfile', 'rakefile', 'gemfile',
  'procfile', 'vagrantfile', 'brewfile', 'caddyfile', 'jenkinsfile', 'license',
  'licence', 'readme', 'changelog', 'authors', 'contributing', 'notice', 'copying',
  'codeowners', 'gradlew', 'mvnw',
]);

/**
 * The shape a path may take at all.
 *
 * Word characters, dots, at-signs, plus and hyphen, in slash-separated segments.
 * A space is deliberately absent: real replies do not emit paths with spaces,
 * and allowing them makes every prose sentence a path candidate.
 */
const SHAPE = /^[\w.@+-]+(?:\/[\w.@+-]+)*$/;

export interface PathlikeContext {
  /** Basenames present in the user's folder. The strongest disambiguator there is. */
  readonly basenames?: ReadonlySet<string>;
  /** Full relative paths present in the user's folder. */
  readonly paths?: ReadonlySet<string>;
}

export interface PathlikeResult {
  readonly ok: boolean;
  readonly path: string;
  /** Which of the three qualifying conditions carried it. Shown as evidence. */
  readonly because: 'has-slash' | 'known-extension' | 'in-your-folder' | null;
}

export function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

export function basenameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * Is this string a file path?
 *
 * Shape alone is not enough — `cv2.erode` has the shape. It must ALSO be one of:
 *   (a) contain a `/`             — nothing writes `src/app` by accident
 *   (b) end in a known extension  — `app.ts`, `Dockerfile`
 *   (c) name a file that is genuinely in the folder the user picked
 *
 * (c) is free: the outbound half already enumerated the tree, and it is the
 * only condition that can rescue an unusual extension while still refusing a
 * method call.
 */
export function pathlike(input: string, ctx: PathlikeContext = {}): PathlikeResult {
  const candidate = input.trim().replace(/:$/, '');
  const no: PathlikeResult = { ok: false, path: candidate, because: null };

  if (!candidate || candidate.length > 255) return no;
  if (!SHAPE.test(candidate)) return no;
  // A bare `..`-ish or dot-only string is never a path here; pathsafe refuses it
  // later too, but there is no reason to offer it as a candidate at all.
  if (/(^|\/)\.{1,2}(\/|$)/.test(candidate)) return no;

  if (candidate.includes('/')) return { ok: true, path: candidate, because: 'has-slash' };

  const base = basenameOf(candidate).toLowerCase();
  const ext = extensionOf(candidate);
  const rawExt = candidate.slice(candidate.lastIndexOf('.') + 1);

  /*
   * A no-slash candidate must have an ALL-LOWERCASE extension.
   *
   * This rule was added because the test suite caught `Newtonsoft.Json` being
   * accepted as a file — `.json` is a known extension, and the check was
   * case-insensitive, so a .NET namespace mentioned in prose became a path
   * candidate. `System.Text.Json`, `PIL.Image` and `Google.Protobuf` are the
   * same shape. Real filenames spell their extension in lower case; a
   * capitalised one is nearly always the last segment of a dotted identifier.
   *
   * The cost is a genuinely-named `README.MD`, which then needs the user to
   * assign it — the right direction to be wrong in, since the alternative is
   * inventing a file nobody asked for.
   */
  if (ext && rawExt === rawExt.toLowerCase() && KNOWN_CODE_EXTENSIONS.has(ext)) {
    return { ok: true, path: candidate, because: 'known-extension' };
  }
  if (!ext && KNOWN_EXTENSIONLESS.has(base)) return { ok: true, path: candidate, because: 'known-extension' };

  if (ctx.paths?.has(candidate)) return { ok: true, path: candidate, because: 'in-your-folder' };
  if (ctx.basenames?.has(base)) return { ok: true, path: candidate, because: 'in-your-folder' };

  return no;
}

/**
 * Extensions each fence language plausibly denotes.
 *
 * Used ONLY to downgrade a recovered path to "needs a look" when the two
 * disagree — never to infer a filename from a language. The mapping is not
 * injective (`python` → .py/.pyw/.pyi, `cpp` → .cpp/.cc/.cxx/.h/.hpp, and both
 * `matlab` and `objectivec` claim `.m`), 44.8% of real fences carry no info
 * string at all, and over a thousand `bash` blocks in a real corpus are terminal
 * commands rather than files. Inferring `script.sh` from ```` ```bash ```` and
 * writing it would be invention.
 */
const LANGUAGE_EXTENSIONS: Record<string, string[]> = {
  typescript: ['ts', 'tsx', 'mts', 'cts'], ts: ['ts', 'tsx', 'mts', 'cts'], tsx: ['tsx'],
  javascript: ['js', 'jsx', 'mjs', 'cjs'], js: ['js', 'jsx', 'mjs', 'cjs'], jsx: ['jsx'],
  json: ['json', 'jsonc', 'json5', 'webmanifest'], jsonc: ['json', 'jsonc'],
  html: ['html', 'htm', 'vue', 'svelte', 'astro', 'php', 'erb', 'hbs'],
  css: ['css'], scss: ['scss', 'css'], sass: ['sass', 'scss'], less: ['less'],
  python: ['py', 'pyi', 'pyw'], py: ['py', 'pyi', 'pyw'],
  ruby: ['rb'], go: ['go'], rust: ['rs'], rs: ['rs'],
  java: ['java'], kotlin: ['kt', 'kts'], swift: ['swift'], php: ['php'],
  csharp: ['cs'], 'c#': ['cs'], c: ['c', 'h'], cpp: ['cpp', 'cc', 'cxx', 'h', 'hpp', 'hh'],
  'c++': ['cpp', 'cc', 'cxx', 'h', 'hpp', 'hh'],
  yaml: ['yaml', 'yml'], yml: ['yaml', 'yml'], toml: ['toml'], xml: ['xml', 'svg', 'plist'],
  sql: ['sql'], markdown: ['md', 'mdx', 'markdown'], md: ['md', 'mdx', 'markdown'],
  vue: ['vue'], svelte: ['svelte'], astro: ['astro'], dart: ['dart'], lua: ['lua'],
  sh: ['sh', 'bash'], bash: ['sh', 'bash'], shell: ['sh', 'bash'], zsh: ['zsh', 'sh'],
  dockerfile: [''], make: [''], makefile: [''],
};

/** True when the block's declared language and the recovered extension disagree. */
export function languageDisagrees(info: string, path: string): boolean {
  const lang = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!lang) return false;
  const allowed = LANGUAGE_EXTENSIONS[lang];
  if (!allowed) return false;
  return !allowed.includes(extensionOf(path));
}
