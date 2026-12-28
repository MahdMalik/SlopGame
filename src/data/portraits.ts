import type { Character } from './types.ts';

const MAX_SIDE = 256;

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("That file isn't an image this browser can open."));
    img.src = src;
  });
}

/** Shrinks an upload so 25 of them still save and load quickly. Keeps transparency. */
export async function importPortrait(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The uploaded picture, or a coloured stand-in with the character's initial. */
export function portraitOf(c: Character): string {
  if (c.image) return c.image;
  let hash = 7;
  for (const ch of c.id + c.name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d')!;
  g.fillStyle = `hsl(${hash % 360} 45% 42%)`;
  g.beginPath();
  g.arc(64, 64, 62, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#f4ead7';
  g.font = 'bold 68px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText((c.name.trim()[0] ?? '?').toUpperCase(), 64, 68);
  return canvas.toDataURL('image/png');
}

/** The sample cast's host: a log with a face and a bat. */
export function tungGodPortrait(): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!;
  g.lineCap = 'round';
  const line = (color: string, width: number, ...pts: number[]) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.stroke();
  };
  const oval = (color: string, x: number, y: number, rx: number, ry: number) => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  };
  line('#5f3b1e', 14, 100, 215, 100, 245);
  line('#5f3b1e', 14, 140, 215, 140, 245);
  g.fillStyle = '#7a4e2a';
  g.beginPath();
  g.roundRect(70, 22, 100, 200, 34);
  g.fill();
  oval('#a8713d', 120, 40, 46, 17);
  oval('#8a5a30', 120, 40, 26, 9);
  oval('#fff4d6', 98, 96, 17, 17);
  oval('#fff4d6', 142, 96, 17, 17);
  oval('#1a0f08', 101, 99, 7, 7);
  oval('#1a0f08', 139, 99, 7, 7);
  line('#3a2312', 6, 80, 72, 110, 82);
  line('#3a2312', 6, 160, 72, 130, 82);
  line('#3a2312', 5, 98, 140, 142, 140);
  line('#7a4e2a', 14, 72, 150, 40, 185);
  line('#c79a5b', 20, 206, 118, 232, 34);
  line('#7a4e2a', 14, 168, 150, 206, 122);
  return canvas.toDataURL('image/png');
}
