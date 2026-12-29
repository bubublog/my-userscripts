import { onReady, createStyle } from '@my-userscripts/shared';
import {
  loadConfig,
  saveConfig,
  validateLoopbackEndpoint,
  type LdxConfig,
} from './config';
import {
  buildTopicMarkdown,
  extractCreatedTimeText,
  extractTopicId,
  fetchSinglePost,
  fetchTopicPosts,
  installHistoryRouter,
  interceptTopicLinkClick,
  isAbortError,
  parsePostNumberFromAttrs,
  postBodyForMarkdown,
  readPostId,
  readPostNumber,
  TopicPostCache,
  TopicTaskScope,
} from './discourse';
import {
  AI_TIMEOUT_MS,
  buildSummaryPrompt,
  requestAiSummary,
  testMagpieConnection,
} from './ai';
import { CSS } from './styles';
import {
  applyPostDecorations,
  copyTextToClipboard,
  createAiResultPanel,
  createSettingsDialog,
  downloadMarkdownFile,
  type AiPanelHandle,
  type SettingsDialogHandle,
} from './ui';

const GLOBAL_FLAG = '__linuxdoEnhanceLoaded';
const POST_SELECTOR = '.topic-post, article[data-post-number]';

interface AiRunContext {
  controller: AbortController;
  onlyFirstPost: boolean;
  topicId: number;
  timedOut: boolean;
  timer: number;
  cleanupTopicLink: () => void;
}

