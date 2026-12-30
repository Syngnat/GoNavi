// Builds the macOS development app as bin/GoNavi.app instead of a naked
// executable. A bare Go binary has no CFBundleIdentifier, so WebKit puts its
// localStorage in ~/Library/WebKit/GoNavi, while the packaged app uses
// ~/Library/WebKit/com.wails.GoNavi. Keeping the development build inside an
// app bundle with the production identifier makes both channels read and write
// the same UI settings.
//
// The page origin is handled separately by resolveV3StartURL in
// cmd/wails3app/window.go: the dev window loads the v2 origin rather than the
// Vite port, so the origin half of the localStorage key also matches v2.
//
// Usage: node scripts/build-wails3-dev-app.mjs [bin-dir] [app-name]
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.error('build-wails3-dev-app.mjs only runs on macOS');
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const binDir = process.argv[2] || 'bin';
const appName = process.argv[3] || 'GoNavi';
const appDir = resolve(root, binDir, `${appName}.app`);
const contentsDir = join(appDir, 'Contents');
const macOSDir = join(contentsDir, 'MacOS');
const resourcesDir = join(contentsDir, 'Resources');
const executable = join(macOSDir, appName);

rmSync(appDir, { recursive: true, force: true });
mkdirSync(macOSDir, { recursive: true });
mkdirSync(resourcesDir, { recursive: true });

execFileSync(
  'go',
  [
    'build',
    '-tags',
    'wails3',
    '-trimpath',
    '-buildvcs=false',
    '-ldflags',
    '-X GoNavi-Wails/internal/app.AppVersion=dev-local -X main.devBuild=1',
    '-o',
    executable,
    './cmd/wails3app',
  ],
  { cwd: root, stdio: 'inherit' },
);

copyFileSync(join(root, 'build/darwin/icon.icns'), join(resourcesDir, 'iconfile.icns'));

const version = readFileSync(join(root, 'version/dev-version.txt'), 'utf8').trim() || '0.0.0';
execFileSync(
  'python3',
  [
    join(root, 'scripts/render-darwin-info-plist.py'),
    '--mode',
    'dev',
    '--app-name',
    appName,
    '--version',
    version,
    '--output',
    join(contentsDir, 'Info.plist'),
  ],
  { cwd: root, stdio: 'inherit' },
);

execFileSync(
  'bash',
  [join(root, 'scripts/codesign-dev-app.sh'), appDir],
  { cwd: root, stdio: 'inherit' },
);
console.log(`built ${join(binDir, `${appName}.app`)}`);
