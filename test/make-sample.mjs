// 生成一个"真实感"的 CI 日志样本：大量 pip 噪音 + 一个 pytest 失败 + 一堆 debug 行
import fs from 'node:fs';

const L = [];
const push = (...x) => L.push(...x);

push('Run actions/setup-python@v5');
push('  Found in cache @ /opt/hostedtoolcache/Python/3.12.4/x64');
push('Run pip install -r requirements-dev.txt');
for (let i = 0; i < 60; i++) {
  push(`Collecting package-${i}==${(i % 9) + 1}.${i}.${(i * 7) % 30}`);
  push(`  Downloading https://files.pythonhosted.org/packages/${i}/pkg-${i}.whl (${(i % 40) + 1}.${i} MB)`);
  push(`     ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ ${(i * 3) % 100}% ${(i % 50)}.${i}/42.0 MB`);
}
push('Building wheel for cryptography (pyproject.toml): finished with status done');
push('Successfully installed cryptography-42.0.5 pytest-8.2.2 pytest-asyncio-0.23.7');
push('');
push('Run pytest -q');
push('============================= test session starts ==============================');
push('platform linux -- Python 3.12.4, pytest-8.2.2, pluggy-1.5.0');
push('rootdir: /home/runner/work/api/api');
push('collected 214 items');
push('');
for (let i = 0; i < 80; i++) push(`tests/test_billing.py::test_invoice_${i} PASSED [ ${i}%]`);
for (let i = 0; i < 40; i++) push(`tests/test_auth.py::test_login_${i} PASSED [ ${i}%]`);
push('');
push('=================================== FAILURES ===================================');
push('__________________________ test_retry_backoff_after_429 __________________________');
push('');
push('client = <httpx.Client object at 0x7f9c2b0a5d90>');
push('');
push('    async def test_retry_backoff_after_429():');
push('        client = RetryClient(max_attempts=3, base_delay=0.05)');
push('>       response = await client.get("/v1/charges")');
push('');
push('tests/test_api.py:182: ');
push('_ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _');
push('src/retry.py:64: in get');
push('    raise AssertionError(f"attempts={attempts} != 3")');
push('E   AssertionError: attempts=2 != 3');
push('E   assert 2 == 3');
push('E    +  where 2 = <RetryClient>.attempts');
push('');
push('During handling of the above exception, another exception occurred:');
push('');
push('src/retry.py:71: in _sleep');
push('    await asyncio.sleep(delay * (2 ** attempt))');
push('E   TypeError: unsupported operand type(s) for *: \'NoneType\' and \'int\'');
for (let i = 0; i < 200; i++) {
  push(`INFO  src.db.session  query=SELECT * FROM charges WHERE id=$1  elapsed=${(i % 20) + 1}ms`);
}
push('WARNING  src.retry  retry budget exhausted after 2 attempts');
for (let i = 0; i < 30; i++) push(`DEBUG  src.http  timing total=${i}.${(i * 3) % 100}ms status=429`);
push('');
push('=========================== short test summary info ============================');
push('FAILED tests/test_api.py::test_retry_backoff_after_429 - AssertionError: attem...');
push('========================= 1 failed, 213 passed in 41.20s =========================');
push('');
push('Run make lint');
for (let i = 0; i < 50; i++) push(`src/module_${i}.py:${i * 3}:1: F401 'os' imported but unused`);
push('exit code 1');

fs.writeFileSync(new URL('../examples/build.log', import.meta.url), L.join('\n') + '\n');
console.log('wrote examples/build.log:', L.length, 'lines');
