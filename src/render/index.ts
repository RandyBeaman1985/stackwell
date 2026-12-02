// Stackwell renderer: PixiJS v8 view of sim state. Entry point: createRenderer(app, host).
import { Application, Container } from 'pixi.js';
import type { App, Renderer } from '../app/contract';
import type { SimEvent } from '../sim';
import { LOT_W, MAX_FLOOR, MIN_FLOOR } from '../sim';
import { Camera, safeFrame } from './camera';
import type { SafeArea } from './camera';
import { CursorView } from './cursor';
import { AtmosphereView } from './atmosphere';
import { CivicView } from './civic';
import { readGuide } from './effects';
import { Fx } from './fx';
import { GuideView } from './guide';
import { RoomLife } from './roomlife';
import { StreetView } from './street';
import { lightningAt, weatherInto } from './weather';
import type { Lightning, WeatherKind, WeatherState } from './weather';
import { FLOOR_PX, TILE_PX, cellBottom, cellTop, floorF, worldBounds } from './geom';
import { buildGround } from './ground';
import { InputController } from './input';
import { LiftsView } from './lifts';
import { hourOfDay, nightAmount, personLod } from './logic';
import { OverlayView } from './overlay';
import { FloorRuler } from './floors';
import { planAmount } from './legend';
import { PeopleView } from './people';
import { SkyView } from './sky';
import { loadTextures } from './textures';
import type { Textures } from './textures';
import { TowerView } from './tower';
import { coverCrop } from '../app/thumb';
import type { Texture } from 'pixi.js';

export interface RenderStats {
  frames: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
  people: { total: number; drawn: number; particles: number; lod: string };
  rooms: number;
  roomsVisible: number;
  shafts: number;
  fxParticles: number;
  /** overlay value labels drawn this frame */
  overlayLabels: number;
  /** lift queues currently showing a "×N" badge */
  queueBadges: number;
  zoom: number;
  missingArt: string[];
  /** street props / cars / walkers drawn, lamps and headlights lit */
  street: { drawn: number; lamps: number; headlights: number };
  weather: { kind: string; cloud: number; rain: number; storm: number };
  roomLife: number;
  civic: number;
  guide: boolean;
  skyDim: number;
  /** floor-number labels on screen */
  floorLabels: number;
  /** 0 = room art .. 1 = flat plan tiles (far zoom) */
  plan: number;
}

/** Extra hooks used by the dev harness and tests. */
export interface RendererDebug {
  stats(): RenderStats;
  resetStats(): void;
  /** override the time of day (hours 0..24) or null to follow the sim clock */
  setTimeOfDay(hour: number | null): void;
  /** client (CSS px, relative to the canvas) position of a tile/floor point */
  tileToScreen(floor: number, x: number): { x: number; y: number };
  camera(): { cx: number; cy: number; zoom: number; viewW: number; viewH: number };
  setZoom(z: number): void;
  inputMode(): string;
  canvas(): HTMLCanvasElement;
  badge(roomId: number): string | null;
  carPos(shaftId: number, carId: number): number | null;
  /** force a weather kind (null = from the sim tick and seed) */
  setWeather(kind: WeatherKind | null): void;
  /** trigger a lightning flash now */
  flash(): void;
  /** run the charter fireworks now */
  celebrate(): void;
  /** force Lantern Night lanterns on or off (null = from the sim) */
  setLantern(on: boolean | null): void;
  /** number of effect particles by kind of check */
  weatherNow(): WeatherState;
  /** CPU time per renderer phase since the last call (sum and worst frame, ms), then reset. For tests/perf. */
  phases(): { frames: number; sum: Record<string, number>; max: Record<string, number> };
  /** sim time (ticks, fractional) moving things were drawn at in the last frame */
  motionTick(): number;
}

/** Renderer phases timed every frame (a dozen performance.now calls: negligible) for the perf harness. */
const PHASES = ['setup', 'tower', 'street', 'atmos', 'lifts', 'roomLife', 'civic', 'people', 'fx', 'overlay', 'cursor', 'draw'] as const;

export type StackwellRenderer = Renderer & { debug: RendererDebug };

