import { onReady } from '@my-userscripts/shared';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { getActiveProfile, loadConfig, saveConfig, type BtConfig } from './config.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { isEditableTarget } from './dom-rules.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { TranslationCache } from './cache.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { PageTranslator } from './page-translator.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { testProfileConnection, type GmRequestFn } from './provider.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { SelectionController } from './selection.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { createFloatingBall, createSettingsPanel, type FloatingBallHandle, type SettingsPanelHandle } from './ui.ts';

const GLOBAL_INSTANCE_KEY = Symbol.for('my-userscripts:bilingual-translate:instance');

export interface BilingualTranslateInstance {
  destroy: () => void;
}

interface GlobalScopeWithInstance {
  [GLOBAL_INSTANCE_KEY]?: BilingualTranslateInstance;
}

export function initBilingualTranslate(options: { requestFn?: GmRequestFn } = {}): BilingualTranslateInstance {
  const scope = globalThis as GlobalScopeWithInstance;
  if (scope[GLOBAL_INSTANCE_KEY]) {
    return scope[GLOBAL_INSTANCE_KEY]!;
  }

  let config: BtConfig = loadConfig();
  let destroyed = false;
  const lifecycleAbort = new AbortController();
  const cache = new TranslationCache(500);

  const persistConfig = (next: BtConfig, applyProfileSwitch = false): void => {
    const prevActive = getActiveProfile(config);
    config = saveConfig(next);
    if (applyProfileSwitch || JSON.stringify(prevActive) !== JSON.stringify(getActiveProfile(config))) {
      selection.closeAll();
      if (pageTranslator.isEnabled) {
        pageTranslator.setEnabled(false);
        pageTranslator.setEnabled(true);
      }
    }
  };

  let ball: FloatingBallHandle | null = null;
  let settingsPanel: SettingsPanelHandle | null = null;

  const openSettings = (): void => {
    if (destroyed) return;
    if (settingsPanel?.isOpen()) return;
    settingsPanel?.close();
    settingsPanel = createSettingsPanel({
      initialConfig: config,
      onSave: (next) => {
        persistConfig(next, false);
      },
      onClose: () => {
        settingsPanel = null;
      },
      onTestConnection: (profile, signal) =>
        testProfileConnection(profile, { signal, requestFn: options.requestFn }),
    });
  };

  const pageTranslator = new PageTranslator({
    getProfile: () => getActiveProfile(config),
    cache,
    requestFn: options.requestFn,
    onStateChange: (state) => ball?.update(state),
  });

  ball = createFloatingBall({
    onTogglePage: () => pageTranslator.toggle(),
    onOpenSettings: openSettings,
    onContinueBudget: () => pageTranslator.continueBudget(),
  });
  ball.update(pageTranslator.getState());

  const selection = new SelectionController({
    getConfig: () => config,
    onPersistConfig: (next) => persistConfig(next, true),
    cache,
    requestFn: options.requestFn,
  });

  const onKeydown = (event: KeyboardEvent): void => {
    if (destroyed || event.defaultPrevented || event.repeat || event.isComposing) return;
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 't' && event.key !== 'T' && event.code !== 'KeyT') return;
    if (isEditableTarget(event.target)) return;
    if (settingsPanel?.isOpen()) return;
    event.preventDefault();
    pageTranslator.toggle();
  };

  let lastHref = location.href;
  const checkRoute = (): void => {
    if (destroyed) return;
    if (location.href !== lastHref) {
      lastHref = location.href;
      selection.closeAll();
    }
    pageTranslator.notifyUrlMaybeChanged();
  };

  const origPushState = history.pushState;
  const origReplaceState = history.replaceState;
  const wrappedPushState: History['pushState'] = function (this: History, ...args) {
    const result = origPushState.apply(this, args);
    checkRoute();
    return result;
  };
  const wrappedReplaceState: History['replaceState'] = function (this: History, ...args) {
    const result = origReplaceState.apply(this, args);
    checkRoute();
    return result;
  };
  history.pushState = wrappedPushState;
  history.replaceState = wrappedReplaceState;

  document.addEventListener('keydown', onKeydown, { signal: lifecycleAbort.signal });
  window.addEventListener('popstate', checkRoute, { signal: lifecycleAbort.signal });
  window.addEventListener('hashchange', checkRoute, { signal: lifecycleAbort.signal });

  if (typeof GM_registerMenuCommand === 'function') {
    try {
      GM_registerMenuCommand('开关整页双语（Alt+T）', () => {
        if (!destroyed) pageTranslator.toggle();
      });
      GM_registerMenuCommand('打开翻译设置', openSettings);
    } catch {
      // Menu registration is best-effort; FAB and shortcut still work.
    }
  }

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    lifecycleAbort.abort();
    if (history.pushState === wrappedPushState) history.pushState = origPushState;
    if (history.replaceState === wrappedReplaceState) history.replaceState = origReplaceState;
    pageTranslator.destroy();
    selection.destroy();
    ball?.destroy();
    ball = null;
    settingsPanel?.close();
    settingsPanel = null;
    cache.clear();
    if (scope[GLOBAL_INSTANCE_KEY] === instance) {
      delete scope[GLOBAL_INSTANCE_KEY];
    }
  };

  window.addEventListener(
    'pagehide',
    (event: PageTransitionEvent) => {
      if (!event.persisted) destroy();
    },
    { signal: lifecycleAbort.signal },
  );
  window.addEventListener('beforeunload', destroy, { signal: lifecycleAbort.signal });

  const instance: BilingualTranslateInstance = { destroy };
  scope[GLOBAL_INSTANCE_KEY] = instance;
  return instance;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  onReady(() => {
    initBilingualTranslate();
  });
}
