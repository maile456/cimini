# cimini

**CI 挂了，日志 12000 行。cimini 只打印真正重要的那 20 行——离线、50 毫秒、不调用任何大模型。**

```bash
$ pnpm build 2>&1 | cimini

cimini  623 → 20 lines (96.8% cut)
────────────────────────────────────────────────────────────────
   319 ·     async def test_retry_backoff_after_429():
   321 ✗ >       response = await client.get("/v1/charges")
   325 · src/retry.py:64: in get
   327 ✗ E   AssertionError: attempts=2 != 3
   328 ✗ E   assert 2 == 3
   333 · src/retry.py:71: in _sleep
   335 ✗ E   TypeError: unsupported operand type(s) for *: 'NoneType' and 'int'
   569 ✗ FAILED tests/test_api.py::test_retry_backoff_after_429 - AssertionError
   570 · ========================= 1 failed, 213 passed in 41.20s =========================
       └ same line repeated 24× (L573–L622)
────────────────────────────────────────────────────────────────
8 failure lines · 24 repeated lines collapsed · 603 lines dropped
```

## 安装

```bash
npx cimini build.log          # 发布到 npm 后可用
node cimini.mjs build.log     # 或者直接跑仓库里的文件，零安装
```

不用安装、不用配置、不用注册。单文件，Node 18+，`node_modules` 里什么都没有。

## 用法

```bash
cimini build.log                          # 读文件
gh run view 1234 --log-failed | cimini    # 吃 GitHub Actions 失败日志
docker build . 2>&1 | cimini              # 任何管道输出
cimini build.log --json                   # 给工具用
cimini build.log --stats                  # 只要统计数字
```

发现失败时退出码是 **1**，日志干净时是 **0**，可以直接当 CI 门禁用。

## 为什么不用 `grep -i error`？

`grep` 不知道一段 traceback 有 14 行、不知道 `E AssertionError` 才是重点、也不知道 573–622 行是同一条 lint 警告重复了 24 次。

cimini 保留的是**块**，不是关键词：

- 向上找到空行、向下找到空行，整段堆栈 / traceback / 断言完整保留；
- 连续近似重复的行折叠成 `... × 24 (L573–L622)`，带真实行号范围；
- 已知噪音（pip 进度条、`Downloading`、`DEBUG`、`PASSED`、git `Receiving objects`）默认丢弃——除非它正好落在保留块里；
- 每一行都带**原始行号**，可以直接跳到原始日志对照。

确定性：同样输入永远同样输出，逐字节一致。无模型、无网络，审计链路不会突然变。

## 诚实的边界

- **它是过滤器，不是诊断器。** 它只能告诉你日志里写了什么，不能告诉你测试为什么失败。日志本身没信息，它也变不出来。
- **规则基于英文关键词。** 失败信息是中文散文的日志会退化成宽松的关键词模式，压缩率会低一些。
- **还没有日志格式适配层。** pytest、Jest、Go、Rust、编译器报错、GitHub Actions 都能用；公司内部自研的日志格式可能需要往 `FATAL`/`NOISE` 里加一条规则。
- **不替代 `--log-failed`。** 它只做二次压缩，不负责拉日志。
- 在 Node 18/20/22/24 上测过，零运行时依赖。

## 实测支持的格式（每种都有测试）

| 来源 | 保留成整块的内容 |
|---|---|
| pytest / Python traceback | `E   AssertionError: ...`、调用帧、`short test summary` |
| Jest | `FAIL file.test.js`、`● 测试名`、`Expected / Received` |
| Go `test` | `--- FAIL: TestX`、`file_test.go:42: got 2 want 3` |
| Rust `cargo` | `error[E0382]`、`-->` 定位、`could not compile` |
| Maven / Gradle | `[ERROR] Failures:`、`FAILURE: Build failed` |
| TypeScript / 编译器 | `error TS2322`、`error[E...]`、`^^^^` 下划线 |
| GitHub Actions | `##[error]Process completed with exit code 1` |
| GitLab CI | `ERROR: Job failed: exit code 1` |

其它格式回退到通用的 `ERROR / FAILED / Exception` 标记。加一种格式通常就是加一条正则。

## 参数

```
-c, --context <n>   失败行上下文的行数     (默认 3)
-m, --max <n>       输出行数硬上限         (默认 400)
-f, --full          全部输出，只折叠重复
    --stats         只输出统计
    --json          机器可读输出
    --no-color      纯文本（NO_COLOR 也生效）
-h, --help          帮助
```

## 开发

```bash
npm test        # 15 个测试，node:test，不需要装测试框架
npm run demo    # 跑自带的 623 行样本日志
```

MIT 协议。
