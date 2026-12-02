// Tutorial coach: a compact card docked in the notice rail (collapsible to a one-line pill), element spotlights,
// and an on-canvas guide (view.guide) that outlines where to build. Logic lives in tutorialSteps.ts.
import { ROOM_DEFS } from '../sim';
import type { BuildableId } from '../sim';
import type { Panel, UICtx } from './ctx';
import { ticker } from './ctx';
import { h, setText, toggleClass } from './dom';
import { icon } from './icons';
import { advance, completeStep, CHAPTERS, laterFlag, lessonLocked, skipTutorial, startChapters, startTutorial, STEPS, tutorialStatus } from './tutorialSteps';
import type { TutorialStep } from './tutorialSteps';

export interface TutorialUI extends Panel { start(): void; active(): boolean }

const COLLAPSE_KEY = 'stackwell.ui.coachCollapsed';
const readCollapsed = (): boolean => { try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; } };
const writeCollapsed = (v: boolean): void => { try { localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0'); } catch { /* optional */ } };

export function createTutorial(ctx: UICtx): TutorialUI {
  const { app } = ctx;
  const eyebrow = h('p', { class: 'eyebrow' });
  const title = h('h3', { class: 'coach-title' });
  const body = h('p', { class: 'coach-text' });
  const dots = h('div', { class: 'coach-dots', 'aria-hidden': 'true' }, STEPS.map(() => h('span', { class: 'dot' })));
  const collapseBtn = h('button', { class: 'btn icon-btn sm coach-collapse', type: 'button', 'aria-label': 'Collapse the tutorial card', 'aria-expanded': 'true' }, icon('chevronD', 'icon sm'));
  const nextBtn = h('button', { class: 'btn primary sm', type: 'button', text: 'Finish tutorial', hidden: true });
  const moreBtn = h('button', { class: 'btn sm', type: 'button', text: 'Keep learning', hidden: true });
  const skipStep = h('button', { class: 'btn sm ghost', type: 'button', text: 'Skip this step' });
  const skipAll = h('button', { class: 'btn sm ghost', type: 'button', text: 'Skip the tutorial' });
  const card = h('div', { class: 'coach-card' },
    h('div', { class: 'coach-head' }, icon('charter'), eyebrow, dots, collapseBtn), title, body,
    h('div', { class: 'actions' }, nextBtn, moreBtn, skipStep, skipAll));
  // the pill the card shrinks to: step name only, one click to bring the card back
  const pillText = h('span', { class: 'coach-pill-text' });
  const pill = h('button', { class: 'coach-pill', type: 'button', 'aria-label': 'Show the tutorial card', hidden: true }, icon('charter', 'icon sm'), pillText, icon('chevronD', 'icon sm'));
  const el = h('section', { class: 'coach', role: 'region', 'aria-label': 'Guided tutorial', hidden: true }, card, pill);
  let step: TutorialStep | null = null;
  let spotted: HTMLElement[] = [];
  let collapsed = readCollapsed();
  let guideKey = '';
  /** the player put the step's tool down themselves (Esc, right-click, Inspect): do not keep pushing it back */
  let dropped = false;
  let prevTool = app.view.tool;
  const slow = ticker(400);

  function applyCollapsed(v: boolean): void {
    collapsed = v;
    card.hidden = v;
    pill.hidden = !v;
    el.classList.toggle('collapsed', v);
    collapseBtn.setAttribute('aria-expanded', String(!v));
  }
  function setCollapsed(v: boolean): void {
    writeCollapsed(v);
    applyCollapsed(v);
    // keyboard users keep their place: focus moves to whichever control replaced the one they used
    (v ? pill : collapseBtn).focus({ preventScroll: true });
  }
  collapseBtn.addEventListener('click', () => setCollapsed(true));
  pill.addEventListener('click', () => setCollapsed(false));

  nextBtn.addEventListener('click', () => { if (step) { completeStep(ctx.sim(), step.id); update(); } });
  moreBtn.addEventListener('click', () => { startChapters(ctx.sim()); update(); });
  skipStep.addEventListener('click', () => {
    if (!step) return;
    // a lesson whose rooms are still locked is only put aside: it comes back once they unlock
    if (lessonLocked(ctx.sim(), step)) ctx.sim().apply({ type: 'tutorialFlag', flag: laterFlag(step.id), value: true });
    else completeStep(ctx.sim(), step.id);
    update();
  });
  skipAll.addEventListener('click', async () => {
    const ok = await ctx.confirm({ title: 'Skip the tutorial?', body: 'You can start a new tower with the tutorial switched on any time from the title screen.', confirmLabel: 'Skip it' });
    if (ok) { skipTutorial(ctx.sim()); update(); }
  });


  function clearSpot(): void { for (const e of spotted) e.classList.remove('tut-spot', 'tut-point'); spotted = []; }

  /** The step's rooms the player can build right now (unlocked), in the step's order. */
  function stepBuilds(s: TutorialStep | null): BuildableId[] {
    if (!s?.build?.length) return [];
    const infos = ctx.sim().query.buildable();
    return s.build.filter((id) => { const i = infos.find((x) => x.id === id); return !!i && !i.locked; });
  }

  /** Holding one of the step's rooms already? */
  const holdsStepTool = (s: TutorialStep): boolean => { const t = app.view.tool; return t.kind === 'build' && (s.build ?? []).includes(t.id); };

  /**
   * Put the step's room in the player's hand, so the next press on the outline builds it.
   * `start`: the step just began (switches from any build tool or Inspect); otherwise only from an idle
   * Inspect (nothing selected) and only if the player has not put the tool down on purpose.
   */
  function arm(s: TutorialStep, start: boolean): void {
    const ids = stepBuilds(s);
    if (!ids.length || app.view.screen !== 'game' || holdsStepTool(s)) return;
    const t = app.view.tool;
    if (start) { if (t.kind !== 'inspect' && t.kind !== 'build') return; }
    else if (dropped || t.kind !== 'inspect' || app.view.selection) return;
    app.setView({ tool: { kind: 'build', id: ids[0]! }, ghost: null });
  }

  function spotlight(s: TutorialStep | null): void {
    clearSpot();
    if (!s) return;
    const add = (e: Element | null, cls = 'tut-spot'): void => { if (e instanceof HTMLElement) { e.classList.add(cls); spotted.push(e); } };
    // build cards: the armed card already shows as selected; otherwise a dashed "pick me" ring that cannot be
    // mistaken for the selected state (the old glow made the card look chosen while Inspect was still in hand)
    if (!holdsStepTool(s)) {
      // only rooms the player can build get the "pick me" ring: a ring on a locked card reads as "build this"
      for (const id of stepBuilds(s)) {
        const card_ = ctx.root.querySelector<HTMLElement>(`.card[data-build="${id}"]`);
        if (card_ && !card_.hidden) add(card_, 'tut-point');
        else add(ctx.root.querySelector(`[data-tut="cat-${ROOM_DEFS[id].family}"]`), 'tut-point');
      }
    }
    for (const sel of s.spot ?? []) {
      const e = ctx.root.querySelector<HTMLElement>(sel);
      if (e && foldedAway(e)) {
        // the HUD folded this button into its More menu: point at More, and at the entry inside it once it opens
        add(ctx.root.querySelector('.hud-more-btn'));
        if (e.dataset['tut']) add(ctx.root.querySelector(`.hud-more-menu [data-tut-for="${e.dataset['tut']}"]`));
      } else add(e);
    }
  }

  /** Is this HUD panel button folded into the More menu right now (narrow window or large interface)? */
  function foldedAway(e: HTMLElement): boolean {
    const tier = e.dataset['fold'];
    const hud = e.closest('.hud');
    if (!tier || !hud) return false;
    return hud.classList.contains(`fit-fold${tier}`) || (hud.classList.contains('fit-fold2') && !!e.closest('.hud-panels'));
  }

  /** Put the on-canvas outline where the step says to build (or clear it). setView ignores an unchanged guide. */
  function setGuide(s: TutorialStep | null): void {
    let g = null as ReturnType<NonNullable<TutorialStep['guide']>>;
    if (s?.guide && app.view.screen === 'game') {
      // the guide scans the sim; only redo it when the tower or the step changed
      const sim = ctx.sim();
      const key = `${s.id}|${sim.state.rooms.length}|${sim.state.shafts.length}|${sim.state.charter.level}`;
      if (key === guideKey && app.view.guide) return;
      guideKey = key;
      g = s.guide({ sim, view: app.view });
      // what a press inside the outline builds (the renderer arms it if another tool is in hand)
      // a step whose rooms are all still locked outlines nothing: a press there would have nothing to build
      const builds = stepBuilds(s);
      if (g && s.build?.length) g = builds.length ? { ...g, builds } : null;
    } else guideKey = '';
    app.setView({ guide: g });
  }

  /**
   * Point the camera at the step's work area. The coach card now lives in the right rail, so the target
   * only has to avoid the build palette on the left.
   */
  function frameCamera(s: TutorialStep): void {
    if (s.focusFloor === undefined || app.view.follow !== null) return;
    const rooms = ctx.sim().state.rooms.filter((r) => r.floor === 0 && r.kind === 'concourse');
    let x = 60;
    // aim at the outline when the step has one (so it is never half under the palette), else the lobby
    const g = app.view.guide;
    if (g) x = g.x + g.w / 2;
    else if (rooms.length) {
      const x0 = Math.min(...rooms.map((r) => r.x));
      const x1 = Math.max(...rooms.map((r) => r.x + r.w));
      x = (x0 + x1) / 2;
    }
    const vp = ctx.renderer.viewport();
    // centre the work in the part of the screen between the palette (left) and the rail (right)
    const pal = ctx.root.querySelector<HTMLElement>('.palette');
    const rail = ctx.root.querySelector<HTMLElement>('.rail');
    const left = pal && !pal.hidden ? pal.getBoundingClientRect().right : 0;
    const right = rail ? window.innerWidth - rail.getBoundingClientRect().left : 0;
    // zoom out a little if the whole outline (plus a margin) would not fit in that open part of the screen
    let zoom = 0.45;
    const free = window.innerWidth - left - right;
    if (g && free > 0 && vp.x1 > vp.x0 && window.innerWidth > 0) {
      const pxPerTileNow = window.innerWidth / (vp.x1 - vp.x0);
      zoom = Math.min(zoom, (free * vp.zoom) / ((g.w + 4) * pxPerTileNow));
    }
    const floorsVisible = (vp.floor1 - vp.floor0) * (vp.zoom / zoom);
    const tilesVisible = (vp.x1 - vp.x0) * (vp.zoom / zoom);
    const shift = window.innerWidth > 0 ? (((left - right) / 2) / window.innerWidth) * tilesVisible : 0;
    ctx.renderer.centerOn(s.focusFloor + floorsVisible * 0.05, x - shift, { zoom, instant: ctx.reduced() });
  }

  function update(): void {
    const st = tutorialStatus(ctx.sim());
    if (app.view.screen !== 'game' || st !== 'active') { el.hidden = true; step = null; clearSpot(); setGuide(null); return; }
    const c = { sim: ctx.sim(), view: app.view, sheet: ctx.currentSheet() };
    const a = advance(c);
    if (!a.step) { el.hidden = true; step = null; clearSpot(); setGuide(null); return; }
    el.hidden = false;
    const chapter = !!a.step.chapter;
    if (a.step !== step) {
      step = a.step;
      guideKey = '';
      dropped = false;
      setGuide(step);
      frameCamera(step);
      // a step that builds puts its room in hand; a step that does not (watch, click a person) puts the last one down
      if (step.build?.length) arm(step, true);
      else if (app.view.tool.kind === 'build') app.setView({ tool: { kind: 'inspect' }, ghost: null });
      // the closing card is not a lesson: n lessons, then "Course complete"
      const lessons = CHAPTERS.filter((c) => !c.manual).length;
      const chapterNo = chapter ? CHAPTERS.indexOf(step) + 1 : 0;
      setText(eyebrow, !chapter ? `Step ${a.index + 1} of ${STEPS.length}` : step.manual ? `Course complete · ${lessons} of ${lessons} lessons` : `Lesson ${chapterNo} of ${lessons}`);
      setText(title, step.title);
      setText(pillText, `${chapter ? 'Lesson' : 'Tutorial'}: ${step.title}`);
      dots.hidden = chapter;
      [...dots.children].forEach((d, i) => { d.classList.toggle('done', i < a.index); d.classList.toggle('now', i === a.index); });
      const finishStep = step.id === 'finish';
      nextBtn.hidden = !step.manual;
      setText(nextBtn, finishStep ? 'Finish tutorial' : 'Done');
      moreBtn.hidden = !finishStep;
      skipStep.hidden = !!step.manual;
      skipAll.hidden = false;
      el.dataset['step'] = step.id;
    }
    arm(step, false);
    // the label follows the charter: a locked lesson is put aside for now, an open one skipped for good
    setText(skipStep, chapter ? (lessonLocked(c.sim, step) ? 'Skip this lesson for now' : 'Skip this lesson') : 'Skip this step');
    setText(body, step.liveText ? step.liveText(c) : step.text);
    spotlight(step);
    setGuide(step);
    toggleClass(el, 'chapter', chapter);
  }

  app.on('viewChanged', (e) => {
    if (e.keys.includes('tool')) {
      // the player put the step's room down (Esc, right-click, the Inspect button, a hotkey): respect that
      const t = app.view.tool;
      if (step && prevTool.kind === 'build' && (step.build ?? []).includes(prevTool.id) && !(t.kind === 'build' && (step.build ?? []).includes(t.id))) dropped = true;
      prevTool = t;
    }
    if (e.keys.includes('selection') || e.keys.includes('tool') || e.keys.includes('overlay')) update();
  });
  app.on('command', () => update());
  applyCollapsed(collapsed);

  return {
    el,
    start() { startTutorial(ctx.sim()); update(); },
    active: () => !el.hidden,
    frame(dt) { if (slow(dt)) update(); },
    reset() { step = null; guideKey = ''; dropped = false; prevTool = app.view.tool; update(); },
  };
}
