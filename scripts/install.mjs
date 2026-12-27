#!/usr/bin/env node
/**
 * cdcstack install — copy this checkout's rules, tools and skills into a repository,
 * or update a repository that already has them.
 *
 *   node scripts/install.mjs <repository> [--keep-local | --overwrite-local]
 *
 * .cdcstack/receipt.json records the hash of every file as installed. An update
 * replaces a file only while it still matches that hash, so a local edit is never
 * lost without being asked for. Every decision is made before the first write, and
 * the receipt is written last: an interrupted run is finished by running it again.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'https://github.com/ccheever/cdcstack';
const RECEIPT = '.cdcstack/receipt.json';
const SKILL_DIRS = ['.agents/skills', '.claude/skills'];

// The project fills these in and owns them from then on. Updates never touch them.
const TEMPLATES = ['rules/RULES.md', 'rules/NOT-DOING.md'];
const TOOLS = ['docs/issues.md', 'scripts/caps.mjs', 'scripts/caps.test.mjs', 'scripts/issue.mjs'];

const BEGIN = '<!-- BEGIN CDCSTACK MANAGED BLOCK -->';
const END = '<!-- END CDCSTACK MANAGED BLOCK -->';
const BLOCK = `${BEGIN}
Read [the rules](rules/RULES.md) and [the scope fence](rules/NOT-DOING.md) before making
substantial changes. This repo uses [cdcstack](${ORIGIN}).
Adding process apparatus needs explicit human approval under the rules.

Before handing off changes, run \`node scripts/caps.mjs\` and \`node scripts/issue.mjs check\`.
Both count tracked files, so \`git add\` new files first.

Use filesystem issues: \`node scripts/issue.mjs new "Title" --systems "Area"\`. Close with
\`node scripts/issue.mjs close issues/<file>.md --resolution "..."\`, never a bare \`git mv\`.
Format: [docs/issues.md](docs/issues.md).

Skills on demand: \`style\` for structural code changes, \`panel\` for consequential
directional decisions. Neither is required for routine work.
${END}`;

const USAGE = 'usage: node scripts/install.mjs <repository> [--keep-local | --overwrite-local]';

class Refusal extends Error {}

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** The pinned revision. Uncommitted edits have no commit to pin, so they refuse. */
function sourceRevision() {
  const commit = git(SOURCE, 'rev-parse', 'HEAD');
  if (!commit || git(SOURCE, 'rev-parse', '--show-toplevel') !== realpathSync(SOURCE)) {
    throw new Refusal(`Run this from a git clone of ${ORIGIN}; the receipt records its commit.`);
  }
  if (git(SOURCE, 'status', '--porcelain') !== '') {
    throw new Refusal(`${SOURCE} has uncommitted changes, so no commit describes what would be installed.`);
  }
  return { commit, tag: git(SOURCE, 'describe', '--tags', '--exact-match') };
}

/** Installed path -> path in this checkout. */
function manifest() {
  const files = Object.fromEntries(TOOLS.map((path) => [path, path]));
  for (const name of readdirSync(join(SOURCE, 'skills'))) {
    for (const dir of SKILL_DIRS) files[`${dir}/${name}/SKILL.md`] = `skills/${name}/SKILL.md`;
  }
  return files;
}

function readReceipt(root) {
  const path = join(root, RECEIPT);
  if (!existsSync(path)) return null;
  try {
    const receipt = JSON.parse(readFileSync(path, 'utf8'));
    if (receipt.files && typeof receipt.files === 'object') return receipt;
  } catch { /* refused below */ }
  throw new Refusal(`${RECEIPT} is unreadable, so local edits cannot be told from old versions.`);
}

/** Refuse a path that a symlink or a hand-edited receipt would take outside the repository. */
function assertInside(root, path) {
  let existing = resolve(root, path);
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
  const real = existsSync(existing) ? realpathSync(existing) : null;
  if (real !== root && !real?.startsWith(root + sep)) {
    throw new Refusal(`${path} resolves outside the repository.`);
  }
}

/** Sort every managed file into write, remove, same or edited, without touching any. */
function plan(root, files, receipt) {
  const actions = { write: [], remove: [], same: [], edited: [] };
  for (const path of new Set([...Object.keys(files), ...Object.keys(receipt?.files ?? {})])) {
    if (TEMPLATES.includes(path)) continue;
    assertInside(root, path);
    // Receipts written by hand before this installer record an adapted file's own hash
    // here and the upstream hash beside it; only the latter says the file was edited.
    const base = receipt?.local_adaptations?.[path]?.upstream_sha256 ?? receipt?.files[path];
    const target = join(root, path);
    const current = existsSync(target) ? sha(target) : undefined;
    const next = files[path] && sha(join(SOURCE, files[path]));
    if (current === next) actions.same.push(path);
    else if (current !== base) actions.edited.push(path);
    else actions[next ? 'write' : 'remove'].push(path);
  }
  return actions;
}

