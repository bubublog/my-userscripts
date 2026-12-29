import type { AppState, SearchEngine } from '../core/types.ts';
import { buildSearchUrl, validateHttpUrl } from '../core/url.ts';
import { setActiveEngine } from '../core/state.ts';

export interface SearchDeps {
  getState: () => AppState;
  commit: (mutator: (state: AppState) => AppState) => Promise<AppState>;
  toast: (message: string, kind?: 'info' | 'error') => void;
  navigate?: (url: string, newTab: boolean) => void;
}

export interface SearchView {
  render: (state: AppState) => void;
  focusSearch: () => void;
  dispose: () => void;
}

export function getActiveEngine(state: AppState): SearchEngine {
  return (
    state.searchEngines.find((engine) => engine.id === state.settings.activeEngineId) ??
    state.searchEngines[0]!
  );
}

export function engineBadgeText(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? 'S';
}

export function stepEngineId(state: AppState, delta: number): string {
  const engines = state.searchEngines;
  if (engines.length === 0) return '';
  const currentIndex = Math.max(
    0,
    engines.findIndex((engine) => engine.id === state.settings.activeEngineId),
  );
  const next = (currentIndex + delta % engines.length + engines.length) % engines.length;
  return engines[next]!.id;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function createSearchView(deps: SearchDeps): SearchView {
  const form = document.getElementById('search-form') as HTMLFormElement;
  const input = document.getElementById('search-input') as HTMLInputElement;
  const button = document.getElementById('engine-button') as HTMLButtonElement;
  const nameEl = document.getElementById('engine-name') as HTMLElement;
  const badgeEl = document.getElementById('engine-badge') as HTMLElement;
  const menu = document.getElementById('engine-menu') as HTMLElement;

  let currentState: AppState = deps.getState();

  const isMenuOpen = (): boolean => !menu.hidden;

  const openMenu = (): void => {
    if (menu.hidden) {
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      renderMenuItems(currentState, true);
    }
  };

  const closeMenu = (restoreFocus = false): void => {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus();
  };

  const paintEngineHeader = (state: AppState): void => {
    const engine = getActiveEngine(state);
    if (nameEl.textContent !== engine.name) nameEl.textContent = engine.name;
    const badge = engineBadgeText(engine.name);
    if (badgeEl.textContent !== badge) badgeEl.textContent = badge;
    button.title = `当前搜索引擎：${engine.name}（输入框内按 Tab 切换）`;
  };

  const chooseEngine = (engineId: string, focusInput = false): void => {
    closeMenu();
    // Optimistic local state so rapid consecutive Tab presses cycle immediately,
    // while each sequential engine id is persisted in order through Web Locks.
    currentState = setActiveEngine(currentState, engineId);
    paintEngineHeader(currentState);
    void deps.commit((s) => setActiveEngine(s, engineId));
    if (focusInput) input.focus();
  };

  const renderMenuItems = (state: AppState, rebuild: boolean): void => {
    if (!rebuild && !menu.hidden) {
      const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button[data-engine-id]'));
      for (const item of buttons) {
        const active = item.dataset.engineId === state.settings.activeEngineId;
        item.setAttribute('aria-selected', String(active));
        item.classList.toggle('is-active', active);
      }
      return;
    }
    menu.replaceChildren();
    for (const engine of state.searchEngines) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'engine-option';
      item.dataset.engineId = engine.id;
      item.setAttribute('role', 'option');
      const active = engine.id === state.settings.activeEngineId;
      item.setAttribute('aria-selected', String(active));
      if (active) item.classList.add('is-active');

      const badge = document.createElement('span');
      badge.className = 'engine-badge small';
      badge.textContent = engineBadgeText(engine.name);
      badge.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.className = 'engine-option-name';
      label.textContent = engine.name;

      const check = document.createElement('span');
      check.className = 'engine-option-check';
      check.textContent = active ? '✓' : '';
      check.setAttribute('aria-hidden', 'true');

      item.append(badge, label, check);
      item.addEventListener('click', () => chooseEngine(engine.id, true));
      item.addEventListener('keydown', (event) => {
        const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button.engine-option'));
        const index = items.indexOf(item);
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          items[(index + 1) % items.length]?.focus();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          items[(index - 1 + items.length) % items.length]?.focus();
        } else if (event.key === 'Home') {
          event.preventDefault();
          items[0]?.focus();
        } else if (event.key === 'End') {
          event.preventDefault();
          items[items.length - 1]?.focus();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          closeMenu(true);
        }
      });
      menu.appendChild(item);
    }
  };

  const render = (nextState: AppState): void => {
    currentState = nextState;
    paintEngineHeader(nextState);
    renderMenuItems(nextState, menu.hidden);
  };

  const defaultNavigate = (url: string, newTab: boolean): void => {
    if (newTab) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      window.location.assign(url);
    }
  };

  button.addEventListener('click', () => {
    if (isMenuOpen()) closeMenu();
    else openMenu();
  });

  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isMenuOpen()) openMenu();
      menu.querySelector<HTMLButtonElement>('button.engine-option')?.focus();
    } else if (event.key === 'Escape') {
      closeMenu(true);
    }
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      // Keyboard-initiated engine switch: zero animation, keep input focus and text.
      event.preventDefault();
      const nextId = stepEngineId(currentState, event.shiftKey ? -1 : 1);
      if (nextId !== '') chooseEngine(nextId, false);
    } else if (event.key === 'Escape') {
      if (isMenuOpen()) closeMenu(false);
      else input.blur();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isMenuOpen()) openMenu();
      menu.querySelector<HTMLButtonElement>('button.engine-option')?.focus();
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (query === '') {
      input.focus();
      return;
    }
    closeMenu();
    const engine = getActiveEngine(currentState);
    const built = buildSearchUrl(engine.template, query);
    const validated = validateHttpUrl(built);
    if (!validated.ok) {
      deps.toast(`搜索地址无效：${validated.error}`, 'error');
      return;
    }
    (deps.navigate ?? defaultNavigate)(validated.url, currentState.settings.openInNewTab);
  });

  const onDocumentPointerDown = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (isMenuOpen() && !menu.contains(target) && !button.contains(target)) {
      closeMenu();
    }
  };

  const onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    // Do not hijack shortcuts while a modal dialog is open.
    if (document.querySelector('dialog[open]') !== null) return;
    event.preventDefault();
    input.focus();
    input.select();
  };

  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('keydown', onDocumentKeyDown);

  return {
    render,
    focusSearch(): void {
      input.focus();
      input.select();
    },
    dispose(): void {
      document.removeEventListener('pointerdown', onDocumentPointerDown, true);
      document.removeEventListener('keydown', onDocumentKeyDown);
    },
  };
}
