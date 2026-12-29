declare function GM_getValue<T = unknown>(name: string, defaultValue?: T): T;
declare function GM_setValue(name: string, value: unknown): void;

interface GmXmlhttpRequestOptions {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  data?: string | ArrayBuffer | Blob | FormData | URLSearchParams | null;
  responseType?: 'text' | 'arraybuffer' | 'blob' | 'json' | 'document' | '' | string;
  timeout?: number;
  anonymous?: boolean;
  redirect?: 'follow' | 'error' | 'manual';
  onload?: (response: GmXmlhttpRequestResult) => void;
  onerror?: (response: { status?: number; statusText?: string; error?: string; responseText?: string }) => void;
  ontimeout?: () => void;
  onabort?: () => void;
}

interface GmXmlhttpRequestResult {
  status: number;
  statusText?: string;
  responseHeaders?: string;
  response?: unknown;
  responseText?: string;
  finalUrl?: string;
}

declare function GM_xmlhttpRequest(options: GmXmlhttpRequestOptions): { abort: () => void };
