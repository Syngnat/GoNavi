import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function evaluatePreEdit(payload) {
  const args = payload?.toolCall?.args || {};
  const rawPath = String(args.Path || args.path || args.TargetFile || '').trim();
  if (!rawPath) return {};
  const normalized = rawPath.replace(/\\/g, '/').toLowerCase();
  if (/(^|\/)frontend\/wailsjs(\/|$)/.test(normalized)) {
    return {
      decision: 'deny',
      reason: '禁止手改 frontend/wailsjs/ 生成物；如需更新绑定请走 Wails 生成命令。',
    };
  }
  return {};
}

function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    const payload = raw ? JSON.parse(raw) : {};
    process.stdout.write(JSON.stringify(evaluatePreEdit(payload)));
  } catch {
    process.stdout.write('{}');
  }
}

const isDirectRun = Boolean(
  process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase(),
);
if (isDirectRun) {
  main();
}
