import type { YtEnhanceConfig } from './types';

/**
 * 纯逻辑：将 Connection Speed 的 Kbps 按十进制 ÷ 8000 换算成 MB/s 附加显示，保留原值。
 * 已含 MB/s 或非 Kbps 文本返回 null，避免重复附加。
 */
export function formatConnectionSpeedWithMB(text: string): string | null {
  if (typeof text !== 'string' || text.includes('MB/s')) return null;
  const match = /(\d[\d,]*(?:\.\d+)?)\s*Kbps/i.exec(text);
  if (!match) return null;
  const kbps = Number.parseFloat(match[1].replace(/,/g, ''));
  if (!Number.isFinite(kbps)) return null;
  const mbPerSec = (kbps / 8000).toFixed(2);
  const trimmed = text.trim();
  return `${trimmed} (${mbPerSec} MB/s)`;
}

const CONTINUE_WATCHING_DIALOG_RE =
  /(video paused|continue watching|视频已暂停|影片已暫停|继续观看|繼續觀看)/i;
const CONTINUE_WATCHING_NEGATIVE_RE =
  /(^(don'?t|do not|no|cancel|dismiss|stop|不|不要|取消|否)\b|(don'?t|do not)\s+continue|不再|不要继续|不要繼續)/i;
const CONTINUE_WATCHING_CONFIRM_RE =
  /^(yes|ok|continue|continue watching|是|确定|確定|继续|繼續|继续观看|繼續觀看)$/i;

/** 纯逻辑：校验按钮文案为正向确认语义，排除“Don't continue watching”等否定按钮。 */
export function isContinueWatchingConfirmText(text: string): boolean {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized || CONTINUE_WATCHING_NEGATIVE_RE.test(normalized)) return false;
  return CONTINUE_WATCHING_CONFIRM_RE.test(normalized);
}

/** 在 ytd-popup-container 内匹配“继续观看”确认弹窗的确认按钮。 */
export function findContinueWatchingButton(popupRoot: HTMLElement): HTMLButtonElement | null {
  const dialogs = popupRoot.querySelectorAll<HTMLElement>('yt-confirm-dialog-renderer');
  for (const dialog of dialogs) {
    if (!isPopupVisible(dialog)) continue;
    const dialogText = dialog.textContent?.trim() ?? '';
    if (!CONTINUE_WATCHING_DIALOG_RE.test(dialogText)) continue;
    const confirmBtn = dialog.querySelector<HTMLButtonElement>(
      '#confirm-button button, #confirm-button [role="button"]',
    );
    if (confirmBtn && isContinueWatchingConfirmText(confirmBtn.textContent ?? '')) {
      return confirmBtn;
    }
  }
  return null;
}

function isPopupVisible(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
  return true;
}

/**
 * 挂机与统计会话：绑定到 route/config session signal。
 * - 继续观看弹窗：仅观察 ytd-popup-container 子树，防抖 + WeakSet 单次点击去重。
 * - 后台防暂停：仅切后台 ≤1500ms 窗口内被自动暂停时尝试 play() 一次，静默 rejection。
 * - 网速换算：仅在 .html5-video-info-panel 存在且可见时挂局部 observer，关闭即断开。
 */
