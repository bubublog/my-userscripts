import type { AppState, ThemeMode } from '../core/types.ts';
import { mergeAppStates, updateSettings } from '../core/state.ts';
import { MAX_BACKUP_BYTES, BackupError, parseBackup, serializeBackup } from '../core/backup.ts';
import { ItabImportError, MAX_ITAB_BYTES, applyItabImport, parseItabData } from '../core/itab.ts';
import type { ItabImportMode, ItabImportSummary, ItabParsed } from '../core/itab.ts';
import { getLocalDateKey } from '../core/bing.ts';
import { countShortcuts } from '../core/state.ts';
import { validateEngineInput, addSearchEngine, removeSearchEngine, setActiveEngine } from '../core/state.ts';
import { THEME_LABELS, nextThemeMode } from './theme.ts';
import {
  bindArmConfirm,
  bindDialogDismiss,
  byId,
  closeDialog,
  createEl,
  hideError,
  openDialog,
  showError,
} from './dom.ts';
import { engineBadgeText } from './search.ts';

export interface SettingsDeps {
  getState: () => AppState;
  commit: (mutator: (state: AppState) => AppState) => Promise<AppState>;
  refreshWallpaper: () => Promise<{ ok: boolean; message: string }>;
}

export interface SettingsView {
  open: () => void;
  render: (state: AppState) => void;
  setWallpaperStatus: (message: string) => void;
  dispose: () => void;
}

type PendingImport =
  | { kind: 'self'; imported: AppState }
  | { kind: 'itab'; parsed: ItabParsed };

