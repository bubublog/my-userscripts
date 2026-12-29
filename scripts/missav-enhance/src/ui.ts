import type { Settings } from './types';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { formatSpeed, type PlayerController } from './player.ts';

export const CSS = `.mve-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;box-sizing:border-box;margin:8px 0 6px;padding:6px 8px;border:1px solid rgba(255,255,255,0.08);border-radius:8px;background:rgba(24,24,27,0.94);color:#e4e4e7;font:500 12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}.mve-toolbar .mve-btn{appearance:none;border:1px solid rgba(255,255,255,0.1);border-radius:6px;background:rgba(255,255,255,0.05);color:#e4e4e7;padding:4px 9px;min-width:42px;font:inherit;cursor:pointer;transition:background 0.15s ease,border-color 0.15s ease}.mve-toolbar .mve-btn:hover{background:rgba(255,255,255,0.12);border-color:rgba(255,255,255,0.2)}.mve-toolbar .mve-btn.is-active{background:#e11d48;border-color:#e11d48;color:#fff}.mve-toolbar .mve-spacer{flex:1 1 auto}.mve-osd{position:fixed;left:50%;top:46%;transform:translate(-50%,-50%);z-index:2147483000;max-width:88vw;box-sizing:border-box;padding:9px 16px;border-radius:8px;background:rgba(20,20,23,0.92);color:#fafafa;font:600 15px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;letter-spacing:0.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;opacity:0;transition:opacity 0.2s ease;box-shadow:0 6px 24px rgba(0,0,0,0.35)}.mve-osd.is-visible{opacity:1}.mve-modal-backdrop{position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.62);font:13px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}.mve-settings{width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:16px 18px;border-radius:10px;border:1px solid rgba(255,255,255,0.1);background:#18181b;color:#f4f4f5;box-shadow:0 18px 48px rgba(0,0,0,0.5)}.mve-settings h2{margin:0 0 12px;font-size:15px;font-weight:600;color:#fafafa}.mve-settings-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}.mve-settings-row label{color:#d4d4d8}.mve-settings select{min-width:104px;padding:4px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);background:#27272a;color:#f4f4f5;font:inherit}.mve-check{display:flex;align-items:center;gap:8px;margin:8px 0;color:#d4d4d8;cursor:pointer}.mve-check input{accent-color:#e11d48;margin:0}.mve-settings-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}.mve-settings-actions button{padding:5px 14px;border-radius:6px;border:1px solid rgba(255,255,255,0.14);background:#27272a;color:#f4f4f5;font:inherit;cursor:pointer}.mve-settings-actions button[type="submit"]{background:#e11d48;border-color:#e11d48;color:#fff}html.mve-theater-mode div.content-without-search>div>div.order-first{flex:1 1 100% !important;max-width:100% !important;width:100% !important}html.mve-theater-mode div.content-without-search>div>div.order-first ~ *:has(.thumbnail){display:none !important}`;

const QUICK_SEEKS: ReadonlyArray<{ delta: number; label: string }> = [
  { delta: -30, label: '-30s' },
  { delta: -10, label: '-10s' },
  { delta: 10, label: '+10s' },
  { delta: 30, label: '+30s' },
  { delta: 60, label: '+60s' },
];

export type LibraryToolbarAction = 'favorite' | 'follow' | 'subtitle' | 'library' | 'sync';

export interface EnhanceUiOptions {
  onOpenLibrary?: (action: LibraryToolbarAction) => void;
  getUnreadCount?: () => number;
}

export interface EnhanceUiHandle {
  ensureToolbar: () => void;
  setRate: (rate: number) => void;
  setTheaterActive: (active: boolean) => void;
  setUnreadCount: (count: number) => void;
  dispose: () => void;
}