/** The agent instruction files to change, as [path, new text]. */
function instructionEdits(root) {
  const present = ['AGENTS.md', 'CLAUDE.md'].filter((path) => existsSync(join(root, path)));
  if (present.length === 0) return [['AGENTS.md', `# Working on this repository\n\n${BLOCK}\n`]];
  const seen = new Set();
  const edits = [];
  for (const path of present) {
    assertInside(root, path);
    const real = realpathSync(join(root, path));
    const text = readFileSync(real, 'utf8');
    // A CLAUDE.md that links to or imports AGENTS.md already carries the block.
    if (seen.has(real) || (path === 'CLAUDE.md' && seen.size > 0 && text.includes('AGENTS.md'))) continue;
    seen.add(real);
    const begin = text.indexOf(BEGIN);
    const end = text.indexOf(END);
    if (begin === -1 && end === -1) edits.push([path, `${text.trimEnd()}\n\n${BLOCK}\n`]);
    // A block already there may hold project wording; the project keeps it.
    else if (begin === -1 || end < begin) throw new Refusal(`${path} has a broken cdcstack managed block.`);
  }
  return edits;
}

export function install(target, { keepLocal = false, overwriteLocal = false } = {}) {
  const top = git(target, 'rev-parse', '--show-toplevel');
  if (!top) throw new Refusal(`${target} is not in a git repository. Run git init there first.`);
  const root = realpathSync(top);
  if (root === realpathSync(SOURCE)) throw new Refusal('The target is this cdcstack checkout.');

  const revision = sourceRevision();
  const files = manifest();
  const receipt = readReceipt(root);
  const actions = plan(root, files, receipt);
  const templates = TEMPLATES.filter((path) => !existsSync(join(root, path)));
  for (const path of [...templates, RECEIPT]) assertInside(root, path);
  const edits = instructionEdits(root);

  if (actions.edited.length > 0 && !keepLocal && !overwriteLocal) {
    throw new Refusal([
      'These files differ from both the installed and the new version:',
      ...actions.edited.map((path) => `  ${path}`),
      'Nothing was written. Run again with --keep-local to leave them as they are, or',
      '--overwrite-local to replace them with the cdcstack version.',
    ].join('\n'));
  }
  if (overwriteLocal) {
    for (const path of actions.edited.splice(0)) actions[files[path] ? 'write' : 'remove'].push(path);
  }

  const put = (path, from) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    copyFileSync(join(SOURCE, from), join(root, path));
  };
  for (const path of actions.write) put(path, files[path]);
  for (const path of actions.remove) rmSync(join(root, path));
  for (const path of templates) put(path, path);
  for (const [path, text] of edits) writeFileSync(join(root, path), text);
  const changed = edits.map(([path]) => path);
  if (!lstatSync(join(root, 'CLAUDE.md'), { throwIfNoEntry: false })) {
    symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
    changed.push('CLAUDE.md');
  }

  // A kept local edit records the version it was offered, so it still reads as edited
  // next time. One that upstream removed leaves the receipt and becomes the project's.
  const record = {
    schema_version: 1,
    origin: ORIGIN,
    tag: revision.tag,
    resolved_commit: revision.commit,
    hash_algorithm: 'sha256',
    files: Object.fromEntries(Object.entries(files).sort().map(([path, from]) => [path, sha(join(SOURCE, from))])),
  };
  mkdirSync(join(root, dirname(RECEIPT)), { recursive: true });
  writeFileSync(join(root, RECEIPT), `${JSON.stringify(record, null, 2)}\n`);
  return { root, revision, updated: receipt !== null, actions, templates, edits: changed };
}

function main(argv) {
  const flags = argv.filter((arg) => arg.startsWith('-'));
  const targets = argv.filter((arg) => !arg.startsWith('-'));
  const keepLocal = flags.includes('--keep-local');
  const overwriteLocal = flags.includes('--overwrite-local');
  if (targets.length !== 1 || flags.length > 1 || (flags.length === 1 && !keepLocal && !overwriteLocal)) {
    console.error(USAGE);
    return 2;
  }
  let result;
  try {
    result = install(resolve(targets[0]), { keepLocal, overwriteLocal });
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(error.message);
    return 1;
  }
  const { root, revision, updated, actions, templates, edits } = result;
  console.log(`cdcstack ${revision.tag ?? revision.commit.slice(0, 10)} ${updated ? 'updated' : 'installed'} in ${root}\n`);
  for (const [label, paths] of [
    ['wrote', [...actions.write, ...templates, ...edits]], ['removed', actions.remove], ['kept local', actions.edited],
  ]) {
    for (const path of paths) console.log(`  ${label.padEnd(10)}  ${path}`);
  }
  console.log(`  ${actions.same.length} already current`);
  if (templates.length > 0) {
    console.log(`\nNext:
  1. Fill in ${templates.join(' and ')}. caps fails until the product number is named.
  2. Install LLP: have an agent follow skills/llp-adopt/SKILL.md from ccheever/llp.
  3. Run scripts/caps.mjs and scripts/issue.mjs check inside one of your blocking checks.`);
  }
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
