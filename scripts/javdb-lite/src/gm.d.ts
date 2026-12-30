interface GmXhrDetails {
  method: 'GET';
  url: string;
  timeout?: number;
  anonymous?: boolean;
  headers?: Record<string, string>;
  onload?: (response: { status: number; responseText: string; finalUrl?: string }) => void;
  onerror?: (response: { status?: number; error?: string }) => void;
  ontimeout?: () => void;
  onabort?: () => void;
}

interface GmXhrHandle {
  abort?: () => void;
}

declare function GM_xmlhttpRequest(details: GmXhrDetails): GmXhrHandle | void;
declare function GM_setClipboard(data: string, type?: string): void;
declare function GM_registerMenuCommand(caption: string, onClick: () => void): string | number | void;
