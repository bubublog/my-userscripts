// @ts-expect-error -- node --test requires explicit .ts extensions
import { DEFAULT_SYSTEM_PROMPT, MAGPIE_MODEL_PRESETS, deleteProfile, setActiveProfile, upsertProfile, type BtConfig, type ProfileDraft, type TranslationProfile } from './config.ts';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { directionLabel, type Direction } from './lang.ts';
import type { PageTranslatorState } from './page-translator';
import type { ConnectionTestResult } from './provider';
// @ts-expect-error -- node --test requires explicit .ts extensions
import { maskEndpointForDisplay, resolveEndpointFormValue, validateEndpointUrl, type ProviderType } from './url.ts';

export const SHADOW_CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
button, select, input, textarea { font: inherit; }
button { cursor: pointer; }

.bt-ball-wrap { position: fixed; right: 18px; bottom: 92px; z-index: 2147483646; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; pointer-events: auto; }
.bt-ball-row { display: flex; align-items: center; gap: 6px; }
.bt-ball { width: 44px; height: 44px; border-radius: 50%; border: 1px solid rgba(59,130,246,0.45); background: #ffffff; color: #2563eb; font-weight: 700; font-size: 16px; box-shadow: 0 4px 16px rgba(15,23,42,0.18); }
.bt-ball[data-active="1"] { background: #2563eb; color: #ffffff; }
.bt-ball-gear { width: 28px; height: 28px; border-radius: 50%; border: 1px solid rgba(148,163,184,0.45); background: rgba(255,255,255,0.95); color: #475569; font-size: 14px; line-height: 1; box-shadow: 0 2px 8px rgba(15,23,42,0.14); }
.bt-ball-pill { max-width: 280px; padding: 6px 10px; border-radius: 999px; border: 1px solid rgba(217,119,6,0.45); background: #fffbeb; color: #92400e; font-size: 12px; box-shadow: 0 2px 10px rgba(15,23,42,0.12); }
.bt-ball-status { max-width: 280px; padding: 5px 9px; border-radius: 8px; background: rgba(15,23,42,0.82); color: #f8fafc; font-size: 11px; line-height: 1.4; }
@media (prefers-color-scheme: dark) {
  .bt-ball { background: #1e293b; color: #93c5fd; border-color: #3b82f6; }
  .bt-ball[data-active="1"] { background: #2563eb; color: #fff; }
  .bt-ball-gear { background: #1e293b; color: #cbd5e1; }
}

.bt-sel-icon { position: fixed; z-index: 2147483646; padding: 4px 9px; border-radius: 8px; border: 1px solid #3b82f6; background: #2563eb; color: #fff; font-size: 12px; font-weight: 600; box-shadow: 0 4px 12px rgba(37,99,235,0.3); }
.bt-popup { position: fixed; z-index: 2147483646; width: 380px; max-width: calc(100vw - 16px); border-radius: 12px; background: #ffffff; color: #0f172a; border: 1px solid #dbe3ee; box-shadow: 0 12px 36px rgba(15,23,42,0.22); padding: 12px; }
.bt-popup-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.bt-popup-head select { flex: 1; min-width: 0; padding: 4px 6px; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; color: #0f172a; font-size: 12px; }
.bt-dir-btn { padding: 4px 8px; border-radius: 6px; border: 1px solid #bfdbfe; background: #eff6ff; color: #1d4ed8; font-size: 12px; white-space: nowrap; }
.bt-close-btn { width: 26px; height: 26px; border: none; border-radius: 6px; background: transparent; color: #64748b; font-size: 18px; line-height: 1; }
.bt-close-btn:hover { background: #f1f5f9; color: #0f172a; }
.bt-src { max-height: 72px; overflow: auto; padding: 6px 8px; border-radius: 6px; background: #f8fafc; color: #475569; font-size: 12px; white-space: pre-wrap; word-break: break-word; margin-bottom: 8px; }
.bt-result { min-height: 48px; max-height: 240px; overflow: auto; padding: 8px; border-radius: 6px; border: 1px solid #e2e8f0; font-size: 14px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.bt-popup-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
.bt-status { font-size: 12px; color: #64748b; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bt-status[data-kind="error"] { color: #dc2626; }
.bt-btn { padding: 5px 10px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; color: #1e293b; font-size: 12px; }
.bt-btn-primary { background: #2563eb; border-color: #2563eb; color: #ffffff; }
@media (prefers-color-scheme: dark) {
  .bt-popup { background: #1e293b; color: #e2e8f0; border-color: #334155; }
  .bt-popup-head select, .bt-btn { background: #0f172a; color: #e2e8f0; border-color: #475569; }
  .bt-dir-btn { background: #172554; color: #93c5fd; border-color: #1e40af; }
  .bt-src { background: #0f172a; color: #94a3b8; }
  .bt-result { border-color: #334155; }
  .bt-close-btn { color: #94a3b8; }
}

.bt-overlay { position: fixed; inset: 0; z-index: 2147483647; background: rgba(15,23,42,0.45); display: flex; align-items: center; justify-content: center; pointer-events: auto; }
.bt-dialog { width: 620px; max-width: calc(100vw - 24px); max-height: 88vh; overflow: auto; border-radius: 14px; background: #ffffff; color: #0f172a; padding: 18px 20px; box-shadow: 0 20px 50px rgba(15,23,42,0.3); }
.bt-dlg-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.bt-dlg-title { font-size: 16px; font-weight: 700; }
.bt-toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.bt-toolbar select { flex: 1; min-width: 180px; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
.bt-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
.bt-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
.bt-field-full { grid-column: 1 / -1; }
.bt-label { font-size: 12px; font-weight: 600; color: #334155; }
.bt-field input[type="text"], .bt-field input[type="password"], .bt-field select, .bt-field textarea, .bt-toolbar select { padding: 7px 9px; border: 1px solid #cbd5e1; border-radius: 7px; background: #ffffff; color: #0f172a; font-size: 13px; width: 100%; }
.bt-field textarea { resize: vertical; min-height: 84px; }
.bt-hint { font-size: 11px; color: #64748b; line-height: 1.45; }
.bt-presets { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.bt-preset-chip { padding: 2px 7px; font-size: 11px; border-radius: 999px; border: 1px solid #bfdbfe; background: #eff6ff; color: #1d4ed8; }
.bt-key-row { display: flex; gap: 6px; }
.bt-key-row input { flex: 1; }
.bt-check-row { display: flex; align-items: center; gap: 8px; font-size: 13px; margin: 6px 0 12px; }
.bt-dlg-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; }
.bt-dlg-foot-left, .bt-dlg-foot-right { display: flex; gap: 8px; align-items: center; }
.bt-dlg-status { font-size: 12px; color: #475569; padding: 8px 10px; background: #f8fafc; border-radius: 7px; margin-top: 8px; min-height: 32px; }
.bt-dlg-status[data-kind="error"] { color: #b91c1c; background: #fef2f2; }
.bt-dlg-status[data-kind="ok"] { color: #15803d; background: #f0fdf4; }
@media (prefers-color-scheme: dark) {
  .bt-dialog { background: #1e293b; color: #e2e8f0; }
  .bt-label { color: #cbd5e1; }
  .bt-field input[type="text"], .bt-field input[type="password"], .bt-field select, .bt-field textarea, .bt-toolbar select { background: #0f172a; color: #e2e8f0; border-color: #475569; }
  .bt-dlg-status { background: #0f172a; color: #cbd5e1; }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: { className?: string; text?: string; title?: string; attrs?: Record<string, string> } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts.className) node.className = opts.className;
  if (opts.text !== undefined) node.textContent = opts.text;
  if (opts.title) node.title = opts.title;
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) node.setAttribute(k, v);
  }
  return node;
}

export interface ClosedHost {
  host: HTMLDivElement;
  root: ShadowRoot;
  destroy: () => void;
}

export function createClosedHost(name: string): ClosedHost {
  const host = document.createElement('div');
  host.setAttribute('data-bt-ui', name);
  host.id = `bt-ui-${name}`;
  host.style.position = 'fixed';
  host.style.left = '0';
  host.style.top = '0';
  host.style.width = '0';
  host.style.height = '0';
  host.style.zIndex = '2147483646';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = SHADOW_CSS;
  root.appendChild(style);
  (document.body ?? document.documentElement).appendChild(host);
  return {
    host,
    root,
    destroy: () => host.remove(),
  };
}

/** Event inside a closed shadow root retargets to `host`. */
export function isEventInsideHost(event: Event, host: HTMLElement): boolean {
  if (event.target === host) return true;
  if (typeof event.composedPath === 'function') {
    return event.composedPath().includes(host);
  }
  return false;
}

export interface FloatingBallHandle {
  update: (state: PageTranslatorState) => void;
  destroy: () => void;
}

export function createFloatingBall(handlers: {
  onTogglePage: () => void;
  onOpenSettings: () => void;
  onContinueBudget: () => void;
}): FloatingBallHandle {
  const ctx = createClosedHost('ball');
  const wrap = el('div', { className: 'bt-ball-wrap' });
  const pill = el('button', { className: 'bt-ball-pill', text: '已达预算 · 点击继续' });
  pill.type = 'button';
  pill.hidden = true;
  pill.addEventListener('click', () => handlers.onContinueBudget());

  const status = el('div', { className: 'bt-ball-status' });
  status.hidden = true;

  const row = el('div', { className: 'bt-ball-row' });
  const gear = el('button', { className: 'bt-ball-gear', text: '⚙', title: '打开翻译设置' });
  gear.type = 'button';
  gear.setAttribute('aria-label', '打开翻译设置');
  gear.addEventListener('click', () => handlers.onOpenSettings());
  const ball = el('button', { className: 'bt-ball', text: '译', title: '整页双语对照（Alt+T）' });
  ball.type = 'button';
  ball.setAttribute('aria-label', '开关整页双语对照');
  ball.addEventListener('click', () => handlers.onTogglePage());
  row.append(gear, ball);
  wrap.append(pill, row, status);
  ctx.root.appendChild(wrap);

  return {
    update: (state) => {
      ball.dataset.active = state.enabled ? '1' : '0';
      ball.setAttribute('aria-pressed', state.enabled ? 'true' : 'false');
      ball.title = `${state.statusText}（点击切换整页双语，快捷键 Alt+T）`;
      pill.hidden = !state.budgetReached;
      status.hidden = !state.enabled;
      if (!status.hidden && status.textContent !== state.statusText) status.textContent = state.statusText;
    },
    destroy: ctx.destroy,
  };
}

export interface SelectionUiHandle {
  host: HTMLDivElement;
  showIcon: (rect: { left: number; bottom: number; top: number; width: number }, text: string) => void;
  hideIcon: () => void;
  openPopup: (input: {
    text: string;
    direction: Direction;
    profiles: TranslationProfile[];
    activeProfileId: string;
  }) => void;
  closePopup: () => void;
  hideAll: () => void;
  isPopupOpen: () => boolean;
  isIconVisible: () => boolean;
  setPopupDirection: (dir: Direction) => void;
  setPopupTranslation: (text: string) => void;
  setPopupStatus: (text: string, kind?: 'info' | 'error') => void;
  destroy: () => void;
}

export function createSelectionUi(handlers: {
  onIconClick: (text: string) => void;
  onClosePopup: () => void;
  onSwitchProfile: (profileId: string) => void;
  onReverseDirection: () => void;
}): SelectionUiHandle {
  const ctx = createClosedHost('selection');
  let selectedText = '';
  let currentTranslation = '';
  let popupOpen = false;
  let anchorRect = { left: 100, bottom: 100, top: 80, width: 100 };

  const iconBtn = el('button', { className: 'bt-sel-icon', text: '译', title: '翻译选中内容' });
  iconBtn.type = 'button';
  iconBtn.hidden = true;
  iconBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const text = selectedText;
    handlers.onIconClick(text);
  });

  const popup = el('div', { className: 'bt-popup' });
  popup.hidden = true;
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', '划词翻译结果');

  const head = el('div', { className: 'bt-popup-head' });
  const profileSelect = el('select');
  profileSelect.setAttribute('aria-label', '快速切换翻译配置');
  profileSelect.addEventListener('change', () => handlers.onSwitchProfile(profileSelect.value));
  const dirBtn = el('button', { className: 'bt-dir-btn', text: 'EN → ZH', title: '点击反转翻译方向并重翻' });
  dirBtn.type = 'button';
  dirBtn.addEventListener('click', () => handlers.onReverseDirection());
  const closeBtn = el('button', { className: 'bt-close-btn', text: '×', title: '关闭 (Esc)' });
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '关闭翻译弹窗');
  closeBtn.addEventListener('click', () => handlers.onClosePopup());
  head.append(profileSelect, dirBtn, closeBtn);

  const srcBox = el('div', { className: 'bt-src' });
  const resultBox = el('div', { className: 'bt-result' });

  const foot = el('div', { className: 'bt-popup-foot' });
  const status = el('div', { className: 'bt-status', text: '' });
  const copyBtn = el('button', { className: 'bt-btn', text: '复制译文' });
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', () => {
    const text = currentTranslation || resultBox.textContent || '';
    if (!text.trim()) {
      setPopupStatus('暂无可复制的译文', 'error');
      return;
    }
    void copyTextSafe(text, ctx.root).then((ok) => {
      setPopupStatus(ok ? '已复制译文' : '复制失败，请手动选择复制', ok ? 'info' : 'error');
    });
  });
  foot.append(status, copyBtn);
  popup.append(head, srcBox, resultBox, foot);
  ctx.root.append(iconBtn, popup);

  function positionPopup(): void {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const width = Math.min(380, vw - 16);
    const left = Math.max(8, Math.min(vw - width - 8, anchorRect.left));
    const estHeight = 290;
    const below = anchorRect.bottom + 8;
    const top = below + estHeight < vh ? below : Math.max(8, anchorRect.top - estHeight - 8);
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  function setPopupStatus(text: string, kind: 'info' | 'error' = 'info'): void {
    status.textContent = text;
    status.dataset.kind = kind;
    status.title = text;
  }

  return {
    host: ctx.host,
    showIcon: (rect, text) => {
      selectedText = text;
      anchorRect = { ...rect };
      const vw = window.innerWidth || 1024;
      iconBtn.style.left = `${Math.max(8, Math.min(vw - 48, rect.left))}px`;
      iconBtn.style.top = `${Math.min((window.innerHeight || 768) - 40, rect.bottom + 6)}px`;
      iconBtn.hidden = false;
    },
    hideIcon: () => {
      iconBtn.hidden = true;
    },
    openPopup: (input) => {
      popupOpen = true;
      selectedText = input.text;
      currentTranslation = '';
      iconBtn.hidden = true;
      srcBox.textContent = input.text.length > 600 ? `${input.text.slice(0, 600)}…` : input.text;
      resultBox.textContent = '';
      dirBtn.textContent = directionLabel(input.direction);
      profileSelect.replaceChildren();
      for (const p of input.profiles) {
        const opt = el('option', { text: p.name });
        opt.value = p.id;
        opt.selected = p.id === input.activeProfileId;
        profileSelect.appendChild(opt);
      }
      setPopupStatus('正在请求翻译…');
      positionPopup();
      popup.hidden = false;
    },
    closePopup: () => {
      popupOpen = false;
      popup.hidden = true;
    },
    hideAll: () => {
      iconBtn.hidden = true;
      popup.hidden = true;
      popupOpen = false;
    },
    isPopupOpen: () => popupOpen && !popup.hidden,
    isIconVisible: () => !iconBtn.hidden,
    setPopupDirection: (dir) => {
      dirBtn.textContent = directionLabel(dir);
    },
    setPopupTranslation: (text) => {
      currentTranslation = text;
      resultBox.textContent = text;
    },
    setPopupStatus: (text, kind) => setPopupStatus(text, kind),
    destroy: ctx.destroy,
  };
}

async function copyTextSafe(text: string, root: ShadowRoot): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to selection-based copy inside shadow root.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    root.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface SettingsPanelHandle {
  isOpen: () => boolean;
  close: () => void;
  destroy: () => void;
}

export function createSettingsPanel(options: {
  initialConfig: BtConfig;
  onSave: (config: BtConfig) => void;
  onClose: () => void;
  onTestConnection: (profile: TranslationProfile, signal: AbortSignal) => Promise<ConnectionTestResult>;
}): SettingsPanelHandle {
  const ctx = createClosedHost('settings');
  let open = true;
  let closedNotified = false;
  let working: BtConfig = JSON.parse(JSON.stringify(options.initialConfig)) as BtConfig;
  let editingId: string | null = working.activeProfileId;
  let clearKeyRequested = false;
  let savedEndpointForForm = '';
  let endpointDirty = false;
  let testController: AbortController | null = null;

  const overlay = el('div', { className: 'bt-overlay' });
  const dialog = el('div', { className: 'bt-dialog' });
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', '轻量双语翻译设置');

  const head = el('div', { className: 'bt-dlg-head' });
  head.appendChild(el('div', { className: 'bt-dlg-title', text: '轻量双语对照 / 划词翻译 · 设置' }));
  const closeTop = el('button', { className: 'bt-close-btn', text: '×', title: '关闭' });
  closeTop.type = 'button';
  head.appendChild(closeTop);

  const toolbar = el('div', { className: 'bt-toolbar' });
  const profileSelect = el('select');
  profileSelect.setAttribute('aria-label', '选择配置档案');
  const addBtn = el('button', { className: 'bt-btn', text: '新增' });
  addBtn.type = 'button';
  const delBtn = el('button', { className: 'bt-btn', text: '删除' });
  delBtn.type = 'button';
  toolbar.append(profileSelect, addBtn, delBtn);

  const grid = el('div', { className: 'bt-grid' });

  // Name
  const nameWrap = el('div', { className: 'bt-field' });
  const nameInput = el('input');
  nameInput.type = 'text';
  nameWrap.append(el('label', { className: 'bt-label', text: '配置名称' }), nameInput);

  // Type
  const typeWrap = el('div', { className: 'bt-field' });
  const typeSelect = el('select');
  const optOpenAI = el('option', { text: 'OpenAI 兼容（Magpie 等）' });
  optOpenAI.value = 'openai';
  const optDeepLX = el('option', { text: 'DeepLX' });
  optDeepLX.value = 'deeplx';
  typeSelect.append(optOpenAI, optDeepLX);
  typeWrap.append(el('label', { className: 'bt-label', text: '接口类型' }), typeSelect);

  // Endpoint
  const epWrap = el('div', { className: 'bt-field bt-field-full' });
  const epInput = el('input');
  epInput.type = 'text';
  epInput.placeholder = 'http://127.0.0.1:3425/v1/chat/completions';
  const epHint = el('div', { className: 'bt-hint' });
  epWrap.append(el('label', { className: 'bt-label', text: 'Endpoint 地址' }), epInput, epHint);

  // Model
  const modelWrap = el('div', { className: 'bt-field bt-field-full' });
  const modelInput = el('input');
  modelInput.type = 'text';
  modelInput.placeholder = 'group/eq-kimi-flash';
  const presetsRow = el('div', { className: 'bt-presets' });
  for (const preset of MAGPIE_MODEL_PRESETS) {
    const chip = el('button', { className: 'bt-preset-chip', text: preset, title: '点击填入模型名' });
    chip.type = 'button';
    chip.addEventListener('click', () => {
      modelInput.value = preset;
    });
    presetsRow.appendChild(chip);
  }
  modelWrap.append(el('label', { className: 'bt-label', text: '模型 Model（OpenAI 类型必填，可用下方 Magpie 预设）' }), modelInput, presetsRow);

  // API key
  const keyWrap = el('div', { className: 'bt-field bt-field-full' });
  const keyRow = el('div', { className: 'bt-key-row' });
  const keyInput = el('input');
  keyInput.type = 'password';
  keyInput.autocomplete = 'off';
  const clearKeyBtn = el('button', { className: 'bt-btn', text: '清除密钥' });
  clearKeyBtn.type = 'button';
  keyRow.append(keyInput, clearKeyBtn);
  const keyHint = el('div', { className: 'bt-hint', text: '密码框留空表示保留原密钥；若修改类型或 Endpoint（origin+路径）则自动清空旧密钥。远端非回环地址强制 https://。' });
  keyWrap.append(el('label', { className: 'bt-label', text: 'API Key（可选）' }), keyRow, keyHint);

  // System prompt
  const promptWrap = el('div', { className: 'bt-field bt-field-full' });
  const promptInput = el('textarea');
  promptWrap.append(el('label', { className: 'bt-label', text: '自定义提示词 System Prompt' }), promptInput);

  grid.append(nameWrap, typeWrap, epWrap, modelWrap, keyWrap, promptWrap);

  const streamCheck = el('input');
  streamCheck.type = 'checkbox';
  const streamLabel = el('label', { className: 'bt-check-row' });
  streamLabel.append(streamCheck, el('span', { text: '划词开启流式输出（OpenAI 兼容接口；DeepLX 始终非流式）' }));

  const statusBox = el('div', { className: 'bt-dlg-status', text: '提示：本脚本通过 GM_xmlhttpRequest 直连配置接口，@connect 默认放行 127.0.0.1 / localhost。' });

  const foot = el('div', { className: 'bt-dlg-foot' });
  const footLeft = el('div', { className: 'bt-dlg-foot-left' });
  const testBtn = el('button', { className: 'bt-btn', text: '连通测试' });
  testBtn.type = 'button';
  footLeft.appendChild(testBtn);
  const footRight = el('div', { className: 'bt-dlg-foot-right' });
  const cancelBtn = el('button', { className: 'bt-btn', text: '取消' });
  cancelBtn.type = 'button';
  const saveBtn = el('button', { className: 'bt-btn bt-btn-primary', text: '保存并应用' });
  saveBtn.type = 'button';
  footRight.append(cancelBtn, saveBtn);
  foot.append(footLeft, footRight);

  dialog.append(head, toolbar, grid, streamLabel, statusBox, foot);
  overlay.appendChild(dialog);
  ctx.root.appendChild(overlay);

  function setStatus(text: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
    statusBox.textContent = text;
    statusBox.dataset.kind = kind;
  }

  function refreshTypeHints(): void {
    const isDeepLX = typeSelect.value === 'deeplx';
    streamCheck.disabled = isDeepLX;
    if (isDeepLX) streamCheck.checked = false;
    modelWrap.style.display = isDeepLX ? 'none' : '';
    epHint.textContent = isDeepLX
      ? 'DeepLX 支持两种认证：1) 填 https://host/translate 并在下方填 apiKey（自动发 Bearer）；2) Endpoint 用 {key} 占位（如 https://host/translate/{key}）自动注入编码后的密钥且不发 Bearer；或直接把含 token 的完整 URL 填入 Endpoint、apiKey 留空。'
      : '本机 Magpie 默认 http://127.0.0.1:3425/v1/chat/completions，模型可用 group/eq-kimi-flash、group/pi-fast、group/eq-ds-flash。';
  }

  function populateEditor(p: TranslationProfile | null): void {
    clearKeyRequested = false;
    endpointDirty = false;
    if (!p) {
      savedEndpointForForm = 'http://127.0.0.1:3425/v1/chat/completions';
      nameInput.value = '';
      typeSelect.value = 'openai';
      epInput.value = savedEndpointForForm;
      epInput.placeholder = savedEndpointForForm;
      modelInput.value = 'group/eq-kimi-flash';
      promptInput.value = DEFAULT_SYSTEM_PROMPT;
      streamCheck.checked = true;
      keyInput.value = '';
      keyInput.placeholder = '未设置密钥';
    } else {
      savedEndpointForForm = p.endpoint;
      const maskInfo = maskEndpointForDisplay(p.endpoint);
      nameInput.value = p.name;
      typeSelect.value = p.type;
      if (maskInfo.sensitive) {
        // Never assign token-bearing URL strings to input.value; keep original saved value until edited.
        epInput.value = '';
        epInput.placeholder = `已保存脱敏端点：${maskInfo.masked}（未修改则保留原端点）`;
      } else {
        epInput.value = p.endpoint;
        epInput.placeholder = 'http://127.0.0.1:3425/v1/chat/completions';
      }
      modelInput.value = p.model;
      promptInput.value = p.systemPrompt;
      streamCheck.checked = p.stream;
      keyInput.value = '';
      keyInput.placeholder = p.apiKey ? '已保存密钥（留空保持不变）' : '未设置密钥';
    }
    refreshTypeHints();
  }

  function rebuildProfileSelect(): void {
    profileSelect.replaceChildren();
    for (const p of working.profiles) {
      const opt = el('option', { text: `${p.name}（${p.type === 'deeplx' ? 'DeepLX' : 'OpenAI'}）` });
      opt.value = p.id;
      opt.selected = p.id === (editingId ?? '');
      profileSelect.appendChild(opt);
    }
    delBtn.disabled = working.profiles.length <= 1 || !editingId;
  }

  function readFormDraft(): ProfileDraft {
    return {
      id: editingId ?? undefined,
      name: nameInput.value.trim() || (typeSelect.value === 'deeplx' ? 'DeepLX' : 'Magpie'),
      type: (typeSelect.value === 'deeplx' ? 'deeplx' : 'openai') as ProviderType,
      endpoint: resolveEndpointFormValue(epInput.value, savedEndpointForForm, endpointDirty),
      model: modelInput.value.trim(),
      apiKey: keyInput.value,
      stream: streamCheck.checked && typeSelect.value !== 'deeplx',
      systemPrompt: promptInput.value.trim() || DEFAULT_SYSTEM_PROMPT,
      clearApiKey: clearKeyRequested,
    };
  }

  function validateDraft(draft: ProfileDraft): string | null {
    const check = validateEndpointUrl(draft.endpoint, draft.type);
    if (!check.ok) return check.error ?? 'Endpoint 校验失败';
    if (draft.type === 'openai' && !draft.model.trim()) return 'OpenAI 类型必须填写模型名 model';
    return null;
  }

  profileSelect.addEventListener('change', () => {
    const found = working.profiles.find((p) => p.id === profileSelect.value);
    if (!found) return;
    // Persist unsaved in-form edits? Switch cleanly and warn via status.
    editingId = found.id;
    working = setActiveProfile(working, found.id);
    populateEditor(found);
    rebuildProfileSelect();
    setStatus(`正在编辑「${found.name}」`);
  });

  epInput.addEventListener('input', () => {
    endpointDirty = true;
  });

  typeSelect.addEventListener('change', () => {
    endpointDirty = true;
    refreshTypeHints();
  });

  clearKeyBtn.addEventListener('click', () => {
    clearKeyRequested = true;
    keyInput.value = '';
    setStatus('已标记清除密钥，点击「保存并应用」后生效');
  });

  addBtn.addEventListener('click', () => {
    editingId = null;
    populateEditor(null);
    rebuildProfileSelect();
    setStatus('正在新增配置：填写完成后点击「保存并应用」');
  });

  delBtn.addEventListener('click', () => {
    if (!editingId) {
      // Cancel unsaved new profile form.
      editingId = working.activeProfileId;
      populateEditor(working.profiles.find((p) => p.id === editingId) ?? null);
      rebuildProfileSelect();
      return;
    }
    const before = working.profiles.find((p) => p.id === editingId);
    working = deleteProfile(working, editingId);
    editingId = working.activeProfileId;
    populateEditor(working.profiles.find((p) => p.id === editingId) ?? null);
    rebuildProfileSelect();
    setStatus(before ? `已移除「${before.name}」，点击保存后生效` : '点击保存后生效');
  });

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  closeTop.addEventListener('click', () => close());
  cancelBtn.addEventListener('click', () => close());

  saveBtn.addEventListener('click', () => {
    const draft = readFormDraft();
    const err = validateDraft(draft);
    if (err) {
      setStatus(err, 'error');
      return;
    }
    const { config: nextConfig, profile: saved } = upsertProfile(working, draft);
    working = { ...nextConfig, activeProfileId: saved.id };
    options.onSave(working);
    close();
  });

  testBtn.addEventListener('click', () => {
    const draft = readFormDraft();
    const err = validateDraft(draft);
    if (err) {
      setStatus(err, 'error');
      return;
    }
    // Compute effective profile (including stored key retention rules) without mutating working config.
    const { profile: effectiveProfile } = upsertProfile(working, draft);
    testController?.abort();
    const controller = new AbortController();
    testController = controller;
    testBtn.disabled = true;
    setStatus('正在进行连通测试（发送短句测试请求）…');
    void options
      .onTestConnection(effectiveProfile, controller.signal)
      .then((res) => {
        if (!open || controller.signal.aborted) return;
        setStatus(res.message, res.ok ? 'ok' : 'error');
      })
      .catch(() => {
        if (open && !controller.signal.aborted) setStatus('连接测试出现异常', 'error');
      })
      .finally(() => {
        if (open) testBtn.disabled = false;
      });
  });

  function close(): void {
    if (!open) return;
    open = false;
    testController?.abort();
    testController = null;
    ctx.destroy();
    if (!closedNotified) {
      closedNotified = true;
      options.onClose();
    }
  }

  // Initial render
  populateEditor(working.profiles.find((p) => p.id === editingId) ?? null);
  rebuildProfileSelect();

  return {
    isOpen: () => open,
    close,
    destroy: () => close(),
  };
}
