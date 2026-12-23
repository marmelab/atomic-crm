// Minimal types for the parts of Google Identity Services and the Google Picker
// used by the Google Sheets edition. Both are loaded at runtime from Google's CDN.
// ponytail: hand-written to avoid two @types packages; switch to @types/google.accounts
// and @types/google.picker if we use much more of these APIs.

declare namespace google.accounts.oauth2 {
  interface TokenResponse {
    access_token: string;
    expires_in: number | string;
    scope: string;
    error?: string;
    error_description?: string;
  }
  interface TokenClientConfig {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: { type: string; message?: string }) => void;
    prompt?: string;
    login_hint?: string;
  }
  interface TokenClient {
    requestAccessToken(overrides?: {
      prompt?: string;
      login_hint?: string;
    }): void;
  }
  function initTokenClient(config: TokenClientConfig): TokenClient;
  function hasGrantedAllScopes(
    response: TokenResponse,
    firstScope: string,
    ...restScopes: string[]
  ): boolean;
}

declare namespace google.picker {
  enum ViewId {
    SPREADSHEETS = "spreadsheets",
  }
  enum Action {
    PICKED = "picked",
    CANCEL = "cancel",
  }
  interface PickedDocument {
    id: string;
    name: string;
    mimeType: string;
  }
  interface ResponseObject {
    action: string;
    docs?: PickedDocument[];
  }
  class DocsView {
    constructor(viewId?: ViewId);
    setMimeTypes(mimeTypes: string): DocsView;
    setFileIds(fileIds: string): DocsView;
    setMode(mode: DocsViewMode): DocsView;
  }
  enum DocsViewMode {
    GRID = "grid",
    LIST = "list",
  }
  class PickerBuilder {
    addView(view: DocsView): PickerBuilder;
    setOAuthToken(token: string): PickerBuilder;
    setDeveloperKey(key: string): PickerBuilder;
    setAppId(appId: string): PickerBuilder;
    setTitle(title: string): PickerBuilder;
    setCallback(callback: (data: ResponseObject) => void): PickerBuilder;
    build(): Picker;
  }
  interface Picker {
    setVisible(visible: boolean): void;
    dispose(): void;
  }
}

declare namespace gapi {
  function load(
    api: string,
    options: { callback: () => void; onerror: () => void },
  ): void;
}
