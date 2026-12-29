interface GmXmlhttpRequestDetails {
  method: string;
  url: string;
  headers?: Record<string, string>;
  data?: string | FormData | Blob;
  timeout?: number;
  responseType?: string;
  anonymous?: boolean;
  onload?: (response: GmXmlhttpRequestResponse) => void;
  onerror?: (response: GmXmlhttpRequestError) => void;
  ontimeout?: () => void;
  onabort?: () => void;
}

interface GmXmlhttpRequestResponse {
  status: number;
  statusText?: string;
  responseText: string;
  finalUrl?: string;
  responseHeaders?: string;
}

interface GmXmlhttpRequestError {
  status?: number;
  statusText?: string;
  error?: string;
}

interface GmXmlhttpRequestHandle {
  abort?: () => void;
}

declare function GM_xmlhttpRequest(details: GmXmlhttpRequestDetails): GmXmlhttpRequestHandle | void;
declare function GM_getValue<T = unknown>(name: string, defaultValue?: T): T;
declare function GM_setValue(name: string, value: unknown): void;
