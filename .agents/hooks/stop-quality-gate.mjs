import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const FORBIDDEN_GROWTH_FILES = new Set([
  'frontend/src/App.tsx',
  'frontend/src/store.ts',
  'frontend/src/components/QueryEditor.tsx',
  'frontend/src/components/DataGrid.tsx',
  'frontend/src/components/Sidebar.tsx',
  'frontend/src/components/queryEditor/QueryEditorHelpers.ts',
  'internal/app/app.go',
  'internal/app/methods_db.go',
  'internal/app/methods_file.go',
]);

const REQUIRED_LOCALES = [
  'de-DE.json',
  'en-US.json',
  'ja-JP.json',
  'ru-RU.json',
  'zh-CN.json',
  'zh-TW.json',
];

const HAN_RE = /\p{Script=Han}/u;

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 8 * 1024 * 1024,
  });
}

function isUiProductionFile(file) {
  const norm = file.replace(/\\/g, '/');
  if (!norm.startsWith('frontend/src/')) return false;
  if (!/\.(ts|tsx)$/.test(norm)) return false;
  if (/\.(test|spec)\.(ts|tsx)$/.test(norm)) return false;
  return true;
}

function isRuntimeGoFile(file) {
  const norm = file.replace(/\\/g, '/');
  if (!norm.endsWith('.go') || norm.endsWith('_test.go')) return false;
  return norm.startsWith('internal/app/') || norm.startsWith('internal/db/');
}

export function checkDiffViolations({ numstatText, patchText }) {
  const violations = [];
  const changedFiles = new Set();

  for (const line of String(numstatText || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [addStr, delStr, rawFile] = parts;
    const file = rawFile.replace(/\\/g, '/').trim();
    changedFiles.add(file);
    if (FORBIDDEN_GROWTH_FILES.has(file)) {
      const adds = Number(addStr);
      const dels = Number(delStr);
      if (Number.isFinite(adds) && Number.isFinite(dels) && adds > dels) {
        violations.push(
          `禁止净增超大债务文件 ${file}（+${adds}/-${dels}），请把新逻辑拆到独立文件。`,
        );
      }
    }
    if (file.startsWith('frontend/wailsjs/')) {
      violations.push(`检测到 ${file} 变更，请确认非手改 Wails 生成物。`);
    }
  }

  // Check 6-locale sync + catalog.zip regeneration.
  const changedLocales = new Set();
  for (const file of changedFiles) {
    if (file.startsWith('shared/i18n/') && file.endsWith('.json')) {
      changedLocales.add(path.posix.basename(file));
    }
  }
  if (changedLocales.size > 0) {
    const missing = REQUIRED_LOCALES.filter((loc) => !changedLocales.has(loc));
    if (missing.length > 0) {
      violations.push(`修改了 shared/i18n 文案，但缺少同步以下语言文件：${missing.join('、')}。`);
    }
    if (!changedFiles.has('shared/i18n/catalog.zip')) {
      violations.push('修改了 shared/i18n/*.json，但未重新生成 shared/i18n/catalog.zip（请运行 go generate ./shared/i18n）。');
    }
  }

  // Scan added lines for block-comment Chinese in UI files and runtime Go panics.
  let currentFile = '';
  const uiReported = new Set();
  const panicReported = new Set();
  for (const line of String(patchText || '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).replace(/\\/g, '/').trim();
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const text = line.slice(1).trim();
    if (!text || text.startsWith('//')) continue;

    if (
      isUiProductionFile(currentFile)
      && !uiReported.has(currentFile)
      && (text.startsWith('/*') || text.startsWith('*') || text.startsWith('{/*'))
      && HAN_RE.test(text)
    ) {
      uiReported.add(currentFile);
      violations.push(
        `${currentFile} 新增了包含中文的块注释（/* */ 或 {/* */}），会导致 CI i18n 门禁误报；请改用 // 单行注释或英文。`,
      );
    }

    if (
      isRuntimeGoFile(currentFile)
      && !panicReported.has(currentFile)
      && /\bpanic\s*\(/.test(text)
    ) {
      panicReported.add(currentFile);
      violations.push(`${currentFile} 中新增了 panic()，internal/app 与 internal/db 禁止 panic。`);
    }
  }

  return violations;
}

export function evaluateStop(payload, gitRunner = runGit) {
  if (payload?.continuationActive === true) return {};
  if (payload?.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') return {};

  const cwd = String(payload?.cwd || process.cwd()).trim();
  if (!cwd) return {};

  let numstatText = '';
  let patchText = '';
  try {
    numstatText = gitRunner(cwd, ['diff', '--numstat', 'HEAD']);
    if (!numstatText.trim()) return {};
    patchText = gitRunner(cwd, ['diff', '-U0', 'HEAD']);
  } catch {
    return {};
  }

  const violations = checkDiffViolations({ numstatText, patchText });
  if (violations.length === 0) return {};

  return {
    decision: 'continue',
    reason: `[GoNavi Stop 门禁] 检测到以下规约违规，请先修复再结束本轮：\n- ${violations.join('\n- ')}`,
  };
}

function main() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    const payload = raw ? JSON.parse(raw) : {};
    process.stdout.write(JSON.stringify(evaluateStop(payload)));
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
