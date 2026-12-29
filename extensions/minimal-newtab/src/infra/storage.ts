import type { AppState } from '../core/types.ts';
import { STORAGE_KEY } from '../core/types.ts';
import { createDefaultState, sanitizeState } from '../core/state.ts';

export const STATE_LOCK_NAME = 'minimal-newtab-state-v1';

let memoryState: AppState | null = null;

export function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage === 'object' &&
    chrome.storage !== null &&
    typeof chrome.storage.local === 'object' &&
    chrome.storage.local !== null
  );
}

export async function readStoredState(): Promise<AppState> {
  if (!hasChromeStorage()) {
    if (memoryState === null) memoryState = createDefaultState();
    return sanitizeState(memoryState);
  }
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    const raw = data[STORAGE_KEY];
    if (raw === undefined) return createDefaultState();
    return sanitizeState(raw);
  } catch {
    return createDefaultState();
  }
}

export async function writeStoredState(state: AppState): Promise<void> {
  if (!hasChromeStorage()) {
    memoryState = sanitizeState(state);
    return;
  }
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

/**
 * All writes go through a Web Lock with an authoritative read-modify-write so
 * concurrent new-tab windows cannot clobber each other's edits.
 */
export async function updateState(mutator: (current: AppState) => AppState): Promise<AppState> {
  const run = async (): Promise<AppState> => {
    const current = await readStoredState();
    const next = sanitizeState(mutator(current));
    await writeStoredState(next);
    return next;
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(STATE_LOCK_NAME, () => run());
  }
  return run();
}

/** Subscribe to cross-tab state updates from chrome.storage.onChanged. */
export function subscribeState(callback: (state: AppState) => void): () => void {
  if (
    !hasChromeStorage() ||
    typeof chrome.storage.onChanged !== 'object' ||
    chrome.storage.onChanged === null ||
    typeof chrome.storage.onChanged.addListener !== 'function'
  ) {
    return () => undefined;
  }
  const listener = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string): void => {
    if (areaName !== 'local') return;
    const change = changes[STORAGE_KEY];
    if (!change) return;
    callback(change.newValue === undefined ? createDefaultState() : sanitizeState(change.newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
