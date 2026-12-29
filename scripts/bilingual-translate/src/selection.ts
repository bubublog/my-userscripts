import type { BtConfig } from './config';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { setActiveProfile } from './config.ts';
import type { TranslationCache } from './cache';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { isEditableTarget, isOwnUiTarget } from './dom-rules.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { buildCacheKey, detectDirection, directionLangs, reverseDirection, type Direction } from './lang.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { isAbortError, translateSelectionTask, type GmRequestFn, type TaskHandle } from './provider.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { createSelectionUi, isEventInsideHost, type SelectionUiHandle } from './ui.ts';

export const MIN_SELECTION_CHARS = 2;
export const MAX_SELECTION_CHARS = 5_000;

export function isValidSelectionText(text: string): boolean {
  const clean = text.trim();
  if (clean.length < MIN_SELECTION_CHARS || clean.length > MAX_SELECTION_CHARS) return false;
  return /[A-Za-z\u3400-\u4dbf\u4e00-\u9fff]/.test(clean);
}

export interface SelectionControllerOptions {
  getConfig: () => BtConfig;
  onPersistConfig: (config: BtConfig) => void;
  cache: TranslationCache;
  requestFn?: GmRequestFn;
  uiFactory?: typeof createSelectionUi;
}

export class SelectionController {
  private readonly options: SelectionControllerOptions;
  private readonly ui: SelectionUiHandle;
  private readonly listenerAbort = new AbortController();
  private selectionTimer: ReturnType<typeof setTimeout> | null = null;
  private activeTask: TaskHandle<string> | null = null;
  private seq = 0;
  private selectedText = '';
  private direction: Direction = 'en->zh';
  private destroyed = false;

  constructor(options: SelectionControllerOptions) {
    this.options = options;
    const factory = options.uiFactory ?? createSelectionUi;
    this.ui = factory({
      onIconClick: (text) => this.startTranslation(text),
      onClosePopup: () => this.closePopup(),
      onSwitchProfile: (profileId) => this.switchProfile(profileId),
      onReverseDirection: () => this.reverseAndRetranslate(),
    });

    const signal = this.listenerAbort.signal;
    document.addEventListener('mouseup', this.onMouseUp, { signal });
    document.addEventListener('keyup', this.onKeyUp, { signal });
    document.addEventListener('mousedown', this.onDocMouseDown, { capture: true, signal });
    document.addEventListener('keydown', this.onKeyDown, { signal });
  }

