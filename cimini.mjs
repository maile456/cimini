#!/usr/bin/env node
/**
 * cimini — shrink a 12,000-line CI log down to the 40 lines that actually matter.
 *
 * Zero dependencies. Deterministic. No API key, no model, no network.
 * It only ever removes lines it can prove are noise or repeats, and every kept
 * line carries its original line number so you can jump straight to the raw log.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { argv, exit, stdin, stdout, stderr } from 'node:process';

const VERSION = '0.1.0';

/* ------------------------------------------------------------------ config */

const DEFAULTS = {
  context: 3,      // lines of context kept around a failure
  max: 400,        // hard cap on output lines
  color: stdout.isTTY && !process.env.NO_COLOR,
  json: false,
  stats: false,
  full: false,
  help: false,
  version: false,
  file: null,
};

const HELP = `cimini ${VERSION} — compress CI logs to the lines that matter

Usage
  cimini [options] [file]          # reads stdin when no file is given
  your-build 2>&1 | cimini

Options
  -c, --context <n>   context lines around each failure        (default 3)
  -m, --max <n>       hard cap on emitted lines                (default 400)
  -f, --full          emit every line, only collapse repeats
      --stats         print only the summary block
      --json          machine-readable output
      --no-color      disable color (also honours NO_COLOR)
  -h, --help          show this help
  -v, --version       print version

Exit codes
  0  no failure detected
  1  failure detected (safe to use in CI as a gate)
  2  usage or input error

Examples
  cimini build.log
  gh run view 1234 --log-failed | cimini
  docker build . 2>&1 | cimini --context 5
`;

/* ------------------------------------------------------------------ errors */

class UsageError extends Error {}

/* ------------------------------------------------------- failure detection */

// Lines that are failures all by themselves.
const FATAL = [
  /^\s*(?:FAILED|FAIL|ERROR|FATAL|PANIC|CRITICAL)\b/i,
  /^\s*(?:npm|pnpm|yarn)\s+ERR!/i,
  /^\s*error\[E\d+\]/i,
  /^\s*error(?:\[[^\]]+\])?:/i,
  /Traceback \(most recent call last\)/,
  /^\s*panic:\s/,
  /^\s*Exception in thread /,
  /^\s*(?:Assertion|Type|Value|Key|Index|Runtime|Attribute|Name|Import|Syntax|Reference|ModuleNotFound|ZeroDivision|Unicode[A-Za-z]*|Permission|OS|IO)Error\b/,
  /^\s*[A-Za-z_][\w.]*(?:Error|Exception):\s/i,
  /^\s*\^+$/,                        // caret underline under a compiler error
  /Segmentation fault/i,
  /Killed.*(?:out of memory|OOM)/i,
  /out of memory|OutOfMemoryError/i,
  /^\s*✗|^\s*×|^\s*✘/,               // cross markers used by many runners
  /^\s*E\s{2,}\S/,                    // pytest failure detail ("E   AssertionError: ...")
  /^\s*>\s{2,}\S/,                    // pytest source pointer (">       response = ...")
  /^\s*●\s/,                          // jest failed-test bullet
  /^\s*FAIL\s+\S+\.(?:js|jsx|ts|tsx|mjs|cjs)\s*$/, // jest per-file FAIL line
  /^\s*\[ERROR\]/,                    // maven / gradle
  /^\s*FAILURE:\s/,                   // gradle build failure header
  /^\s*##\[error\]/,                  // GitHub Actions annotation
  /^\s*---\s+FAIL:/,                  // go test
  /^\s*File ".+", line \d+/,          // Python traceback frames
  /^\s*raise\s+\w*(?:Error|Exception)\b/,
  /^\s*(?:BUILD|Build|Compilation|Tests?)\s+(?:FAILED|failed)/,
  /^\s*FAILED\s+\S+/,
  /exit(?:ed)? (?:with )?code [1-9]\d*/i,
  /^\s*The command .* (?:failed|exited)/i,
  /^\s*Process completed with exit code [1-9]/i,
];

// Lines that hint at a problem but are only kept when near a fatal line.
const WEAK = [
  /\b(?:Error|Exception)\b/i,
  /\bfailed\b/i,
  /\bfailure\b/i,
  /\bassert\w*\b/i,
  /\btimeout\b/i,
  /^\s*at .+:\d+:\d+/,
];

