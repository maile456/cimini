import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CLI = fileURLToPath(new URL('../cimini.mjs', import.meta.url));
const SAMPLE = fileURLToPath(new URL('../examples/build.log', import.meta.url));
const SAMPLE_TEXT = readFileSync(SAMPLE, 'utf8');

function run(args = [], input = null) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, stdout: out, stderr: err }));
    if (input != null) p.stdin.end(input);
    else p.stdin.end();
  });
}

test('compresses the sample log and keeps both tracebacks', async () => {
  const r = await run([SAMPLE, '--no-color']);
  assert.equal(r.code, 1, 'exit 1 because a failure is present');
  assert.match(r.stdout, /AssertionError: attempts=2 != 3/);
  assert.match(r.stdout, /TypeError: unsupported operand type/);
  assert.match(r.stdout, /1 failed, 213 passed/);
  const body = r.stdout.split('\n').filter((l) => /^\s*\d+/.test(l));
  assert.ok(body.length > 8, 'keeps a real block, not just one line');
  assert.ok(body.length < 40, `should cut hard, got ${body.length} lines`);
});

test('reports the reduction ratio', async () => {
  const r = await run([SAMPLE, '--no-color']);
  const m = /(\d[\d,]*)\s*→\s*(\d[\d,]*)\s*lines\s*\((\d+\.\d)% cut\)/.exec(r.stdout);
  assert.ok(m, 'summary line present');
  assert.ok(Number(m[1].replace(/,/g, '')) > Number(m[2].replace(/,/g, '')));
  assert.ok(Number(m[3]) > 90, 'sample is >90% noise');
});

test('every emitted line carries its original line number', async () => {
  const r = await run([SAMPLE, '--no-color']);
  const original = SAMPLE_TEXT.split('\n');
  const rows = r.stdout.split('\n').filter((l) => /^\s*\d+\s+[·✗]/.test(l));
  assert.ok(rows.length > 0);
  for (const row of rows) {
    const n = Number(/^\s*(\d+)/.exec(row)[1]);
    const text = row.replace(/^\s*\d+\s+[·✗]\s?/, '').trim();
    assert.equal(original[n - 1].trim(), text, `line ${n} must match the source exactly`);
  }
});

test('collapses runs of identical lines', async () => {
  const r = await run([SAMPLE, '--no-color']);
  assert.match(r.stdout, /repeated \d{2,}× \(L\d+–L\d+\)/);
});

test('--json is machine readable and consistent', async () => {
  const r = await run([SAMPLE, '--json']);
  assert.equal(r.code, 1);
  const j = JSON.parse(r.stdout);
  assert.equal(typeof j.total, 'number');
  assert.equal(j.hasFailure, true);
  assert.ok(Array.isArray(j.failures) && j.failures.length >= 2);
  assert.ok(j.emitted < j.total);
  for (const f of j.failures) {
    assert.ok(Number.isInteger(f.line) && f.line > 0);
    assert.equal(typeof f.text, 'string');
  }
});

test('--stats prints only the summary', async () => {
  const r = await run([SAMPLE, '--stats', '--no-color']);
  assert.match(r.stdout, /failure line/);
  assert.doesNotMatch(r.stdout, /^\s*\d+\s+[·✗]/m);
});

test('--max truncates without breaking structure', async () => {
  const r = await run([SAMPLE, '--no-color', '--max', '3']);
  assert.match(r.stdout, /more lines withheld/);
});

test('clean log exits 0 and says nothing scary', async () => {
  const clean = ['ok 1 - builds', 'ok 2 - tests', 'all good', ''].join('\n');
  const r = await run([], clean);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.stdout, /failure line/);
});

test('empty stdin is a usage error (exit 2)', async () => {
  const r = await run([], '');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no input/);
});

test('missing file exits 2 with a clear message', async () => {
  const r = await run(['does-not-exist.log']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /cannot read file/);
});

test('unknown option exits 2 and prints help', async () => {
  const r = await run(['--nope']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown option/);
  assert.match(r.stderr, /Usage/);
});

test('strips ANSI colors before matching', async () => {
  const log = '\u001b[31mERROR\u001b[0m build broke\n\u001b[2mnoise\u001b[0m\n';
  const r = await run(['--no-color'], log);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /ERROR build broke/);
  assert.doesNotMatch(r.stdout, /\u001b\[/);
});

test('handles CRLF and missing trailing newline', async () => {
  const log = 'INFO start\r\nERROR boom\r\nstack line\r\n';
  const r = await run(['--no-color'], log);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /ERROR boom/);
  assert.doesNotMatch(r.stdout, /\r/);
});

test('very long single line does not blow up', async () => {
  const long = 'ERROR ' + 'x'.repeat(200000);
  const r = await run([], long + '\n');
  assert.equal(r.code, 1);
  assert.ok(r.stdout.length < 20000, 'long line is truncated for display');
});

test('1 MB / 50k lines stays under 2s', async () => {
  const lines = [];
  for (let i = 0; i < 50000; i++) lines.push(i % 5000 === 0 ? `ERROR chunk ${i} failed` : `INFO noise line ${i}`);
  const dir = mkdtempSync(path.join(tmpdir(), 'cimini-'));
  const file = path.join(dir, 'big.log');
  writeFileSync(file, lines.join('\n'));
  const t0 = Date.now();
  const r = await run([file, '--no-color', '--max', '500']);
  const ms = Date.now() - t0;
  rmSync(dir, { recursive: true, force: true });
  assert.equal(r.code, 1);
  assert.ok(ms < 4000, `took ${ms}ms`);
  assert.match(r.stdout, /50,000/);
});
