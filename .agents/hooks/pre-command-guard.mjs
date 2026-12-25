import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Strip quoted literals so commit messages or grep patterns mentioning git push do not trigger false positives.
export function stripQuotedSegments(commandLine) {
  let out = '';
  let quote = null;
  for (let i = 0; i < commandLine.length; i++) {
    const ch = commandLine[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < commandLine.length) {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

export function evaluatePreCommand(payload) {
  const args = payload?.toolCall?.args || {};
  const rawCmd = String(args.CommandLine || args.commandLine || args.command || '').trim();
  if (!rawCmd) return {};

  const unquoted = stripQuotedSegments(rawCmd);
  const segments = unquoted
    .split(/(?:&&|\|\||;|\r?\n)+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    if (/(^|\s)git\s+push\b[^\n]*(--force|-f)\b[^\n]*\b(main|dev)\b/i.test(seg)) {
      return {
        decision: 'deny',
        reason: '禁止对 main/dev 分支执行 force push。',
      };
    }
    if (/(^|\s)rm\s+-[^\s]*r[^\s]*f[^\s]*\s+\/(\s|$)/i.test(seg)) {
      return {
        decision: 'deny',
        reason: '拦截高危根目录递归删除命令。',
      };
    }
    if (/(^|\s)git\s+push\b/i.test(seg)) {
      return {
        decision: 'force_ask',
        reason: '涉及远端推送（git push），需人工确认后再执行。',
      };
    }
    if (/(^|\s)gh\s+release\s+(create|delete|edit|upload)\b/i.test(seg)) {
      return {
        decision: 'force_ask',
        reason: '涉及 GitHub Release 变更，需人工确认后再执行。',
      };
    }
    if (/(^|\s)git\s+reset\s+--hard\b/i.test(seg)) {
      return {
        decision: 'force_ask',
        reason: '涉及 git reset --hard（可能丢失未提交修改），需人工确认。',
      };
    }
  }
  return {};
}

function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    const payload = raw ? JSON.parse(raw) : {};
    process.stdout.write(JSON.stringify(evaluatePreCommand(payload)));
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