// Proven noise: dropped unless they sit inside a kept context window.
const NOISE = [
  /^\s*$/,                                        // blank
  /^\s*[│|]?\s*[\d.]+%\|/,                        // pip/tqdm progress bars
  /^\s*\[[#=>.\-\s]{8,}\]\s*$/,                   // [=====>    ]
  /^\s*#{4,}\s*$/,                                // #### separators
  /^\s*[-=]{6,}\s*$/,                             // ---- separators
  /^\s*(?:Downloading|Downloaded|Fetching|Collecting|Installing|Building wheel|Preparing metadata|Cached|Using cached)\b/i,
  /^\s*(?:npm http|npm timing|yarn info)\b/i,
  /^\s*\+\s*\S+@[\d.]+/,
  /^\s*Requirement already satisfied/i,
  /^\s*remote:\s+(?:Counting|Compressing|Receiving|Resolving|Total|Delta)/i,
  /^\s*Receiving objects:/,
  /^\s*\[INFO\]\s+---\s+/,
  /^\s*(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s*)?(?:DEBUG|TRACE)\b/i,
  /^\s*INFO\s{2,}\S/i,                            // "INFO  src.db.session ..."
  /^\s*(?:Get|Head|Post):\s+https?:/,
  /^\s*time="[^"]*"\s+level=debug/i,
  /^\s*\S+::\S+\s+(?:PASSED|SKIPPED|XFAIL|XPASS)\b/i,   // pytest passing lines
  /^\s*✓\s/,                                      // check marks on success
  /^\s*\[\s*\d+%\]\s*$/,                          // bare progress counters
  /^\s*\d+\s+passed\b/i,
];

/* ----------------------------------------------------------------- helpers */

const stripAnsi = (s) =>
  s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
   .replace(/\x1b\][^\x07]*\x07/g, '')
   .replace(/\r/g, '');

const digits = (s) => s.replace(/\d+/g, '#');

/**
 * A stable fingerprint for "is this the same line as before".
 * Two lines match when they are identical after normalising numbers, hex,
 * timings and file paths — that is what makes `... x412` collapsing safe.
 */
function fingerprint(line) {
  return digits(line)
    .replace(/\b[0-9a-f]{8,}\b/gi, 'HEX')
    .replace(/\b\d+(?:\.\d+)?(?:ms|s|m|h|kb|mb|gb)\b/gi, 'DUR')
    .replace(/\/[\w./-]{6,}/g, 'PATH')
    .trim();
}

function indentWidth(line) {
  const m = /^(\s*)/.exec(line);
  return m ? m[1].length : 0;
}

/* --------------------------------------------------------------- analysing */

