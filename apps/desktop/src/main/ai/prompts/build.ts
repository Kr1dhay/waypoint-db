// Codegen: content/**/*.md -> content.generated.ts
//
// Run with `pnpm prompts:build`; `--check` verifies the committed generated
// file is current without writing (what CI runs).
//
// Why generate rather than read the markdown at runtime: these prompts are
// loaded by several module loaders — the electron-vite main bundle (Rollup,
// shipped inside an asar), tsx, vitest and `tsc --noEmit`. A `?raw` import is
// invisible to tsx and undeclared in electron-vite/node's types; a
// readFileSync needs a path resolution per loader and an asarUnpack rule. A
// plain .ts module of string literals is the one artifact all of them load
// identically, and it makes a missing fragment a compile error in
// ./manifest.ts rather than a throw mid-turn.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { INCLUDE_PATTERN, PROMPT_VAR_NAMES, SLOT_ORDER, VAR_PATTERN } from './spec';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const CONTENT_DIR = join(HERE, 'content');
const OUT_FILE = join(HERE, 'content.generated.ts');

const frontmatterSchema = z.object({
  slot: z.enum(SLOT_ORDER),
  // Omitted entirely when a fragment interpolates nothing, which is most of
  // them — an empty `vars: []` line would just be noise in every file.
  vars: z.array(z.enum(PROMPT_VAR_NAMES)).default([]),
});

interface ParsedFragment {
  id: string;
  slot: string;
  vars: string[];
  body: string;
}

/** Every .md under content/, as ids relative to it ("base/product"). */
function listFragmentFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listFragmentFiles(full, `${prefix}${entry}/`));
    } else if (entry.endsWith('.md')) {
      out.push(`${prefix}${entry.slice(0, -'.md'.length)}`);
    }
  }
  return out;
}

/**
 * A partial — a `_`-prefixed file — is wording shared between fragments,
 * spliced in with `{{> base/_staleness}}`. It has no frontmatter and no slot,
 * and never appears in FRAGMENTS on its own.
 *
 * This is what ../book/prompt/sharedSections.ts's `editingSection()` did in
 * TypeScript: the staleness rule is written once, so it cannot be present in
 * the safety book's prompt and quietly missing from the python book's.
 */
function isPartial(id: string): boolean {
  return id.split('/').at(-1)!.startsWith('_');
}

/** Splices `{{> id}}` includes in, recursively, refusing to loop. */
function expandIncludes(body: string, id: string, seen: readonly string[] = []): string {
  return body.replace(INCLUDE_PATTERN, (_match, target: string) => {
    if (!isPartial(target)) {
      throw new Error(`${id}.md: includes "${target}", which is not a partial (partials are _-prefixed).`);
    }
    if (seen.includes(target)) {
      throw new Error(`${id}.md: include cycle — ${[...seen, target].join(' -> ')}`);
    }
    let raw: string;
    try {
      raw = readFileSync(join(CONTENT_DIR, `${target}.md`), 'utf8');
    } catch {
      throw new Error(`${id}.md: includes "${target}", but content/${target}.md does not exist.`);
    }
    return expandIncludes(raw.trim(), id, [...seen, target]);
  });
}

// A deliberately tiny YAML subset — `key: scalar` and `key: [a, b]` — rather
// than a gray-matter dependency. The frontmatter here is two keys with a
// closed set of legal values, both of which zod then validates properly; a
// YAML parser would buy nothing and add a runtime dep to the main process.
function parseFrontmatter(raw: string, id: string): { data: unknown; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
  if (!match) {
    throw new Error(`${id}.md: missing the leading --- frontmatter block.`);
  }
  const [, head, body] = match;
  const data: Record<string, unknown> = {};

  for (const line of head.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const kv = /^([a-zA-Z][a-zA-Z0-9_]*):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`${id}.md: cannot parse frontmatter line: ${line}`);
    const [, key, rawValue] = kv;
    const value = rawValue.trim();
    data[key] = value.startsWith('[')
      ? value
          .slice(1, value.endsWith(']') ? -1 : undefined)
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0)
      : value;
  }

  return { data, body };
}

