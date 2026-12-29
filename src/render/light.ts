import * as Phaser from 'phaser';
import { clamp } from '../sim/geometry.ts';
import type { Box } from '../world/grid.ts';

const W = 72;
const H = 42;
export interface Shade { r: number; g: number; b: number; a: number }

/**
 * One small picture stretched over the whole view. Night, fog, dim rooms and the void are all just
 * a colour and an opacity at each point, so one layer handles them together.
 */
export class Light {
  private tex: Phaser.Textures.CanvasTexture;
  private img: Phaser.GameObjects.Image;
  private data: ImageData;

  constructor(scene: Phaser.Scene, key = 'light', depth = 30) {
    if (scene.textures.exists(key)) scene.textures.remove(key);
    this.tex = scene.textures.createCanvas(key, W, H)!;
    this.data = this.tex.context.createImageData(W, H);
    this.img = scene.add.image(0, 0, key).setOrigin(0).setDepth(depth);
  }

  /** Each layer covers the ones before it. */
  update(view: Box, layers: ((x: number, y: number) => Shade)[]) {
    this.img.setVisible(layers.length > 0);
    if (!layers.length) return;
    const pad = 40; // hides the edge while the camera shakes
    const x0 = view.x0 - pad;
    const y0 = view.y0 - pad;
    const w = view.x1 - view.x0 + pad * 2;
    const h = view.y1 - view.y0 + pad * 2;
    const d = this.data.data;
    for (let j = 0, i = 0; j < H; j++) {
      for (let k = 0; k < W; k++, i += 4) {
        const x = x0 + (w * (k + 0.5)) / W;
        const y = y0 + (h * (j + 0.5)) / H;
        let [r, g, b, a] = [0, 0, 0, 0];
        for (const layer of layers) {
          const s = layer(x, y);
          const sa = clamp(s.a, 0, 1);
          if (sa <= 0) continue;
          const na = sa + a * (1 - sa);
          r = (s.r * sa + r * a * (1 - sa)) / na;
          g = (s.g * sa + g * a * (1 - sa)) / na;
          b = (s.b * sa + b * a * (1 - sa)) / na;
          a = na;
        }
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = a * 255;
      }
    }
    this.tex.context.putImageData(this.data, 0, 0);
    this.tex.refresh();
    this.img.setPosition(x0, y0).setDisplaySize(w, h);
  }
}