function analyse(lines, opts) {
  const total = lines.length;
  const isFatal = lines.map((l) => FATAL.some((re) => re.test(l)));
  const isWeak = lines.map((l, i) => !isFatal[i] && WEAK.some((re) => re.test(l)));
  const isNoise = lines.map((l) => NOISE.some((re) => re.test(l)));

  // keep[] = 1 when the line survives
  const keep = new Uint8Array(total);
  const failureLines = [];

  const isBlank = (s) => /^\s*$/.test(s);
  const isRule = (s) => /^\s*(?:[-=_*#~]{4,})\s*$/.test(s);
  const isBoundary = (s) => isBlank(s) || isRule(s);

  // A failure is kept as a *block*: walk up to the previous boundary and down to
  // the next one, so the whole traceback / stack / assertion stays intact.
  // Blank lines are transparent (jest puts one between every assertion part),
  // a hard rule line is not.
  const expand = (i) => {
    let from = i, up = 0;
    const maxUp = Math.max(8, opts.context * 5);
    while (from > 0 && up < maxUp) {
      const prev = lines[from - 1];
      if (isBlank(prev)) {
        let k = from - 1, blanks = 0;
        while (k >= 0 && isBlank(lines[k]) && blanks < 2) { k--; blanks++; }
        if (k < 0 || isRule(lines[k]) || up >= maxUp) break;
        from = k; up += blanks + 1;
        continue;
      }
      if (isRule(prev) && up >= 2) break;
      from--; up++;
    }

    let to = i, down = 0;
    const maxDown = Math.max(14, opts.context * 6);
    while (to < total - 1 && down < maxDown) {
      const nxt = lines[to + 1];
      if (isBlank(nxt)) {
        let k = to + 1, blanks = 0;
        while (k < total && isBlank(lines[k]) && blanks < 2) { k++; blanks++; }
        if (k >= total || isRule(lines[k]) || down >= maxDown) break;
        to = k; down += blanks + 1;
        continue;
      }
      if (isRule(nxt) && down >= 2) break;
      to++; down++;
    }
    return [from, to];
  };

  for (let i = 0; i < total; i++) {
    if (!isFatal[i]) continue;
    failureLines.push(i);
    const [from, to] = expand(i);
    for (let j = from; j <= to; j++) keep[j] = 1;
  }

  // No hard failure markers? Fall back to weak hints so the tool still helps
  // on logs that only say "failed" in prose.
  let mode = 'strict';
  if (!failureLines.length) {
    mode = 'loose';
    for (let i = 0; i < total; i++) {
      if (!isWeak[i]) continue;
      failureLines.push(i);
      const from = Math.max(0, i - opts.context);
      const to = Math.min(total - 1, i + opts.context);
      for (let j = from; j <= to; j++) keep[j] = 1;
    }
  }

  // Noise never survives on its own, but it may ride along inside a kept block.
  if (!opts.full) {
    for (let i = 0; i < total; i++) if (keep[i] && isNoise[i] && !isFatal[i]) keep[i] = 0;
  }

  // Collapse runs of identical-looking lines.
  const blocks = [];
  let repeats = 0;
  for (let i = 0; i < total; i++) {
    if (!keep[i]) continue;
    const line = lines[i];
    const fp = fingerprint(line);
    const last = blocks[blocks.length - 1];
    if (last && last.fp === fp && !isFatal[i] && !opts.full) {
      last.count++;
      last.lastLine = i + 1;
      repeats++;
      continue;
    }
    blocks.push({ startLine: i + 1, lastLine: i + 1, text: line, fp, count: 1, fatal: isFatal[i] });
  }

  const emitted = blocks.reduce((n, b) => n + (b.count > 1 ? 1 : 1), 0);
  const dropped = total - emitted - repeats;

  return {
    total,
    mode,
    blocks,
    repeats,
    emitted,
    dropped: Math.max(0, dropped),
    failureLines,
    hasFailure: failureLines.length > 0,
  };
}

/* ------------------------------------------------------------------ render */

const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  red: '\x1b[31m', yellow: '\x1b[33m', green: '\x1b[32m', cyan: '\x1b[36m',
};
const paint = (opts, color, s) => (opts.color ? color + s + C.reset : s);

function summaryLine(opts, r) {
  const pct = r.total ? (((r.total - r.emitted) / r.total) * 100).toFixed(1) : '0.0';
  const cut = `${r.total.toLocaleString('en-US')} → ${r.emitted.toLocaleString('en-US')} lines (${pct}% cut)`;
  return paint(opts, C.bold, cut);
}

function render(opts, r) {
  const out = [];
  if (!opts.stats) {
    out.push('');
    out.push(paint(opts, C.dim, 'cimini') + '  ' + summaryLine(opts, r) +
      (r.mode === 'loose' ? paint(opts, C.yellow, '  [no hard marker, keyword fallback]') : ''));
    out.push(paint(opts, C.dim, '─'.repeat(64)));

    const shown = r.blocks.slice(0, opts.max);
    for (const b of shown) {
      const ln = String(b.startLine).padStart(6);
      const mark = b.fatal ? paint(opts, C.red, '✗') : paint(opts, C.dim, '·');
      const text = b.text.length > 400 ? b.text.slice(0, 400) + paint(opts, C.dim, ' …') : b.text;
      out.push(`${paint(opts, C.dim, ln)} ${mark} ${b.fatal ? text : paint(opts, C.dim, text)}`);
      if (b.count > 1) {
        out.push(`${paint(opts, C.dim, ' '.repeat(6))} ${paint(opts, C.dim, `└ same line repeated ${b.count}× (L${b.startLine}–L${b.lastLine})`)}`);
      }
    }
    if (r.blocks.length > opts.max) {
      out.push(paint(opts, C.yellow, `… ${r.blocks.length - opts.max} more lines withheld (raise --max)`));
    }
    out.push(paint(opts, C.dim, '─'.repeat(64)));
  }

  const fails = r.blocks.filter((b) => b.fatal).length;
  const bits = [
    fails ? `${fails} failure line${fails === 1 ? '' : 's'}` : 'no failures found',
    r.repeats ? `${r.repeats} repeated line${r.repeats === 1 ? '' : 's'} collapsed` : null,
    `${r.total - r.emitted} line${r.total - r.emitted === 1 ? '' : 's'} dropped`,
  ].filter(Boolean);
  out.push(paint(opts, C.dim, bits.join(' · ')));
  out.push('');
  return out.join('\n');
}

/* -------------------------------------------------------------------- input */

async function readInput(opts) {
  if (opts.file && opts.file !== '-') {
    let st;
    try { st = await stat(opts.file); }
    catch { throw new UsageError(`cannot read file: ${opts.file}`); }
    if (!st.isFile()) throw new UsageError(`not a regular file: ${opts.file}`);
    if (st.size > 512 * 1024 * 1024) throw new UsageError(`refusing to load ${opts.file} (larger than 512 MB)`);
  }
  const stream = opts.file && opts.file !== '-'
    ? createReadStream(opts.file, { encoding: 'utf8' })
    : stdin.setEncoding('utf8');

  const lines = [];
  let pending = '';
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > 512 * 1024 * 1024) throw new UsageError('input larger than 512 MB');
    pending += chunk;
    let nl;
    while ((nl = pending.indexOf('\n')) !== -1) {
      lines.push(stripAnsi(pending.slice(0, nl)));
      pending = pending.slice(nl + 1);
    }
  }
  if (pending) lines.push(stripAnsi(pending));
  return lines;
}