  private onMouseUp = (event: MouseEvent): void => {
    if (this.destroyed || isEventInsideHost(event, this.ui.host)) return;
    this.scheduleSelectionCheck();
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (this.destroyed || event.key === 'Escape') return;
    if (!event.shiftKey && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    this.scheduleSelectionCheck();
  };

  private scheduleSelectionCheck(): void {
    if (this.selectionTimer !== null) clearTimeout(this.selectionTimer);
    this.selectionTimer = setTimeout(() => {
      this.selectionTimer = null;
      if (!this.destroyed) this.inspectSelection();
    }, 10);
  }

  private isNodeInIgnoredContext(node: Node | null): boolean {
    if (!node) return true;
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    if (isEditableTarget(el)) return true;
    if (isOwnUiTarget(el)) return true;
    if (el && (el === this.ui.host || this.ui.host.contains(el))) return true;
    return false;
  }

  private inspectSelection(): void {
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      if (!this.ui.isPopupOpen()) this.ui.hideIcon();
      return;
    }
    if (this.isNodeInIgnoredContext(selection.anchorNode) || this.isNodeInIgnoredContext(selection.focusNode)) {
      this.ui.hideIcon();
      return;
    }
    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (!isValidSelectionText(text)) {
      this.ui.hideIcon();
      return;
    }
    if (text === this.selectedText && (this.ui.isIconVisible() || this.ui.isPopupOpen())) {
      return; // Same selection already handled.
    }

    // New selection invalidates in-flight translation immediately.
    this.abortInflight();
    this.ui.closePopup();
    this.selectedText = text;
    this.direction = detectDirection(text);
    try {
      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0)) return;
      this.ui.showIcon(rect, text);
    } catch {
      // Ignore detached ranges.
    }
  }

  startTranslation(text: string): void {
    if (this.destroyed || !isValidSelectionText(text)) return;
    const config = this.options.getConfig();
    const profile = config.profiles.find((p) => p.id === config.activeProfileId) ?? config.profiles[0]!;
    const { source, target } = directionLangs(this.direction);

    this.abortInflight();
    const mySeq = this.seq;
    const key = buildCacheKey({
      profileId: profile.id,
      type: profile.type,
      endpoint: profile.endpoint,
      model: profile.model,
      systemPrompt: profile.systemPrompt,
      sourceLang: source,
      targetLang: target,
      text,
    });

    this.ui.openPopup({
      text,
      direction: this.direction,
      profiles: config.profiles,
      activeProfileId: profile.id,
    });

    const cached = this.options.cache.get(key);
    if (cached !== undefined) {
      this.ui.setPopupTranslation(cached);
      this.ui.setPopupStatus('已命中内存缓存');
      return;
    }

    const task = translateSelectionTask({
      profile,
      text,
      direction: this.direction,
      requestFn: this.options.requestFn,
      onPartial: (partial) => {
        if (mySeq !== this.seq || !this.ui.isPopupOpen()) return;
        this.ui.setPopupTranslation(partial);
      },
    });
    this.activeTask = task;
    task.promise
      .then((fullText) => {
        if (mySeq !== this.seq || this.destroyed) return;
        if (this.activeTask === task) this.activeTask = null;
        this.options.cache.set(key, fullText);
        if (this.ui.isPopupOpen()) {
          this.ui.setPopupTranslation(fullText);
          this.ui.setPopupStatus('翻译完成');
        }
      })
      .catch((err) => {
        if (mySeq !== this.seq || this.destroyed || isAbortError(err)) return;
        if (this.activeTask === task) this.activeTask = null;
        const msg = err instanceof Error ? err.message : String(err);
        if (this.ui.isPopupOpen()) this.ui.setPopupStatus(`翻译失败：${msg}`, 'error');
      });
  }

  private switchProfile(profileId: string): void {
    const current = this.options.getConfig();
    const next = setActiveProfile(current, profileId);
    this.options.onPersistConfig(next);
    this.abortInflight();
    if (this.ui.isPopupOpen() && this.selectedText) {
      this.startTranslation(this.selectedText);
    }
  }

  private reverseAndRetranslate(): void {
    this.direction = reverseDirection(this.direction);
    this.ui.setPopupDirection(this.direction);
    this.abortInflight();
    if (this.selectedText) this.startTranslation(this.selectedText);
  }

  private abortInflight(): void {
    this.seq++;
    if (this.activeTask) {
      this.activeTask.abort();
      this.activeTask = null;
    }
  }

  closePopup(): void {
    this.abortInflight();
    this.ui.closePopup();
  }

  /** Route change / page cleanup hook. */
  closeAll(): void {
    this.abortInflight();
    this.selectedText = '';
    if (this.selectionTimer !== null) {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = null;
    }
    this.ui.hideAll();
  }

  private onDocMouseDown = (event: MouseEvent): void => {
    if (isEventInsideHost(event, this.ui.host)) return;
    if (this.ui.isPopupOpen()) this.closePopup();
    else if (this.ui.isIconVisible()) this.ui.hideIcon();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    if (this.ui.isPopupOpen() || this.ui.isIconVisible()) {
      event.stopPropagation();
      this.closePopup();
      this.ui.hideIcon();
    }
  };

  destroy(): void {
    if (this.destroyed) return;
    this.closeAll();
    this.destroyed = true;
    this.listenerAbort.abort();
    this.ui.destroy();
  }
}
