# Launch copy — cimini

## GitHub About (repo description, 350 char limit)

> Shrink a 12,000-line CI log to the 20 lines that matter. Zero deps, no LLM, no API key — a deterministic filter that keeps whole tracebacks and prints original line numbers. Exits 1 on failure, so it doubles as a gate.

**Topics (10):**
`ci` `logs` `log-compression` `github-actions` `developer-tools` `cli` `zero-dependency` `traceback` `build-logs` `devops`

---

## Show HN

Title: **Show HN: cimini – pipe a failing CI log in, get the 20 lines that matter out**

Body:

CI logs are a solved problem that nobody solved. You get 12,000 lines, 11,900 of them are pip download progress and DEBUG lines, and the actual failure is a 14-line traceback buried at line 4,821.

cimini is a single-file, zero-dependency filter. You pipe a log in, it pipes the failure blocks out, with original line numbers attached:

```
$ gh run view 1234 --log-failed | cimini
cimini  623 → 20 lines (96.8% cut)
   327 ✗ E   AssertionError: attempts=2 != 3
   569 ✗ FAILED tests/test_api.py::test_retry_backoff_after_429
       └ same line repeated 24× (L573–L622)
```

What makes it different from the ~40 "AI log analyzer" repos out there: it does not call a model. Same input gives the same bytes, every time. I wanted something that could run inside a CI job, in an air-gapped runner, without a key, in 50 ms, and that I could trust in an audit trail.

It keeps blocks, not keywords: it walks to the nearest blank line in both directions so the traceback stays whole, collapses near-identical runs, and drops known noise unless that noise is inside a kept block. `--json` if you want to wire it into something; exit code is 1 when it found a failure, so it also works as a gate.

Honest limits: it's a filter, not a diagnostician. Rules are keyword-based, so non-English prose failures compress less. Exotic in-house log formats need one regex added.

```
npx cimini build.log
```

I'd especially like feedback from people who parse logs from Go, Rust and Jenkins — those have patterns I probably got wrong.

---

## Reddit (r/devops)

Title: **I got tired of 12,000-line CI logs, so I wrote a 400-line filter that cuts them to ~20**

Most log tools I found either want an API key or dump the whole log into a model and hope. I wanted something boring: deterministic, offline, fast enough to run inside the job.

```
gh run view 1234 --log-failed | cimini
```

It keeps whole failure blocks (walk to blank line up and down), collapses repeated lines with the real line range, drops pip/DEBUG/PASSED noise, and prints original line numbers so you can jump into the raw log. Exits 1 on failure → usable as a gate.

Zero deps, single file, Node 18+. Would love to know which log formats break it — that's where the value is.

---

## V2EX

标题：**受不了 12000 行的 CI 日志，写了个 400 行的过滤器，压到 20 行**

每次 CI 挂了，日志一万多行，11900 行是 pip 下载进度和 DEBUG，真正的报错是埋在 4821 行的一段 14 行 traceback。

写了个单文件、零依赖的过滤器：管道进去日志，出来只保留失败块，带原始行号。

```
gh run view 1234 --log-failed | cimini
cimini  623 → 20 lines (96.8% cut)
   327 ✗ E   AssertionError: attempts=2 != 3
   569 ✗ FAILED tests/test_api.py::test_retry_backoff_after_429
       └ same line repeated 24× (L573–L622)
```

和那堆"AI 日志分析"的区别：不调模型，同样输入永远同样输出，能跑在内网 runner 里，50ms，审计链路不会变。

保留的是块不是关键词：上下都走到空行为止，traceback 完整；重复行折叠成 `× 24 (L573–L622)`；pip/DEBUG/PASSED 这类噪音默认丢，除非在保留块里。

诚实的边界：它是过滤器不是诊断器，日志本身没信息它也变不出来；规则是英文关键词，中文散文式报错压缩率会低；公司自研日志格式可能要加一条正则。

`npx cimini build.log`

想听听大家常用的 CI 是什么（Jenkins / GitLab / TeamCity），哪些格式它会翻车，我照着补。

---

## 发布检查清单

- [ ] `npm test` 全绿（15/15）
- [ ] `npm run demo` 输出符合 README 截图
- [ ] 仓库先建 Private，本地 `git init` + 首次提交
- [ ] 确认公开前把 `examples/build.log` 里的假域名/假路径扫一遍（都是虚构的 `src/`、`tests/`，无真实信息）
- [ ] 公开后加 About + Topics
- [ ] npm 发布前确认 `cimini` 名称可用（已查：404，可用）
