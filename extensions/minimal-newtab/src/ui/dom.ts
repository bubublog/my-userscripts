export function byId<T extends Element = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing required element #${id}`);
  return node as unknown as T;
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createSvgIcon(paths: string[], viewBox = '0 0 20 20'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon-svg');
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
  }
  return svg;
}

export function showError(el: HTMLElement, message: string): void {
  el.textContent = message;
  el.hidden = false;
}

export function hideError(el: HTMLElement): void {
  el.textContent = '';
  el.hidden = true;
}

export function openDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

export function closeDialog(dialog: HTMLDialogElement): void {
  if (!dialog.open) return;
  if (typeof dialog.close === 'function') {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
}

export function bindDialogDismiss(dialog: HTMLDialogElement): void {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog(dialog);
  });
  const buttons = Array.from(dialog.querySelectorAll('[data-close-dialog]'));
  for (const button of buttons) {
    if (!(button instanceof HTMLElement)) continue;
    button.addEventListener('click', () => closeDialog(dialog));
  }
}

export interface ConfirmArm {
  reset: () => void;
  isArmed: () => boolean;
}

/** Two-step inline confirmation button to avoid nested modal dialogs. */
export function bindArmConfirm(
  button: HTMLButtonElement,
  confirmLabel: string,
  onConfirm: () => void,
  resetMs = 3500,
): ConfirmArm {
  let armed = false;
  let timer = 0;
  const originalLabel = button.textContent ?? '';
  const reset = (): void => {
    armed = false;
    window.clearTimeout(timer);
    button.textContent = originalLabel;
    button.classList.remove('is-armed');
  };
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!armed) {
      armed = true;
      button.textContent = confirmLabel;
      button.classList.add('is-armed');
      timer = window.setTimeout(reset, resetMs);
      return;
    }
    reset();
    onConfirm();
  });
  return { reset, isArmed: () => armed };
}

let toastTimer = 0;

export function showToast(message: string, kind: 'info' | 'error' = 'info'): void {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.toggle('is-error', kind === 'error');
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}
