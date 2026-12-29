import type { AppState } from './core/types.ts';
import { readStoredState, subscribeState, updateState } from './infra/storage.ts';
import { createWallpaperController } from './infra/wallpaper.ts';
import type { WallpaperView } from './infra/wallpaper.ts';
import { byId, showToast } from './ui/dom.ts';
import { applyThemeToDocument } from './ui/theme.ts';
import { createClock } from './ui/clock.ts';
import { createSearchView } from './ui/search.ts';
import { createShortcutsView } from './ui/shortcuts.ts';
import { createSettingsView } from './ui/settings.ts';

async function boot(): Promise<void> {
  const initialState = await readStoredState();
  let state: AppState = initialState;

  const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  applyThemeToDocument(state.settings.theme, themeMedia.matches);

  const clock = createClock({
    section: byId('clock-section'),
    time: byId('clock-time'),
    date: byId('clock-date'),
  });

  const wallpaperImg = byId<HTMLImageElement>('wallpaper-img');
  const creditEl = byId('wallpaper-credit');
  const scrimEl = byId('wallpaper-scrim');

  let settingsView: ReturnType<typeof createSettingsView> | null = null;

  const wallpaper = createWallpaperController({
    img: wallpaperImg,
    onUpdate: (view: WallpaperView) => {
      document.body.classList.toggle('has-wallpaper', view.active);
      scrimEl.classList.toggle('is-active', view.active);
      if (view.active && view.copyright !== '') {
        creditEl.textContent = view.copyright;
        creditEl.hidden = false;
      } else {
        creditEl.textContent = '';
        creditEl.hidden = true;
      }
      settingsView?.setWallpaperStatus(view.message);
    },
  });

  const applyState = (next: AppState): void => {
    const previousWallpaperEnabled = state.settings.bingWallpaperEnabled;
    state = next;
    applyThemeToDocument(state.settings.theme, themeMedia.matches);
    clock.update(state.settings.showClock, state.settings.showSeconds);
    search.render(state);
    shortcuts.render(state);
    settingsView?.render(state);
    if (state.settings.bingWallpaperEnabled !== previousWallpaperEnabled) {
      void wallpaper.applyEnabled(state.settings.bingWallpaperEnabled);
    }
  };

  const commit = async (mutator: (current: AppState) => AppState): Promise<AppState> => {
    try {
      const next = await updateState(mutator);
      applyState(next);
      return next;
    } catch (error) {
      showToast('保存失败，请重试', 'error');
      throw error;
    }
  };

  const search = createSearchView({
    getState: () => state,
    commit,
    toast: showToast,
  });
  const shortcuts = createShortcutsView({
    getState: () => state,
    commit,
    toast: showToast,
  });
  settingsView = createSettingsView({
    getState: () => state,
    commit,
    refreshWallpaper: () => wallpaper.refreshManually(),
  });

  applyState(state);
  // First paint uses pure CSS gradient; wallpaper cache read + network are fully async.
  wallpaper.init(state.settings.bingWallpaperEnabled);

  const unsubscribe = subscribeState((next) => applyState(next));

  const onMediaChange = (): void => applyThemeToDocument(state.settings.theme, themeMedia.matches);
  themeMedia.addEventListener('change', onMediaChange);

  window.addEventListener('pagehide', () => {
    unsubscribe();
    themeMedia.removeEventListener('change', onMediaChange);
    clock.dispose();
    wallpaper.dispose();
    search.dispose();
    shortcuts.dispose();
    settingsView?.dispose();
  });
}

void boot().catch((error: unknown) => {
  console.error('[minimal-newtab] Failed to initialize:', error);
});
