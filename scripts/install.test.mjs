#!/usr/bin/env node
/**
 * Proves the installer's promises on throwaway repositories: a fresh install works,
 * an update moves untouched files, and a local edit is never lost unasked.
 *
 * Each case gets its own committed copy of this checkout to install from, so upstream
 * can be changed and committed inside a case.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CAPS = 'scripts/caps.mjs';
const PANEL = '.claude/skills/panel/SKILL.md';

function sh(cwd, command, ...args) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

function commit(dir) {
  sh(dir, 'git', 'add', '-A');
  const r = sh(dir, 'git', '-c', 'user.name=t', '-c', 'user.email=t@t.io', 'commit', '-qm', 'x');
  assert.equal(r.code, 0, r.out);
}

function world() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'install-')));
  const source = join(dir, 'source');
  const target = join(dir, 'target');
  for (const part of ['docs', 'rules', 'scripts', 'skills']) {
    cpSync(join(CHECKOUT, part), join(source, part), { recursive: true });
  }
  mkdirSync(target);
  for (const repo of [source, target]) sh(repo, 'git', 'init', '-q', '-b', 'main');
  commit(source);
  return {
    dir, source, target,
    read: (path) => readFileSync(join(target, path), 'utf8'),
    receipt: () => JSON.parse(readFileSync(join(target, '.cdcstack/receipt.json'), 'utf8')),
    release: (path, text) => { appendFileSync(join(source, path), text); commit(source); },
    install: (...flags) => sh(dir, process.execPath, join(source, 'scripts/install.mjs'), target, ...flags),
  };
}

function ok(result) {
  assert.equal(result.code, 0, result.out);
  return result;
}

function refused(result, pattern) {
  assert.equal(result.code, 1, result.out);
  assert.match(result.out, pattern);
}

const cases = {
  'a fresh install leaves only the product number for caps to refuse'(w) {
    assert.match(ok(w.install()).out, /wrote +CLAUDE\.md/);
    sh(w.target, 'git', 'add', '-A');
    const caps = sh(w.target, process.execPath, CAPS);
    assert.match(caps.out, /cap:product-latency/);
    assert.match(caps.out, /\n1 violation\./);
    assert.match(caps.out, /skills: 4/);
    ok(sh(w.target, process.execPath, 'scripts/issue.mjs', 'check'));
    assert.ok(lstatSync(join(w.target, 'CLAUDE.md')).isSymbolicLink());
    assert.match(w.read('CLAUDE.md'), /BEGIN CDCSTACK/);
    assert.equal(w.receipt().resolved_commit, sh(w.source, 'git', 'rev-parse', 'HEAD').out.trim());
  },
  'a second run changes nothing'(w) {
    ok(w.install());
    commit(w.target);
    ok(w.install());
    assert.equal(sh(w.target, 'git', 'status', '--porcelain').out, '');
  },
  'an update moves untouched files and leaves the filled-in rules'(w) {
    ok(w.install());
    writeFileSync(join(w.target, 'rules/RULES.md'), 'ours\n');
    w.release(CAPS, '// v2\n');
    w.release('rules/RULES.md', 'v2\n');
    ok(w.install());
    assert.match(w.read(CAPS), /\/\/ v2\n$/);
    assert.equal(w.read('rules/RULES.md'), 'ours\n');
  },
  'a local edit refuses the whole update'(w) {
    ok(w.install());
    appendFileSync(join(w.target, CAPS), '// ours\n');
    w.release(CAPS, '// v2\n');
    w.release('docs/issues.md', 'v2\n');
    commit(w.target);
    refused(w.install(), /scripts\/caps\.mjs[\s\S]*Nothing was written/);
    assert.equal(sh(w.target, 'git', 'status', '--porcelain').out, '');
  },
  '--keep-local keeps the edit, updates the rest, and still protects it next time'(w) {
    ok(w.install());
    appendFileSync(join(w.target, CAPS), '// ours\n');
    w.release(CAPS, '// v2\n');
    w.release('docs/issues.md', 'v2\n');
    ok(w.install('--keep-local'));
    assert.match(w.read(CAPS), /\/\/ ours\n$/);
    assert.match(w.read('docs/issues.md'), /v2\n$/);
    refused(w.install(), /scripts\/caps\.mjs/);
  },
  '--overwrite-local takes the cdcstack version'(w) {
    ok(w.install());
    appendFileSync(join(w.target, CAPS), '// ours\n');
    ok(w.install('--overwrite-local'));
    assert.doesNotMatch(w.read(CAPS), /\/\/ ours/);
  },
  'a deleted skill is not quietly restored'(w) {
    ok(w.install());
    rmSync(join(w.target, PANEL));
    refused(w.install(), /panel/);
    ok(w.install('--keep-local'));
    assert.ok(!existsSync(join(w.target, PANEL)));
  },
  'a skill removed upstream is removed here'(w) {
    ok(w.install());
    rmSync(join(w.source, 'skills/panel'), { recursive: true });
    commit(w.source);
    ok(w.install());
    assert.ok(!existsSync(join(w.target, PANEL)));
    assert.ok(!(PANEL in w.receipt().files));
  },
  'a file that was there first is not overwritten'(w) {
    mkdirSync(join(w.target, 'scripts'));
    writeFileSync(join(w.target, CAPS), 'theirs\n');
    refused(w.install(), /scripts\/caps\.mjs/);
    assert.ok(!existsSync(join(w.target, 'rules')));
  },
  'a hand-written receipt marks its adapted files as edited'(w) {
    ok(w.install());
    const receipt = w.receipt();
    const upstream = receipt.files[CAPS];
    receipt.local_adaptations = { [CAPS]: { upstream_sha256: upstream } };
    appendFileSync(join(w.target, CAPS), '// ours\n');
    receipt.files[CAPS] = createHash('sha256').update(w.read(CAPS)).digest('hex');
    writeFileSync(join(w.target, '.cdcstack/receipt.json'), JSON.stringify(receipt));
    refused(w.install(), /scripts\/caps\.mjs/);
  },
  'existing agent instructions keep their text and an existing block'(w) {
    writeFileSync(join(w.target, 'AGENTS.md'), '# Mine\n');
    writeFileSync(join(w.target, 'CLAUDE.md'), '@AGENTS.md\n');
    ok(w.install());
    assert.match(w.read('AGENTS.md'), /^# Mine\n\n<!-- BEGIN CDCSTACK/);
    assert.equal(w.read('CLAUDE.md'), '@AGENTS.md\n');
    const reworded = w.read('AGENTS.md').replace('Before handing off changes', 'Before pushing');
    writeFileSync(join(w.target, 'AGENTS.md'), reworded);
    ok(w.install());
    assert.equal(w.read('AGENTS.md'), reworded);
  },
  'a symlink out of the repository is refused'(w) {
    mkdirSync(join(w.dir, 'home'));
    symlinkSync(join(w.dir, 'home'), join(w.target, '.claude'));
    refused(w.install(), /outside the repository/);
    assert.ok(!existsSync(join(w.target, 'scripts')));
  },
  'an uncommitted source is refused'(w) {
    appendFileSync(join(w.source, CAPS), '// dirty\n');
    refused(w.install(), /uncommitted changes/);
  },
  'a target outside git is refused'(w) {
    rmSync(join(w.target, '.git'), { recursive: true });
    refused(w.install(), /not in a git repository/);
  },
};

let failed = 0;
for (const [name, test] of Object.entries(cases)) {
  const w = world();
  try {
    test(w);
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n${String(error.stack).split('\n').map((l) => '      | ' + l).join('\n')}`);
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
}
const total = Object.keys(cases).length;
console.log(`\n${total - failed}/${total} passed`);
process.exitCode = failed ? 1 : 0;
