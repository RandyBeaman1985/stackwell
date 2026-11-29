// Tutorial guide region: a softly pulsing outlined tile rectangle with corner brackets and a label above it.
// Drawn above rooms and below the cursor ghost; readable over any background (dark halo under a bright stroke).
import { Container, Graphics, Text } from 'pixi.js';
import { guideLabelScale, guideRect } from './effects';
import type { GuideRegion } from './effects';

export class GuideView {
  readonly layer = new Container();
  private g = new Graphics();
  private label: Text;
  private labelBg = new Graphics();
  private lastLabel = '';
  private lastScale = 0;
  /** shown this frame (tests) */
  visible = false;

  constructor() {
    this.label = new Text({
      text: '',
      style: { fontFamily: 'system-ui, -apple-system, sans-serif', fontSize: 28, fontWeight: '800', fill: 0xffffff, stroke: { color: 0x1b1722, width: 6 } },
    });
    this.label.anchor.set(0.5, 1);
    this.layer.addChild(this.g, this.labelBg, this.label);
    this.layer.visible = false;
  }

  update(guide: GuideRegion | null, now: number, zoom: number, reduced: boolean): void {
    this.visible = !!guide;
    this.layer.visible = this.visible;
    const g = this.g;
    g.clear();
    if (!guide) { this.labelBg.clear(); return; }
    const r = guideRect(guide);
    const pulse = reduced ? 0.6 : 0.5 + 0.5 * Math.sin(now / 430);
    const lw = Math.max(3.5, 2.4 / zoom);
    const grow = reduced ? 0 : pulse * lw * 1.2;
    const x = r.x - grow, y = r.y - grow, w = r.w + grow * 2, h = r.h + grow * 2;
    g.rect(r.x, r.y, r.w, r.h).fill({ color: 0xffd45a, alpha: 0.1 + 0.1 * pulse });
    // dark halo, then bright double stroke
    g.rect(x, y, w, h).stroke({ width: lw * 2.8, color: 0x1b1722, alpha: 0.7 });
    g.rect(x, y, w, h).stroke({ width: lw * 1.5, color: 0xffd45a, alpha: 0.7 + 0.3 * pulse });
    g.rect(x + lw * 1.6, y + lw * 1.6, w - lw * 3.2, h - lw * 3.2).stroke({ width: lw * 0.7, color: 0xffffff, alpha: 0.35 + 0.35 * pulse });
    // corner brackets
    const c = Math.min(Math.max(28, 22 / zoom), w / 3, h / 3);
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]] as const) {
      g.moveTo(cx, cy + dy * c).lineTo(cx, cy).lineTo(cx + dx * c, cy).stroke({ width: lw * 4.4, color: 0x1b1722, alpha: 0.8 });
      g.moveTo(cx, cy + dy * c).lineTo(cx, cy).lineTo(cx + dx * c, cy).stroke({ width: lw * 2.6, color: 0xffffff, alpha: 1 });
    }
    // label above the region (below it when there is no room above the lot)
    const text = guide.label;
    this.label.visible = this.labelBg.visible = text.length > 0;
    if (text) {
      if (text !== this.lastLabel) { this.lastLabel = text; this.label.text = text; this.lastScale = 0; }
      const sc = guideLabelScale(zoom);
      this.label.scale.set(sc);
      this.label.position.set(r.x + r.w / 2, y - 10 * sc);
      if (sc !== this.lastScale) this.lastScale = sc;
      const tw = this.label.width + 22 * sc, th = this.label.height + 8 * sc;
      this.labelBg.clear();
      this.labelBg.roundRect(r.x + r.w / 2 - tw / 2, y - 10 * sc - th + 3 * sc, tw, th, th / 2).fill({ color: 0x1b1722, alpha: 0.82 }).stroke({ width: 2 * sc, color: 0xffd45a, alpha: 0.9 });
    }
  }

  destroy(): void {
    this.layer.destroy({ children: true });
  }
}