export async function createRenderer(app: App, host: HTMLElement): Promise<Renderer> {
  const w0 = Math.max(2, host.clientWidth || 800);
  const h0 = Math.max(2, host.clientHeight || 600);
  const pixi = new Application();
  await pixi.init({
    width: w0,
    height: h0,
    antialias: true,
    autoDensity: true,
    resolution: Math.min(3, window.devicePixelRatio || 1),
    backgroundAlpha: 0,
    autoStart: false,
    sharedTicker: false,
    preference: 'webgl',
    powerPreference: 'high-performance',
  });
  pixi.ticker.stop();
  const canvas = pixi.canvas;
  canvas.style.display = 'block';
  canvas.style.outline = 'none';
  host.appendChild(canvas);

  const tex: Textures = await loadTextures();
  // GPU upload queue: textures not yet on the GPU, uploaded a few per frame (see warmTextures)
  const warmQueue: Texture[] = tex.all();
  let thumbCanvas: HTMLCanvasElement | null = null;

  // ───── scene ─────
  const sky = new SkyView();
  const world = new Container();
  const groundBuild = buildGround(tex);
  const ground = groundBuild.root;
  const street = new StreetView(tex, groundBuild.geom);
  const atmos = new AtmosphereView(tex);
  const fx = new Fx(tex);
  const tower = new TowerView(tex, fx);
  const roomLife = new RoomLife(tex, fx);
  const civic = new CivicView(tex, groundBuild.geom);
  const guide = new GuideView();
  const lifts = new LiftsView(tex, fx);
  const people = new PeopleView(tex);
  const overlay = new OverlayView();
  const floors = new FloorRuler();
  const cursor = new CursorView(tex);
  world.addChild(
    ground, street.layer, street.lights, atmos.world, tower.glowLayer, tower.slabLayer, tower.roomLayer, tower.bloomLayer, roomLife.layer,
    tower.planLayer, lifts.layer, lifts.carLayer, civic.layer, tower.darkLayer, tower.markLayer,
    overlay.layer, people.layer, lifts.badgeLayer, fx.layer, tower.badgeLayer, floors.layer, guide.layer, cursor.layer, fx.top, tower.interiorMask,
  );
  pixi.stage.addChild(sky.root, world, atmos.screen);
  // rain and the overcast grade fall outside the building: the cut-away interiors stay clear in any weather
  atmos.screen.setMask({ mask: tower.interiorMask, inverse: true });

  const maxZoomFor = (d: number): number => Math.min(2, Math.max(1, d));
  const camera = new Camera({ bounds: worldBounds(), viewW: w0, viewH: h0, maxZoom: maxZoomFor(Math.min(3, window.devicePixelRatio || 1)) });
  const input = new InputController({ app, canvas, camera, people, cursor, fitTower: (instant) => fitToTower(instant, true) });

  let simRef = app.sim;
  let timeOverride: number | null = null;
  let pendingEvents: SimEvent[] = [];
  let lastNow = performance.now();
  const frameTimes: number[] = [];
  let frameCount = 0;
  let destroyed = false;
  let lastSelKey = '';
  let renderedThisTask = false;
  const wxState: WeatherState = { kind: 'clear', cloud: 0, rain: 0, storm: 0, wet: 0 };
  const lightning: Lightning = { flash: 0, x: 0.5, id: 0 };
  let weatherForce: WeatherKind | null = null;
  let flashUntil = 0;
  let lanternForce: boolean | null = null;
  let boxSig = NaN;
  const phaseSum = new Float64Array(PHASES.length);
  const phaseMax = new Float64Array(PHASES.length);
  let phaseFrames = 0;
  let phaseT = 0;
  const mark = (i: number): void => {
    const t = performance.now();
    const d = t - phaseT;
    phaseT = t;
    phaseSum[i] = phaseSum[i]! + d;
    if (d > phaseMax[i]!) phaseMax[i] = d;
  };

  // the part of the canvas the game's chrome (HUD, build palette, status bar) leaves open, re-measured at most
  // twice a second (layout reads are not free) and whenever a framing needs it
  const safe: SafeArea = { l: 0, t: 0, r: 0, b: 0 };
  let safeAt = -1e9;
  const measureSafe = (now: number, force = false): SafeArea => {
    if (!force && now - safeAt < 500) return safe;
    safeAt = now;
    safe.l = safe.t = safe.r = safe.b = 0;
    if (app.view.screen !== 'game') return safe;
    const cr = canvas.getBoundingClientRect();
    const box = (sel: string): DOMRect | null => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };
    const hud = box('.hud');
    const pal = box('.palette');
    const bar = box('.statusbar');
    if (hud) safe.t = Math.max(0, hud.bottom - cr.top + 6);
    if (pal && pal.left - cr.left < cr.width * 0.4) safe.l = Math.max(0, pal.right - cr.left + 6);
    if (bar) safe.b = Math.max(0, cr.bottom - bar.top + 6);
    return safe;
  };

  /** Frame the tower in the open part of the screen (whole: everything, else at a readable zoom; see safeFrame). */
  const fitToTower = (instant: boolean, whole = false): void => {
    const s = app.sim.state;
    measureSafe(performance.now(), true);
    if (!s.rooms.length && !s.shafts.length) {
      const sx = safe.l + (camera.viewW - safe.l - safe.r) / 2;
      camera.centerOn((LOT_W / 2) * TILE_PX - (sx - camera.viewW / 2) / 0.3, -2.5 * FLOOR_PX, 0.3, instant);
      return;
    }
    const f = safeFrame(s.rooms, s.shafts, camera.viewW, camera.viewH, safe, TILE_PX, FLOOR_PX, LOT_W, 0.5, whole);
    camera.centerOn(f.cx, f.cy, f.zoom, instant);
  };
  fitToTower(true);
  /**
   * The first framing of a new or loaded game can run before the HUD and palette are laid out: frame once more as
   * soon as they are, but only if nobody has touched the camera since (the tutorial, a jump, a test or the player
   * may already have), and give up after a second.
   */
  let refit: { n: number; cmds: number } | null = null;
  const armRefit = (): void => { refit = { n: 60, cmds: camera.commands }; };
  armRefit();

  const rebuild = (): void => {
    simRef = app.sim;
    tower.reset();
    lifts.reset();
    people.reset();
    fx.clear();
    roomLife.reset();
    civic.reset();
    overlay.reset();
    cursor.clear();
    pendingEvents = [];
    lastSelKey = '';
    camera.follow(null);
    floors.reset();
    fitToTower(true);
    armRefit();
  };

  const offs: (() => void)[] = [];
  offs.push(app.on('simReplaced', rebuild));
  offs.push(app.on('jumpTo', (e) => {
    camera.centerOn(e.x * TILE_PX, -(e.floor + 0.5) * FLOOR_PX, undefined, false);
    app.setView({ follow: null });
  }));
  offs.push(app.on('simEvents', (e) => { pendingEvents.push(...e.events); if (pendingEvents.length > 2000) pendingEvents.splice(0, pendingEvents.length - 2000); }));

  // size handling
  const resize = (): void => {
    const w = Math.max(2, host.clientWidth);
    const h = Math.max(2, host.clientHeight);
    if (w === camera.viewW && h === camera.viewH) return;
    pixi.renderer.resize(w, h);
    camera.resize(w, h);
    sky.resize(w, h);
    atmos.resize(w, h);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  sky.resize(w0, h0);
  atmos.resize(w0, h0);

  /** tile span and roof height (world y) of everything built */
  const towerBox = (): { x0: number; x1: number; roofY: number } => {
    const rooms = simRef.state.rooms;
    if (!rooms.length) return { x0: (LOT_W / 2 - 4) * TILE_PX, x1: (LOT_W / 2 + 4) * TILE_PX, roofY: -FLOOR_PX };
    let x0 = LOT_W, x1 = 0, top = 0;
    for (const r of rooms) { x0 = Math.min(x0, r.x); x1 = Math.max(x1, r.x + r.w); top = Math.max(top, r.floor + r.h); }
    return { x0: x0 * TILE_PX, x1: x1 * TILE_PX, roofY: cellBottom(top) };
  };

  const frame = (dtMs: number, alpha: number): void => {
    if (destroyed) return;
    const t0 = performance.now();
    phaseT = t0;
    phaseFrames++;
    if (app.sim !== simRef) rebuild();
    const sim = app.sim;
    const view = app.view;
    const now = t0;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (pixi.renderer.resolution !== dpr) {
      pixi.renderer.resolution = dpr;
      pixi.renderer.resize(camera.viewW, camera.viewH);
      camera.maxZoom = maxZoomFor(dpr);
      camera.setZoom(camera.zoom);
    }
    const reduced = view.settings.reducedMotion;
    fx.reducedMotion = reduced;

    // follow target
    if (view.follow !== null) {
      const pos = people.positionOf(view.follow);
      if (pos) camera.follow({ x: pos.x, y: pos.y - pos.height / 2 });
      else if (!sim.query.person(view.follow) || sim.query.person(view.follow)?.loc === 'offsite') { camera.follow(null); app.setView({ follow: null }); }
    } else camera.follow(null);
    if (refit) {
      if (camera.commands !== refit.cmds || camera.busy || view.follow !== null || --refit.n <= 0) refit = null;
      else if (view.screen === 'game' && measureSafe(now, true).t > 0) {
        fitToTower(true);
        refit = null;
      }
    }
    input.frame(dtMs);
    camera.update(reduced ? Math.min(dtMs, 16) : dtMs);

    world.scale.set(camera.zoom);
    // snap the world to whole device pixels so sprites stay crisp (at max zoom a texel is exactly a device pixel)
    world.position.set(Math.round((camera.viewW / 2 - camera.cx * camera.zoom) * dpr) / dpr, Math.round((camera.viewH / 2 - camera.cy * camera.zoom) * dpr) / dpr);
    const vis = camera.visible();

    const hour = timeOverride ?? hourOfDay(sim.state.tick, alpha);
    const night = nightAmount(hour);
    // cosmetic weather: a pure function of the sim tick and the tower seed
    const tickF = sim.state.tick + alpha;
    weatherInto(wxState, tickF, sim.state.seed);
    if (weatherForce) {
      const f = { clear: [0, 0, 0], cloudy: [0.8, 0, 0], rain: [1, 0.85, 0], storm: [1, 1, 1] }[weatherForce];
      wxState.cloud = f[0]!; wxState.rain = f[1]!; wxState.storm = f[2]!; wxState.kind = weatherForce;
    }
    lightningAt(tickF, sim.state.seed, wxState, night, lightning);
    if (flashUntil > now) { lightning.flash = Math.max(lightning.flash, Math.min(1, (flashUntil - now) / 160)); lightning.id = 7777; lightning.x = 0.62; }
    fx.zoom = camera.zoom;
    sky.update(hour, now, { cx: camera.cx, cy: camera.cy, zoom: camera.zoom }, reduced, dtMs, wxState, lightning, fx.skyDim);
    ground.tint = sky.ambientTint;
    tower.slabLayer.tint = sky.ambientTint;

    mark(0);
    tower.sync(sim, now, vis, night, reduced, camera.zoom);
    tower.updateRoof(now, vis, reduced);
    mark(1);
    street.setCover(tower.cover0, tower.coverVersion);
    street.update(now, vis, hour, night, wxState, reduced, sky.ambientTint, camera.zoom);
    mark(2);
    atmos.update(now, dtMs, vis, camera.zoom, wxState, night, reduced, groundBuild.geom);
    mark(3);
    lifts.update(sim, alpha, now, vis, reduced, camera.zoom, night);
    mark(4);
    roomLife.update(sim, vis, now, hour, night, camera.zoom, reduced, dtMs);
    mark(5);
    civic.update(sim, vis, now, night, camera.zoom, reduced, tower.roofTop ? { x0: tower.roofTop.x0, x1: tower.roofTop.x1, y: tower.roofTop.y } : null);
    guide.update(readGuide(view), now, camera.zoom, reduced);
    mark(6);
    const lod = personLod(camera.zoom);
    people.update(sim, alpha, now, vis, camera.zoom, lod, { show: view.settings.showPeople, colorBlind: view.settings.colorBlindMood, reduced, moodOverlay: view.overlay === 'mood' });
    mark(7);
    // lantern night: the festival incident drives the floating lanterns around the tower
    {
      let live = false;
      for (const inc of sim.state.incidents) if (inc.kind === 'lantern') { live = true; break; }
      fx.setLanternNight(lanternForce ?? live);
      // tower span for the lanterns, only when it changed (no per-frame allocation)
      const rooms = simRef.state.rooms;
      let bx0 = LOT_W, bx1 = 0, top = 0;
      for (let i = 0; i < rooms.length; i++) { const r = rooms[i]!; if (r.x < bx0) bx0 = r.x; if (r.x + r.w > bx1) bx1 = r.x + r.w; if (r.floor + r.h > top) top = r.floor + r.h; }
      const sg = rooms.length ? (bx0 * 256 + bx1) * 1024 + top : -1;
      if (sg !== boxSig) { boxSig = sg; const tb = towerBox(); fx.setTowerBox(tb.x0, tb.x1, tb.roofY); }
    }

    // events -> effects
    if (pendingEvents.length) {
      const evs = pendingEvents;
      pendingEvents = [];
      fx.handleEvents(evs, { lobbyX: (vis.x0 + vis.x1) / 2, lobbyY: vis.y1 - 160 / camera.zoom }, {
        room: (id) => sim.query.room(id),
        shaft: (id) => sim.query.shaft(id),
        commission: (id) => civic.locate(id),
      });
      for (const e of evs) {
        if (e.type === 'charter') {
          // the ceremony moment: frame the whole tower so the fireworks over its roof are on screen
          if (app.view.follow === null) fitToTower(reduced, true);
          const c = towerBox();
          fx.zoom = camera.zoom;
          fx.startCelebration((c.x0 + c.x1) / 2, c.roofY, c.x1 - c.x0);
        }
      }
    }
    fx.syncIncidents(sim, now, dtMs, vis);
    fx.update(dtMs);
    mark(8);
    overlay.update(sim, view.overlay, now, view.settings.colorBlindMood, camera.zoom);
    overlay.layoutLabels(vis, camera.zoom, view.overlay !== null);
    floors.update(sim, vis, camera.zoom, measureSafe(now).l, view.screen === 'game', view.overlay !== null);
    mark(9);

    // selection / follow marker
    const sel = view.selection;
    const selKey = sel ? `${sel.kind}:${sel.id}` : '';
    if (sel) {
      if (sel.kind === 'room') {
        const r = sim.query.room(sel.id);
        cursor.selection = r ? { kind: 'room', box: { x: r.x * TILE_PX, y: cellTop(r.floor + r.h - 1), w: r.w * TILE_PX, h: r.h * FLOOR_PX } } : null;
      } else if (sel.kind === 'shaft') {
        const s = sim.query.shaft(sel.id);
        cursor.selection = s ? { kind: 'shaft', box: { x: s.x * TILE_PX, y: cellTop(s.top), w: s.w * TILE_PX, h: (s.top - s.bottom + 1) * FLOOR_PX } } : null;
      } else {
        const pos = people.positionOf(sel.id);
        cursor.selection = pos ? { kind: 'person', box: { x: pos.x - 10, y: pos.y - pos.height, w: 20, h: pos.height } } : null;
      }
    } else cursor.selection = null;
    void lastSelKey;
    lastSelKey = selKey;
    if (view.follow !== null) {
      const pos = people.positionOf(view.follow);
      cursor.followMarker = pos ? { x: pos.x, y: pos.y, h: pos.height } : null;
    } else cursor.followMarker = null;
    cursor.update(now, camera.zoom, reduced);
    mark(10);

    // Draw at most once per task. A caller that runs many frames back to back (catching up, or a test
    // fast-forwarding through app.frame) would otherwise queue hundreds of GPU frames in one go, and the
    // browser then starves requestAnimationFrame for seconds while the GPU drains: the whole game,
    // HUD included, appears frozen. The scene state above is still updated every call.
    if (!renderedThisTask) {
      renderedThisTask = true;
      queueMicrotask(() => { renderedThisTask = false; });
      pixi.render();
    }
    mark(11);
    warmTextures(t0);
    lastNow = now;
    frameCount++;
    frameTimes.push(performance.now() - t0);
    if (frameTimes.length > 600) frameTimes.shift();
  };

  /**
   * Upload queued textures while the frame has time left (about 4 ms of a 16.7 ms frame, counting the frame so
   * far), so a texture's first use never pays for its upload and mipmaps inside a frame. One per frame minimum
   * while the queue lasts; the whole art set is on the GPU within a second or two of boot (the title screen).
   */
  const WARM_BUDGET_MS = 6;
  function warmTextures(frameStart: number): void {
    let n = 0;
    while (warmQueue.length && (n === 0 || performance.now() - frameStart < WARM_BUDGET_MS)) {
      const t = warmQueue.pop()!;
      n++;
      if (t.destroyed || !t.source) continue;
      try { pixi.renderer.texture.initSource(t.source); } catch { /* it uploads on first use instead */ }
    }
  }

  const debug: RendererDebug = {
    stats() {
      const a = [...frameTimes].sort((x, y) => x - y);
      const avg = a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
      return {
        frames: frameCount,
        avgMs: avg,
        p95Ms: a.length ? a[Math.floor(a.length * 0.95)]! : 0,
        maxMs: a.length ? a[a.length - 1]! : 0,
        people: { ...people.stats },
        rooms: tower.roomCount,
        roomsVisible: tower.visibleCount,
        shafts: lifts.shaftCount,
        fxParticles: fx.count,
        overlayLabels: overlay.labelsShown,
        queueBadges: lifts.queueBadges,
        zoom: camera.zoom,
        missingArt: [...tex.missing],
        street: { drawn: street.drawn, lamps: street.lampsLit, headlights: street.headlights },
        weather: { kind: wxState.kind, cloud: wxState.cloud, rain: wxState.rain, storm: wxState.storm },
        roomLife: roomLife.shown,
        civic: civic.count,
        guide: guide.visible,
        skyDim: fx.skyDim,
        floorLabels: floors.shown,
        plan: planAmount(camera.zoom),
      };
    },
    resetStats() { frameTimes.length = 0; },
    setTimeOfDay(h) { timeOverride = h; },
    tileToScreen(floor, x) { return camera.toScreen(x * TILE_PX, -floor * FLOOR_PX - FLOOR_PX / 2); },
    camera() { return { cx: camera.cx, cy: camera.cy, zoom: camera.zoom, viewW: camera.viewW, viewH: camera.viewH }; },
    setZoom(z) { camera.setZoom(z); },
    inputMode() { return input.modeName; },
    canvas() { return canvas; },
    badge(id) { return tower.problem(id); },
    carPos(s, c) { return lifts.carPos(s, c, 0); },
    setWeather(k) { weatherForce = k; },
    flash() { flashUntil = performance.now() + 420; },
    celebrate() {
      const c = towerBox();
      fx.zoom = camera.zoom;
      fx.startCelebration((c.x0 + c.x1) / 2, c.roofY, c.x1 - c.x0);
    },
    setLantern(on) { lanternForce = on; },
    weatherNow() { return wxState; },
    motionTick() { return people.motionTick; },
    phases() {
      const sum: Record<string, number> = {};
      const max: Record<string, number> = {};
      PHASES.forEach((n, i) => { sum[n] = phaseSum[i]!; max[n] = phaseMax[i]!; });
      const out = { frames: phaseFrames, sum, max };
      phaseSum.fill(0); phaseMax.fill(0); phaseFrames = 0;
      return out;
    },
  };

  const renderer: StackwellRenderer = {
    viewport() {
      const v = camera.visible();
      return { x0: v.x0 / TILE_PX, x1: v.x1 / TILE_PX, floor0: floorF(v.y1), floor1: floorF(v.y0), zoom: camera.zoom };
    },
    centerOn(floor, x, opts) {
      camera.centerOn(x * TILE_PX, -(floor + 0.5) * FLOOR_PX, opts?.zoom, opts?.instant ?? false);
    },
    frame,
    screenshot() {
      pixi.render();
      return canvas.toDataURL('image/png');
    },
    thumbnail(w, h) {
      // draw the frame straight into a small canvas and encode that: a few ms, against 20 to 100+ ms for a
      // full-size PNG. The drawing buffer is only intact in the task that rendered it: reuse this task's frame when
      // there is one (the app autosaves right after renderer.frame), else draw one now.
      if (!renderedThisTask) pixi.render();
      const c = (thumbCanvas ??= document.createElement('canvas'));
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      const g = c.getContext('2d');
      if (!g || !canvas.width || !canvas.height) return '';
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      const { sx, sy, sw, sh } = coverCrop(canvas.width, canvas.height, w, h);
      g.drawImage(canvas, sx, sy, sw, sh, 0, 0, w, h);
      return c.toDataURL('image/jpeg', 0.6);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (import.meta.env.DEV) delete (window as unknown as { __stackwellRender?: StackwellRenderer }).__stackwellRender;
      for (const o of offs) o();
      ro.disconnect();
      input.destroy();
      overlay.destroy();
      floors.destroy();
      cursor.destroy();
      people.destroy();
      lifts.destroy();
      street.destroy();
      atmos.destroy();
      roomLife.destroy();
      civic.destroy();
      guide.destroy();
      tower.destroy();
      fx.destroy();
      sky.destroy();
      ground.destroy({ children: true });
      world.destroy();
      pixi.destroy({ removeView: true }, { children: true });
      tex.destroy();
    },
    debug,
  };
  void lastNow;
  void cellTop;
  if (import.meta.env.DEV) (window as unknown as { __stackwellRender?: StackwellRenderer }).__stackwellRender = renderer;
  return renderer;
}
