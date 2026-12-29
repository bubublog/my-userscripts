declare namespace chrome {
  namespace storage {
    interface StorageChange {
      oldValue?: unknown;
      newValue?: unknown;
    }

    interface StorageArea {
      get(keys?: string | string[] | { [key: string]: unknown } | null): Promise<{ [key: string]: unknown }>;
      set(items: { [key: string]: unknown }): Promise<void>;
    }

    interface OnChangedEvent {
      addListener(callback: (changes: { [key: string]: StorageChange }, areaName: string) => void): void;
      removeListener(callback: (changes: { [key: string]: StorageChange }, areaName: string) => void): void;
    }

    const local: StorageArea;
    const onChanged: OnChangedEvent;
  }

  namespace runtime {
    function getURL(path: string): string;
  }
}
