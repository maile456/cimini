// 真实工具失败日志的兼容性测试：Go / Rust / Jest / Maven / Gradle / GitLab / GitHub Actions / Django
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../cimini.mjs', import.meta.url));

function run(input, args = ['--no-color']) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, stdout: out, stderr: err }));
    p.stdin.end(input);
  });
}

const FILLER = (tag, n) =>
  Array.from({ length: n }, (_, i) => `${tag} ${i} downloading chunk ${i}.tar.gz`).join('\n');

const CASES = [
  {
    name: 'go test',
    log: [
      'ok  	github.com/acme/util	0.031s',
      FILLER('go: downloading', 80),
      '--- FAIL: TestRetryBackoff (0.02s)',
      '    client_test.go:42: got 2 attempts, want 3',
      'FAIL',
      'exit status 1',
      'FAIL	github.com/acme/api	0.123s',
    ].join('\n'),
    expect: ['--- FAIL: TestRetryBackoff', 'got 2 attempts, want 3', 'FAIL	github.com/acme/api'],
    minRows: 2,
  },
  {
    name: 'rust cargo',
    log: [
      '   Compiling serde v1.0.210',
      FILLER('   Downloading crate', 60),
      'error[E0382]: borrow of moved value: `resp`',
      '  --> src/client.rs:88:9',
      '   |',
      '86 |     let resp = client.send().await?;',
      '   |         ---- move occurs because `resp` has type `Response`',
      '88 |     println!("{}", resp.body);',
      '   |                    ^^^^^^^^^ value borrowed here after move',
      '   |',
      'error: could not compile `api` (bin "api") due to 1 previous error',
    ].join('\n'),
    expect: ['E0382', 'borrow of moved value', 'could not compile'],
    minRows: 3,
  },
  {
    name: 'jest',
    log: [
      'PASS src/__tests__/basic.test.js',
      FILLER('at Object.<anonymous> (node_modules/jest-runtime', 40),
      ' FAIL  src/__tests__/retry.test.js',
      '  ● RetryClient › backs off after 429',
      '',
      '    expect(received).toBe(expected) // Object.is equality',
      '',
      '    Expected: 3',
      '    Received: 2',
      '',
      '      42 |     const attempts = await client.get("/v1/charges");',
      '    > 43 |     expect(attempts).toBe(3);',
      '         |                      ^',
      '      44 |   });',
      '',
      '      at Object.<anonymous> (src/__tests__/retry.test.js:43:22)',
      '',
      'Tests:       1 failed, 12 passed, 13 total',
    ].join('\n'),
    expect: ['FAIL  src/__tests__/retry.test.js', 'Expected: 3', 'Received: 2', '1 failed, 12 passed'],
    minRows: 3,
  },
  {
    name: 'maven',
    log: [
      '[INFO] Scanning for projects...',
      FILLER('[INFO] Downloading from central:', 50),
      '[ERROR] Failures: ',
      '[ERROR]   RetryTest.testBackoff:42 expected:<3> but was:<2>',
      '[INFO] BUILD FAILURE',
      '[ERROR] Failed to execute goal org.apache.maven.plugins:maven-surefire-plugin',
    ].join('\n'),
    expect: ['[ERROR]   RetryTest.testBackoff:42', 'BUILD FAILURE'],
    minRows: 2,
  },
  {
    name: 'gradle',
    log: [
      '> Task :compileJava',
      FILLER('> Task :processResources', 40),
      'FAILURE: Build failed with an exception.',
      '',
      '* What went wrong:',
      'Execution failed for task \':compileJava\'.',
      '> Compilation failed; see the compiler error output for details.',
    ].join('\n'),
    expect: ['FAILURE: Build failed', 'Execution failed for task'],
    minRows: 2,
  },
  {
    name: 'gitlab ci',
    log: [
      'Running with gitlab-runner 16.5.0',
      FILLER('$ npm ci --silent', 30),
      '$ npm run build',
      '> api@1.0.0 build',
      "src/index.ts(12,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      'ERROR: Job failed: exit code 1',
    ].join('\n'),
    expect: ['error TS2322', 'ERROR: Job failed: exit code 1'],
    minRows: 1,
  },
  {
    name: 'github actions',
    log: [
      'Run npm test',
      FILLER('  npm http fetch GET 200', 30),
      '##[error]Process completed with exit code 1.',
      'Error: Process completed with exit code 1.',
    ].join('\n'),
    expect: ['##[error]Process completed with exit code 1', 'exit code 1'],
    minRows: 1,
  },
  {
    name: 'django traceback',
    log: [
      'System check identified no issues (0 silenced).',
      FILLER('GET /health 200', 40),
      'Traceback (most recent call last):',
      '  File "/app/views.py", line 42, in charge',
      '    return client.charge(amount)',
      'django.db.utils.OperationalError: could not connect to server',
    ].join('\n'),
    expect: ['Traceback (most recent call last)', 'OperationalError: could not connect to server'],
    minRows: 2,
  },
];

for (const c of CASES) {
  test(`format: ${c.name} — failure block survives`, async () => {
    const r = await run(c.log);
    assert.equal(r.code, 1, `${c.name}: should exit 1`);
    for (const needle of c.expect) {
      assert.ok(
        r.stdout.includes(needle),
        `${c.name}: output is missing ${JSON.stringify(needle)}\n--- got ---\n${r.stdout.slice(0, 1200)}`
      );
    }
    const rows = r.stdout.split('\n').filter((l) => /^\s*\d+\s+[·✗]/.test(l));
    assert.ok(rows.length >= c.minRows, `${c.name}: expected >= ${c.minRows} kept rows, got ${rows.length}`);
  });
}

test('format: all eight together — nothing panics on mixed input', async () => {
  const mixed = CASES.map((c) => c.log).join('\n');
  const r = await run(mixed);
  assert.equal(r.code, 1);
  assert.ok(r.stdout.length > 200);
  // 每一类失败都得留下痕迹
  for (const needle of ['E0382', 'Expected: 3', 'BUILD FAILURE', 'Job failed', 'Process completed with exit code']) {
    assert.ok(r.stdout.includes(needle), `mixed log lost ${JSON.stringify(needle)}`);
  }
});
