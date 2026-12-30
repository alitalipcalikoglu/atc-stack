import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';
import { InstallMode } from '../src/install-mode.js';
import { SERVICES } from '../src/manifest.js';
import { GitWorkspace } from './fixtures/git-workspace.js';

const base = mkdtempSync(join(tmpdir(), 'atc-upgrade-git-'));
after(() => rmSync(base, { recursive: true, force: true }));
const PUBLIC = { host: '10.9.8.7', local: false };

const edit = (/** @type {string} */ root, /** @type {string} */ id, /** @type {(e: EnvFile) => void} */ change) => {
  const path = join(root, id, '.env');
  const e = EnvFile.load(path);
  change(e);
  writeFileSync(path, e.toString());
};

/** The keys whose value differs, per service. @param {Record<string, string>} before @param {Record<string, string>} after_ */
const changedKeys = (before, after_) => SERVICES.flatMap(({ id }) => {
  const [a, b] = [before[id], after_[id]].map((text) => EnvFile.parse(text).toObject());
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => `${id} ${k}`);
});

for (const [name, argv] of /** @type {const} */ ([
  ['upgrade without flags', []],
  // A stack up to 1.46 starts the updated checkout with the defaults of its own command line.
  ['the second half, started by a stack of 1.46', ['--continue', '--host', '127.0.0.1']],
])) {
  test(`${name} keeps a --public installation as it is: only the intended keys change`, async () => {
    const ws = await GitWorkspace.create(base, { setup: PUBLIC });
    edit(ws.root, 'atc-search', (e) => e.set('HOST', '127.0.0.1'));
    await ws.stack.setup();
    // As 1.46 left it: no record of the mode, hop counts, a default this release moved, a knob it adds.
    edit(ws.root, 'atc-console', (e) => { e.lines = e.lines.filter((l) => !l.startsWith(InstallMode.MARK)); });
    for (const s of SERVICES) edit(ws.root, s.id, (e) => { e.lines = e.lines.filter((l) => !l.startsWith('# set by atc-stack')); e.delete('TRUSTED_PROXIES').set('TRUST_PROXY_HOPS', '0'); });
    edit(ws.root, 'atc-notify', (e) => e.set('MAX_ATTEMPTS', '8').delete('SOFT_BOUNCE_WINDOW_DAYS'));
    if (argv.length) { ws.git('atc-stack', 'fetch', '-q', 'origin', 'main', '--tags'); ws.git('atc-stack', 'merge', '-q', '--ff-only', 'v1.1.0'); ws.ids.filter((id) => id !== 'atc-stack').forEach((id) => ws.git(id, 'fetch', '-q', 'origin', 'main', '--tags')); }
    const before = ws.envs();
    assert.equal(await ws.upgrade([...argv]), 0);
    assert.deepEqual(ws.heads(), ws.commits['1.1.0']);
    assert.deepEqual(changedKeys(before, ws.envs()).sort(), [
      ...SERVICES.flatMap((s) => [`${s.id} TRUSTED_PROXIES`, `${s.id} TRUST_PROXY_HOPS`]),
      'atc-notify MAX_ATTEMPTS', 'atc-notify SOFT_BOUNCE_WINDOW_DAYS',
    ].sort());
    for (const next of ws.reexecs) for (const flag of ['--host', '--public', '--local']) assert.ok(!next.includes(flag), `${flag} was not typed`);
  });
}

test('upgrade passes on the mode the operator typed, through both processes', async () => {
  const ws = await GitWorkspace.create(base);
  await ws.upgrade(['--public', '--host', '10.9.8.7']);
  assert.deepEqual(InstallMode.read(ws.root), { ...PUBLIC, installed: true });
  const loopback = await GitWorkspace.create(base, { setup: PUBLIC });
  await loopback.upgrade(['--host', '127.0.0.1']);
  assert.deepEqual(InstallMode.read(loopback.root), { host: '127.0.0.1', local: false, installed: true }, 'typed, unlike the default 1.46 adds');
});
