export const CSS = `
:root {
  --ldx-content-max-width: 1180px;
}
.ldx-wide-layout #main-outlet {
  max-width: var(--ldx-content-max-width, 1180px) !important;
}
body.ldx-clean-mode .topic-post .topic-body .cooked {
  line-height: 1.75;
  font-size: 15.5px;
}
body.ldx-clean-mode .topic-post .topic-body .cooked pre {
  max-width: 100%;
  overflow-x: auto;
  border-radius: 6px;
}
.ldx-toolbar,
.ldx-fab-group,
.ldx-ai-panel,
.ldx-modal-panel,
.ldx-keyword-bar {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: var(--primary);
}
.ldx-toolbar {
  position: sticky;
  top: calc(var(--header-offset, 60px) + 6px);
  z-index: 300;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  margin: 10px auto 12px;
  padding: 6px 10px;
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.25));
  border-radius: 8px;
  background: var(--secondary);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.1);
  backdrop-filter: blur(8px);
  max-width: var(--ldx-content-max-width, 1180px);
}
.ldx-toolbar.ldx-toolbar-collapsed {
  width: fit-content;
  margin-left: auto;
  margin-right: 0;
  padding: 4px 8px;
}
.ldx-toolbar.ldx-toolbar-collapsed > :not([data-ldx-action="toolbar-toggle"]) {
  display: none !important;
}
.post-controls .actions button.ldx-copy-post-md,
.post-controls button.ldx-copy-post-md,
button.ldx-copy-post-md {
  font-size: 12px !important;
  line-height: 1.2 !important;
  padding: 3px 8px !important;
  min-height: 0 !important;
  height: 26px !important;
  margin: 0 4px !important;
  align-self: center;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
.ldx-btn {
  appearance: none;
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.28));
  border-radius: 6px;
  background: var(--secondary);
  color: var(--primary);
  padding: 5px 10px;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}
.ldx-btn:hover:not(:disabled) {
  background: var(--primary-low, rgba(128, 128, 128, 0.12));
}
.ldx-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.ldx-btn-primary {
  background: var(--tertiary);
  border-color: var(--tertiary);
  color: var(--secondary);
}
.ldx-btn-primary:hover:not(:disabled) {
  background: var(--tertiary);
  filter: brightness(0.92);
}
.ldx-btn-danger {
  border-color: var(--danger, #c43c37);
  color: var(--danger, #c43c37);
}
.ldx-toolbar-status {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  color: var(--primary-medium, #666);
  word-break: break-word;
}
.ldx-floor-badge {
  display: inline-block;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--primary-low, rgba(128, 128, 128, 0.14));
  color: var(--primary-medium, var(--primary));
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  vertical-align: middle;
}
.ldx-op-badge {
  display: inline-block;
  margin-left: 5px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--tertiary);
  color: var(--secondary);
  font-size: 11px;
  font-weight: 700;
  line-height: 17px;
  vertical-align: middle;
}
.ldx-op-post > .topic-body,
.ldx-op-post .topic-body {
  border-left: 3px solid var(--tertiary);
}
.ldx-topic-created {
  display: inline-block;
  margin-left: 8px;
  font-size: 11.5px;
  color: var(--primary-medium, #777);
  white-space: nowrap;
}
.ldx-keyword-bar {
  display: block;
  box-sizing: border-box;
  width: 100%;
  margin: 6px 0;
  padding: 8px 12px;
  border: 1px dashed var(--primary-medium, #888);
  border-radius: 6px;
  background: var(--primary-very-low, var(--secondary));
  color: var(--primary);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.ldx-kw-collapsed .cooked,
.ldx-kw-collapsed .post-controls {
  display: none !important;
}
.ldx-fab-group {
  position: fixed;
  right: 72px;
  bottom: 24px;
  z-index: 999;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 5px;
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.25));
  border-radius: 10px;
  background: var(--secondary);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}
.ldx-fab-group .ldx-btn {
  width: 34px;
  height: 32px;
  padding: 0;
  font-size: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.ldx-fab-group .ldx-btn[data-ldx-action="ai-fab"] {
  font-size: 12px;
  font-weight: 700;
  color: var(--tertiary);
}
@media (max-width: 820px) {
  .ldx-fab-group {
    right: 12px;
    bottom: 14px;
    padding: 4px;
  }
  .ldx-fab-group .ldx-btn {
    width: 30px;
    height: 28px;
    font-size: 14px;
  }
  .ldx-toolbar {
    gap: 6px;
  }
}
.ldx-ai-panel {
  position: fixed;
  top: 64px;
  right: 16px;
  bottom: 16px;
  width: min(440px, calc(100vw - 32px));
  z-index: 1100;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 10px 12px 12px;
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.28));
  border-radius: 10px;
  background: var(--secondary);
  color: var(--primary);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.2);
}
.ldx-ai-header {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.2));
}
.ldx-ai-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--primary);
  margin-right: auto;
}
.ldx-ai-scope {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  gap: 2px;
  border-radius: 999px;
  background: var(--primary-very-low, rgba(128, 128, 128, 0.1));
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.2));
}
.ldx-ai-scope .ldx-scope-btn {
  padding: 2px 9px;
  font-size: 12px;
  line-height: 1.4;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--primary-medium, var(--primary));
}
.ldx-ai-scope .ldx-scope-btn.ldx-scope-active {
  background: var(--tertiary);
  color: var(--secondary);
}
.ldx-ai-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.ldx-ai-actions .ldx-btn {
  padding: 3px 8px;
  font-size: 12px;
  line-height: 1.4;
}
.ldx-ai-actions .ldx-ai-close {
  font-size: 15px;
  padding: 2px 8px;
}
.ldx-ai-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-top: 6px;
}
.ldx-ai-status {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--primary-medium, #666);
  white-space: pre-wrap;
  word-break: break-word;
}
.ldx-ai-content {
  font-size: 13.5px;
  line-height: 1.7;
  color: var(--primary);
  overflow-wrap: anywhere;
}
.ldx-ai-content h3,
.ldx-ai-content h4,
.ldx-ai-content h5 {
  margin: 10px 0 6px;
  font-size: 14px;
  color: var(--primary);
}
.ldx-ai-content p {
  margin: 6px 0;
}
.ldx-ai-content ul,
.ldx-ai-content ol {
  margin: 6px 0;
  padding-left: 20px;
}
.ldx-ai-content pre {
  padding: 10px;
  border-radius: 6px;
  background: var(--primary-very-low, rgba(128, 128, 128, 0.1));
  overflow-x: auto;
}
.ldx-ai-content code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  background: var(--primary-very-low, rgba(128, 128, 128, 0.12));
  border-radius: 4px;
  padding: 1px 4px;
}
.ldx-ai-content pre code {
  padding: 0;
  background: transparent;
}
.ldx-ai-content a {
  color: var(--tertiary);
  text-decoration: underline;
}
.ldx-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.45);
}
.ldx-modal-panel {
  box-sizing: border-box;
  width: min(680px, 100%);
  max-height: 88vh;
  overflow-y: auto;
  border-radius: 12px;
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.3));
  background: var(--secondary);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.25);
}
.ldx-modal-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--secondary);
  border-bottom: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.2));
  font-weight: 700;
  font-size: 15px;
}
.ldx-modal-body {
  padding: 12px 16px 16px;
}
.ldx-section-title {
  margin: 12px 0 8px;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--primary);
}
.ldx-check-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 8px 12px;
}
.ldx-check-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  cursor: pointer;
}
.ldx-field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  font-size: 13px;
}
.ldx-field-row label {
  min-width: 130px;
}
.ldx-input,
.ldx-modal-panel input[type="number"],
.ldx-modal-panel input[type="text"],
.ldx-modal-panel input[type="password"],
.ldx-modal-panel select,
.ldx-modal-panel textarea {
  box-sizing: border-box;
  flex: 1 1 220px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.35));
  border-radius: 5px;
  background: var(--secondary);
  color: var(--primary);
  font: inherit;
}
.ldx-modal-panel textarea {
  width: 100%;
  min-height: 76px;
  resize: vertical;
}
.ldx-preset-row,
.ldx-modal-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.ldx-modal-foot {
  justify-content: flex-end;
  padding-top: 10px;
  border-top: 1px solid var(--primary-low-mid, rgba(128, 128, 128, 0.2));
}
.ldx-test-status {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  color: var(--primary-medium, #666);
}
.ldx-test-status[data-state="ok"] {
  color: var(--success, #2b8a3e);
}
.ldx-test-status[data-state="warn"],
.ldx-test-status[data-state="error"] {
  color: var(--danger, #c43c37);
}
.ldx-toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 2147483100;
  max-width: min(560px, calc(100vw - 32px));
  box-sizing: border-box;
  padding: 9px 14px;
  border-radius: 8px;
  background: var(--primary);
  color: var(--secondary);
  font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.24);
  pointer-events: none;
}
`;
