import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { COMMANDS, usage } from '../bin/stack.js';

test('every command the CLI switch knows is in the usage table, and the usage prints each one', () => {
  const source = readFileSync(new URL('../bin/stack.js', import.meta.url), 'utf8');
  const cases = [...source.matchAll(/case '([a-z:-]+)':/g)].map((m) => m[1]).filter((c) => !c.startsWith('--') && c !== 'help');
  const documented = COMMANDS.flatMap(([u]) => u.split('|').map((part) => part.trim().split(/\s/)[0])).filter((c) => /^[a-z][a-z:-]*$/.test(c));
  for (const c of cases) assert.ok(documented.includes(c), `command "${c}" is handled but not in the usage table`);
  for (const c of documented) assert.ok(cases.includes(c), `usage lists "${c}" but the CLI does not handle it`);
  const text = usage();
  for (const c of cases) assert.ok(text.includes(c), `usage text names ${c}`);
  assert.match(text, /--root <dir>/);
});
