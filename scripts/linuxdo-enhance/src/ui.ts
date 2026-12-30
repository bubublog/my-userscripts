// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { MAGPIE_MODEL_PRESETS, sanitizeConfig, type LdxConfig } from './config.ts';
// @ts-expect-error -- node --test executes TypeScript natively and requires explicit .ts extensions
import { toSafeHttpUrl } from './discourse.ts';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function actionBtn(label: string, action: string, extraClass = ''): HTMLButtonElement {
  const btn = el('button', `ldx-btn ${extraClass}`.trim(), label);
  btn.type = 'button';
  btn.dataset.ldxAction = action;
  return btn;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to textarea copy.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.readOnly = true;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

/** Append inline text, **bold**, `code`, and safe http(s) links using textContent only. */
function appendInlineSafe(parent: HTMLElement, text: string): void {
  const tokenRe = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`\n]+)`/g;
  let last = 0;
  for (const match of text.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > last) parent.appendChild(document.createTextNode(text.slice(last, idx)));
    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1];
      const rawHref = match[2].trim().replace(/^<|>$/g, '').replace(/%28/g, '(').replace(/%29/g, ')');
      const safe = toSafeHttpUrl(rawHref, 'https://linux.do/');
      if (safe) {
        const a = el('a', undefined, label);
        a.href = safe;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(label));
      }
    } else if (match[3] !== undefined) {
      parent.appendChild(el('strong', undefined, match[3]));
    } else if (match[4] !== undefined) {
      parent.appendChild(el('code', undefined, match[4]));
    }
    last = idx + match[0].length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

/**
 * Render untrusted Markdown from the AI model using DOM nodes and textContent only.
 * Never touches innerHTML. Links are restricted to http:/https:.
 */
export function renderSafeMarkdown(container: HTMLElement, markdown: string): void {
  container.replaceChildren();
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  let inCode = false;
  let codeLines: string[] = [];
  let paraLines: string[] = [];

  const flushPara = () => {
    if (!paraLines.length) return;
    const p = el('p');
    appendInlineSafe(p, paraLines.join(' '));
    container.appendChild(p);
    paraLines = [];
  };
  const flushCode = () => {
    const pre = el('pre');
    const code = el('code', undefined, codeLines.join('\n'));
    pre.appendChild(code);
    container.appendChild(pre);
    codeLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        flushPara();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (!line.trim()) {
      flushPara();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      const level = Math.min(5, Math.max(3, heading[1].length + 1));
      const h = document.createElement(`h${level}` as 'h3');
      appendInlineSafe(h, heading[2]);
      container.appendChild(h);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      flushPara();
      const ul = el('ul');
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const li = el('li');
        appendInlineSafe(li, lines[i].replace(/^\s*[-*]\s+/, ''));
        ul.appendChild(li);
        i++;
      }
      i--;
      container.appendChild(ul);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      flushPara();
      const ol = el('ol');
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = el('li');
        appendInlineSafe(li, lines[i].replace(/^\s*\d+\.\s+/, ''));
        ol.appendChild(li);
        i++;
      }
      i--;
      container.appendChild(ol);
      continue;
    }
    paraLines.push(line.trim());
  }
  if (inCode) flushCode();
  flushPara();
}

export interface AiPanelHandle {
  root: HTMLElement;
  content: HTMLElement;
  statusEl: HTMLElement;
  setStatus(text: string): void;
  setResult(markdown: string): void;
  getMarkdown(): string;
  setRunning(running: boolean): void;
  setScope(onlyFirstPost: boolean): void;
  remove(): void;
}