export function createEnhanceUi(controller: PlayerController, options: EnhanceUiOptions = {}): EnhanceUiHandle {
  const uiAbort = new AbortController();
  let toolbar: HTMLDivElement | null = null;
  let speedBtn: HTMLButtonElement | null = null;
  let theaterBtn: HTMLButtonElement | null = null;
  let settingsBtn: HTMLButtonElement | null = null;
  let libraryBtn: HTMLButtonElement | null = null;
  let modalOverlay: HTMLDivElement | null = null;
  let modalAbort: AbortController | null = null;
  let disposed = false;

  function makeButton(parent: HTMLElement, text: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mve-btn';
    btn.textContent = text;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.addEventListener('click', () => {
      onClick();
      btn.blur();
    }, { signal: uiAbort.signal });
    parent.appendChild(btn);
    return btn;
  }

  function buildToolbar(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'mve-toolbar';
    bar.setAttribute('data-mve-ui', 'toolbar');

    for (const item of QUICK_SEEKS) {
      makeButton(bar, item.label, `${item.delta > 0 ? '快进' : '快退'} ${Math.abs(item.delta)} 秒`, () => {
        controller.seekBy(item.delta);
      });
    }

    speedBtn = makeButton(bar, formatSpeed(controller.getVideo()?.playbackRate ?? 1), '切换倍速（[ / ] 微调，\\ 复位 1.0x）', () => {
      controller.cycleSpeed();
    });
    theaterBtn = makeButton(bar, '影院模式', '影院 / 宽屏模式（快捷键 t）', () => {
      controller.toggleTheater();
    });
    theaterBtn.setAttribute('aria-pressed', 'false');
    makeButton(bar, '重头播放', '从头开始播放当前视频', () => {
      controller.restart();
    });

    if (options.onOpenLibrary) {
      makeButton(bar, '收藏/评分', '收藏当前影片、评分与笔记', () => options.onOpenLibrary?.('favorite'));
      makeButton(bar, '关注女优', '关注/取关本片女优与追番管理', () => options.onOpenLibrary?.('follow'));
      makeButton(bar, '本地字幕', '导入或调整离线字幕', () => options.onOpenLibrary?.('subtitle'));
      makeButton(bar, '云同步', '坚果云 WebDAV 双向同步设置', () => options.onOpenLibrary?.('sync'));
      libraryBtn = makeButton(bar, libraryButtonLabel(options.getUnreadCount?.() ?? 0), '打开本地片库与观影看板', () => options.onOpenLibrary?.('library'));
    }

    const spacer = document.createElement('span');
    spacer.className = 'mve-spacer';
    bar.appendChild(spacer);

    settingsBtn = makeButton(bar, '设置', '打开 MissAV 增强设置', () => {
      openSettings();
    });
    settingsBtn.classList.add('mve-settings-btn');
    return bar;
  }

  function ensureToolbar(): void {
    if (disposed) return;
    const video = controller.getVideo();
    if (!video) {
      toolbar?.remove();
      return;
    }
    if (!toolbar) toolbar = buildToolbar();
    const plyr = video.closest('.plyr');
    const block = video.closest('.relative.-mx-4');
    if (plyr?.parentElement) {
      if (plyr.nextSibling !== toolbar) plyr.parentElement.insertBefore(toolbar, plyr.nextSibling);
    } else if (block) {
      if (block.lastElementChild !== toolbar) block.appendChild(toolbar);
    } else if (video.parentElement) {
      if (video.nextSibling !== toolbar) video.parentElement.insertBefore(toolbar, video.nextSibling);
    }
    setRate(video.playbackRate);
  }

  function setRate(rate: number): void {
    if (speedBtn) speedBtn.textContent = formatSpeed(rate);
  }

  function setTheaterActive(active: boolean): void {
    if (!theaterBtn) return;
    theaterBtn.classList.toggle('is-active', active);
    theaterBtn.setAttribute('aria-pressed', String(active));
  }

  function setUnreadCount(count: number): void {
    if (libraryBtn) libraryBtn.textContent = libraryButtonLabel(count);
  }

  function closeSettings(): void {
    if (!modalAbort) return;
    controller.setModalRoot(null);
    modalAbort.abort();
    modalAbort = null;
    modalOverlay?.remove();
    modalOverlay = null;
  }

  function openSettings(): void {
    if (disposed || modalOverlay) return;
    const current = controller.getSettings();
    const abort = new AbortController();
    modalAbort = abort;
    const signal = abort.signal;

    const overlay = document.createElement('div');
    overlay.className = 'mve-modal-backdrop';
    overlay.setAttribute('data-mve-ui', 'settings');

    const panel = document.createElement('div');
    panel.className = 'mve-settings';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'MissAV 增强设置');

    const heading = document.createElement('h2');
    heading.textContent = 'MissAV 增强设置';
    panel.appendChild(heading);

    const form = document.createElement('form');

    const stepSelect = appendSelectRow(form, 'mve-set-step', '默认快进步进（方向键 / j / l）', [5, 10, 15, 30], current.seekStep);
    const largeSelect = appendSelectRow(form, 'mve-set-large', '大步进（Shift + 方向键）', [15, 30, 45, 60], current.seekLargeStep);
    const keepBg = appendCheckboxRow(form, '保持后台播放（防切标签/失焦暂停）', current.keepPlayingInBackground);
    const antiMisclick = appendCheckboxRow(form, '防播放器区域误触跳转', current.preventAccidentalClick);
    const autoResume = appendCheckboxRow(form, '自动断点续播', current.autoResume);
    const followAuto = appendCheckboxRow(form, '低频后台自动刷新追番', current.followAutoRefresh);
    const followCooldown = appendSelectRow(form, 'mve-set-follow-cd', '追番自动刷新冷却', [4, 8, 12, 24], current.followCooldownHours, ' 小时');

    const actions = document.createElement('div');
    actions.className = 'mve-settings-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', () => closeSettings(), { signal });
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.textContent = '保存';
    actions.append(cancelBtn, saveBtn);

    form.appendChild(actions);
    panel.appendChild(form);
    overlay.appendChild(panel);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeSettings();
    }, { signal });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSettings();
      }
    }, { capture: true, signal });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const next: Settings = {
        ...controller.getSettings(),
        seekStep: Number(stepSelect.value),
        seekLargeStep: Number(largeSelect.value),
        keepPlayingInBackground: keepBg.checked,
        preventAccidentalClick: antiMisclick.checked,
        autoResume: autoResume.checked,
        followAutoRefresh: followAuto.checked,
        followCooldownHours: Number(followCooldown.value),
      };
      controller.updateSettings(next);
      closeSettings();
      controller.showOsd('设置已保存');
    }, { signal });

    (document.body ?? document.documentElement).appendChild(overlay);
    modalOverlay = overlay;
    controller.setModalRoot(overlay);
    stepSelect.focus();
  }

  return {
    ensureToolbar,
    setRate,
    setTheaterActive,
    setUnreadCount,
    dispose(): void {
      if (disposed) return;
      closeSettings();
      disposed = true;
      uiAbort.abort();
      toolbar?.remove();
      toolbar = null;
      speedBtn = null;
      theaterBtn = null;
      settingsBtn = null;
      libraryBtn = null;
    },
  };
}

export function libraryButtonLabel(unread: number): string {
  return unread > 0 ? `片库(${unread > 999 ? '999+' : unread})` : '片库';
}

function appendSelectRow(
  form: HTMLFormElement,
  id: string,
  labelText: string,
  choices: readonly number[],
  current: number,
  unit = ' 秒',
): HTMLSelectElement {
  const row = document.createElement('div');
  row.className = 'mve-settings-row';
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = labelText;
  const select = document.createElement('select');
  select.id = id;
  for (const value of choices.includes(current) ? choices : [...choices, current].sort((a, b) => a - b)) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = `${value}${unit}`;
    select.appendChild(option);
  }
  select.value = String(current);
  row.append(label, select);
  form.appendChild(row);
  return select;
}

function appendCheckboxRow(
  form: HTMLFormElement,
  text: string,
  checked: boolean,
): HTMLInputElement {
  const label = document.createElement('label');
  label.className = 'mve-check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  const span = document.createElement('span');
  span.textContent = text;
  label.append(input, span);
  form.appendChild(label);
  return input;
}
