interface GmXmlhttpRequestDetails {
  method: string;
  url: string;
  headers?: Record<string, string>;
  data?: string;
  timeout?: number;
  responseType?: string;
  anonymous?: boolean;
  redirect?: 'follow' | 'error' | 'manual';
  onload?: (response: GmXmlhttpRequestResponse) => void;
  onprogress?: (response: GmXmlhttpRequestProgressResponse) => void;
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

interface GmXmlhttpRequestProgressResponse extends GmXmlhttpRequestResponse {
  lengthComputable?: boolean;
  loaded?: number;
  total?: number;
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
declare function GM_registerMenuCommand(caption: string, onClick: () => void, accessKey?: string): string | number | void;