/** Non-modal viewport-fixed AI drawer; attaches zero listeners of its own (delegated in index.ts). */
export function createAiResultPanel(onlyFirstPost = false): AiPanelHandle {
  const root = el('section', 'ldx-ai-panel');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'AI 总结');

  const header = el('div', 'ldx-ai-header');
  const title = el('span', 'ldx-ai-title', 'AI 总结');

  const scopeSwitch = el('div', 'ldx-ai-scope');
  scopeSwitch.setAttribute('role', 'group');
  scopeSwitch.setAttribute('aria-label', '总结范围');
  const allBtn = actionBtn('整帖', 'ai-scope', 'ldx-scope-btn');
  allBtn.dataset.scope = 'all';
  const firstBtn = actionBtn('仅主楼', 'ai-scope', 'ldx-scope-btn');
  firstBtn.dataset.scope = 'first';
  scopeSwitch.append(allBtn, firstBtn);

  const actions = el('div', 'ldx-ai-actions');
  const copyBtn = actionBtn('复制', 'ai-copy');
  const retryBtn = actionBtn('重生成', 'ai-retry');
  const cancelBtn = actionBtn('取消', 'ai-cancel', 'ldx-btn-danger');
  const closeBtn = actionBtn('×', 'ai-close', 'ldx-ai-close');
  closeBtn.title = '关闭';
  closeBtn.setAttribute('aria-label', '关闭');
  actions.append(copyBtn, retryBtn, cancelBtn, closeBtn);
  header.append(title, scopeSwitch, actions);

  const body = el('div', 'ldx-ai-body');
  const statusEl = el('div', 'ldx-ai-status');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  const content = el('div', 'ldx-ai-content');
  body.append(statusEl, content);
  root.append(header, body);

  let lastMarkdown = '';
  let isRunning = false;
  const syncButtons = () => {
    cancelBtn.style.display = isRunning ? '' : 'none';
    retryBtn.style.display = isRunning ? 'none' : '';
    copyBtn.style.display = lastMarkdown ? '' : 'none';
    copyBtn.disabled = isRunning || !lastMarkdown;
  };
  const setScope = (value: boolean) => {
    allBtn.classList.toggle('ldx-scope-active', !value);
    firstBtn.classList.toggle('ldx-scope-active', value);
    allBtn.setAttribute('aria-pressed', value ? 'false' : 'true');
    firstBtn.setAttribute('aria-pressed', value ? 'true' : 'false');
  };
  setScope(onlyFirstPost);
  syncButtons();

  return {
    root,
    content,
    statusEl,
    setStatus(text) {
      statusEl.textContent = text;
    },
    setResult(markdown) {
      lastMarkdown = markdown;
      renderSafeMarkdown(content, markdown);
      syncButtons();
    },
    getMarkdown: () => lastMarkdown,
    setRunning(running) {
      isRunning = running;
      syncButtons();
    },
    setScope,
    remove() {
      root.remove();
    },
  };
}

export interface SettingsDialogHandle {
  root: HTMLElement;
  panel: HTMLElement;
  close(): void;
  isOpen(): boolean;
  readDraft(): LdxConfig;
  setModel(model: string): void;
  setTestStatus(text: string, state?: 'ok' | 'warn' | 'error'): void;
  setTestBusy(busy: boolean): void;
  save(): void;
  testConnection(): void;
}

const BOOLEAN_FIELDS: Array<{ key: keyof LdxConfig; label: string }> = [
  { key: 'openInNewTab', label: '主题链接新标签打开（仅普通左键）' },
  { key: 'showFloorNumber', label: '显示真实楼层号' },
  { key: 'highlightOp', label: '楼主 OP 标识与边框' },
  { key: 'showOnlyOpButton', label: '显示“只看楼主”按钮' },
  { key: 'showTopicCreatedTime', label: '列表显示发帖日期（仅现有属性）' },
  { key: 'showQuickJump', label: '显示右下角快捷悬浮组' },
  { key: 'wideLayout', label: '宽屏布局' },
  { key: 'cleanMode', label: '简洁排版增强' },
  { key: 'keywordFilterEnabled', label: '启用关键词折叠屏蔽' },
  { key: 'aiEnabled', label: '启用本机 AI 总结按钮' },
];

