// Modal dialog stack with focus trap and focus restore.
import type { ConfirmSpec, ModalHandle, ModalSpec } from './ctx';
import { h, hideTip, trapFocus } from './dom';
import { icon } from './icons';

interface Entry { handle: ModalHandle; spec: ModalSpec; backdrop: HTMLElement; prevFocus: HTMLElement | null }

export interface ModalManager {
  el: HTMLElement;
  open(spec: ModalSpec): ModalHandle;
  confirm(spec: ConfirmSpec): Promise<boolean>;
  /** close the top dialog if dismissable; returns true if one was closed or is blocking */
  escape(): boolean;
  depth(): number;
  closeAll(): void;
}

export function createModalManager(): ModalManager {
  const el = h('div', { class: 'modal-layer' });
  const stack: Entry[] = [];

  function refreshState(): void {
    el.classList.toggle('has-modal', stack.length > 0);
    stack.forEach((e, i) => { e.backdrop.toggleAttribute('inert', i < stack.length - 1); e.backdrop.classList.toggle('under', i < stack.length - 1); });
  }

  function open(spec: ModalSpec): ModalHandle {
    hideTip();
    const prevFocus = document.activeElement as HTMLElement | null;
    const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      const i = stack.findIndex((e) => e.handle === handle);
      if (i >= 0) stack.splice(i, 1);
      entry.backdrop.remove();
      refreshState();
      try { spec.onClose?.(); } catch (err) { console.error(err); }
      const back = stack[stack.length - 1]?.backdrop.querySelector<HTMLElement>('.dialog');
      if (!back && prevFocus && document.contains(prevFocus)) prevFocus.focus();
      else if (back) { const f = back.querySelector<HTMLElement>('button, input, select, [tabindex]'); f?.focus(); }
    };
    const content = spec.body(close);
    const closeBtn = h('button', { class: 'btn icon-btn sm dialog-x', type: 'button', 'aria-label': 'Close' }, icon('close'));
    closeBtn.addEventListener('click', close);
    const dialog = h('div', { class: `dialog ${spec.wide ? 'wide' : ''} ${spec.cls ?? ''}`.trim(), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': spec.bare ? undefined : titleId, 'aria-label': spec.bare ? spec.title : undefined },
      spec.bare ? null : h('div', { class: 'dialog-head' }, h('h2', { id: titleId, text: spec.title }), spec.dismissable === false ? null : closeBtn),
      h('div', { class: 'dialog-body' }, content));
    dialog.addEventListener('keydown', (e) => trapFocus(dialog, e));
    const backdrop = h('div', { class: 'backdrop' }, dialog);
    backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop && spec.dismissable !== false) close(); });
    const handle: ModalHandle = { close, el: dialog };
    const entry: Entry = { handle, spec, backdrop, prevFocus };
    stack.push(entry);
    el.appendChild(backdrop);
    refreshState();
    queueMicrotask(() => {
      if (dialog.contains(document.activeElement)) return;
      const pick = dialog.querySelector<HTMLElement>('[autofocus], .primary, input, select, button:not(.dialog-x)') ?? dialog.querySelector<HTMLElement>('button');
      (pick ?? dialog).focus();
    });
    return handle;
  }

  function confirm(spec: ConfirmSpec): Promise<boolean> {
    return new Promise((resolve) => {
      let result = false;
      open({
        title: spec.title, cls: 'confirm',
        onClose: () => resolve(result),
        body: (close) => {
          const ok = h('button', { class: `btn ${spec.danger ? 'danger' : 'primary'}`, type: 'button', text: spec.confirmLabel ?? 'Yes' });
          const no = h('button', { class: 'btn', type: 'button', text: spec.cancelLabel ?? 'Cancel' });
          ok.addEventListener('click', () => { result = true; close(); });
          no.addEventListener('click', close);
          return h('div', {}, typeof spec.body === 'string' ? h('p', { text: spec.body }) : spec.body, h('div', { class: 'actions end' }, no, ok));
        },
      });
    });
  }

  return {
    el, open, confirm,
    escape() {
      const top = stack[stack.length - 1];
      if (!top) return false;
      if (top.spec.dismissable !== false) top.handle.close();
      return true;
    },
    depth: () => stack.length,
    closeAll() { for (const e of [...stack].reverse()) e.handle.close(); },
  };
}