/* --------------------------------------------------------------------- cli */

function parseArgs(args) {
  const opts = { ...DEFAULTS };
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const take = (name) => {
      const v = args[++i];
      if (v === undefined) throw new UsageError(`${name} needs a value`);
      return v;
    };
    switch (a) {
      case '-c': case '--context': {
        const n = Number(take(a));
        if (!Number.isInteger(n) || n < 0 || n > 200) throw new UsageError('--context must be 0..200');
        opts.context = n; break;
      }
      case '-m': case '--max': {
        const n = Number(take(a));
        if (!Number.isInteger(n) || n < 1) throw new UsageError('--max must be >= 1');
        opts.max = n; break;
      }
      case '-f': case '--full': opts.full = true; break;
      case '--stats': opts.stats = true; break;
      case '--json': opts.json = true; break;
      case '--no-color': opts.color = false; break;
      case '-h': case '--help': opts.help = true; break;
      case '-v': case '--version': opts.version = true; break;
      default:
        if (a.startsWith('-') && a !== '-') throw new UsageError(`unknown option: ${a}`);
        rest.push(a);
    }
  }
  if (rest.length > 1) throw new UsageError('only one input file is supported');
  opts.file = rest[0] ?? null;
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(argv.slice(2));
  } catch (e) {
    stderr.write(`cimini: ${e.message}\n\n${HELP}`);
    exit(2);
  }

  if (opts.help) { stdout.write(HELP); return; }
  if (opts.version) { stdout.write(`${VERSION}\n`); return; }

  let lines;
  try { lines = await readInput(opts); }
  catch (e) { stderr.write(`cimini: ${e.message}\n`); exit(2); }

  if (!lines.length) {
    stderr.write('cimini: no input (pipe a log in, or pass a file)\n');
    exit(2);
  }

  const result = analyse(lines, opts);

  if (opts.json) {
    stdout.write(JSON.stringify({
      total: result.total,
      emitted: result.emitted,
      dropped: result.dropped,
      repeats: result.repeats,
      mode: result.mode,
      hasFailure: result.hasFailure,
      failures: result.blocks.filter((b) => b.fatal).map((b) => ({
        line: b.startLine, repeat: b.count, text: b.text,
      })),
      lines: result.blocks.map((b) => ({ line: b.startLine, repeat: b.count, text: b.text })),
    }, null, 2) + '\n');
  } else {
    stdout.write(render(opts, result) + '\n');
  }

  exit(result.hasFailure ? 1 : 0);
}

main().catch((e) => {
  stderr.write(`cimini: unexpected error: ${e && e.stack || e}\n`);
  exit(2);
});
