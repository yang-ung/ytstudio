import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../lib/proc.mjs';

test('개별 외부 호출의 제한 시간이 지나면 대기 중인 프로세스를 종료한다', { timeout: 5000 }, async () => {
  const start = Date.now();
  await assert.rejects(run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 100 }));
  assert.ok(Date.now() - start < 3000);
});
