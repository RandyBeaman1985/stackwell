// Dialogs: pause menu, saves, settings, key cheat sheet, new tower, about, game over, file import/export.
import { ACTIONS, bindCombo, combosOf, comboOf, conflictOf, DEFAULT_KEYMAP, effectiveKeymap, HIDDEN_ALIASES, isDefaultKeymap, isModifierOnly, prettyCombo, REBINDABLE, resetAction, unboundActions } from '../app/keymap';
import type { ActionId, Keymap } from '../app/keymap';
import { START_CASH } from '../sim';
import type { Difficulty } from '../sim';
import type { UICtx } from './ctx';
import { h, setText } from './dom';
import { ago, money, num, plural } from './format';
import { icon } from './icons';
import { button, field } from './widgets';
import { startTutorial } from './tutorialSteps';

const sizeKb = (b: number): string => (b >= 1_000_000 ? `${(b / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);
const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// ── file helpers ──
export function exportFile(ctx: UICtx): void {
  const text = ctx.app.exportSave();
  const name = (ctx.sim().state.name || 'tower').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'tower';
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `${name}.stackwell.json` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  ctx.toast('Exported your tower to a file.', 'good');
}

export function importFile(ctx: UICtx): void {
  const input = h('input', { type: 'file', accept: '.json,.stackwell,application/json', hidden: true, 'data-testid': 'import-input' }) as HTMLInputElement;
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.remove();
    if (!f) return;
    if (f.size > 64 * 1024 * 1024) { ctx.toast('That file is too large to be a Stackwell save.', 'bad'); return; }
    let text = '';
    try { text = await f.text(); } catch { ctx.toast('Could not read that file.', 'bad'); return; }
    // like Load: a running tower is only replaced once the player says so
    const running = ctx.app.view.screen === 'game' && !ctx.sim().state.gameOver;
    if (running && !(await ctx.confirm({ title: 'Import this tower?', body: `Your current tower is replaced by the one in “${f.name}”. Anything since your last save is lost.`, confirmLabel: 'Import it' }))) return;
    if (ctx.app.importSave(text)) ctx.closeAllModals();
  });
  input.click();
}

// ── saves ──
export function openSaves(ctx: UICtx, mode: 'save' | 'load'): void {
  const inGame = ctx.app.view.screen === 'game';
  ctx.modal({
    title: mode === 'save' ? 'Save your tower' : 'Load a tower', wide: true, cls: 'saves',
    body: (close) => {
      const list = h('ul', { class: 'slots' });
      const render = (): void => {
        list.replaceChildren();
        const infos = new Map(ctx.app.listSaves().map((i) => [i.slot, i] as const));
        for (const slot of ['auto', '1', '2', '3']) {
          const info = infos.get(slot);
          const row = h('li', { class: `slot ${info ? '' : 'empty'} ${info?.damaged ? 'damaged' : ''}`.trim(), 'data-slot': slot });
          const thumb = h('div', { class: 'slot-thumb', 'aria-hidden': 'true' }, info?.thumb ? h('img', { src: info.thumb, alt: '', width: 320, height: 180 }) : info ? 'No picture' : '');
          row.append(
            thumb,
            h('div', { class: 'slot-main' }, h('strong', { class: 'slot-name', text: slot === 'auto' ? 'Autosave' : `Slot ${slot}` }),
              info ? h('span', { class: 'slot-info' }, h('span', { text: `${info.name}` }), h('span', { class: 'dim', text: ` · ${info.clockLabel} · charter ${info.charter}: ${ctx.charterName(info.charter)} · ${plural(info.population, 'person', 'people')}` }), h('span', { class: 'dim', text: ` · saved ${ago(info.savedAt)}` }),
                info.bytes ? h('span', { class: 'dim slot-size', text: ` · ${sizeKb(info.bytes)}` }) : null,
                info.damaged ? h('span', { class: 'slot-bad', text: ' · This save could not be read back from browser storage. Delete it, or import a file.' }) : null) : h('span', { class: 'slot-info dim', text: 'Empty' })));
          const acts = h('div', { class: 'actions' });
          if (slot !== 'auto' && inGame && !ctx.sim().state.gameOver) {
            acts.append(button('Save here', async () => {
              if (info && !(await ctx.confirm({ title: `Overwrite slot ${slot}?`, body: `This replaces “${info.name}” (${info.clockLabel}).`, confirmLabel: 'Overwrite', danger: true }))) return;
              ctx.app.save(slot);
              render();
            }, { cls: mode === 'save' ? 'primary' : '', icon: icon('save', 'icon sm') }));
          }
          const loadBtn = button('Load', async () => {
            if (inGame && !(await ctx.confirm({ title: 'Load this tower?', body: 'Your current tower is replaced. Anything since your last save is lost.', confirmLabel: 'Load it' }))) return;
            if (ctx.app.load(slot)) { ctx.closeAllModals(); }
          }, { cls: mode === 'load' ? 'primary' : '', icon: icon('upload', 'icon sm') });
          loadBtn.disabled = !info || !!info.damaged;
          acts.append(loadBtn);
          if (slot !== 'auto') {
            const del = button('Delete', async () => {
              if (!(await ctx.confirm({ title: `Delete slot ${slot}?`, body: 'This save is removed for good.', confirmLabel: 'Delete', danger: true }))) return;
              ctx.app.deleteSave(slot);
              render();
            }, { cls: 'ghost', icon: icon('trash', 'icon sm') });
            del.disabled = !info;
            acts.append(del);
          }
          row.append(acts);
          list.appendChild(row);
        }
      };
      render();
      // thumbnails are shrunk after the write: show them (and the final size) when the background save lands
      const off = ctx.app.on('saved', () => { if (list.isConnected) render(); else off(); });
      const files = h('div', { class: 'actions' },
        inGame ? button('Export to a file', () => exportFile(ctx), { icon: icon('download', 'icon sm') }) : null,
        button('Import from a file', () => importFile(ctx), { icon: icon('upload', 'icon sm') }));
      void close;
      return h('div', {}, list, h('p', { class: 'note', text: 'Saves live in this browser. Export a file to keep a copy or to move a tower to another computer.' }), files);
    },
  });
}

// ── settings ──
export function openSettings(ctx: UICtx): void {
  const { app } = ctx;
  ctx.modal({
    title: 'Settings', cls: 'settings',
    body: () => {
      const st = app.view.settings;
      const slider = (label: string, value: number, min: number, max: number, step: number, fmt: (n: number) => string, set: (n: number) => void, id: string): HTMLElement => {
        const out = h('output', { class: 'slider-out num', for: id, text: fmt(value) });
        const inp = h('input', { type: 'range', id, min, max, step, value: String(value), 'aria-valuetext': fmt(value) }) as HTMLInputElement;
        inp.addEventListener('input', () => { const n = Number(inp.value); setText(out, fmt(n)); inp.setAttribute('aria-valuetext', fmt(n)); set(n); });
        return h('div', { class: 'field slider' }, h('label', { for: id, text: label }), inp, out);
      };
      const toggle = (label: string, hint: string, on: boolean, set: (b: boolean) => void, id: string): HTMLElement => {
        const cb = h('input', { type: 'checkbox', id, role: 'switch', checked: on }) as HTMLInputElement;
        cb.addEventListener('change', () => set(cb.checked));
        return h('div', { class: 'field toggle' }, h('label', { class: 'switch', for: id }, cb, h('span', { class: 'slider' }), h('strong', { text: label })), h('p', { class: 'hint', text: hint }));
      };
      const auto = h('select', { class: 'input', id: 'set-auto' }, ...[0, 1, 3, 5, 10].map((m) => h('option', { value: String(m), text: m === 0 ? 'Off' : `Every ${m} min` }))) as HTMLSelectElement;
      auto.value = String(st.autosaveMinutes);
      if (auto.value !== String(st.autosaveMinutes)) auto.appendChild(h('option', { value: String(st.autosaveMinutes), text: `Every ${st.autosaveMinutes} min`, selected: true }));
      auto.addEventListener('change', () => app.setSettings({ autosaveMinutes: Number(auto.value) }));
      const wheel = h('select', { class: 'input', id: 'set-wheel', 'data-testid': 'set-wheel' },
        h('option', { value: 'auto', text: 'Auto: trackpad scroll moves, mouse wheel zooms' }),
        h('option', { value: 'pan', text: 'Always move the view' }),
        h('option', { value: 'zoom', text: 'Always zoom' })) as HTMLSelectElement;
      wheel.value = st.wheelMode ?? 'auto';
      wheel.addEventListener('change', () => app.setSettings({ wheelMode: wheel.value as 'auto' | 'pan' | 'zoom' }));
      const pct = (n: number): string => `${Math.round(n * 100)}%`;
      return h('div', { class: 'settings-grid' },
        h('fieldset', {}, h('legend', { text: 'Display' }),
          slider('Interface size', st.uiScale, 0.8, 1.5, 0.05, pct, (n) => app.setSettings({ uiScale: n }), 'set-scale'),
          toggle('Colour-blind friendly mood colours', 'Swaps the teal, amber and magenta moods for blue, yellow and purple. Mood is also shown with a face and a word.', st.colorBlindMood, (b) => app.setSettings({ colorBlindMood: b }), 'set-cb'),
          toggle('Reduce motion', 'Turns off panel animations, number counting and camera easing where possible.', st.reducedMotion, (b) => app.setSettings({ reducedMotion: b }), 'set-rm'),
          toggle('Show people', 'Draw the little people in the tower. Turn off for a calmer view on slow machines.', st.showPeople, (b) => app.setSettings({ showPeople: b }), 'set-people')),
        h('fieldset', {}, h('legend', { text: 'Controls' }),
          field('Scroll wheel', wheel, 'Auto: a two-finger trackpad scroll moves the view and a mouse wheel zooms at the pointer. Pinch, or Ctrl / Cmd + scroll, always zooms; Shift + wheel always moves sideways.'),
          toggle('Pan by pushing the pointer to the screen edge', 'You can always move the view with a two-finger scroll, a right-drag, Space + drag or the arrow keys.', st.edgePan, (b) => app.setSettings({ edgePan: b }), 'set-edge')),
        h('fieldset', {}, h('legend', { text: 'Sound' }),
          toggle('Mute everything', 'Also on the M key.', st.muted, (b) => app.setSettings({ muted: b }), 'set-mute'),
          slider('Master volume', st.volumes.master, 0, 1, 0.05, pct, (n) => app.setSettings({ volumes: { ...app.view.settings.volumes, master: n } }), 'set-vm'),
          slider('Music', st.volumes.music, 0, 1, 0.05, pct, (n) => app.setSettings({ volumes: { ...app.view.settings.volumes, music: n } }), 'set-vmu'),
          slider('Sound effects', st.volumes.sfx, 0, 1, 0.05, pct, (n) => app.setSettings({ volumes: { ...app.view.settings.volumes, sfx: n } }), 'set-vs'),
          slider('Ambience', st.volumes.ambience, 0, 1, 0.05, pct, (n) => app.setSettings({ volumes: { ...app.view.settings.volumes, ambience: n } }), 'set-va')),
        h('fieldset', {}, h('legend', { text: 'Keys' }),
          h('p', { class: 'hint', text: 'Every shortcut can be changed. Your choices are kept in this browser.' }),
          h('div', { class: 'actions' }, button('Customise keys', () => openKeybindings(ctx), { icon: icon('settings', 'icon sm') }))),
        h('fieldset', {}, h('legend', { text: 'Saving' }), field('Autosave', auto, 'Saved to the Autosave slot while you play, and when you leave the tab. Never saves on the title screen.')));
    },
  });
}

/** The pointer and trackpad controls, worded for the player's own setup (Mac or not, wheel setting, pause key). */
export function pointerControls(o: { mac: boolean; wheelMode: 'auto' | 'pan' | 'zoom'; pauseKey: string | null; zoomIn: string | null; zoomOut: string | null; fit: string | null }): { combos: string[]; label: string }[] {
  const mod = o.mac ? 'Cmd' : 'Ctrl';
  const wheel = o.wheelMode === 'pan' ? 'move the view up and down (Settings: Scroll wheel)' : 'zoom at the pointer';
  const scroll = o.wheelMode === 'zoom' ? 'zoom at the pointer (Settings: Scroll wheel)' : 'move the view, any direction';
  const rows: { combos: string[]; label: string }[] = [
    { combos: ['Two-finger scroll'], label: `Trackpad: ${scroll}` },
    { combos: ['Pinch'], label: 'Trackpad: zoom at the pointer' },
    { combos: ['Mouse wheel'], label: `Mouse: ${wheel}` },
    { combos: [`${mod} + scroll`], label: 'Zoom at the pointer' },
    { combos: ['Shift + wheel'], label: 'Move the view sideways' },
    { combos: ['Right-drag', 'Middle-drag'], label: 'Move the view, with any tool in hand' },
  ];
  if (o.pauseKey) rows.push({ combos: [`Hold ${o.pauseKey} + drag`], label: `Move the view, with any tool in hand (a quick tap of ${o.pauseKey} pauses)` });
  rows.push(
    { combos: ['Drag empty space'], label: 'Move the view (Inspect tool)' },
    { combos: ['W A S D', 'Arrow keys'], label: 'Move the view (hold Shift for faster)' },
  );
  const z = [o.zoomIn, o.zoomOut].filter((c): c is string => !!c);
  if (z.length) rows.push({ combos: z, label: 'Zoom in and out (also the buttons above the map)' });
  if (o.fit) rows.push({ combos: [o.fit], label: 'Fit the whole tower in view' });
  rows.push(
    { combos: ['Minimap'], label: 'Click or drag on it to jump there' },
    { combos: ['Double-click a person'], label: 'Follow them with the camera' },
    { combos: ['Touch'], label: 'One finger uses the tool (or moves the view in Inspect); two fingers move and pinch' },
  );
  return rows;
}

// ── key cheat sheet ──
export function openHelp(ctx: UICtx): void {
  ctx.modal({
    title: 'Controls and shortcuts', wide: true, cls: 'help',
    body: () => {
      const mac = isMac();
      const groups = new Map<string, { combos: string[]; label: string }[]>();
      const byAction = new Map<ActionId, string[]>();
      const map = effectiveKeymap(ctx.app.view.settings.keymap);
      const first = (a: ActionId): string | null => { const c = combosOf(map, a).filter((x) => !HIDDEN_ALIASES.has(x)); return c.length ? c.map((x) => prettyCombo(x, mac)).join(' / ') : null; };
      // moving around comes first: it is what a new player looks for
      groups.set('Camera', pointerControls({ mac, wheelMode: ctx.app.view.settings.wheelMode ?? 'auto', pauseKey: combosOf(map, 'pause')[0] ? prettyCombo(combosOf(map, 'pause')[0]!, mac) : null, zoomIn: first('zoomIn'), zoomOut: first('zoomOut'), fit: first('fitTower') }));
      for (const [combo, act] of Object.entries(map)) {
        if (HIDDEN_ALIASES.has(combo)) continue;
        const arr = byAction.get(act) ?? [];
        arr.push(prettyCombo(combo, mac));
        byAction.set(act, arr);
      }
      for (const [act, combos] of byAction) {
        const info = ACTIONS[act];
        if (info.group === 'Camera') continue; // already in the camera list above, with words for the pointer
        const g = groups.get(info.group) ?? [];
        g.push({ combos, label: info.label });
        groups.set(info.group, g);
      }
      const cols = [...groups].map(([g, items]) => h('section', { class: `keygroup ${g === 'Camera' ? 'wide' : ''}`.trim(), 'data-group': g }, h('h3', { text: g === 'Camera' ? 'Moving around' : g }),
        h('dl', {}, ...items.flatMap((i) => [h('dt', {}, ...i.combos.flatMap((c, n) => [n ? ' or ' : '', h('kbd', { text: c })])), h('dd', { text: i.label })]))));
      return h('div', {}, h('div', { class: 'keys-grid' }, ...cols), h('p', { class: 'note', text: 'Building: click to place one room, drag for a run of rooms or a long lobby, drag a lift up from the lobby; drag past the edge of the screen and the view follows. With a lift\'s tool in hand, drag the arrow at its end to stretch it. Esc or a right-click puts the tool down. With the build palette focused, number keys pick the nth room and the arrow keys move through the list.' }));
    },
  });
}

// ── key rebinding ──
const GROUPS: ActionInfoGroup[] = ['Time', 'Tools', 'Panels', 'Build', 'Camera', 'General'];
type ActionInfoGroup = (typeof ACTIONS)[ActionId]['group'];

export function openKeybindings(ctx: UICtx): void {
  const { app } = ctx;
  const mac = isMac();
  let cleanup = (): void => { /* set once the body exists */ };
  ctx.modal({
    title: 'Key bindings', wide: true, cls: 'keybinds-dlg',
    body: () => {
      const root = h('div', { class: 'keybinds', 'data-testid': 'keybinds' });
      let capturing: ActionId | null = null;
      /** a combo waiting for the player to confirm that it takes the key from another action */
      let pending: { action: ActionId; combo: string; other: ActionId } | null = null;
      let notice = '';
      const current = (): Keymap => effectiveKeymap(app.view.settings.keymap);
      const commit = (next: Keymap): void => { app.setSettings({ keymap: next }); };

      const stop = (): void => { capturing = null; window.removeEventListener('keydown', onKey, true); };
      function onKey(e: KeyboardEvent): void {
        if (capturing === null) return;
        e.preventDefault(); e.stopImmediatePropagation();
        if (e.key === 'Escape') { stop(); notice = ''; render(); return; }
        if (isModifierOnly(e)) return; // wait for the real key
        const combo = comboOf(e);
        const action = capturing;
        stop();
        const other = conflictOf(current(), combo, action);
        if (other) { pending = { action, combo, other }; notice = ''; render(); return; }
        commit(bindCombo(current(), combo, action).map);
        notice = `${ACTIONS[action].label}: ${prettyCombo(combo, mac)}`;
        render();
      }

      function render(): void {
        const map = current();
        const custom = !isDefaultKeymap(map);
        const reset = button('Reset all to defaults', () => { pending = null; notice = 'All keys are back to their defaults.'; commit(DEFAULT_KEYMAP); render(); }, { cls: 'sm' });
        reset.disabled = !custom;
        reset.dataset['testid'] = 'kb-reset-all';
        const loose = unboundActions(map);
        const blocks: HTMLElement[] = [h('div', { class: 'kb-bar' }, reset,
          h('span', { class: 'note', 'data-testid': 'kb-notice', role: 'status', text: capturing ? 'Press the new key now. Esc cancels.' : notice || 'Click a key to change it. Esc always closes things, and cannot be rebound.' }))];
        if (loose.length) blocks.push(h('p', { class: 'kb-warn' }, icon('warning', 'icon sm'), `No key: ${loose.map((a) => ACTIONS[a].label).join('; ')}. Rebind them or reset.`));
        for (const g of GROUPS) {
          const rows = REBINDABLE.filter((a) => ACTIONS[a].group === g).map((a) => {
            const keys = combosOf(map, a).filter((c) => !HIDDEN_ALIASES.has(c));
            const isDefault = JSON.stringify(combosOf(map, a).sort()) === JSON.stringify(combosOf(DEFAULT_KEYMAP, a).sort());
            const btn = h('button', { class: `btn sm kb-keys ${capturing === a ? 'on' : ''}`, type: 'button', 'data-action': a, 'aria-label': `Change the key for ${ACTIONS[a].label}. Now ${keys.length ? keys.map((c) => prettyCombo(c, mac)).join(' or ') : 'unbound'}` },
              capturing === a ? 'Press a key…' : keys.length ? keys.map((c) => h('kbd', { text: prettyCombo(c, mac) })) : h('span', { class: 'dim', text: 'Unbound' }));
            btn.addEventListener('click', () => { stop(); pending = null; capturing = a; notice = ''; window.addEventListener('keydown', onKey, true); render(); btn.focus(); });
            const undo = button('Reset', () => { stop(); pending = null; commit(resetAction(current(), a)); notice = ''; render(); }, { cls: 'sm ghost' });
            undo.hidden = isDefault;
            const row = h('div', { class: `kb-row ${capturing === a ? 'capturing' : ''} ${isDefault ? '' : 'changed'}`.trim(), 'data-row': a }, h('span', { class: 'kb-label', text: ACTIONS[a].label }), btn, undo);
            if (pending && pending.action === a) {
              const p = pending;
              row.append(h('div', { class: 'kb-warn', role: 'alert', 'data-testid': 'kb-conflict' }, icon('warning', 'icon sm'),
                h('span', { text: `${prettyCombo(p.combo, mac)} is already used for “${ACTIONS[p.other].label}”. Using it here leaves that action without a key.` }),
                button('Use it here', () => { const r = bindCombo(current(), p.combo, p.action); commit(r.map); pending = null; notice = `${ACTIONS[p.action].label}: ${prettyCombo(p.combo, mac)}. “${ACTIONS[p.other].label}” now has no key.`; render(); }, { cls: 'sm primary' }),
                button('Cancel', () => { pending = null; render(); }, { cls: 'sm' })));
            }
            return row;
          });
          blocks.push(h('section', { class: 'kb-group' }, h('h3', { text: g }), ...rows));
        }
        root.replaceChildren(...blocks);
      }
      render();
      cleanup = stop; // leaving the dialog must not leave the capture listener behind
      return root;
    },
    onClose: () => cleanup(),
  });
}

// ── about ──
export function openAbout(ctx: UICtx): void {
  ctx.modal({
    title: 'About Stackwell',
    body: () => h('div', { class: 'about' },
      h('p', { text: 'Stackwell is an original tower-management game about the thing every tall building lives or dies by: how people move up and down it.' }),
      h('p', { text: 'Build floor by floor, keep the lifts quick, and grow through a ladder of city charters.' }),
      h('ul', {},
        h('li', { text: 'Rooms and people were modelled and rendered in Blender.' }),
        h('li', { text: 'The music (five recorded tracks) and the recorded crowd ambience of the lobby, offices, café and stairs were made with ElevenLabs for this game.' }),
        h('li', { text: 'Sound effects are synthesised live in your browser, and a synthesised score stands in if a recording cannot be loaded.' }),
        h('li', { text: 'The simulation is deterministic: the same seed and the same commands always give the same tower.' })),
      h('p', { class: 'dim', text: 'Version 0.1.0' })),
  });
}

// ── pause menu ──
export function openMenu(ctx: UICtx): void {
  const { app } = ctx;
  // the dialog layer pauses the game while any dialog is open and restores it afterwards
  ctx.modal({
    title: 'Paused', cls: 'menu',
    body: (close) => {
      const item = (label: string, ic: Parameters<typeof icon>[0], fn: () => void, cls = ''): HTMLElement => {
        const b = h('button', { class: `btn menu-btn ${cls}`.trim(), type: 'button' }, icon(ic), h('span', { text: label }));
        b.addEventListener('click', fn);
        return b;
      };
      return h('div', { class: 'menu-list' },
        item('Resume', 'play', close, 'primary'),
        item('Improvements', 'improve', () => { ctx.closeAllModals(); ctx.openSheet('improvements'); }),
        item('Lantern Night', 'lantern', () => { ctx.closeAllModals(); ctx.openSheet('lantern'); }),
        item('Save game', 'save', () => ctx.openSaves('save')),
        item('Load game', 'upload', () => ctx.openSaves('load')),
        item('Export to a file', 'download', () => ctx.exportFile()),
        item('Import from a file', 'upload', () => ctx.importFile()),
        item('Settings', 'settings', () => ctx.openSettings()),
        item('Keyboard shortcuts', 'help', () => ctx.openHelp()),
        item('Quit to title', 'home', async () => {
          if (await ctx.confirm({ title: 'Quit to the title screen?', body: 'The game autosaves first, so you can pick up where you left off with Continue.', confirmLabel: 'Quit to title' })) { ctx.closeAllModals(); app.quitToTitle(); }
        }));
    },
  });
}

// ── new tower ──
const MAX_SEED = 4_294_967_295;
const NAMES = ['Marigold Tower', 'Lantern Court', 'Stackwell One', 'Juniper Heights', 'The Kettle Works', 'Copperline Tower', 'Harbourlight', 'Saffron Spire', 'Quill & Anvil', 'Little Lighthouse'];

export function openNewGame(ctx: UICtx, tutorialDefault: boolean): void {
  const { app } = ctx;
  const diffs: { id: Difficulty; label: string; text: string }[] = [
    { id: 'relaxed', label: 'Relaxed', text: `${money(START_CASH.relaxed)} to start. Incidents are half as frequent, people take bad news more calmly, tenants arrive a little faster, and running out of cash never ends the game. Best for learning.` },
    { id: 'standard', label: 'Standard', text: `${money(START_CASH.standard)} to start. The intended game. Cash below zero for seven days in a row ends it. Expect the first charter upgrade within a game week if you build a café and a few offices.` },
    { id: 'tight', label: 'Tight', text: `${money(START_CASH.tight)} to start. Incidents come 50% more often, moods fall 20% faster and demand is 10% lower. The first upgrade takes about a month of game time. Not forgiving.` },
  ];
  ctx.modal({
    title: 'New tower', wide: true, cls: 'newgame',
    body: (close) => {
      let diff: Difficulty = 'standard';
      const name = h('input', { class: 'input', id: 'ng-name', type: 'text', maxlength: 40, value: NAMES[Math.floor(Math.random() * NAMES.length)]!, autocomplete: 'off', 'data-testid': 'ng-name' }) as HTMLInputElement;
      const seed = h('input', { class: 'input', id: 'ng-seed', type: 'text', inputmode: 'numeric', placeholder: 'Random', autocomplete: 'off', 'data-testid': 'ng-seed' }) as HTMLInputElement;
      const tut = h('input', { type: 'checkbox', id: 'ng-tut', checked: tutorialDefault, 'data-testid': 'ng-tut' }) as HTMLInputElement;
      const cards = diffs.map((d) => {
        const r = h('input', { type: 'radio', name: 'diff', value: d.id, id: `ng-${d.id}`, checked: d.id === diff }) as HTMLInputElement;
        r.addEventListener('change', () => { diff = d.id; });
        return h('label', { class: 'diff-card', for: `ng-${d.id}` }, r, h('span', { class: 'diff-body' }, h('strong', { text: d.label }), h('span', { text: d.text })));
      });
      const err = h('p', { class: 'form-error', role: 'alert' });
      const go = h('button', { class: 'btn primary', type: 'submit', 'data-testid': 'ng-start' }, icon('play'), h('span', { text: 'Break ground' }));
      const form = h('form', { class: 'ng-form', novalidate: true },
        field('Name your tower', name),
        h('fieldset', { class: 'diffs' }, h('legend', { text: 'Difficulty' }), ...cards),
        field('Seed (optional)', seed, 'The same seed and the same choices always build the same city. Leave empty for a random one.'),
        h('div', { class: 'field toggle' }, h('label', { class: 'switch', for: 'ng-tut' }, tut, h('span', { class: 'slider' }), h('strong', { text: 'Guided first tower' })), h('p', { class: 'hint', text: 'A short, skippable walk-through: lobby, lift, offices, café, the first morning rush, your first rent day.' })),
        err, h('div', { class: 'actions end' }, button('Cancel', close), go));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const s = seed.value.trim();
        // seeds are 32-bit: a bigger number would silently wrap round to a different city
        if (s && (!/^\d{1,10}$/.test(s) || Number(s) > MAX_SEED)) { setText(err, `The seed must be a whole number from 0 to ${MAX_SEED}.`); seed.focus(); return; }
        const n = name.value.trim() || 'Stackwell Tower';
        ctx.closeAllModals();
        app.newGame({ name: n, difficulty: diff, ...(s ? { seed: Number(s) } : {}) });
        if (tut.checked) startTutorial(ctx.sim());
        try { localStorage.setItem('stackwell.ui.tutorialSeen', '1'); } catch { /* optional */ }
      });
      return form;
    },
  });
}

// ── game over ──
export function showGameOver(ctx: UICtx): void {
  const s = ctx.sim().state;
  const sum = ctx.sim().query.summary();
  const led = s.ledger.lifetime;
  const income = Object.values(led).filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const spent = -Object.values(led).filter((v) => v < 0).reduce((a, b) => a + b, 0);
  ctx.modal({
    title: 'The tower is lost', cls: 'gameover', dismissable: true,
    body: (close) => {
      const stat = (k: string, v: string): HTMLElement => h('div', { class: 'recap-stat' }, h('span', { class: 'k', text: k }), h('span', { class: 'v num', text: v }));
      return h('div', {},
        h('p', { class: 'lead', text: s.gameOver?.reason ?? 'The tower has closed.' }),
        h('div', { class: 'recap' },
          stat('Tower', sum.name), stat('Survived until', sum.clock.label), stat('Highest charter', `${sum.charter}: ${sum.charterName}`),
          stat('People at the end', num(sum.population)), stat('Rooms standing', num(s.rooms.length)), stat('Lifts', num(s.shafts.length)),
          stat('Everything earned', money(income)), stat('Everything spent', money(spent)), stat('Average mood', `${Math.round(sum.avgMood)}`)),
        h('p', { class: 'note', text: 'Every tower teaches something. Lift waits above five minutes and a thin cash cushion were the usual culprits.' }),
        h('div', { class: 'actions end' },
          button('Look at the tower', close, { cls: 'ghost' }),
          button('Load a save', () => ctx.openSaves('load')),
          button('Back to title', () => { ctx.closeAllModals(); ctx.app.quitToTitle(); }),
          button('New tower', () => { ctx.closeAllModals(); ctx.openNewGame(); }, { primary: true })));
    },
  });
}

