import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { EnvFile } from '../src/env-file.js';

const base = mkdtempSync(join(tmpdir(), 'atc-env-file-'));
after(() => rmSync(base, { recursive: true, force: true }));

/** What a process started with `--env-file` has. @param {string} text @param {string[]} names */
const started = (text, names) => {
  const path = join(base, 'x.env');
  writeFileSync(path, text);
  const out = execFileSync(process.execPath, [`--env-file=${path}`, '-p', `JSON.stringify(${JSON.stringify(names)}.map((n) => process.env[n] ?? null))`], { env: {}, encoding: 'utf8' });
  return JSON.parse(out);
};

const FORMS = [
  ['one assignment', 'HOST=127.0.0.1', '127.0.0.1'],
  ['export', 'export HOST=127.0.0.1', '127.0.0.1'],
  ['spaces', '  HOST  =  127.0.0.1  ', '127.0.0.1'],
  ['repeated', 'HOST=127.0.0.1\nHOST=0.0.0.0', '0.0.0.0'],
  ['repeated with export', 'HOST=127.0.0.1\nexport HOST=0.0.0.0', '0.0.0.0'],
  ['repeated with spaces', 'HOST=127.0.0.1\nHOST = 0.0.0.0', '0.0.0.0'],
  ['quotes and a comment', 'HOST="0.0.0.0" # all', '0.0.0.0'],
  ['a comment', 'HOST=0.0.0.0 # all', '0.0.0.0'],
  ['a comment without a space', 'HOST=0.0.0.0#all', '0.0.0.0'],
  ['export and nothing', 'export HOST=', undefined],
  ['only a comment', 'HOST= # none', ''],
  ['commented out', '# HOST=0.0.0.0', undefined],
  ['two lines in quotes', 'HOST="a\nb"', 'a\nb'],
  ['an unclosed quote', "HOST='a", "'a"],
  ['a space and nothing', 'HOST= \nOTHER=2', 'OTHER=2'],
];

for (const [title, text, value] of /** @type {[string, string, string|undefined][]} */ (FORMS)) {
  test(`${title}: read as Node reads it, one assignment after set, none after delete`, () => {
    const whole = `# head\nFIRST=1\n${text}\nLAST="x # y"\n`;
    assert.equal(EnvFile.parse(whole).get('HOST'), value);
    assert.equal(started(whole, ['HOST'])[0] ?? undefined, value);
    for (const next of ['10.0.0.1', '', 'a # b', '"q"', 'two\nlines', "it's # x"]) {
      const out = EnvFile.parse(whole).set('HOST', next).toString();
      assert.deepEqual(started(out, ['HOST', 'FIRST', 'LAST']), [next, '1', 'x # y'], next);
      assert.equal(out.split('\n').filter((l) => /^\s*(export )?\s*HOST\s*=/.test(l)).length, 1);
      assert.ok(out.startsWith('# head\n'));
    }
    const gone = EnvFile.parse(whole).delete('HOST').toString();
    assert.deepEqual(started(gone, ['HOST', 'FIRST', 'LAST']), [null, '1', 'x # y']);
  });
}

test('a value that is there already keeps its line, a changed one its prefix and comment', () => {
  const text = 'export A = "x y" # why\nB=1\n';
  assert.equal(EnvFile.parse(text).set('A', 'x y').toString(), text);
  assert.equal(EnvFile.parse(text).set('A', 'z').toString(), 'export A = z # why\nB=1\n');
});

test('generated files: reading, setting and deleting agree with the parser and touch nothing else', () => {
  let seed = 7;
  const random = (/** @type {number} */ n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const pick = (/** @type {string[]} */ list) => list[random(list.length)];
  const value = () => pick(['', ' ', '1', 'x y', '"q"', '"q" # c', "'q", '"', '`t`', 'v#c', 'v # "c', '# c', '"two\nlines"', '=', '[{"a":"b"}]', "it's", '\r']);
  const line = () => pick([
    () => `${pick(['', ' ', 'export ', ' export  '])}${pick(['A', 'B', 'C'])}${pick(['=', ' = ', '= '])}${value()}`,
    () => pick(['', '# A=1', '#"', 'noise', '  ', 'noise "', '="']),
  ].map((f) => f()));
  let refused = 0;
  for (let i = 0; i < 20_000; i += 1) {
    const text = Array.from({ length: 1 + random(5) }, line).join('\n');
    const next = pick(['new', '', 'a # b', '[{"x":"#"}]', 'l1\nl2']);
    for (const out of [undefined, next]) {
      const file = EnvFile.parse(text);
      if (out === undefined) file.delete('B'); else file.set('B', out);
      let saved;
      try { saved = file.toString(); } catch { refused += 1; continue; }
      const now = EnvFile.parse(saved).toObject();
      assert.equal(now.B, out, JSON.stringify([text, saved]));
    }
    assert.equal(EnvFile.parse(text).toString().trimEnd(), text.replace(/\r\n/g, '\n').trimEnd());
  }
  assert.ok(refused < 400, `${refused} refused`);
});

test('a value that needs quoting and has every quote is refused without being told', () => {
  assert.throws(() => EnvFile.parse('A=1').set('A', '\'"` # secret'), (err) => err instanceof Error && /^A: /.test(err.message) && !/secret/.test(err.message));
});
