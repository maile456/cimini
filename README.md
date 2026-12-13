# cimini

**Your CI failed. The log is 12,000 lines. cimini prints the 20 that matter — offline, in 50 ms, without an LLM.**

```bash
$ pnpm build 2>&1 | cimini

cimini  623 → 20 lines (96.8% cut)
────────────────────────────────────────────────────────────────
   319 ·     async def test_retry_backoff_after_429():
   320 ·         client = RetryClient(max_attempts=3, base_delay=0.05)
   321 ✗ >       response = await client.get("/v1/charges")
   323 · tests/test_api.py:182:
   325 · src/retry.py:64: in get
   326 ✗     raise AssertionError(f"attempts={attempts} != 3")
   327 ✗ E   AssertionError: attempts=2 != 3
   328 ✗ E   assert 2 == 3
   331 · During handling of the above exception, another exception occurred:
   333 · src/retry.py:71: in _sleep
   335 ✗ E   TypeError: unsupported operand type(s) for *: 'NoneType' and 'int'
   569 ✗ FAILED tests/test_api.py::test_retry_backoff_after_429 - AssertionError
   570 · ========================= 1 failed, 213 passed in 41.20s =========================
       └ same line repeated 24× (L573–L622)
────────────────────────────────────────────────────────────────
8 failure lines · 24 repeated lines collapsed · 603 lines dropped
```

## Install

```bash
npx cimini build.log          # once published to npm
node cimini.mjs build.log     # or straight from this repo, no install
```

No install, no config, no account. One file, Node 18+, nothing in `node_modules`.

## Use it

```bash
cimini build.log                     # a file
gh run view 1234 --log-failed | cimini   # a failed GitHub Actions run
docker build . 2>&1 | cimini         # any piped output
cimini build.log --json              # for tooling
cimini build.log --stats             # just the numbers
```

`cimini` exits **1** when it finds a failure and **0** when the log is clean, so it doubles as a gate:

```bash
cimini build.log > summary.txt || echo "build actually failed" >> summary.txt
```

## Why not `grep -i error`?

`grep` has no idea that a traceback is 14 lines long, that `E AssertionError` is the point, or that lines 573–622 are the same lint warning 24 times. cimini keeps **blocks**, not keywords:

- walks up to the previous blank line and down to the next one, so the whole stack / traceback / assertion survives intact;
- collapses runs of near-identical lines into `... × 24 (L573–L622)` with the real line range;
- drops known noise (pip progress bars, `Downloading`, `DEBUG`, `PASSED`, git `Receiving objects`) *unless* it sits inside a kept block;
- prints the original line number on every row, so you can jump straight into the raw log.

Deterministic: same input, same output, byte for byte. No model, no network, no surprises in your audit trail.

## Honest boundaries

- **It is a filter, not an oracle.** It cannot tell you *why* a test failed — only what the log said. If your build prints nothing useful, cimini prints nothing useful.
- **Rules are English/keyword based.** Logs whose failures are prose in another language fall back to a softer keyword mode and will be less aggressive.
- **No log-format adapters yet.** pytest, Jest, Go, Rust, compiler errors and GitHub Actions work; exotic in-house log formats may need a new pattern (one line in `FATAL`/`NOISE`).
- **Not a replacement for `--log-failed`.** It narrows the output further; it does not fetch logs.
- Tested on Node 18/20/22/24. Zero runtime dependencies.

## Works with (each one has a test)

| Source | Kept as a block |
|---|---|
| pytest / Python tracebacks | `E   AssertionError: ...`, frames, `short test summary` |
| Jest | `FAIL file.test.js`, `● test name`, `Expected / Received` |
| Go `test` | `--- FAIL: TestX`, `file_test.go:42: got 2 want 3` |
| Rust `cargo` | `error[E0382]`, `-->` spans, `could not compile` |
| Maven / Gradle | `[ERROR] Failures:`, `FAILURE: Build failed` |
| TypeScript / compilers | `error TS2322`, `error[E...]`, caret underlines |
| GitHub Actions | `##[error]Process completed with exit code 1` |
| GitLab CI | `ERROR: Job failed: exit code 1` |

Anything else falls back to the generic `ERROR / FAILED / Exception` markers. A new format is usually one regex.

## Options

```
-c, --context <n>   context lines around each failure   (default 3)
-m, --max <n>       hard cap on emitted lines           (default 400)
-f, --full          emit everything, only collapse repeats
    --stats         summary only
    --json          machine-readable output
    --no-color      plain text (NO_COLOR also works)
-h, --help          usage
```

## Development

```bash
npm test        # 15 tests, node:test, no test framework to install
npm run demo    # runs the bundled 623-line sample log
```

MIT licensed.

---

[中文说明](README.zh-CN.md)
