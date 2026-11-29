// The slice of the UI the keyboard layer (and tests) can drive.
export type SheetName = 'ledger' | 'charter' | 'overview' | 'feed' | 'improvements' | 'lantern';

export interface UIActions {
  /** Close the topmost popover, modal or sheet. Returns true if something was closed. */
  escape(): boolean;
  /** True while a modal dialog or the title screen blocks game shortcuts. */
  blocking(): boolean;
  focusPalette(): void;
  selectCategory(index: number): void;
  stepCategory(delta: number): void;
  toggleSheet(name: SheetName): void;
  openMenu(): void;
  openHelp(): void;
  openSaveDialog(): void;
  /** Currently open sheet, if any. */
  openSheet(): SheetName | null;
}
