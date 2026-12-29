import type { YtEnhanceConfig } from './types';
import { loadConfig, saveConfig, sanitizeConfig } from './config';
import {
  applyCleanupConfig,
  clearCleanupAttributes,
  installCleanupStyles,
  redirectShortsIfNeeded,
  runWatchDomActions,
} from './cleanup';
import { startPlayerSession, type PlayerPersistentState } from './player';
import { startGuardSession } from './guard';
import { createSettingsPanel, type SettingsPanelHandle } from './ui';

const INSTANCE_KEY = '__ytEnhanceInstanceDispose__';

function bootstrap(): void {
  // 严格仅顶层窗口运行
  if (window.top !== window.self) return;

  const win = window as unknown as Record<string, unknown>;
  // 重复注入时先清理旧实例，保证幂等。
  const prevDispose = win[INSTANCE_KEY];
  if (typeof prevDispose === 'function') {
    try {
      (prevDispose as () => void)();
    } catch {
      // 旧实例清理异常不阻断新实例启动
    }
  }

  let config: YtEnhanceConfig = loadConfig();
  const globalAbort = new AbortController();
  let routeAbort: AbortController | null = null;
  let routeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const persistentPlayerState: PlayerPersistentState = {};
  let lastRouteKey = window.location.pathname + window.location.search;

  const styleEl = installCleanupStyles(document);
  applyCleanupConfig(config);

  const startRouteSession = (force: boolean) => {
    if (disposed || globalAbort.signal.aborted) return;
    const currentKey = window.location.pathname + window.location.search;
    if (!force && currentKey === lastRouteKey) {
      applyCleanupConfig(config);
      return;
    }
    lastRouteKey = currentKey;

    routeAbort?.abort();
    const nextController = new AbortController();
    routeAbort = nextController;
    const { signal } = nextController;

    applyCleanupConfig(config);

    if (redirectShortsIfNeeded(config, window)) {
      nextController.abort();
      return;
    }

    runWatchDomActions(config, signal, document);
    startPlayerSession(
      {
        getConfig: () => config,
        onSavePlaybackRate: (rate: number) => {
          // 倍速记忆只更新存储，不重启当前播放会话，避免打断播放。
          config = sanitizeConfig({ ...config, savedPlaybackRate: rate });
          saveConfig(config);
        },
      },
      signal,
      persistentPlayerState,
    );
    startGuardSession(() => config, signal);
  };

  const scheduleRouteSync = (force: boolean) => {
    if (routeDebounceTimer !== null) clearTimeout(routeDebounceTimer);
    routeDebounceTimer = setTimeout(() => {
      routeDebounceTimer = null;
      startRouteSession(force);
    }, 80);
  };

  window.addEventListener('yt-navigate-finish', () => scheduleRouteSync(true), { signal: globalAbort.signal });
  window.addEventListener('popstate', () => scheduleRouteSync(true), { signal: globalAbort.signal });

  const panel: SettingsPanelHandle = createSettingsPanel(
    config,
    (next) => {
      config = sanitizeConfig(next);
      saveConfig(config);
      applyCleanupConfig(config);
      // 立即重启当前会话级特性以响应开关变化（无需刷新页面）。
      startRouteSession(true);
    },
    globalAbort.signal,
    document,
  );

  startRouteSession(true);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    globalAbort.abort();
    routeAbort?.abort();
    routeAbort = null;
    if (routeDebounceTimer !== null) {
      clearTimeout(routeDebounceTimer);
      routeDebounceTimer = null;
    }
    panel.destroy();
    styleEl.remove();
    clearCleanupAttributes(document.documentElement);
    if (win[INSTANCE_KEY] === dispose) delete win[INSTANCE_KEY];
  };

  win[INSTANCE_KEY] = dispose;
}

bootstrap();
