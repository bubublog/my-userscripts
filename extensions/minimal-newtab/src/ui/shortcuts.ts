import type { AppState, Shortcut, ShortcutInput, ShortcutGroup } from '../core/types.ts';
import {
  addGroup,
  addShortcut,
  deleteGroup,
  moveShortcutToGroup,
  removeShortcut,
  renameGroup,
  reorderShortcuts,
  setActiveGroup,
  updateShortcut,
  validateShortcutInput,
} from '../core/state.ts';
import { buildFaviconUrl, normalizeHexColor } from '../core/url.ts';
import {
  bindArmConfirm,
  bindDialogDismiss,
  byId,
  closeDialog,
  createEl,
  createSvgIcon,
  hideError,
  openDialog,
  showError,
} from './dom.ts';
import { reencodeIconFile } from './icon-upload.ts';

export interface ShortcutsDeps {
  getState: () => AppState;
  commit: (mutator: (state: AppState) => AppState) => Promise<AppState>;
  toast: (message: string, kind?: 'info' | 'error') => void;
}

export interface ShortcutsView {
  render: (state: AppState) => void;
  closeMenu: () => void;
  dispose: () => void;
}

type ShortcutDialogTarget =
  | { mode: 'add'; groupId: string }
  | { mode: 'edit'; groupId: string; shortcutId: string };

type GroupDialogTarget = { mode: 'add' } | { mode: 'manage'; groupId: string };

const DOT_PATHS = [
  'M4.5 10h.01M10 10h.01M15.5 10h.01',
];

function firstChar(text: string): string {
  return Array.from(text.trim())[0]?.toUpperCase() ?? '?';
}

function iconTextFor(shortcut: Pick<Shortcut, 'name' | 'iconText'>): string {
  if (shortcut.iconText && shortcut.iconText.trim() !== '') return shortcut.iconText;
  return firstChar(shortcut.name);
}