function parseFragment(id: string): ParsedFragment {
  const raw = readFileSync(join(CONTENT_DIR, `${id}.md`), 'utf8');
  const { data, body: rawBody } = parseFrontmatter(raw, id);
  // Includes are resolved before var checking, so a partial's {{dialect}}
  // counts against the vars its includer declares — there is one place per
  // fragment where the full var set is visible.
  const body = expandIncludes(rawBody, id);

  const parsed = frontmatterSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`${id}.md: invalid frontmatter — ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }

  const trimmed = body.trim();
  if (trimmed.length === 0) {
    // The old pipeline threw on an empty section at compose time
    // (book/prompt/pipeline.ts:86) — mid-turn, in front of a user. Catching
    // it here moves that failure to the build.
    throw new Error(`${id}.md: body is empty — every fragment must say something.`);
  }

  // The declared vars and the vars actually used must agree exactly, in both
  // directions: an undeclared {{x}} would throw at compose time, and a
  // declared-but-unused var is a rename that only got half done.
  const used = new Set<string>();
  for (const [, name] of trimmed.matchAll(VAR_PATTERN)) used.add(name);

  const declared = new Set(parsed.data.vars);
  const undeclared = [...used].filter((name) => !declared.has(name as never));
  const unused = [...declared].filter((name) => !used.has(name));

  if (undeclared.length > 0) {
    throw new Error(`${id}.md: uses {{${undeclared.join('}}, {{')}}} but does not declare it in \`vars:\`.`);
  }
  if (unused.length > 0) {
    throw new Error(`${id}.md: declares vars [${unused.join(', ')}] that the body never uses.`);
  }

  return { id, slot: parsed.data.slot, vars: parsed.data.vars, body: trimmed };
}

/** Escapes a body for embedding in a TS template literal. */
function asTemplateLiteral(body: string): string {
  return body.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function render(fragments: ParsedFragment[]): string {
  const entries = fragments
    .map((fragment) => {
      const vars = fragment.vars.map((name) => `'${name}'`).join(', ');
      return [
        `  '${fragment.id}': {`,
        `    slot: '${fragment.slot}',`,
        `    vars: [${vars}],`,
        `    body: \`${asTemplateLiteral(fragment.body)}\`,`,
        `  },`,
      ].join('\n');
    })
    .join('\n');

  return `// GENERATED FILE — DO NOT EDIT.
//
// Source of truth: ./content/**/*.md
// Regenerate with: pnpm --filter ai-database prompts:build
// CI verifies this file is current via: pnpm --filter ai-database prompts:check
//
// Its only import is a type from ./spec, which imports nothing — so ./build.ts
// can regenerate this file from a clean checkout without it having to already
// be valid, and there is no cycle back through the pipeline.
import type { PromptFragment } from './spec';

export const FRAGMENTS = {
${entries}
} as const satisfies Record<string, PromptFragment>;

/** Every fragment id that exists. Referencing a missing one is a type error. */
export type FragmentId = keyof typeof FRAGMENTS;
`;
}

function main(): void {
  const check = process.argv.includes('--check');
  const ids = listFragmentFiles(CONTENT_DIR);

  if (ids.filter((id) => !isPartial(id)).length === 0) {
    throw new Error(`No .md fragments found under ${relative(process.cwd(), CONTENT_DIR)}${sep}`);
  }

  const fragments = ids.filter((id) => !isPartial(id)).map(parseFragment);

  // Two fragments filling the same slot in the same variant is caught in
  // ./render.ts (which knows the variant); a duplicate id cannot happen since
  // ids are file paths. What is worth reporting here is the slot census, so a
  // slot that nothing fills anywhere is visible.
  const rendered = render(fragments);

  if (check) {
    let current: string;
    try {
      current = readFileSync(OUT_FILE, 'utf8');
    } catch {
      throw new Error('content.generated.ts does not exist. Run `pnpm prompts:build`.');
    }
    if (current !== rendered) {
      throw new Error(
        'content.generated.ts is stale — content/**/*.md has changed since it was generated.\n' +
          'Run `pnpm --filter ai-database prompts:build` and commit the result.',
      );
    }
    console.log(`prompts: ${fragments.length} fragments, content.generated.ts is current.`);
    return;
  }

  writeFileSync(OUT_FILE, rendered, 'utf8');
  console.log(`prompts: wrote content.generated.ts (${fragments.length} fragments).`);
}

try {
  main();
} catch (err) {
  console.error(`prompts:build failed — ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