export function createSettingsDialog(options: {
  initialConfig: LdxConfig;
  onSave: (config: LdxConfig) => void;
  onClose: () => void;
  onTestConnection: (draft: LdxConfig) => void;
}): SettingsDialogHandle {
  const cfg = sanitizeConfig(options.initialConfig);
  let open = true;

  const backdrop = el('div', 'ldx-modal-backdrop');
  backdrop.dataset.ldxAction = 'settings-backdrop';
  const panel = el('div', 'ldx-modal-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Linux.do 体验增强设置');

  const head = el('div', 'ldx-modal-head');
  head.appendChild(el('span', undefined, 'Linux.do 体验增强 · 设置'));
  head.appendChild(actionBtn('关闭', 'settings-close'));
  const body = el('div', 'ldx-modal-body');

  body.appendChild(el('div', 'ldx-section-title', '阅读体验开关'));
  const grid = el('div', 'ldx-check-grid');
  for (const item of BOOLEAN_FIELDS) {
    const label = el('label', 'ldx-check-label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = item.key;
    input.checked = Boolean(cfg[item.key]);
    label.append(input, document.createTextNode(item.label));
    grid.appendChild(label);
  }
  body.appendChild(grid);

  body.appendChild(el('div', 'ldx-section-title', '排版、楼层与关键词'));
  const maxWidthRow = el('div', 'ldx-field-row');
  const maxWidthLabel = el('label', undefined, '内容最大宽度 (px)');
  const maxWidthInput = document.createElement('input');
  maxWidthInput.type = 'number';
  maxWidthInput.name = 'contentMaxWidth';
  maxWidthInput.min = '860';
  maxWidthInput.max = '1600';
  maxWidthInput.value = String(cfg.contentMaxWidth);
  maxWidthRow.append(maxWidthLabel, maxWidthInput);

  const fetchRow = el('div', 'ldx-field-row');
  const fetchLabel = el('label', undefined, '导出/总结楼层上限 (1~200)');
  const fetchInput = document.createElement('input');
  fetchInput.type = 'number';
  fetchInput.name = 'maxFetchPosts';
  fetchInput.min = '1';
  fetchInput.max = '200';
  fetchInput.value = String(cfg.maxFetchPosts);
  fetchRow.append(fetchLabel, fetchInput);

  const kwLabel = el('div', 'ldx-field-row', '屏蔽关键词（每行一个，或用逗号分隔；命中后折叠而非删除）');
  const kwArea = document.createElement('textarea');
  kwArea.name = 'blockedKeywords';
  kwArea.placeholder = '例如：\n关键词A\n关键词B';
  kwArea.value = cfg.blockedKeywords.join('\n');
  body.append(maxWidthRow, fetchRow, kwLabel, kwArea);

  body.appendChild(el('div', 'ldx-section-title', '本机 Magpie AI（严格限制 127.0.0.1 / localhost）'));
  const endpointRow = el('div', 'ldx-field-row');
  endpointRow.appendChild(el('label', undefined, 'Chat Completions 地址'));
  const endpointInput = document.createElement('input');
  endpointInput.type = 'text';
  endpointInput.name = 'aiEndpoint';
  endpointInput.value = cfg.aiEndpoint;
  endpointInput.spellcheck = false;
  endpointRow.appendChild(endpointInput);

  const modelRow = el('div', 'ldx-field-row');
  modelRow.appendChild(el('label', undefined, '模型'));
  const modelInput = document.createElement('input');
  modelInput.type = 'text';
  modelInput.name = 'aiModel';
  modelInput.value = cfg.aiModel;
  modelInput.spellcheck = false;
  modelRow.appendChild(modelInput);

  const presetRow = el('div', 'ldx-preset-row');
  presetRow.appendChild(el('span', undefined, '常用 Magpie 路由组：'));
  for (const preset of MAGPIE_MODEL_PRESETS) {
    const btn = actionBtn(preset, 'preset-model');
    btn.dataset.model = preset;
    presetRow.appendChild(btn);
  }

  const apiKeyRow = el('div', 'ldx-field-row');
  apiKeyRow.appendChild(el('label', undefined, 'API Key（可选，默认免 Key）'));
  const apiKeyInput = document.createElement('input');
  apiKeyInput.type = 'password';
  apiKeyInput.name = 'aiApiKey';
  apiKeyInput.autocomplete = 'off';
  apiKeyInput.placeholder = '留空则不发送 Authorization 头';
  apiKeyInput.value = cfg.aiApiKey;
  apiKeyRow.appendChild(apiKeyInput);

  const effortRow = el('div', 'ldx-field-row');
  effortRow.appendChild(el('label', undefined, '推理强度 reasoning_effort'));
  const effortSelect = document.createElement('select');
  effortSelect.name = 'aiReasoningEffort';
  for (const effort of ['low', 'medium', 'high', 'none']) {
    const opt = document.createElement('option');
    opt.value = effort;
    opt.textContent = effort;
    if (cfg.aiReasoningEffort === effort) opt.selected = true;
    effortSelect.appendChild(opt);
  }
  effortRow.appendChild(effortSelect);

  const tokensRow = el('div', 'ldx-field-row');
  tokensRow.appendChild(el('label', undefined, '最大输出 Token（默认 8192）'));
  const tokensInput = document.createElement('input');
  tokensInput.type = 'number';
  tokensInput.name = 'aiMaxTokens';
  tokensInput.min = '256';
  tokensInput.max = '32768';
  tokensInput.value = String(cfg.aiMaxTokens);
  tokensRow.appendChild(tokensInput);

  const testBtn = actionBtn('测试本机 Magpie 连接', 'test-ai');
  const testStatus = el('div', 'ldx-test-status');
  testStatus.setAttribute('role', 'status');
  testStatus.setAttribute('aria-live', 'polite');

  body.append(endpointRow, modelRow, presetRow, apiKeyRow, effortRow, tokensRow, testBtn, testStatus);

  const foot = el('div', 'ldx-modal-foot');
  foot.append(actionBtn('取消', 'settings-close'), actionBtn('保存并应用', 'settings-save', 'ldx-btn-primary'));
  panel.append(head, body, foot);
  backdrop.appendChild(panel);
  (document.body ?? document.documentElement).appendChild(backdrop);

  const close = () => {
    if (!open) return;
    open = false;
    backdrop.remove();
    options.onClose();
  };

  const handle: SettingsDialogHandle = {
    root: backdrop,
    panel,
    close,
    isOpen: () => open,
    readDraft() {
      const draft: Record<string, unknown> = {};
      for (const item of BOOLEAN_FIELDS) {
        const input = panel.querySelector<HTMLInputElement>(`input[name="${item.key}"]`);
        draft[item.key] = input ? input.checked : Boolean(cfg[item.key]);
      }
      draft.contentMaxWidth = Number(maxWidthInput.value);
      draft.maxFetchPosts = Number(fetchInput.value);
      draft.blockedKeywords = kwArea.value.split(/[\n,，]+/).map((s) => s.trim()).filter(Boolean);
      draft.aiEndpoint = endpointInput.value;
      draft.aiModel = modelInput.value;
      draft.aiApiKey = apiKeyInput.value;
      draft.aiReasoningEffort = effortSelect.value;
      draft.aiMaxTokens = Number(tokensInput.value);
      return sanitizeConfig(draft);
    },
    setModel(model) {
      modelInput.value = model;
    },
    setTestStatus(text, state) {
      testStatus.textContent = text;
      if (state) testStatus.dataset.state = state;
      else delete testStatus.dataset.state;
    },
    setTestBusy(busy) {
      testBtn.disabled = busy;
      testBtn.textContent = busy ? '正在测试连接…' : '测试本机 Magpie 连接';
    },
    save() {
      options.onSave(handle.readDraft());
    },
    testConnection() {
      options.onTestConnection(handle.readDraft());
    },
  };
  setTimeout(() => {
    if (open) head.querySelector('button')?.focus();
  }, 0);
  return handle;
}

const LDX_OWNED_SELECTOR = [
  '.ldx-floor-badge',
  '.ldx-op-badge',
  '.ldx-keyword-bar',
  '.ldx-copy-post-md',
  '.ldx-toolbar',
  '.ldx-fab-group',
  '.ldx-topic-created',
  '.ldx-modal-backdrop',
  '.ldx-toast',
  '.ldx-ai-panel',
].join(', ');

/** Identifies decoration nodes whose own DOM writes must not feed back into post scanning. */
export function isLdxDecorationNode(node: Node): boolean {
  const isElementNode = node.nodeType === 1;
  const el = isElementNode ? (node as unknown as Element) : node.parentElement;
  if (!el) return false;
  return isElementNode
    ? typeof el.matches === 'function' && el.matches(LDX_OWNED_SELECTOR)
    : Boolean(el.closest?.(LDX_OWNED_SELECTOR));
}

export function isInsideLdxDecoration(el: Element | null): boolean {
  return Boolean(el?.closest?.(LDX_OWNED_SELECTOR));
}

export interface ToolbarElementState {
  topicId: number | null;
  aiEnabled: boolean;
  showOnlyOpButton: boolean;
  activeUsernameFilter: string | null;
}

/** Idempotently create/update the topic toolbar without coupling to app state. */
export function ensureToolbarElement(doc: Document, state: ToolbarElementState): HTMLElement | null {
  if (state.topicId === null) {
    doc.querySelectorAll('.ldx-toolbar').forEach((n) => n.remove());
    return null;
  }
  let toolbar = doc.querySelector<HTMLElement>('.ldx-toolbar');
  if (!toolbar || !toolbar.isConnected) {
    toolbar?.remove();
    toolbar = doc.createElement('div');
    toolbar.className = 'ldx-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Linux.do 增强工具条');

    const mkBtn = (label: string, action: string, primary = false) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = primary ? 'ldx-btn ldx-btn-primary' : 'ldx-btn';
      b.dataset.ldxAction = action;
      b.textContent = label;
      return b;
    };

    toolbar.append(
      mkBtn('AI 总结', 'ai-summary', true),
      mkBtn('只看楼主', 'op-only'),
      mkBtn('复制整帖 MD', 'export-copy'),
      mkBtn('下载 MD', 'export-download'),
    );
    const status = doc.createElement('span');
    status.className = 'ldx-toolbar-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.textContent = '';
    const toggleBtn = mkBtn('收起', 'toolbar-toggle');
    toggleBtn.title = '收起/展开悬浮工具条';
    toolbar.append(status, toggleBtn);

    const postStream = doc.querySelector('.post-stream');
    const anchor = postStream?.parentNode ?? doc.querySelector('#topic .container, .container.posts, main#main-outlet');
    if (anchor) {
      if (postStream && postStream.parentNode === anchor) anchor.insertBefore(toolbar, postStream);
      else anchor.prepend(toolbar);
    }
  }

  const aiBtn = toolbar.querySelector<HTMLButtonElement>('[data-ldx-action="ai-summary"]');
  const opBtn = toolbar.querySelector<HTMLButtonElement>('[data-ldx-action="op-only"]');
  if (aiBtn) {
    aiBtn.hidden = !state.aiEnabled;
    if (aiBtn.textContent !== 'AI 总结') aiBtn.textContent = 'AI 总结';
  }

  if (opBtn) {
    opBtn.hidden = !state.showOnlyOpButton;
    const activeFilter = state.activeUsernameFilter;
    const label = activeFilter ? '取消只看楼主' : '只看楼主';
    if (opBtn.textContent !== label) opBtn.textContent = label;
    opBtn.setAttribute('aria-pressed', activeFilter ? 'true' : 'false');
  }
  return toolbar;
}