function tintClass(shortcut: Shortcut): string {
  const seed = `${shortcut.id}:${shortcut.name}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `tint-${hash % 6}`;
}

function getFaviconUrl(pageUrl: string): string | null {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.getURL !== 'function') {
      return null;
    }
    return buildFaviconUrl(chrome.runtime.getURL('/_favicon/'), pageUrl, 64);
  } catch {
    return null;
  }
}

export function createShortcutsView(deps: ShortcutsDeps): ShortcutsView {
  const groupBar = byId('group-bar');
  const grid = byId('shortcut-grid');
  const contextMenu = byId('context-menu');

  const shortcutDialog = byId<HTMLDialogElement>('shortcut-dialog');
  const shortcutForm = byId<HTMLFormElement>('shortcut-form');
  const shortcutTitle = byId('shortcut-dialog-title');
  const shortcutName = byId<HTMLInputElement>('shortcut-name');
  const shortcutUrl = byId<HTMLInputElement>('shortcut-url');
  const shortcutIconText = byId<HTMLInputElement>('shortcut-icon-text');
  const shortcutBgColor = byId<HTMLInputElement>('shortcut-bg-color');
  const shortcutUseFavicon = byId<HTMLInputElement>('shortcut-use-favicon');
  const shortcutIconFile = byId<HTMLInputElement>('shortcut-icon-file');
  const clearIconDataBtn = byId<HTMLButtonElement>('clear-icon-data');
  const iconPreview = byId('icon-preview');
  const shortcutError = byId('shortcut-error');

  const groupDialog = byId<HTMLDialogElement>('group-dialog');
  const groupForm = byId<HTMLFormElement>('group-form');
  const groupTitle = byId('group-dialog-title');
  const groupNameInput = byId<HTMLInputElement>('group-name');
  const groupError = byId('group-error');
  const deleteGroupBtn = byId<HTMLButtonElement>('delete-group-btn');

  const moveDialog = byId<HTMLDialogElement>('move-dialog');
  const moveGroupList = byId('move-group-list');

  bindDialogDismiss(shortcutDialog);
  bindDialogDismiss(groupDialog);
  bindDialogDismiss(moveDialog);

  let state: AppState = deps.getState();
  let editing: ShortcutDialogTarget | null = null;
  let groupDialogTarget: GroupDialogTarget | null = null;
  let pendingIconData: string | undefined;
  let dragState: { groupId: string; shortcutId: string } | null = null;
  let menuAnchor: HTMLElement | null = null;
  let menuOpen = false;
  let moveTarget: { groupId: string; shortcutId: string } | null = null;

  const findGroup = (groupId: string): ShortcutGroup | undefined =>
    state.groups.find((group) => group.id === groupId);

  const findShortcut = (groupId: string, shortcutId: string): Shortcut | undefined =>
    findGroup(groupId)?.shortcuts.find((shortcut) => shortcut.id === shortcutId);

  const activeGroup = (): ShortcutGroup =>
    findGroup(state.settings.activeGroupId) ?? state.groups[0]!;

  const clearDropIndicators = (): void => {
    for (const node of Array.from(document.querySelectorAll('.drop-before, .drop-after, .is-drop-target, .is-drop-end'))) {
      node.classList.remove('drop-before', 'drop-after', 'is-drop-target', 'is-drop-end');
    }
  };

  const resetDrag = (): void => {
    dragState = null;
    clearDropIndicators();
    for (const node of Array.from(document.querySelectorAll('.is-dragging'))) {
      node.classList.remove('is-dragging');
    }
  };

  const closeContextMenu = (restoreFocus = false): void => {
    if (!menuOpen) return;
    menuOpen = false;
    contextMenu.hidden = true;
    contextMenu.replaceChildren();
    const anchor = menuAnchor;
    menuAnchor = null;
    if (restoreFocus && anchor && anchor.isConnected) anchor.focus({ preventScroll: true });
  };

  const openContextMenu = (
    groupId: string,
    shortcutId: string,
    clientX: number,
    clientY: number,
    anchor: HTMLElement,
  ): void => {
    const shortcut = findShortcut(groupId, shortcutId);
    if (!shortcut) return;
    closeContextMenu();
    menuOpen = true;
    menuAnchor = anchor;
    contextMenu.replaceChildren();

    const addItem = (label: string, onSelect: () => void, disabled = false, danger = false): void => {
      const item = createEl('button', danger ? 'context-menu-item is-danger' : 'context-menu-item', label);
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      if (disabled) {
        item.disabled = true;
        item.setAttribute('aria-disabled', 'true');
      }
      item.addEventListener('click', (event) => {
        event.stopPropagation();
        if (disabled) return;
        closeContextMenu();
        onSelect();
      });
      contextMenu.appendChild(item);
    };

    addItem('编辑捷径', () => {
      openShortcutDialog({ mode: 'edit', groupId, shortcutId });
    });
    addItem('移动到分组…', () => {
      openMoveDialog(groupId, shortcutId);
    }, state.groups.length <= 1);
    addItem('删除捷径', () => {
      void deps.commit((s) => removeShortcut(s, groupId, shortcutId))
        .then(() => deps.toast('已删除捷径'))
        .catch(() => deps.toast('删除失败，请重试', 'error'));
    }, false, true);

    contextMenu.hidden = false;
    const menuRect = contextMenu.getBoundingClientRect();
    const margin = 8;
    const left = Math.max(margin, Math.min(clientX, window.innerWidth - menuRect.width - margin));
    const top = Math.max(margin, Math.min(clientY, window.innerHeight - menuRect.height - margin));
    contextMenu.style.left = `${Math.round(left)}px`;
    contextMenu.style.top = `${Math.round(top)}px`;

    contextMenu.querySelector<HTMLButtonElement>('button.context-menu-item:not(:disabled)')?.focus({
      preventScroll: true,
    });
  };

  const handleDropOnItem = (
    drag: { groupId: string; shortcutId: string },
    targetGroupId: string,
    targetShortcutId: string,
    after: boolean,
  ): void => {
    void deps.commit((current) => {
      if (drag.groupId === targetGroupId) {
        const group = current.groups.find((g) => g.id === targetGroupId);
        if (!group) return current;
        const ids = group.shortcuts.map((s) => s.id).filter((id) => id !== drag.shortcutId);
        const targetIndex = ids.indexOf(targetShortcutId);
        if (targetIndex === -1) return current;
        const insertAt = after ? targetIndex + 1 : targetIndex;
        ids.splice(insertAt, 0, drag.shortcutId);
        return reorderShortcuts(current, targetGroupId, ids);
      }
      const moved = moveShortcutToGroup(current, drag.groupId, drag.shortcutId, targetGroupId);
      const destination = moved.groups.find((g) => g.id === targetGroupId);
      if (!destination) return moved;
      const ids = destination.shortcuts.map((s) => s.id).filter((id) => id !== drag.shortcutId);
      const targetIndex = ids.indexOf(targetShortcutId);
      const insertAt = targetIndex === -1 ? ids.length : after ? targetIndex + 1 : targetIndex;
      ids.splice(insertAt, 0, drag.shortcutId);
      return reorderShortcuts(moved, targetGroupId, ids);
    })
      .then(() => {
        if (drag.groupId !== targetGroupId) {
          const groupName = state.groups.find((g) => g.id === targetGroupId)?.name ?? '';
          deps.toast(`已移动到「${groupName}」`);
        }
      })
      .catch(() => deps.toast('排序保存失败，请重试', 'error'))
      .finally(resetDrag);
  };

  const handleDropToEnd = (drag: { groupId: string; shortcutId: string }): void => {
    const activeId = activeGroup().id;
    void deps.commit((current) => {
      if (drag.groupId !== activeId) {
        return moveShortcutToGroup(current, drag.groupId, drag.shortcutId, activeId);
      }
      const group = current.groups.find((g) => g.id === activeId);
      if (!group) return current;
      const ids = group.shortcuts.map((s) => s.id).filter((id) => id !== drag.shortcutId);
      ids.push(drag.shortcutId);
      return reorderShortcuts(current, activeId, ids);
    })
      .then(() => {
        if (drag.groupId !== activeId) deps.toast('已移动到当前分组末尾');
      })
      .catch(() => deps.toast('排序保存失败，请重试', 'error'))
      .finally(resetDrag);
  };

  const buildShortcutItem = (shortcut: Shortcut, groupId: string): HTMLElement => {
    const item = createEl('div', 'shortcut-item');
    item.draggable = true;
    item.dataset.shortcutId = shortcut.id;
    item.dataset.groupId = groupId;

    const card = createEl('a', 'shortcut-card');
    card.href = shortcut.url;
    card.target = state.settings.openInNewTab ? '_blank' : '_self';
    if (state.settings.openInNewTab) card.rel = 'noopener noreferrer';
    card.title = shortcut.url;

    const icon = createEl('span', `shortcut-icon ${tintClass(shortcut)}`);
    if (shortcut.backgroundColor) icon.style.backgroundColor = shortcut.backgroundColor;
    const fallbackText = createEl('span', 'shortcut-icon-text', iconTextFor(shortcut));
    icon.appendChild(fallbackText);

    const src = shortcut.iconData ? shortcut.iconData : shortcut.useFavicon ? getFaviconUrl(shortcut.url) : null;
    if (src) {
      const img = document.createElement('img');
      img.className = shortcut.iconData ? 'shortcut-icon-img is-cover' : 'shortcut-icon-img';
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.addEventListener('error', () => img.classList.add('is-hidden'));
      img.addEventListener('load', () => {
        if (img.naturalWidth === 0) img.classList.add('is-hidden');
      });
      img.src = src;
      icon.insertBefore(img, fallbackText);
    }

    const label = createEl('span', 'shortcut-name', shortcut.name);
    card.append(icon, label);

    const moreBtn = createEl('button', 'shortcut-more');
    moreBtn.type = 'button';
    moreBtn.title = '更多操作';
    moreBtn.setAttribute('aria-label', `${shortcut.name}：更多操作`);
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.appendChild(createSvgIcon(DOT_PATHS));
    moreBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = moreBtn.getBoundingClientRect();
      openContextMenu(groupId, shortcut.id, rect.left, rect.bottom + 6, moreBtn);
    });

    item.append(card, moreBtn);

    item.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openContextMenu(groupId, shortcut.id, event.clientX, event.clientY, card);
    });
    card.addEventListener('click', () => {
      closeContextMenu();
    });

    item.addEventListener('dragstart', (event) => {
      dragState = { groupId, shortcutId: shortcut.id };
      item.classList.add('is-dragging');
      closeContextMenu();
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', shortcut.id);
      }
    });
    item.addEventListener('dragend', resetDrag);
    item.addEventListener('dragover', (event) => {
      if (!dragState) return;
      if (dragState.groupId === groupId && dragState.shortcutId === shortcut.id) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const rect = item.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      clearDropIndicators();
      item.classList.add(after ? 'drop-after' : 'drop-before');
    });
    item.addEventListener('dragleave', () => {
      item.classList.remove('drop-before', 'drop-after');
    });
    item.addEventListener('drop', (event) => {
      if (!dragState) return;
      event.preventDefault();
      event.stopPropagation();
      const drag = dragState;
      const rect = item.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      handleDropOnItem(drag, groupId, shortcut.id, after);
    });

    return item;
  };

  const renderGroupBar = (): void => {
    groupBar.replaceChildren();
    for (const group of state.groups) {
      const tab = createEl('button', 'group-tab');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      const isActive = group.id === state.settings.activeGroupId;
      tab.setAttribute('aria-selected', String(isActive));
      if (isActive) tab.classList.add('is-active');
      tab.dataset.groupId = group.id;

      tab.append(
        createEl('span', 'group-tab-name', group.name),
        createEl('span', 'group-tab-count', String(group.shortcuts.length)),
      );

      tab.addEventListener('click', () => {
        void deps.commit((s) => setActiveGroup(s, group.id));
      });
      tab.addEventListener('keydown', (event) => {
        const tabs = Array.from(groupBar.querySelectorAll<HTMLButtonElement>('button.group-tab'));
        const index = tabs.indexOf(tab);
        let nextIndex = -1;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        if (nextIndex !== -1 && tabs[nextIndex]) {
          event.preventDefault();
          tabs[nextIndex]!.focus();
          tabs[nextIndex]!.click();
        }
      });

      tab.addEventListener('dragover', (event) => {
        if (!dragState || dragState.groupId === group.id) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        tab.classList.add('is-drop-target');
      });
      tab.addEventListener('dragleave', () => {
        tab.classList.remove('is-drop-target');
      });
      tab.addEventListener('drop', (event) => {
        if (!dragState) return;
        event.preventDefault();
        event.stopPropagation();
        const drag = dragState;
        tab.classList.remove('is-drop-target');
        if (drag.groupId === group.id) return;
        void deps.commit((s) => moveShortcutToGroup(s, drag.groupId, drag.shortcutId, group.id))
          .then(() => deps.toast(`已移动到「${group.name}」`))
          .catch(() => deps.toast('移动失败，请重试', 'error'))
          .finally(resetDrag);
      });

      groupBar.appendChild(tab);
    }
  };

  const renderGrid = (): void => {
    grid.replaceChildren();
    const group = activeGroup();

    if (group.shortcuts.length === 0) {
      const empty = createEl('p', 'grid-empty-hint', `「${group.name}」暂无捷径，可点击下方按钮添加`);
      grid.appendChild(empty);
    }

    for (const shortcut of group.shortcuts) {
      grid.appendChild(buildShortcutItem(shortcut, group.id));
    }

    const addTile = createEl('button', 'shortcut-add-tile');
    addTile.type = 'button';
    addTile.setAttribute('aria-label', `在${group.name}中添加捷径`);
    addTile.append(createSvgIcon(['M10 4.5v11M4.5 10h11']), createEl('span', 'shortcut-name', '添加'));
    addTile.addEventListener('click', () => openShortcutDialog({ mode: 'add', groupId: group.id }));
    addTile.addEventListener('dragover', (event) => {
      if (!dragState) return;
      event.preventDefault();
      grid.classList.add('is-drop-end');
    });
    addTile.addEventListener('dragleave', () => grid.classList.remove('is-drop-end'));
    addTile.addEventListener('drop', (event) => {
      if (!dragState) return;
      event.preventDefault();
      grid.classList.remove('is-drop-end');
      handleDropToEnd(dragState);
    });
    grid.appendChild(addTile);
  };

  const render = (nextState: AppState): void => {
    state = nextState;
    renderGroupBar();
    renderGrid();
  };

  // --- Shortcut add/edit dialog ---

  const previewInput = (): { iconText: string; backgroundColor?: string; iconData?: string; useFavicon: boolean; name: string } => {
    return {
      name: shortcutName.value.trim(),
      iconText: shortcutIconText.value.trim(),
      backgroundColor: shortcutBgColor.value.trim(),
      iconData: pendingIconData,
      useFavicon: shortcutUseFavicon.checked,
    };
  };

  const renderIconPreview = (): void => {
    iconPreview.replaceChildren();
    iconPreview.className = 'icon-preview';
    const input = previewInput();
    iconPreview.classList.add('tint-0');
    const color = normalizeHexColor(input.backgroundColor);
    if (color !== null) iconPreview.style.backgroundColor = color;
    const text = createEl('span', 'shortcut-icon-text', input.iconText !== '' ? input.iconText.slice(0, 4) : firstChar(input.name || '新'));
    iconPreview.appendChild(text);
    if (input.iconData) {
      const img = document.createElement('img');
      img.className = 'shortcut-icon-img is-cover';
      img.alt = '';
      img.src = input.iconData;
      iconPreview.insertBefore(img, text);
      return;
    }
    if (input.useFavicon) {
      const urlValue = shortcutUrl.value.trim();
      const faviconUrl = urlValue !== '' ? getFaviconUrl(urlValue) : null;
      if (faviconUrl) {
        const img = document.createElement('img');
        img.className = 'shortcut-icon-img';
        img.alt = '';
        img.addEventListener('error', () => img.classList.add('is-hidden'));
        img.src = faviconUrl;
        iconPreview.insertBefore(img, text);
      }
    }
  };

  function openShortcutDialog(target: ShortcutDialogTarget): void {
    closeContextMenu();
    editing = target;
    pendingIconData = undefined;
    hideError(shortcutError);
    shortcutIconFile.value = '';

    if (target.mode === 'add') {
      shortcutTitle.textContent = '添加捷径';
      shortcutName.value = '';
      shortcutUrl.value = '';
      shortcutIconText.value = '';
      shortcutBgColor.value = '';
      shortcutUseFavicon.checked = true;
    } else {
      const shortcut = findShortcut(target.groupId, target.shortcutId);
      if (!shortcut) {
        editing = null;
        return;
      }
      shortcutTitle.textContent = '编辑捷径';
      shortcutName.value = shortcut.name;
      shortcutUrl.value = shortcut.url;
      shortcutIconText.value = shortcut.iconText ?? '';
      shortcutBgColor.value = shortcut.backgroundColor ?? '';
      shortcutUseFavicon.checked = shortcut.useFavicon;
      pendingIconData = shortcut.iconData;
    }

    renderIconPreview();
    openDialog(shortcutDialog);
    shortcutName.focus();
    shortcutName.select();
  }

  shortcutForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const target = editing;
    if (!target) return;
    const input: ShortcutInput = {
      name: shortcutName.value,
      url: shortcutUrl.value,
      iconText: shortcutIconText.value.trim() !== '' ? shortcutIconText.value.trim() : undefined,
      backgroundColor: shortcutBgColor.value.trim() !== '' ? shortcutBgColor.value.trim() : undefined,
      iconData: pendingIconData,
      useFavicon: shortcutUseFavicon.checked,
    };
    const error = validateShortcutInput(input);
    if (error !== null) {
      showError(shortcutError, error);
      return;
    }
    hideError(shortcutError);
    void deps.commit((current) =>
      target.mode === 'add'
        ? addShortcut(current, target.groupId, input)
        : updateShortcut(current, target.groupId, target.shortcutId, input),
    )
      .then(() => {
        editing = null;
        closeDialog(shortcutDialog);
        deps.toast(target.mode === 'add' ? '已添加快捷方式' : '已保存修改');
      })
      .catch(() => showError(shortcutError, '保存失败，请重试'));
  });

  for (const el of [shortcutName, shortcutUrl, shortcutIconText, shortcutBgColor]) {
    el.addEventListener('input', renderIconPreview);
  }
  shortcutUseFavicon.addEventListener('change', renderIconPreview);

  shortcutIconFile.addEventListener('change', () => {
    const file = shortcutIconFile.files?.[0];
    if (!file) return;
    hideError(shortcutError);
    const previousData = pendingIconData;
    void reencodeIconFile(file)
      .then((dataUrl) => {
        pendingIconData = dataUrl;
        renderIconPreview();
      })
      .catch((error: unknown) => {
        pendingIconData = previousData;
        shortcutIconFile.value = '';
        renderIconPreview();
        showError(shortcutError, error instanceof Error ? error.message : '图标处理失败');
      });
  });

  clearIconDataBtn.addEventListener('click', () => {
    pendingIconData = undefined;
    shortcutIconFile.value = '';
    renderIconPreview();
  });

  // --- Group add / rename / delete dialog ---

  const handleDeleteGroupConfirm = (): void => {
    const target = groupDialogTarget;
    if (!target || target.mode !== 'manage') return;
    void deps.commit((current) => deleteGroup(current, target.groupId))
      .then(() => {
        groupDialogTarget = null;
        closeDialog(groupDialog);
        deps.toast('已删除分组');
      })
      .catch(() => showError(groupError, '删除分组失败，请重试'));
  };

  const deleteArm = bindArmConfirm(deleteGroupBtn, '再次点击确认删除', handleDeleteGroupConfirm);

  const openGroupDialog = (mode: 'add' | 'manage'): void => {
    closeContextMenu();
    hideError(groupError);
    deleteArm.reset();
    if (mode === 'add') {
      groupDialogTarget = { mode: 'add' };
      groupTitle.textContent = '新增分组';
      groupNameInput.value = '';
      deleteGroupBtn.hidden = true;
    } else {
      const group = activeGroup();
      groupDialogTarget = { mode: 'manage', groupId: group.id };
      groupTitle.textContent = '管理当前分组';
      groupNameInput.value = group.name;
      deleteGroupBtn.hidden = state.groups.length <= 1;
    }
    openDialog(groupDialog);
    groupNameInput.focus();
    groupNameInput.select();
  };

  groupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const target = groupDialogTarget;
    if (!target) return;
    const name = groupNameInput.value.replace(/\s+/g, ' ').trim();
    if (name === '') {
      showError(groupError, '请输入分组名称');
      return;
    }
    if (name.length > 30) {
      showError(groupError, '分组名称不能超过 30 个字符');
      return;
    }
    const selfId = target.mode === 'manage' ? target.groupId : null;
    if (state.groups.some((group) => group.id !== selfId && group.name === name)) {
      showError(groupError, '已存在同名分组，请换一个名称');
      return;
    }
    if (target.mode === 'add' && state.groups.length >= 200) {
      showError(groupError, '分组数量已达上限');
      return;
    }
    void deps.commit((current) =>
      target.mode === 'add' ? addGroup(current, name) : renameGroup(current, target.groupId, name),
    )
      .then(() => {
        groupDialogTarget = null;
        deleteArm.reset();
        closeDialog(groupDialog);
        deps.toast(target.mode === 'add' ? '已新增分组' : '已保存分组名称');
      })
      .catch(() => showError(groupError, '保存失败，请重试'));
  });

  byId('add-group-btn').addEventListener('click', () => openGroupDialog('add'));
  byId('manage-group-btn').addEventListener('click', () => openGroupDialog('manage'));

  // --- Move to group dialog ---

  const openMoveDialog = (groupId: string, shortcutId: string): void => {
    closeContextMenu();
    moveTarget = { groupId, shortcutId };
    moveGroupList.replaceChildren();
    const candidates = state.groups.filter((group) => group.id !== groupId);
    if (candidates.length === 0) {
      moveGroupList.appendChild(createEl('p', 'muted-text', '没有其他可移动的分组，请先新增分组'));
    }
    for (const group of candidates) {
      const button = createEl('button', 'move-option');
      button.type = 'button';
      button.append(
        createEl('span', 'move-option-name', group.name),
        createEl('span', 'move-option-count', `${group.shortcuts.length} 个捷径`),
      );
      button.addEventListener('click', () => {
        const target = moveTarget;
        if (!target) return;
        moveTarget = null;
        closeDialog(moveDialog);
        void deps.commit((s) => moveShortcutToGroup(s, target.groupId, target.shortcutId, group.id))
          .then(() => deps.toast(`已移动到「${group.name}」`))
          .catch(() => deps.toast('移动失败，请重试', 'error'));
      });
      moveGroupList.appendChild(button);
    }
    openDialog(moveDialog);
  };

  // --- Global menu & drag dismissal ---

  const onPointerDownCapture = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (menuOpen && !contextMenu.contains(target)) closeContextMenu();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!menuOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeContextMenu(true);
      return;
    }
    const items = Array.from(contextMenu.querySelectorAll<HTMLButtonElement>('button.context-menu-item:not(:disabled)'));
    if (items.length === 0) return;
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = (activeIndex + delta + items.length) % items.length;
      items[next]!.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]!.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]!.focus();
    }
  };
  const onScrollOrResize = (): void => closeContextMenu();

  grid.addEventListener('dragover', (event) => {
    if (!dragState || event.target !== grid) return;
    event.preventDefault();
    grid.classList.add('is-drop-end');
  });
  grid.addEventListener('dragleave', (event) => {
    if (event.target === grid) grid.classList.remove('is-drop-end');
  });
  grid.addEventListener('drop', (event) => {
    if (!dragState || event.target !== grid) return;
    event.preventDefault();
    const drag = dragState;
    grid.classList.remove('is-drop-end');
    handleDropToEnd(drag);
  });
  grid.addEventListener('contextmenu', (event) => {
    if (event.target === grid || (event.target instanceof Element && event.target.closest('.shortcut-add-tile'))) {
      event.preventDefault();
    }
  });

  document.addEventListener('pointerdown', onPointerDownCapture, true);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onScrollOrResize);
  window.addEventListener('scroll', onScrollOrResize, true);
  window.addEventListener('blur', onScrollOrResize);

  return {
    render,
    closeMenu: () => closeContextMenu(),
    dispose(): void {
      closeContextMenu();
      deleteArm.reset();
      document.removeEventListener('pointerdown', onPointerDownCapture, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('blur', onScrollOrResize);
    },
  };
}
