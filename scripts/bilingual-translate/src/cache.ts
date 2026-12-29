export const DEFAULT_CACHE_CAPACITY = 500;

/**
 * Pure in-memory LRU cache (default 500 entries) with same-key in-flight request deduplication.
 * Never persists anything to GM storage or web storage.
 */
export class TranslationCache {
  private readonly entries = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<string>>();
  readonly capacity: number;

  constructor(capacity: number = DEFAULT_CACHE_CAPACITY) {
    this.capacity = Number.isFinite(capacity) && capacity > 0 ? Math.floor(capacity) : DEFAULT_CACHE_CAPACITY;
  }

  get size(): number {
    return this.entries.size;
  }

  get inflightSize(): number {
    return this.inflight.size;
  }

  get(key: string): string | undefined {
    if (!this.entries.has(key)) return undefined;
    const value = this.entries.get(key)!;
    // Refresh recency on hit.
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  set(key: string, value: string): void {
    if (typeof value !== 'string' || !value.trim()) return;
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.inflight.clear();
  }

  /** Returns cached result or deduplicates concurrent requests for the same key. */
  getOrFetch(key: string, loader: () => Promise<string>): Promise<string> {
    const cached = this.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    const running = this.inflight.get(key);
    if (running) return running;

    let promise: Promise<string>;
    try {
      promise = Promise.resolve(loader());
    } catch (err) {
      return Promise.reject(err);
    }
    const tracked = promise
      .then((value) => {
        if (typeof value === 'string' && value.trim()) this.set(key, value);
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === tracked) this.inflight.delete(key);
      });
    this.inflight.set(key, tracked);
    return tracked;
  }
}
