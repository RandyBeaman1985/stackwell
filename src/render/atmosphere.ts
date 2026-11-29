// Weather you can see: rain streaks in two parallax layers over the whole screen, a cool grade, and splashes on the street.
import { Container, Sprite, Texture, TilingSprite } from 'pixi.js';
import { hash01 } from './geom';
import type { Rect, StreetGeom } from './geom';
import type { Textures } from './textures';
import type { WeatherState } from './weather';

const SPLASHES = 36;

interface Splash { s: Sprite; age: number; life: number; on: boolean }

export class AtmosphereView {
  /** screen-space: rain, grade */
  readonly screen = new Container();
  /** world-space: splashes on the pavement and road */
  readonly world = new Container();
  private far: TilingSprite;
  private near: TilingSprite;
  private grade: Sprite;
  private splashes: Splash[] = [];
  private acc = 0;
  /** rain sheets drawn this frame (tests) */
  streaks = 0;

  constructor(private tex: Textures) {
    this.far = new TilingSprite({ texture: tex.fx.rain, width: 10, height: 10 });
    this.near = new TilingSprite({ texture: tex.fx.rain, width: 10, height: 10 });
    this.far.tint = 0xcfd9ee;
    this.near.tint = 0xe6eeff;
    this.grade = new Sprite(Texture.WHITE);
    this.grade.tint = 0x0e1630;
    this.grade.alpha = 0;
    this.screen.addChild(this.grade, this.far, this.near);
    for (let i = 0; i < SPLASHES; i++) {
      const s = new Sprite(tex.fx.puff);
      s.anchor.set(0.5);
      s.visible = false;
      s.tint = 0xe8f0ff;
      this.world.addChild(s);
      this.splashes.push({ s, age: 0, life: 0.5, on: false });
    }
  }

  resize(w: number, h: number): void {
    this.far.width = this.near.width = w;
    this.far.height = this.near.height = h;
    this.grade.width = w;
    this.grade.height = h;
  }

  update(nowMs: number, dtMs: number, vis: Rect, zoom: number, wx: WeatherState, night: number, reduced: boolean, geom: StreetGeom): void {
    const r = wx.rain;
    const t = nowMs / 1000;
    const dt = Math.min(0.1, dtMs / 1000);
    this.grade.alpha = 0.12 * wx.cloud + 0.14 * r;
    const on = r > 0.04;
    this.far.visible = this.near.visible = on;
    this.streaks = on ? 2 : 0;
    if (on) {
      const lean = 1 + wx.storm * 0.6;
      this.far.tileScale.set(0.8 * lean, 0.8);
      this.near.tileScale.set(1.35 * lean, 1.35);
      this.far.alpha = Math.min(0.5, r * 0.4) * (1 - night * 0.25);
      this.near.alpha = Math.min(0.58, r * 0.46) * (1 - night * 0.2);
      if (!reduced) {
        this.far.tilePosition.set(-t * 160, t * 880);
        this.near.tilePosition.set(-t * 330 + 17, t * 1500);
      } else {
        this.far.alpha *= 0.5;
        this.near.alpha *= 0.5;
      }
    }
    // splashes where the rain lands on the street
    const live = this.splashes;
    for (const sp of live) {
      if (!sp.on) continue;
      sp.age += dt;
      if (sp.age >= sp.life) { sp.on = false; sp.s.visible = false; continue; }
      const u = sp.age / sp.life;
      sp.s.scale.set((0.18 + u * 0.5) * 1, (0.18 + u * 0.5) * 0.35);
      sp.s.alpha = 0.55 * (1 - u) * Math.min(1, r * 1.5);
    }
    if (on && !reduced && zoom > 0.12) {
      this.acc += dt * (50 + 70 * r);
      let guard = 0;
      while (this.acc >= 1 && guard++ < 6) {
        this.acc -= 1;
        const sp = live.find((q) => !q.on);
        if (!sp) break;
        sp.on = true;
        sp.age = 0;
        sp.life = 0.35 + Math.random() * 0.25;
        sp.s.visible = true;
        sp.s.x = vis.x0 + Math.random() * (vis.x1 - vis.x0);
        // pavement and road band
        sp.s.y = geom.roadTop + 20 + Math.random() * (-geom.roadTop - 20 - 4);
      }
    }
    void hash01;
  }

  destroy(): void {
    this.screen.destroy({ children: true });
    this.world.destroy({ children: true });
  }
}