export interface PostDecorationRefs {
  postEl: HTMLElement;
  floorHost: HTMLElement | null;
  usernameNode: HTMLElement | null;
  bodyHost: HTMLElement | null;
  cookedEl: HTMLElement | null;
}

export interface PostDecorationState {
  postNumber: number | null;
  showFloorNumber: boolean;
  isOp: boolean;
  highlightOp: boolean;
  matchedKeywords: string[];
  expanded: boolean;
}

interface CachedDecorations {
  floorBadge?: HTMLElement;
  opBadge?: HTMLElement;
  bar?: HTMLButtonElement;
}

// O(1) per-floor lookup instead of three full recursive subtree walks on every scan.
// Cached nodes are validated against connectivity so virtual-scroll replacements recreate them.
const decorationCache = new WeakMap<HTMLElement, CachedDecorations>();

function connectedOrNull<T extends HTMLElement>(node: T | undefined): T | undefined {
  return node?.isConnected ? node : undefined;
}

/**
 * Idempotent floor / OP / keyword-bar decoration. Safe under virtual-scroll rebuilds and repeated scans:
 * existing nodes are reused, text/class assignments only happen on change, nodes are never deleted by folding.
 */
export function applyPostDecorations(refs: PostDecorationRefs, state: PostDecorationState): void {
  const { postEl } = refs;
  const doc = postEl.ownerDocument;
  let cached = decorationCache.get(postEl);
  if (!cached) {
    cached = {};
    decorationCache.set(postEl, cached);
  }

  // Floor number badge.
  let floorBadge = connectedOrNull(cached.floorBadge);
  if (state.showFloorNumber && state.postNumber !== null) {
    const label = `#${state.postNumber}`;
    if (!floorBadge) {
      floorBadge = doc.createElement('span');
      floorBadge.className = 'ldx-floor-badge';
      (refs.floorHost ?? postEl).appendChild(floorBadge);
      cached.floorBadge = floorBadge;
    }
    if (floorBadge.textContent !== label) floorBadge.textContent = label;
  } else {
    floorBadge?.remove();
    delete cached.floorBadge;
  }

  // OP badge + post highlight class.
  const opOn = Boolean(state.highlightOp && state.isOp);
  if (postEl.classList.contains('ldx-op-post') !== opOn) postEl.classList.toggle('ldx-op-post', opOn);
  let opBadge = connectedOrNull(cached.opBadge);
  if (opOn) {
    if (!opBadge) {
      opBadge = doc.createElement('span');
      opBadge.className = 'ldx-op-badge';
      opBadge.textContent = 'OP';
      if (refs.usernameNode?.parentNode) refs.usernameNode.parentNode.insertBefore(opBadge, refs.usernameNode.nextSibling);
      else postEl.appendChild(opBadge);
      cached.opBadge = opBadge;
    }
  } else {
    opBadge?.remove();
    delete cached.opBadge;
  }

  // Keyword folding placeholder bar (reuses single button; never removes post content).
  const hasKeywords = state.matchedKeywords.length > 0;
  let bar = connectedOrNull(cached.bar);
  if (hasKeywords) {
    if (!bar) {
      bar = doc.createElement('button');
      bar.className = 'ldx-keyword-bar';
      bar.setAttribute('type', 'button');
      bar.setAttribute('data-ldx-action', 'toggle-kw');
      bar.dataset.ldxAction = 'toggle-kw';
      const host = refs.bodyHost ?? refs.cookedEl?.parentNode ?? postEl;
      if (refs.cookedEl && refs.cookedEl.parentNode === host) host.insertBefore(bar, refs.cookedEl);
      else host.appendChild(bar);
      cached.bar = bar;
    }
    const kws = state.matchedKeywords.join('、');
    const label = state.expanded
      ? `已展开 · 命中关键词：${kws}（点击收起）`
      : `已折叠屏蔽 · 命中关键词：${kws}（点击展开）`;
    if (bar.textContent !== label) bar.textContent = label;
    if (postEl.classList.contains('ldx-kw-collapsed') === state.expanded) {
      postEl.classList.toggle('ldx-kw-collapsed', !state.expanded);
    }
  } else {
    bar?.remove();
    delete cached.bar;
    if (postEl.classList.contains('ldx-kw-collapsed')) postEl.classList.remove('ldx-kw-collapsed');
  }
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const safeName = filename.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'linuxdo-topic';
  const finalName = safeName.toLowerCase().endsWith('.md') ? safeName : `${safeName}.md`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = finalName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
