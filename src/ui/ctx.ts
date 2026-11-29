// Shared context handed to every UI component.
import type { App, Renderer, Selection } from '../app/contract';
import type { SheetName } from '../app/uiActions';
import type { Sim } from '../sim';

export type ToastSeverity = 'info' | 'good' | 'warn' | 'bad';

export interface ModalHandle { close(): void; el: HTMLElement }
export interface ModalSpec {
  title: string;
  /** Content builder; receives a close function. */
  body: (close: () => void) => HTMLElement;
  wide?: boolean;
  /** extra class on the dialog */
  cls?: string;
  /** false = Esc and the backdrop do not dismiss */
  dismissable?: boolean;
  /** hide the standard header (title still used for aria-label) */
  bare?: boolean;
  onClose?: () => void;
}

export interface ConfirmSpec {
  title: string;
  body: string | Node;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface UICtx {
  readonly app: App;
  readonly renderer: Renderer;
  readonly root: HTMLElement;
  sim(): Sim;
  toast(text: string, severity?: ToastSeverity): void;
  openSheet(name: SheetName): void;
  closeSheet(): void;
  toggleSheet(name: SheetName): void;
  currentSheet(): SheetName | null;
  modal(spec: ModalSpec): ModalHandle;
  closeAllModals(): void;
  confirm(spec: ConfirmSpec): Promise<boolean>;
  select(sel: Selection): void;
  jumpTo(floor: number, x: number): void;
  jumpToRoom(roomId: number, select?: boolean): void;
  jumpToShaft(shaftId: number, select?: boolean): void;
  charterName(level: number): string;
  reduced(): boolean;
  openSettings(): void;
  openSaves(mode: 'save' | 'load'): void;
  openMenu(): void;
  openHelp(): void;
  openNewGame(): void;
  openAbout(): void;
  importFile(): void;
  exportFile(): void;
}

export interface Panel {
  el: HTMLElement;
  /** called by the UI frame loop; throttle internally */
  frame?(dtMs: number): void;
  /** the sim was replaced (new game / load) */
  reset?(): void;
  destroy?(): void;
}

export interface SheetPanel extends Panel {
  title: string;
  /** called when the sheet is shown */
  onOpen(): void;
  /** called when hidden */
  onClose?(): void;
  /** refresh interval while open; 0 = never */
  refreshMs: number;
  refresh(): void;
}

/** Simple throttle helper for frame(dt) callbacks. */
export function ticker(everyMs: number): (dt: number) => boolean {
  let acc = everyMs;
  return (dt) => {
    acc += dt;
    if (acc < everyMs) return false;
    acc = 0;
    return true;
  };
}

export function moodVar(band: 'calm' | 'uneasy' | 'fuming'): string {
  return `var(--mood-${band})`;
}
