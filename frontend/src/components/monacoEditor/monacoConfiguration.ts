import { loader } from '@monaco-editor/react';
import { GONAVI_MONACO_LANGUAGE_LOADERS } from '../monacoLanguageLoaders';
import { isTestRuntime, installMonacoWorkerEnvironment } from './monacoWorkerEnvironment';

let monacoConfiguredPromise: Promise<void> | null = null;
let monacoConfigured = false;

export const isMonacoConfigured = (): boolean => isTestRuntime() || monacoConfigured;

export const ensureMonacoConfigured = (): Promise<void> => {
  if (isTestRuntime()) {
    monacoConfigured = true;
    return Promise.resolve();
  }

  if (!monacoConfiguredPromise) {
    const pending = import('monaco-editor/esm/nls.messages.zh-cn')
      .then(() => Promise.all([
        import('monaco-editor/esm/vs/editor/editor.api.js'),
        import('monaco-editor/esm/vs/editor/editor.worker?worker'),
        import('monaco-editor/esm/vs/language/json/json.worker?worker'),
        // On-demand editor features (side-effect import); language loaders live in monacoLanguageLoaders.ts.
        import('monaco-editor/esm/vs/editor/editor.all.js'),
        ...GONAVI_MONACO_LANGUAGE_LOADERS.map((load) => load()),
      ]))
      .then(([monaco, editorWorker, jsonWorker]) => {
        installMonacoWorkerEnvironment(globalThis as unknown as Record<string, unknown>, {
          editor: () => new editorWorker.default(),
          json: () => new jsonWorker.default(),
        });
        loader.config({ monaco });
        monacoConfigured = true;
      })
      .catch((error) => {
        if (monacoConfiguredPromise === pending) {
          monacoConfiguredPromise = null;
        }
        throw error;
      });
    monacoConfiguredPromise = pending;
  }

  return monacoConfiguredPromise;
};