export function startGuardSession(getConfig: () => YtEnhanceConfig, signal: AbortSignal): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // 1. 继续观看弹窗（支持 SPA 替换 ytd-popup-container 后自动重绑）
  let popupObserver: MutationObserver | null = null;
  let observedPopup: Element | null = null;
  let popupDebounce: ReturnType<typeof setTimeout> | null = null;
  const clickedDialogs = new WeakSet<Element>();

  const tryDismiss = () => {
    if (signal.aborted || !getConfig().dismissContinueWatching) return;
    const popup = document.querySelector<HTMLElement>('ytd-popup-container');
    if (!popup || !isPopupVisible(popup)) return;
    const btn = findContinueWatchingButton(popup);
    if (!btn || clickedDialogs.has(btn)) return;
    const mainVideo = document.querySelector<HTMLVideoElement>('ytd-watch-flexy video.html5-main-video, ytd-watch-flexy video');
    const paused = mainVideo ? mainVideo.paused : true;
    if (!paused) return;
    clickedDialogs.add(btn);
    btn.click();
  };

  const ensurePopupObserver = () => {
    if (signal.aborted || !getConfig().dismissContinueWatching) return;
    const livePopup = document.querySelector('ytd-popup-container');
    if (!livePopup) {
      if (popupObserver) {
        popupObserver.disconnect();
        popupObserver = null;
        observedPopup = null;
      }
      return;
    }
    if (popupObserver && observedPopup === livePopup && observedPopup.isConnected) {
      tryDismiss();
      return;
    }
    popupObserver?.disconnect();
    observedPopup = livePopup;
    popupObserver = new MutationObserver(() => {
      if (popupDebounce !== null) return;
      popupDebounce = setTimeout(() => {
        popupDebounce = null;
        if (!observedPopup?.isConnected) {
          ensurePopupObserver();
          return;
        }
        tryDismiss();
      }, 180);
    });
    popupObserver.observe(livePopup, { childList: true, subtree: true, characterData: true });
    tryDismiss();
  };

  if (getConfig().dismissContinueWatching) {
    ensurePopupObserver();
    if (!observedPopup) {
      // 仅用于发现一次 popup 容器，找到后立即断开；带有限超时避免永久观察。
      const finder = new MutationObserver(() => {
        const found = document.querySelector('ytd-popup-container');
        if (found) {
          finder.disconnect();
          ensurePopupObserver();
        }
      });
      finder.observe(document.documentElement, { childList: true, subtree: true });
      const finderTimeout = setTimeout(() => finder.disconnect(), 15000);
      signal.addEventListener('abort', () => {
        finder.disconnect();
        clearTimeout(finderTimeout);
      }, { once: true });
    }
    // 当主视频暂停时复核 popup 容器是否已被 SPA 替换，零后台轮询成本。
    document.addEventListener(
      'pause',
      () => {
        if (!observedPopup?.isConnected) ensurePopupObserver();
      },
      { signal, capture: true },
    );
  }

  // 2. 防后台自动暂停（保守短窗口策略）
  let hiddenAt = 0;
  let wasPlayingOnHide = false;
  let resumedOnce = false;

  const getMainVideo = (): HTMLVideoElement | null =>
    document.querySelector<HTMLVideoElement>('ytd-watch-flexy video.html5-main-video, ytd-watch-flexy video');

  document.addEventListener(
    'visibilitychange',
    () => {
      if (!getConfig().preventBackgroundPause) {
        wasPlayingOnHide = false;
        return;
      }
      if (document.visibilityState === 'hidden') {
        const video = getMainVideo();
        wasPlayingOnHide = !!video && !video.paused && !video.ended;
        hiddenAt = performance.now();
        resumedOnce = false;
      } else {
        wasPlayingOnHide = false;
      }
    },
    { signal },
  );

  document.addEventListener(
    'pause',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLVideoElement) || signal.aborted) return;
      if (!target.closest('ytd-watch-flexy') || target.closest('ytd-miniplayer')) return;
      if (!getConfig().preventBackgroundPause || resumedOnce) return;
      if (document.visibilityState !== 'hidden' || !wasPlayingOnHide) return;
      const elapsed = performance.now() - hiddenAt;
      if (elapsed < 0 || elapsed > 1500) return;
      resumedOnce = true;
      try {
        const p = target.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {
        // 浏览器策略拒绝时静默忽略
      }
    },
    { signal, capture: true },
  );

  // 3. Connection Speed 换算：仅面板可见时观察面板，面板关闭立即断开。
  let panelObserver: MutationObserver | null = null;
  let observedPanel: HTMLElement | null = null;
  let statsScanTimer: ReturnType<typeof setTimeout> | null = null;
  const convertPanelOnce = (panel: HTMLElement) => {
    if (!getConfig().convertStatsSpeed) return;
    // 避免 observer 自身写入触发死循环：记录标记只用于同一轮遍历保护，值本身幂等。
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.nodeValue && /Kbps/i.test(node.nodeValue) && !node.nodeValue.includes('MB/s')) {
        nodes.push(node);
      }
    }
    for (const node of nodes) {
      const text = node.nodeValue ?? '';
      const parentRow = node.parentElement;
      const rowContext = parentRow?.parentElement?.textContent ?? parentRow?.textContent ?? '';
      if (!/Connection Speed/i.test(rowContext) && !/Connection Speed/i.test(text)) continue;
      const formatted = formatConnectionSpeedWithMB(text);
      if (formatted) node.nodeValue = text.replace(text.trim(), formatted);
    }
  };

  const isStatsPanelVisible = (panel: HTMLElement | null): panel is HTMLElement => {
    if (!panel || !panel.isConnected) return false;
    if (panel.hidden || panel.style.display === 'none') return false;
    return panel.getClientRects().length > 0 || panel.offsetParent !== null;
  };

  const disconnectPanelObserver = () => {
    if (panelObserver) {
      panelObserver.disconnect();
      panelObserver = null;
      observedPanel = null;
    }
  };

  const ensurePanelWatcher = () => {
    if (signal.aborted || !getConfig().convertStatsSpeed) {
      disconnectPanelObserver();
      return;
    }
    const panel = document.querySelector<HTMLElement>('.html5-video-info-panel');
    if (isStatsPanelVisible(panel)) {
      if (observedPanel !== panel || !panelObserver) {
        disconnectPanelObserver();
        observedPanel = panel;
        const target = panel;
        panelObserver = new MutationObserver(() => {
          if (!isStatsPanelVisible(target) || !getConfig().convertStatsSpeed) {
            disconnectPanelObserver();
            return;
          }
          if (statsScanTimer !== null) return;
          statsScanTimer = setTimeout(() => {
            statsScanTimer = null;
            if (isStatsPanelVisible(target) && getConfig().convertStatsSpeed) {
              convertPanelOnce(target);
            } else {
              disconnectPanelObserver();
            }
          }, 150);
        });
        panelObserver.observe(target, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['style', 'class', 'hidden'],
        });
        convertPanelOnce(target);
      }
    } else {
      // 面板关闭/隐藏立即断开 observer
      disconnectPanelObserver();
    }
  };

  // 观察主播放器容器以感知统计面板打开/重新显示（不做定时轮询空转）。
  let statsRootObserver: MutationObserver | null = null;
  if (getConfig().convertStatsSpeed) {
    const playerHost = document.getElementById('movie_player') ?? document.body;
    statsRootObserver = new MutationObserver(() => {
      if (statsScanTimer !== null) return;
      statsScanTimer = setTimeout(() => {
        statsScanTimer = null;
        ensurePanelWatcher();
      }, 250);
    });
    statsRootObserver.observe(playerHost, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });
    ensurePanelWatcher();
  }

  signal.addEventListener(
    'abort',
    () => {
      popupObserver?.disconnect();
      popupObserver = null;
      if (popupDebounce !== null) clearTimeout(popupDebounce);
      statsRootObserver?.disconnect();
      panelObserver?.disconnect();
      if (statsScanTimer !== null) clearTimeout(statsScanTimer);
    },
    { once: true },
  );
}