function main(): void {
  const globalScope = globalThis as Record<string, unknown>;
  if (globalScope[GLOBAL_FLAG]) return;
  globalScope[GLOBAL_FLAG] = true;

  onReady(() => {
    let config: LdxConfig = loadConfig();
    const lifecycleAbort = new AbortController();
    let disposed = false;
    const topicScope = new TopicTaskScope();
    const postCache = new TopicPostCache();
    let currentTopicId = extractTopicId(window.location.href);
    let rafId: number | null = null;
    let aiRun: AiRunContext | null = null;
    let lastAiOnlyFirstPost = false;
    let exportMode: 'copy' | 'download' | null = null;
    let aiPanel: AiPanelHandle | null = null;
    const aiSummaryCache = new Map<string, { markdown: string; statusText: string }>();
    let settingsDialog: SettingsDialogHandle | null = null;
    let testConnAbort: AbortController | null = null;
    let toastEl: HTMLElement | null = null;
    let toastTimer: number | null = null;
    const knownOpUsernames = new Map<number, string>();

    const styleEl = createStyle(CSS);

    function showToast(message: string): void {
      if (disposed) return;
      if (!toastEl || !toastEl.isConnected) {
        toastEl?.remove();
        toastEl = document.createElement('div');
        toastEl.className = 'ldx-toast';
        toastEl.setAttribute('role', 'status');
        (document.body ?? document.documentElement).appendChild(toastEl);
      }
      toastEl.textContent = message;
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastEl?.remove();
        toastEl = null;
        toastTimer = null;
      }, 2800);
    }

    function setToolbarStatus(text: string): void {
      const status = document.querySelector<HTMLElement>('.ldx-toolbar .ldx-toolbar-status');
      if (status && status.textContent !== text) status.textContent = text;
    }

    function getPostElements(): HTMLElement[] {
      const out: HTMLElement[] = [];
      const seen = new Set<HTMLElement>();
      for (const node of Array.from(document.querySelectorAll<HTMLElement>(POST_SELECTOR))) {
        if (seen.has(node)) continue;
        seen.add(node);
        out.push(node);
      }
      return out;
    }

    function getUsernameOfPost(postEl: Element): string {
      const link = postEl.querySelector('.names .username, .creator .username, .post-info .username, a.username[data-user-card], a.username');
      const userCard = link?.getAttribute('data-user-card')?.trim();
      return userCard || link?.textContent?.trim() || '';
    }

    function resolveOpUsername(topicId: number, posts: HTMLElement[]): string | null {
      const cached = knownOpUsernames.get(topicId);
      if (cached) return cached;
      for (const el of posts) {
        const num = readPostNumber(el) ?? parsePostNumberFromAttrs(el.getAttribute('data-post-number'), el.id);
        if (num === 1) {
          const name = getUsernameOfPost(el);
          if (name) {
            knownOpUsernames.set(topicId, name);
            return name;
          }
        }
      }
      return null;
    }

    function applyVisualClasses(): void {
      document.documentElement.style.setProperty('--ldx-content-max-width', `${config.contentMaxWidth}px`);
      document.body?.classList.toggle('ldx-wide-layout', config.wideLayout);
      document.body?.classList.toggle('ldx-clean-mode', config.cleanMode);
    }

    function scanPosts(): void {
      const posts = getPostElements();
      const opUsername = currentTopicId !== null ? resolveOpUsername(currentTopicId, posts) : null;
      const keywords = config.keywordFilterEnabled ? config.blockedKeywords : [];

      for (const el of posts) {
        const postNum = readPostNumber(el) ?? parsePostNumberFromAttrs(el.getAttribute('data-post-number'), el.id);
        const author = getUsernameOfPost(el);
        const isOp = Boolean(opUsername && author && author.toLowerCase() === opUsername.toLowerCase());
        const cookedEl = el.querySelector<HTMLElement>('.cooked');
        let matched: string[] = [];
        if (keywords.length) {
          const bodyText = (cookedEl ?? el).textContent?.toLowerCase() ?? '';
          matched = keywords.filter((kw) => bodyText.includes(kw.toLowerCase()));
        }
        if (keywords.length && matched.length) {
          const sig = matched.join('\u0001');
          if (el.dataset.ldxKwSig !== sig) {
            el.dataset.ldxKwSig = sig;
            el.dataset.ldxKwExpanded = '0';
          }
        } else {
          delete el.dataset.ldxKwSig;
          delete el.dataset.ldxKwExpanded;
        }
        applyPostDecorations(
          {
            postEl: el,
            floorHost: el.querySelector<HTMLElement>('.post-info') ?? el.querySelector<HTMLElement>('.names'),
            usernameNode: el.querySelector<HTMLElement>('.names .username, .creator .username, .post-info .username, a.username'),
            bodyHost: cookedEl?.parentElement ?? el,
            cookedEl,
          },
          {
            postNumber: postNum,
            showFloorNumber: config.showFloorNumber,
            isOp,
            highlightOp: config.highlightOp,
            matchedKeywords: matched,
            expanded: el.dataset.ldxKwExpanded === '1',
          },
        );

        // Single-post Markdown copy button (delegated via data-ldx-action).
        let copyBtn = el.querySelector<HTMLButtonElement>('.ldx-copy-post-md');
        if (currentTopicId !== null) {
          if (!copyBtn) {
            copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'ldx-btn ldx-copy-post-md';
            copyBtn.dataset.ldxAction = 'copy-post-md';
            copyBtn.textContent = '复制 MD';
            copyBtn.title = '复制本楼 Markdown';
            const host = el.querySelector('.post-controls .actions') ?? el.querySelector('.post-controls') ?? el.querySelector('.topic-body') ?? el;
            host.appendChild(copyBtn);
          }
          if (postNum !== null) copyBtn.dataset.postNumber = String(postNum);
        } else {
          copyBtn?.remove();
        }
      }
    }

    function scanTopicCreatedTimes(): void {
      if (!config.showTopicCreatedTime) {
        for (const badge of Array.from(document.querySelectorAll('.ldx-topic-created'))) badge.remove();
        return;
      }
      const rows = document.querySelectorAll<HTMLElement>('.topic-list-item, tr.topic-list-item');
      let checked = 0;
      for (const row of Array.from(rows)) {
        if (++checked > 120) break;
        if (row.querySelector('.ldx-topic-created')) continue;
        const candidates: Array<string | null> = [row.getAttribute('title')];
        for (const node of Array.from(row.querySelectorAll('[title]')).slice(0, 6)) {
          candidates.push(node.getAttribute('title'));
        }
        let found: string | null = null;
        for (const title of candidates) {
          found = extractCreatedTimeText({ title });
          if (found) break;
        }
        if (!found) continue;
        const badge = document.createElement('span');
        badge.className = 'ldx-topic-created';
        badge.textContent = `创建 ${found}`;
        const host = row.querySelector('.main-link, .link-top-line') ?? row.querySelector('.title') ?? row;
        host.appendChild(badge);
      }
    }

    function ensureToolbar(): void {
      if (currentTopicId === null) {
        document.querySelectorAll('.ldx-toolbar').forEach((n) => n.remove());
        return;
      }
      let toolbar = document.querySelector<HTMLElement>('.ldx-toolbar');
      if (!toolbar || !toolbar.isConnected) {
        toolbar?.remove();
        toolbar = document.createElement('div');
        toolbar.className = 'ldx-toolbar';
        toolbar.setAttribute('role', 'toolbar');
        toolbar.setAttribute('aria-label', 'Linux.do 增强工具条');

        const mkBtn = (label: string, action: string, primary = false) => {
          const b = document.createElement('button');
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
        const status = document.createElement('span');
        status.className = 'ldx-toolbar-status';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.textContent = '';
        const toggleBtn = mkBtn('收起', 'toolbar-toggle');
        toggleBtn.title = '收起/展开悬浮工具条';
        toolbar.append(status, toggleBtn);

        const postStream = document.querySelector('.post-stream');
        const anchor = postStream?.parentNode ?? document.querySelector('#topic .container, .container.posts, main#main-outlet');
        if (anchor) {
          if (postStream && postStream.parentNode === anchor) anchor.insertBefore(toolbar, postStream);
          else anchor.prepend(toolbar);
        }
      }

      const aiBtn = toolbar.querySelector<HTMLButtonElement>('[data-ldx-action="ai-summary"]');
      const opBtn = toolbar.querySelector<HTMLButtonElement>('[data-ldx-action="op-only"]');
      if (aiBtn) {
        aiBtn.hidden = !config.aiEnabled;
        if (aiBtn.textContent !== 'AI 总结') aiBtn.textContent = 'AI 总结';
      }

      if (opBtn) {
        opBtn.hidden = !config.showOnlyOpButton;
        const activeFilter = new URL(window.location.href).searchParams.get('username_filters');
        const label = activeFilter ? '取消只看楼主' : '只看楼主';
        if (opBtn.textContent !== label) opBtn.textContent = label;
        opBtn.setAttribute('aria-pressed', activeFilter ? 'true' : 'false');
      }
    }

    function ensureFab(): void {
      let fab = document.querySelector<HTMLElement>('.ldx-fab-group');
      if (!config.showQuickJump) {
        fab?.remove();
        return;
      }
      if (!fab || !fab.isConnected) {
        fab?.remove();
        fab = document.createElement('div');
        fab.className = 'ldx-fab-group';
        const mk = (text: string, action: string, title: string) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ldx-btn';
          b.dataset.ldxAction = action;
          b.textContent = text;
          b.title = title;
          b.setAttribute('aria-label', title);
          return b;
        };
        fab.append(
          mk('AI', 'ai-fab', 'AI 总结'),
          mk('↑', 'jump-top', '跳到顶部'),
          mk('↓', 'jump-bottom', '跳到底部'),
          mk('⚙', 'open-settings', '打开增强设置'),
        );
        (document.body ?? document.documentElement).appendChild(fab);
      }
      const aiFabBtn = fab.querySelector<HTMLButtonElement>('[data-ldx-action="ai-fab"]');
      if (aiFabBtn) aiFabBtn.hidden = !config.aiEnabled;
    }

    function scanAll(): void {
      if (disposed) return;
      applyVisualClasses();
      ensureToolbar();
      ensureFab();
      scanPosts();
      scanTopicCreatedTimes();
    }

    function scheduleScan(): void {
      if (disposed || rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        checkRouteChange();
        scanAll();
      });
    }

    function cleanupTopicTasks(): void {
      topicScope.reset();
      if (aiRun) {
        aiRun.cleanupTopicLink();
        window.clearTimeout(aiRun.timer);
        aiRun.controller.abort();
        aiRun = null;
      }
      exportMode = null;
    }

    function checkRouteChange(): void {
      const nextTopicId = extractTopicId(window.location.href);
      if (nextTopicId === currentTopicId) return;
      currentTopicId = nextTopicId;
      closeAiDrawer();
      cleanupTopicTasks();
      aiSummaryCache.clear();
      lastAiOnlyFirstPost = false;
      document.querySelectorAll('.ldx-toolbar').forEach((n) => n.remove());
    }

    function closeAiDrawer(): void {
      if (aiRun) {
        aiRun.cleanupTopicLink();
        window.clearTimeout(aiRun.timer);
        aiRun.controller.abort();
        aiRun = null;
      }
      if (aiPanel) {
        aiPanel.remove();
        aiPanel = null;
      }
    }

    function ensureAiPanel(): AiPanelHandle {
      if (!aiPanel) {
        aiPanel = createAiResultPanel(lastAiOnlyFirstPost);
      }
      if (!aiPanel.root.isConnected) {
        (document.body ?? document.documentElement).appendChild(aiPanel.root);
      }
      aiPanel.setScope(lastAiOnlyFirstPost);
      return aiPanel;
    }

    async function runExport(mode: 'copy' | 'download'): Promise<void> {
      if (currentTopicId === null || exportMode || disposed) return;
      const tid = currentTopicId;
      const signal = topicScope.signal;
      exportMode = mode;
      setToolbarStatus(`正在抓取帖子（上限 ${config.maxFetchPosts} 楼）…`);
      try {
        const result = await fetchTopicPosts(tid, {
          maxPosts: config.maxFetchPosts,
          signal,
          cache: postCache,
          onProgress: (loaded, total) => {
            if (tid === currentTopicId) setToolbarStatus(`正在抓取帖子… 已加载 ${loaded}/${total} 楼`);
          },
        });
        if (tid !== currentTopicId || signal.aborted) return;
        if (!result.posts.length) throw new Error('未抓取到任何楼层内容');
        const md = buildTopicMarkdown(result, window.location.href);
        const range = `第 ${result.posts[0].postNumber}~${result.posts[result.posts.length - 1].postNumber} 楼 / 共 ${result.totalStreamCount} 楼`;
        if (mode === 'copy') {
          const ok = await copyTextToClipboard(md);
          const msg = ok ? `已复制整帖 MD（覆盖 ${range}）` : '复制失败：浏览器未授权剪贴板，请改用「下载 .md」';
          setToolbarStatus(msg);
          showToast(msg);
        } else {
          downloadMarkdownFile(`${result.title}-linuxdo-${tid}`, md);
          setToolbarStatus(`已下载 Markdown（覆盖 ${range}）`);
        }
      } catch (err) {
        if (isAbortError(err)) {
          if (tid === currentTopicId) setToolbarStatus('已取消导出');
        } else {
          const msg = `导出失败：${err instanceof Error ? err.message : String(err)}`;
          setToolbarStatus(msg);
        }
      } finally {
        if (exportMode === mode) exportMode = null;
      }
    }

    async function runAiSummary(onlyFirstPost: boolean, force = false): Promise<void> {
      if (!config.aiEnabled || currentTopicId === null || disposed) return;
      if (!validateLoopbackEndpoint(config.aiEndpoint)) {
        showToast('AI 地址校验失败：仅允许 http(s)://127.0.0.1 或 localhost');
        return;
      }

      const tid = currentTopicId;
      lastAiOnlyFirstPost = onlyFirstPost;
      const panel = ensureAiPanel();
      panel.setScope(onlyFirstPost);
      const cacheKey = `${tid}:${onlyFirstPost ? 'first' : 'all'}`;

      if (aiRun) {
        if (!force && aiRun.onlyFirstPost === onlyFirstPost && aiRun.topicId === tid) {
          return;
        }
        window.clearTimeout(aiRun.timer);
        aiRun.cleanupTopicLink();
        aiRun.controller.abort();
        aiRun = null;
      }

      const cached = aiSummaryCache.get(cacheKey);
      if (!force && cached) {
        panel.setResult(cached.markdown);
        panel.setStatus(cached.statusText);
        panel.setRunning(false);
        return;
      }

      panel.content.replaceChildren();
      panel.setStatus(onlyFirstPost ? '准备总结主楼…' : '准备抓取整帖…');
      panel.setRunning(true);

      const controller = new AbortController();
      const run: AiRunContext = {
        controller,
        onlyFirstPost,
        topicId: tid,
        timedOut: false,
        timer: 0,
        cleanupTopicLink: () => undefined,
      };
      const onTopicAbort = () => controller.abort();
      topicScope.signal.addEventListener('abort', onTopicAbort, { once: true });
      run.cleanupTopicLink = () => topicScope.signal.removeEventListener('abort', onTopicAbort);
      run.timer = window.setTimeout(() => {
        run.timedOut = true;
        controller.abort();
      }, AI_TIMEOUT_MS);
      aiRun = run;
      const signal = controller.signal;

      try {
        const result = await fetchTopicPosts(tid, {
          maxPosts: config.maxFetchPosts,
          signal,
          cache: postCache,
          onProgress: (loaded, total) => {
            if (aiRun === run) panel.setStatus(`正在抓取帖子（${onlyFirstPost ? '仅主楼' : `上限 ${config.maxFetchPosts} 楼`}）… ${loaded}/${total}`);
          },
        });
        if (aiRun !== run || signal.aborted || tid !== currentTopicId) return;
        if (!result.posts.length) throw new Error('未抓取到可总结的楼层内容');

        const promptInfo = buildSummaryPrompt(result.posts, {
          onlyFirstPost,
          totalFloors: result.totalStreamCount,
          title: result.title,
          charBudget: 24000,
        });
        panel.setStatus(`${promptInfo.coverageText}，正在请求本机 Magpie（${config.aiModel}）…`);
        const markdown = await requestAiSummary({
          endpoint: config.aiEndpoint,
          model: config.aiModel,
          apiKey: config.aiApiKey,
          reasoningEffort: config.aiReasoningEffort,
          maxTokens: config.aiMaxTokens,
          messages: promptInfo.messages,
          signal,
          timeoutMs: AI_TIMEOUT_MS,
        });
        if (aiRun !== run || signal.aborted || tid !== currentTopicId) return;
        panel.setResult(markdown);
        const doneStatus = `${promptInfo.coverageText} · 模型：${config.aiModel}${promptInfo.truncated ? '（已过滤水贴并抽样）' : ''}`;
        panel.setStatus(doneStatus);
        aiSummaryCache.set(cacheKey, { markdown, statusText: doneStatus });
      } catch (err) {
        if (aiRun !== run) return;
        if (isAbortError(err)) {
          panel.setStatus(run.timedOut ? `AI 请求超时（${Math.round(AI_TIMEOUT_MS / 1000)} 秒），已自动中止` : '已取消 AI 总结任务');
        } else {
          panel.setStatus(`AI 总结失败：${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        window.clearTimeout(run.timer);
        run.cleanupTopicLink();
        if (aiRun === run) {
          aiRun = null;
          panel.setRunning(false);
        }
      }
    }

    async function copySinglePostMarkdown(button: HTMLButtonElement): Promise<void> {
      const postEl = button.closest(POST_SELECTOR);
      const tid = currentTopicId;
      const n = Number.parseInt(button.dataset.postNumber ?? '', 10) || (postEl ? readPostNumber(postEl) : null) || 0;
      if (!tid || !n || button.disabled) {
        showToast('无法识别该楼真实楼层号');
        return;
      }
      button.disabled = true;
      button.textContent = '复制中…';
      const signal = topicScope.signal;
      try {
        const postId = readPostId(postEl);
        const post = await fetchSinglePost(tid, n, postId, { signal, cache: postCache });
        const { body, source } = postBodyForMarkdown(post);
        const note = source === 'raw'
          ? '来源：共享抓取器 raw 原文（内存缓存或 posts.json）'
          : '注：raw 原文不可用，以下内容由 cooked HTML 安全转换（posts.json?include_raw=true）';
        const md = `### 第 ${post.postNumber} 楼 (@${post.username || (postEl ? getUsernameOfPost(postEl) : 'unknown')})\n\n> ${note}\n\n${body}`;
        const ok = await copyTextToClipboard(md);
        showToast(ok ? `已复制第 ${post.postNumber} 楼 Markdown` : '复制失败：剪贴板不可用');
      } catch (err) {
        if (!signal.aborted && !isAbortError(err)) {
          showToast(`复制单楼失败：${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (!disposed) {
          button.disabled = false;
          button.textContent = '复制 MD';
        }
      }
    }

    async function toggleOnlyOp(): Promise<void> {
      if (currentTopicId === null) return;
      const url = new URL(window.location.href);
      if (url.searchParams.get('username_filters')) {
        url.searchParams.delete('username_filters');
        window.location.assign(url.href);
        return;
      }
      const posts = getPostElements();
      let op = resolveOpUsername(currentTopicId, posts);
      if (!op) {
        setToolbarStatus('正在读取楼主用户名…');
        try {
          const first = await fetchTopicPosts(currentTopicId, { maxPosts: 1, signal: topicScope.signal, cache: postCache });
          op = first.posts[0]?.username ?? null;
          if (op) knownOpUsernames.set(currentTopicId, op);
        } catch (err) {
          if (!isAbortError(err)) showToast('读取楼主信息失败，请稍后重试');
          setToolbarStatus('');
          return;
        }
      }
      if (!op) {
        showToast('暂未识别到楼主用户名');
        return;
      }
      url.searchParams.set('username_filters', op);
      window.location.assign(url.href);
    }

    function openSettings(): void {
      if (settingsDialog?.isOpen()) {
        settingsDialog.panel.scrollIntoView({ block: 'nearest' });
        return;
      }
      settingsDialog?.close();
      settingsDialog = createSettingsDialog({
        initialConfig: config,
        onClose: () => {
          testConnAbort?.abort();
          testConnAbort = null;
          settingsDialog = null;
        },
        onSave: (draft) => {
          try {
            config = saveConfig(draft);
            applyVisualClasses();
            scheduleScan();
            settingsDialog?.close();
            showToast('设置已保存并应用');
          } catch (err) {
            showToast(`保存设置失败：${err instanceof Error ? err.message : String(err)}`);
          }
        },
        onTestConnection: (draft) => {
          testConnAbort?.abort();
          const controller = new AbortController();
          testConnAbort = controller;
          settingsDialog?.setTestBusy(true);
          settingsDialog?.setTestStatus('正在请求回环地址 /v1/models …');
          testMagpieConnection({
            endpoint: draft.aiEndpoint,
            model: draft.aiModel,
            apiKey: draft.aiApiKey,
            signal: controller.signal,
          })
            .then((res) => {
              if (controller.signal.aborted || !settingsDialog) return;
              settingsDialog.setTestStatus(res.message, res.modelFound ? 'ok' : 'warn');
            })
            .catch((err) => {
              if (controller.signal.aborted || isAbortError(err) || !settingsDialog) return;
              settingsDialog.setTestStatus(`连接测试失败：${err instanceof Error ? err.message : String(err)}`, 'error');
            })
            .finally(() => {
              if (!controller.signal.aborted && settingsDialog) settingsDialog.setTestBusy(false);
            });
        },
      });
    }

    function handleActionClick(actionEl: HTMLElement, event: MouseEvent): boolean {
      const action = actionEl.dataset.ldxAction;
      if (!action) return false;
      switch (action) {
        case 'export-copy':
          event.preventDefault();
          void runExport('copy');
          return true;
        case 'export-download':
          event.preventDefault();
          void runExport('download');
          return true;
        case 'ai-summary':
        case 'ai-fab':
          event.preventDefault();
          void runAiSummary(lastAiOnlyFirstPost);
          return true;
        case 'ai-scope': {
          event.preventDefault();
          const scope = actionEl.dataset.scope;
          const onlyFirst = scope === 'first' ? true : scope === 'all' ? false : lastAiOnlyFirstPost;
          void runAiSummary(onlyFirst, true);
          return true;
        }
        case 'ai-cancel':
          event.preventDefault();
          aiRun?.controller.abort();
          return true;
        case 'ai-retry':
          event.preventDefault();
          void runAiSummary(lastAiOnlyFirstPost, true);
          return true;
        case 'ai-copy': {
          event.preventDefault();
          const md = aiPanel?.getMarkdown() ?? '';
          if (!md) return true;
          void copyTextToClipboard(md).then((ok) => showToast(ok ? '已复制 AI 总结' : '复制失败，请手动选择文本复制'));
          return true;
        }
        case 'ai-close':
          event.preventDefault();
          closeAiDrawer();
          return true;
        case 'op-only':
          event.preventDefault();
          void toggleOnlyOp();
          return true;
        case 'toolbar-toggle': {
          event.preventDefault();
          const tb = actionEl.closest<HTMLElement>('.ldx-toolbar');
          if (tb) {
            const collapsed = tb.classList.toggle('ldx-toolbar-collapsed');
            actionEl.textContent = collapsed ? '展开' : '收起';
          }
          return true;
        }
        case 'copy-post-md':
          event.preventDefault();
          void copySinglePostMarkdown(actionEl as HTMLButtonElement);
          return true;
        case 'toggle-kw': {
          event.preventDefault();
          const postEl = actionEl.closest<HTMLElement>(POST_SELECTOR);
          if (postEl) {
            const expanded = postEl.dataset.ldxKwExpanded === '1';
            postEl.dataset.ldxKwExpanded = expanded ? '0' : '1';
            postEl.classList.toggle('ldx-kw-collapsed', expanded);
            const kwPart = actionEl.textContent?.split('（')[0] ?? '';
            actionEl.textContent = expanded
              ? `${kwPart.replace(/^已展开/, '已折叠屏蔽')}（点击展开）`
              : `${kwPart.replace(/^已折叠屏蔽/, '已展开')}（点击收起）`;
            scheduleScan();
          }
          return true;
        }
        case 'jump-top':
          event.preventDefault();
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return true;
        case 'jump-bottom':
          event.preventDefault();
          window.scrollTo({ top: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0), behavior: 'smooth' });
          return true;
        case 'open-settings':
          event.preventDefault();
          openSettings();
          return true;
        case 'settings-close':
          event.preventDefault();
          settingsDialog?.close();
          return true;
        case 'settings-backdrop':
          if (event.target === actionEl) settingsDialog?.close();
          return true;
        case 'settings-save':
          event.preventDefault();
          settingsDialog?.save();
          return true;
        case 'preset-model': {
          event.preventDefault();
          const model = actionEl.dataset.model;
          if (model) settingsDialog?.setModel(model);
          return true;
        }
        case 'test-ai':
          event.preventDefault();
          settingsDialog?.testConnection();
          return true;
        default:
          return false;
      }
    }

    function onDocumentClick(event: MouseEvent): void {
      if (disposed) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const actionEl = target.closest<HTMLElement>('[data-ldx-action]');
      if (actionEl && handleActionClick(actionEl, event)) return;

      if (!config.openInNewTab) return;
      interceptTopicLinkClick(event, { currentHref: window.location.href });
    }

    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      if (settingsDialog?.isOpen()) {
        settingsDialog.close();
        return;
      }
      if (aiPanel?.root.isConnected) closeAiDrawer();
    }

    const onPopOrHash = () => {
      checkRouteChange();
      scheduleScan();
    };
    document.addEventListener('click', onDocumentClick, { capture: true, signal: lifecycleAbort.signal });
    document.addEventListener('keydown', onKeydown, { signal: lifecycleAbort.signal });
    const restoreHistoryRouter = installHistoryRouter(history, window, onPopOrHash);

    const observer = new MutationObserver((records) => {
      if (disposed) return;
      let relevant = false;
      for (const record of records) {
        if (record.type !== 'childList') continue;
        if (record.target instanceof Element && record.target.closest('.ldx-modal-backdrop, .ldx-toast, .ldx-ai-panel')) continue;
        relevant = true;
        break;
      }
      if (relevant) scheduleScan();
    });
    observer.observe(document.body ?? document.documentElement, { childList: true, subtree: true });

    let cleanedUp = false;
    const dispose = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      disposed = true;
      lifecycleAbort.abort();
      cleanupTopicTasks();
      testConnAbort?.abort();
      testConnAbort = null;
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = null;
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = null;
      restoreHistoryRouter();
      topicScope.dispose();
      postCache.clear();
      settingsDialog?.close();
      settingsDialog = null;
      closeAiDrawer();
      aiSummaryCache.clear();
      styleEl.remove();
      toastEl?.remove();
      toastEl = null;
      document.querySelectorAll('.ldx-toolbar, .ldx-fab-group, .ldx-floor-badge, .ldx-op-badge, .ldx-keyword-bar, .ldx-topic-created, .ldx-copy-post-md').forEach((n) => n.remove());
      document.querySelectorAll('.ldx-kw-collapsed, .ldx-op-post').forEach((n) => n.classList.remove('ldx-kw-collapsed', 'ldx-op-post'));
      document.querySelectorAll('[data-ldx-kw-sig], [data-ldx-kw-expanded]').forEach((n) => {
        n.removeAttribute('data-ldx-kw-sig');
        n.removeAttribute('data-ldx-kw-expanded');
      });
      document.body?.classList.remove('ldx-wide-layout', 'ldx-clean-mode');
      document.documentElement.style.removeProperty('--ldx-content-max-width');
      globalScope[GLOBAL_FLAG] = false;
    };

    window.addEventListener(
      'pagehide',
      (event: PageTransitionEvent) => {
        if (!event.persisted) dispose();
      },
      { signal: lifecycleAbort.signal },
    );
    window.addEventListener('beforeunload', dispose, { signal: lifecycleAbort.signal });

    try {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('Linux.do 增强设置', openSettings, 'l');
      }
    } catch {
      // Menu registration is best-effort; FAB and toolbar remain available.
    }

    scanAll();
  });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  main();
}