export function createSettingsView(deps: SettingsDeps): SettingsView {
  const dialog = byId<HTMLDialogElement>('settings-dialog');
  bindDialogDismiss(dialog);

  const themeRadios = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[name="theme-mode"]'));
  const targetRadios = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[name="open-target"]'));
  const showClockInput = byId<HTMLInputElement>('set-show-clock');
  const showSecondsInput = byId<HTMLInputElement>('set-show-seconds');
  const wallpaperEnabledInput = byId<HTMLInputElement>('set-wallpaper-enabled');

  const engineList = byId('engine-list');
  const newEngineName = byId<HTMLInputElement>('new-engine-name');
  const newEngineTemplate = byId<HTMLInputElement>('new-engine-template');
  const addEngineBtn = byId<HTMLButtonElement>('add-engine-btn');
  const engineError = byId('engine-error');

  const refreshWallpaperBtn = byId<HTMLButtonElement>('refresh-wallpaper-btn');
  const wallpaperStatus = byId('wallpaper-settings-status');

  const exportBtn = byId<HTMLButtonElement>('export-backup-btn');
  const importSelfInput = byId<HTMLInputElement>('import-self-input');
  const importItabInput = byId<HTMLInputElement>('import-itab-input');

  const previewBox = byId('import-preview');
  const previewTitle = byId('import-preview-title');
  const previewSummary = byId('import-preview-summary');
  const previewStats = byId('import-preview-stats');
  const importModeRadios = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[name="import-mode"]'));
  const overwriteRow = byId('overwrite-confirm-row');
  const overwriteCheck = byId<HTMLInputElement>('overwrite-confirm-check');
  const applyImportBtn = byId<HTMLButtonElement>('apply-import-btn');
  const cancelImportBtn = byId<HTMLButtonElement>('cancel-import-btn');
  const settingsMessage = byId('settings-message');

  const themeToggleBtn = byId<HTMLButtonElement>('theme-toggle');
  const themeToggleLabel = byId('theme-toggle-label');
  const themeTogglePath = byId<SVGPathElement>('theme-toggle-path');
  const settingsTitle = byId('settings-title');

  let state: AppState = deps.getState();
  let pendingImport: PendingImport | null = null;
  let importing = false;

  const notify = (text: string, kind: 'info' | 'error' = 'info'): void => {
    settingsMessage.textContent = text;
    settingsMessage.classList.toggle('is-error', kind === 'error');
    settingsMessage.hidden = false;
  };

  const clearNotify = (): void => {
    settingsMessage.textContent = '';
    settingsMessage.classList.remove('is-error');
    settingsMessage.hidden = true;
  };

  const clearPreview = (): void => {
    pendingImport = null;
    previewBox.hidden = true;
    overwriteCheck.checked = false;
    applyImportBtn.disabled = false;
    applyImportBtn.textContent = '确认导入';
  };

  const getImportMode = (): ItabImportMode => {
    const selected = importModeRadios.find((radio) => radio.checked);
    return selected?.value === 'overwrite' ? 'overwrite' : 'merge';
  };

  const renderImportPreview = (): void => {
    const pending = pendingImport;
    if (!pending) {
      previewBox.hidden = true;
      return;
    }
    const mode = getImportMode();
    overwriteRow.hidden = mode !== 'overwrite';
    applyImportBtn.disabled = mode === 'overwrite' && !overwriteCheck.checked;
    previewBox.hidden = false;

    if (pending.kind === 'itab') {
      const { parsed } = pending;
      previewTitle.textContent = 'iTab 数据导入预览';
      previewSummary.textContent =
        `解析得到 ${parsed.groups.length} 个分组、${parsed.stats.shortcutsExtracted} 条有效捷径；` +
        `忽略组件 ${parsed.stats.ignoredComponents} 个，非法/内部链接 ${parsed.stats.invalidLinks} 条`;
      try {
        const preview = applyItabImport(parsed, state, {
          mode,
          confirmOverwrite: mode === 'overwrite' ? true : undefined,
        }).summary;
        const extra =
          parsed.searchEngines.length > 0 || Object.keys(parsed.settingsPatch).length > 0
            ? '；附带搜索引擎/基础配置已启用'
            : '';
        if (mode === 'merge') {
          previewStats.textContent =
            `合并预览：新增 ${preview.added} 条，重复 ${preview.duplicates} 条，忽略组件 ${preview.ignoredComponents} 个，` +
            `非法链接 ${preview.invalidLinks} 条；新增分组 ${preview.groupsAdded} 个 → 合并后共 ${preview.groupsTotal} 组 / ` +
            `${preview.shortcutsTotal} 条捷径（现有 ${countShortcuts(state.groups)} 条）${extra}。`;
        } else {
          previewStats.textContent =
            `覆盖预览：现有 ${state.groups.length} 个分组 / ${countShortcuts(state.groups)} 条捷径将被替换为 ` +
            `${preview.groupsTotal} 个分组 / ${preview.shortcutsTotal} 条捷径（文件内去重跳过 ${preview.duplicates} 条，` +
            `忽略组件 ${preview.ignoredComponents} 个，非法链接 ${preview.invalidLinks} 条）${extra}。`;
        }
      } catch (error) {
        previewStats.textContent = error instanceof Error ? error.message : '预览生成失败';
      }
      return;
    }

    const { imported } = pending;
    const customIcons = imported.groups
      .flatMap((group) => group.shortcuts)
      .filter((shortcut) => typeof shortcut.iconData === 'string').length;
    previewTitle.textContent = '本扩展备份导入预览';
    previewSummary.textContent =
      `备份包含 ${imported.groups.length} 个分组、${countShortcuts(imported.groups)} 条捷径、` +
      `${imported.searchEngines.length} 个搜索引擎（其中 ${customIcons} 个本地自定义图标）`;
    if (mode === 'merge') {
      const merged = mergeAppStates(state, imported);
      previewStats.textContent =
        `合并预览：按网址去重后，当前 ${countShortcuts(state.groups)} 条 → 合并后 ` +
        `${countShortcuts(merged.groups)} 条（共 ${merged.groups.length} 个分组），本地图标保留。`;
    } else {
      previewStats.textContent =
        `覆盖预览：现有 ${state.groups.length} 个分组 / ${countShortcuts(state.groups)} 条捷径将被备份中的 ` +
        `${imported.groups.length} 个分组 / ${countShortcuts(imported.groups)} 条捷径替换（本地图标保留）。`;
    }
  };

  const renderEngines = (): void => {
    const activeElement = document.activeElement;
    let focusKey: string | null = null;
    if (activeElement instanceof HTMLElement && engineList.contains(activeElement)) {
      if (activeElement.dataset.focusKey) focusKey = activeElement.dataset.focusKey;
    }
    engineList.replaceChildren();

    for (const engine of state.searchEngines) {
      const item = createEl('li', 'engine-row');
      const badge = createEl('span', 'engine-badge small', engineBadgeText(engine.name));
      badge.setAttribute('aria-hidden', 'true');

      const info = createEl('div', 'engine-row-info');
      info.append(createEl('div', 'engine-row-name', engine.name), createEl('div', 'engine-row-template', engine.template));

      const actions = createEl('div', 'engine-row-actions');
      const isActive = engine.id === state.settings.activeEngineId;
      if (isActive) {
        const currentTag = createEl('span', 'engine-current-tag', '当前');
        actions.appendChild(currentTag);
      } else {
        const useBtn = createEl('button', 'text-btn', '设为当前');
        useBtn.type = 'button';
        useBtn.dataset.focusKey = `use:${engine.id}`;
        useBtn.addEventListener('click', () => {
          void deps.commit((current) => setActiveEngine(current, engine.id));
        });
        actions.appendChild(useBtn);
      }

      if (state.searchEngines.length > 1) {
        const deleteBtn = createEl('button', 'text-btn danger-text', '删除');
        deleteBtn.type = 'button';
        deleteBtn.dataset.focusKey = `del:${engine.id}`;
        bindArmConfirm(deleteBtn, '确认删除', () => {
          void deps.commit((current) => removeSearchEngine(current, engine.id))
            .then(() => notify('已删除搜索引擎'));
        });
        actions.appendChild(deleteBtn);
      } else {
        const deleteBtn = createEl('button', 'text-btn danger-text', '删除');
        deleteBtn.type = 'button';
        deleteBtn.disabled = true;
        deleteBtn.title = '至少保留一个搜索引擎';
        actions.appendChild(deleteBtn);
      }

      item.append(badge, info, actions);
      engineList.appendChild(item);
    }

    if (focusKey !== null) {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(focusKey) : focusKey;
      engineList.querySelector<HTMLElement>(`[data-focus-key="${escaped}"]`)?.focus();
    }
  };

  const THEME_ICON_PATHS: Record<ThemeMode, string> = {
    system: 'M4 5.5h16v11H4zM8.5 20h7M12 16.5V20',
    light: 'M12 3v2m0 14v2M5.64 5.64l1.41 1.41m9.9 9.9 1.41 1.41M3 12h2m14 0h2M5.64 18.36l1.41-1.41m9.9-9.9 1.41-1.41M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    dark: 'M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7Z',
  };

  const syncThemeToggleLabel = (mode: ThemeMode): void => {
    const label = THEME_LABELS[mode];
    themeToggleLabel.textContent = label;
    themeTogglePath.setAttribute('d', THEME_ICON_PATHS[mode]);
    const nextLabel = THEME_LABELS[nextThemeMode(mode)];
    themeToggleBtn.setAttribute('aria-label', `切换主题（当前${label}，点击切到${nextLabel}）`);
    themeToggleBtn.title = `主题：${label}（点击切换）`;
  };

  const render = (nextState: AppState): void => {
    state = nextState;
    syncThemeToggleLabel(nextState.settings.theme);
    if (!dialog.open) {
      syncSettingsControls();
    } else if (pendingImport === null) {
      // Only refresh dynamic lists that do not hold free-form text input.
      renderEngines();
      for (const radio of themeRadios) radio.checked = radio.value === nextState.settings.theme;
      for (const radio of targetRadios) {
        radio.checked = radio.value === (nextState.settings.openInNewTab ? 'new' : 'current');
      }
      showClockInput.checked = nextState.settings.showClock;
      showSecondsInput.checked = nextState.settings.showSeconds;
      wallpaperEnabledInput.checked = nextState.settings.bingWallpaperEnabled;
    }
  };

  const syncSettingsControls = (): void => {
    for (const radio of themeRadios) radio.checked = radio.value === state.settings.theme;
    for (const radio of targetRadios) {
      radio.checked = radio.value === (state.settings.openInNewTab ? 'new' : 'current');
    }
    showClockInput.checked = state.settings.showClock;
    showSecondsInput.checked = state.settings.showSeconds;
    wallpaperEnabledInput.checked = state.settings.bingWallpaperEnabled;
    renderEngines();
  };

  const open = (): void => {
    clearNotify();
    hideError(engineError);
    clearPreview();
    newEngineName.value = '';
    newEngineTemplate.value = '';
    syncSettingsControls();
    openDialog(dialog);
    settingsTitle.focus({ preventScroll: true });
  };

  byId('open-settings').addEventListener('click', open);

  themeToggleBtn.addEventListener('click', () => {
    const next = nextThemeMode(state.settings.theme);
    void deps.commit((current) => updateSettings(current, { theme: next }));
  });

  for (const radio of themeRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const value = radio.value as ThemeMode;
      if (value !== 'system' && value !== 'light' && value !== 'dark') return;
      void deps.commit((current) => updateSettings(current, { theme: value }));
    });
  }
  for (const radio of targetRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      void deps.commit((current) => updateSettings(current, { openInNewTab: radio.value === 'new' }));
    });
  }
  showClockInput.addEventListener('change', () => {
    void deps.commit((current) => updateSettings(current, { showClock: showClockInput.checked }));
  });
  showSecondsInput.addEventListener('change', () => {
    void deps.commit((current) => updateSettings(current, { showSeconds: showSecondsInput.checked }));
  });
  wallpaperEnabledInput.addEventListener('change', () => {
    void deps.commit((current) => updateSettings(current, { bingWallpaperEnabled: wallpaperEnabledInput.checked }));
  });

  const submitNewEngine = (): void => {
    hideError(engineError);
    const name = newEngineName.value.trim();
    const template = newEngineTemplate.value.trim();
    const error = validateEngineInput(state, name, template);
    if (error !== null) {
      showError(engineError, error);
      return;
    }
    void deps.commit((current) => addSearchEngine(current, name, template))
      .then(() => {
        newEngineName.value = '';
        newEngineTemplate.value = '';
        hideError(engineError);
        notify(`已添加搜索引擎「${name}」并设为当前引擎`);
      })
      .catch(() => showError(engineError, '添加失败，请重试'));
  };

  addEngineBtn.addEventListener('click', submitNewEngine);
  for (const input of [newEngineName, newEngineTemplate]) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitNewEngine();
      }
    });
  }

  refreshWallpaperBtn.addEventListener('click', () => {
    if (refreshWallpaperBtn.disabled) return;
    refreshWallpaperBtn.disabled = true;
    setWallpaperStatus('正在后台获取壁纸…');
    void deps.refreshWallpaper()
      .then((result) => {
        setWallpaperStatus(result.message);
      })
      .catch(() => setWallpaperStatus('壁纸刷新失败，已保留当前背景'))
      .finally(() => {
        refreshWallpaperBtn.disabled = false;
      });
  });

  function setWallpaperStatus(message: string): void {
    wallpaperStatus.textContent = message;
  }

  exportBtn.addEventListener('click', () => {
    try {
      const json = serializeBackup(state);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const dateKey = getLocalDateKey(new Date()).replace(/-/g, '');
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `minimal-newtab-backup-${dateKey}.json`;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      notify('已导出本扩展备份文件（不含壁纸缓存）');
    } catch {
      notify('导出失败，请重试', 'error');
    }
  });

  importSelfInput.addEventListener('change', () => {
    const file = importSelfInput.files?.[0];
    if (!file) return;
    importSelfInput.value = '';
    clearNotify();
    hideError(engineError);
    if (file.size > MAX_BACKUP_BYTES) {
      clearPreview();
      notify('备份文件超过 10 MiB 上限', 'error');
      return;
    }
    void file.text()
      .then((text) => {
        try {
          const imported = parseBackup(text);
          pendingImport = { kind: 'self', imported };
          for (const radio of importModeRadios) radio.checked = radio.value === 'merge';
          overwriteCheck.checked = false;
          renderImportPreview();
        } catch (error) {
          clearPreview();
          notify(error instanceof BackupError || error instanceof Error ? error.message : '备份解析失败', 'error');
        }
      })
      .catch(() => notify('读取备份文件失败', 'error'));
  });

  importItabInput.addEventListener('change', () => {
    const file = importItabInput.files?.[0];
    if (!file) return;
    importItabInput.value = '';
    clearNotify();
    if (file.size > MAX_ITAB_BYTES) {
      clearPreview();
      notify('iTab 文件超过 10 MiB 上限，已拒绝读取', 'error');
      return;
    }
    void file.text()
      .then((text) => {
        try {
          const parsed = parseItabData(text);
          pendingImport = { kind: 'itab', parsed };
          for (const radio of importModeRadios) radio.checked = radio.value === 'merge';
          overwriteCheck.checked = false;
          renderImportPreview();
          notify('已解析文件，请在下方确认合并或覆盖后导入');
        } catch (error) {
          clearPreview();
          if (error instanceof ItabImportError) {
            notify(`iTab 导入已取消：${error.message}`, 'error');
          } else {
            notify(`iTab 导入已取消：${error instanceof Error ? error.message : '解析失败'}`, 'error');
          }
        }
      })
      .catch(() => notify('读取 iTab 文件失败', 'error'));
  });

  for (const radio of importModeRadios) {
    radio.addEventListener('change', renderImportPreview);
  }
  overwriteCheck.addEventListener('change', renderImportPreview);
  cancelImportBtn.addEventListener('click', () => {
    clearPreview();
    notify('已取消导入');
  });

  applyImportBtn.addEventListener('click', () => {
    const pending = pendingImport;
    if (!pending || importing) return;
    const mode = getImportMode();
    if (mode === 'overwrite' && !overwriteCheck.checked) {
      notify('覆盖导入需要先勾选确认', 'error');
      return;
    }
    importing = true;
    applyImportBtn.disabled = true;

    let summary: ItabImportSummary | null = null;
    void deps.commit((current) => {
      if (pending.kind === 'self') {
        return mode === 'overwrite' ? pending.imported : mergeAppStates(current, pending.imported);
      }
      const result = applyItabImport(pending.parsed, current, {
        mode,
        confirmOverwrite: mode === 'overwrite',
      });
      summary = result.summary;
      return result.nextState;
    })
      .then(() => {
        state = deps.getState();
        clearPreview();
        renderEngines();
        syncSettingsControls();
        if (summary !== null) {
          const s = summary as ItabImportSummary;
          notify(
            (s.mode === 'overwrite' ? 'iTab 覆盖导入完成：' : 'iTab 合并导入完成：') +
              `新增 ${s.added} 条，重复 ${s.duplicates} 条，忽略组件 ${s.ignoredComponents} 个，` +
              `非法链接 ${s.invalidLinks} 条；当前共 ${s.groupsTotal} 个分组 / ${s.shortcutsTotal} 条捷径`,
          );
        } else {
          notify(mode === 'overwrite' ? '本扩展备份已覆盖导入' : '本扩展备份已合并导入');
        }
      })
      .catch((error: unknown) => {
        notify(`导入失败：${error instanceof Error ? error.message : '未知错误'}`, 'error');
      })
      .finally(() => {
        importing = false;
        applyImportBtn.disabled = false;
      });
  });

  return {
    open,
    render,
    setWallpaperStatus,
    dispose(): void {
      closeDialog(dialog);
    },
  };
}
