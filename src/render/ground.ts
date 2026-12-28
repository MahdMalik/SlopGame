import * as Phaser from 'phaser';
import { overlaps } from '../world/grid.ts';
import type { Box } from '../world/grid.ts';
import type { Overworld } from '../world/overworld.ts';
import type { Zone } from '../world/zone.ts';
import { paintCanopy, paintPatch } from './paint.ts';

const SIZE = 384; // world pixels per patch; small, so painting one fits inside a frame
const AHEAD = 460; // how far off screen patches are painted
const KEEP = 920; // and how far off screen they are dropped
const SHARP = 1.5; // texture pixels per world pixel
const LOOKS = 6;
let serial = 0;

/** Shows only the ground around the camera. Patches are painted when they come near and dropped when they are far. */
export class Ground {
  private patches = new Map<string, { img: Phaser.GameObjects.Image; key: string; box: Box }>();
  private trees: Phaser.GameObjects.Image[] = [];
  private scene: Phaser.Scene;
  private zone: Zone;
  private over: Overworld;

  constructor(scene: Phaser.Scene, zone: Zone, over: Overworld) {
    this.scene = scene;
    this.zone = zone;
    this.over = over;
    for (let i = 0; i < LOOKS; i++) {
      if (scene.textures.exists(`tree${i}`)) continue;
      const t = scene.textures.createCanvas(`tree${i}`, 256, 256)!;
      paintCanopy(t.context, 256, (i + 0.5) / LOOKS);
      t.refresh();
    }
  }

  update(view: Box, player: { x: number; y: number }, holes: { x: number; y: number; r: number }[]) {
    const want = (b: Box, margin: number) => overlaps(b, { x0: view.x0 - margin, y0: view.y0 - margin, x1: view.x1 + margin, y1: view.y1 + margin });
    let spare = 1; // patches just off screen are painted one per frame, so moving never stutters
    for (let i = Math.floor((view.x0 - AHEAD) / SIZE); i <= Math.floor((view.x1 + AHEAD) / SIZE); i++) {
      for (let j = Math.floor((view.y0 - AHEAD) / SIZE); j <= Math.floor((view.y1 + AHEAD) / SIZE); j++) {
        const id = `${i},${j}`;
        if (this.patches.has(id)) continue;
        const box = { x0: i * SIZE, y0: j * SIZE, x1: (i + 1) * SIZE, y1: (j + 1) * SIZE };
        if (want(box, 0)) this.paint(id, box);
        else if (spare > 0 && want(box, AHEAD)) {
          spare--;
          this.paint(id, box);
        }
      }
    }
    for (const [id, p] of this.patches) {
      if (want(p.box, KEEP)) continue;
      this.drop(p);
      this.patches.delete(id);
    }
    this.placeTrees(view, player, holes);
  }

  private paint(id: string, box: Box) {
    const key = `ground${serial++}`;
    const t = this.scene.textures.createCanvas(key, SIZE * SHARP, SIZE * SHARP)!;
    t.context.setTransform(SHARP, 0, 0, SHARP, -box.x0 * SHARP, -box.y0 * SHARP);
    paintPatch(t.context, this.zone, this.over, box);
    t.refresh();
    const img = this.scene.add.image(box.x0, box.y0, key).setOrigin(0).setDisplaySize(SIZE + 0.6, SIZE + 0.6).setDepth(0);
    this.patches.set(id, { img, key, box });
  }

  private placeTrees(view: Box, player: { x: number; y: number }, holes: { x: number; y: number; r: number }[]) {
    let n = 0;
    for (const t of this.zone.trees.query(view)) {
      if (holes.some((h) => Math.hypot(h.x - t.x, h.y - t.y) < h.r)) continue;
      const img = this.trees[n] ??= this.scene.add.image(0, 0, 'tree0').setDepth(22);
      n++;
      // Treetops hide what is under them, but fade when you are the one underneath.
      const near = Math.hypot(t.x - player.x, t.y - player.y) < t.r + 10;
      img.setVisible(true).setTexture(`tree${Math.floor(t.v * LOOKS)}`).setPosition(t.x, t.y - 10).setDisplaySize(t.r * 2.3, t.r * 2.3)
        .setRotation(t.v * 40).setAlpha(near ? 0.45 : 0.97);
    }
    for (; n < this.trees.length; n++) this.trees[n].setVisible(false);
  }

  private drop(p: { img: Phaser.GameObjects.Image; key: string }) {
    p.img.destroy();
    this.scene.textures.remove(p.key);
  }

  destroy() {
    this.patches.forEach((p) => this.drop(p));
    this.patches.clear();
    this.trees.forEach((t) => t.destroy());
    this.trees = [];
  }
}
