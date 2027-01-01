import assert from 'node:assert/strict';
import test from 'node:test';

import { evaluatePreEdit } from './pre-edit-guard.mjs';
import { evaluatePreCommand } from './pre-command-guard.mjs';
import { checkDiffViolations, evaluateStop } from './stop-quality-gate.mjs';

test('pre-edit-guard denies edits inside frontend/wailsjs/', () => {
  const res = evaluatePreEdit({
    toolCall: { args: { Path: 'd:\\Work\\CodeRepos\\GoNavi\\frontend\\wailsjs\\go\\app\\App.js' } },
  });
  assert.equal(res.decision, 'deny');
  assert.match(res.reason, /wailsjs/);
});

test('pre-edit-guard allows regular source files', () => {
  const res = evaluatePreEdit({
    toolCall: { args: { Path: 'd:\\Work\\CodeRepos\\GoNavi\\frontend\\src\\components\\DataViewer.tsx' } },
  });
  assert.deepEqual(res, {});
});

test('pre-command-guard denies force push to dev/main', () => {
  const res = evaluatePreCommand({
    toolCall: { args: { CommandLine: 'git push --force origin dev' } },
  });
  assert.equal(res.decision, 'deny');
});

test('pre-command-guard allows regular git push and requires force_ask on gh release create', () => {
  assert.deepEqual(
    evaluatePreCommand({ toolCall: { args: { CommandLine: 'git push -u origin dev-foo' } } }),
    {},
  );
  assert.equal(
    evaluatePreCommand({ toolCall: { args: { CommandLine: 'gh release create v1.0.0' } } }).decision,
    'force_ask',
  );
});

test('pre-command-guard does not false-trigger on git push mentioned inside commit message', () => {
  const res = evaluatePreCommand({
    toolCall: { args: { CommandLine: 'git commit -m "fix: do not run git push automatically"' } },
  });
  assert.deepEqual(res, {});
});

test('stop-quality-gate catches forbidden growth, i18n drift, block-comment Chinese, and runtime panic', () => {
  const numstatText = [
    '12\t2\tfrontend/src/components/Sidebar.tsx',
    '4\t0\tshared/i18n/zh-CN.json',
    '3\t0\tfrontend/src/components/Demo.tsx',
    '2\t0\tinternal/db/mysql_impl.go',
  ].join('\n');
  const patchText = [
    '+++ b/frontend/src/components/Demo.tsx',
    '+/** 中文块注释 */',
    '+++ b/internal/db/mysql_impl.go',
    '+panic("boom")',
  ].join('\n');

  const violations = checkDiffViolations({ numstatText, patchText });
  assert.equal(violations.length, 5);
  assert.ok(violations.some((v) => v.includes('Sidebar.tsx')));
  assert.ok(violations.some((v) => v.includes('缺少同步以下语言文件')));
  assert.ok(violations.some((v) => v.includes('catalog.zip')));
  assert.ok(violations.some((v) => v.includes('块注释')));
  assert.ok(violations.some((v) => v.includes('panic')));
});

test('stop-quality-gate respects continuationActive to prevent infinite loops', () => {
  const res = evaluateStop(
    { continuationActive: true, terminationReason: 'NO_TOOL_CALL', cwd: 'd:/Work/CodeRepos/GoNavi' },
    () => {
      throw new Error('should not invoke git when continuationActive is true');
    },
  );
  assert.deepEqual(res, {});
});
