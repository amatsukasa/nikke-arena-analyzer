import type { PowerReading } from "./bulkMatchTypes";

const GLYPH_WIDTH = 16, GLYPH_HEIGHT = 32, DIGIT_COUNT = 7;
const WIDTH = 222, HEIGHT = 54, MIN_SCORE = .94, MIN_MARGIN = .025;
type Box = { x: number; y: number; w: number; h: number; area: number };
export type PowerGlyph = { pixels: Float32Array; aspect: number };
export type DigitTemplate = { digit: string; glyph: PowerGlyph };

function components(pixels: Uint8ClampedArray) {
  const mask = Uint8Array.from(pixels, value => Number(value <= 165));
  const queue = new Int32Array(mask.length);
  const boxes: Box[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let size = 1, minX = WIDTH, minY = HEIGHT, maxX = 0, maxY = 0;
    queue[0] = i;
    mask[i] = 0;
    for (let cursor = 0; cursor < size; cursor++) {
      const p = queue[cursor], x = p % WIDTH, y = Math.floor(p / WIDTH);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) {
        if (y + dy < 0 || y + dy >= HEIGHT) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= WIDTH) continue;
          const next = p + dy * WIDTH + dx;
          if (mask[next]) { mask[next] = 0; queue[size++] = next; }
        }
      }
    }
    boxes.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, area: size });
  }
  return boxes;
}

function normalizeGlyph(pixels: Uint8ClampedArray, { x, y, w, h }: Box): PowerGlyph {
  const values = new Float32Array(GLYPH_WIDTH * GLYPH_HEIGHT);
  let square = 0;
  for (let row = 0; row < GLYPH_HEIGHT; row++) for (let column = 0; column < GLYPH_WIDTH; column++) {
    const sx = Math.max(0, Math.min(w - 1, (column + .5) * w / GLYPH_WIDTH - .5));
    const sy = Math.max(0, Math.min(h - 1, (row + .5) * h / GLYPH_HEIGHT - .5));
    const a = Math.floor(sx), b = Math.floor(sy), fx = sx - a, fy = sy - b;
    const top = (y + b) * WIDTH + x + a;
    const bottom = (y + Math.min(h - 1, b + 1)) * WIDTH + x + a;
    const step = a + 1 < w ? 1 : 0;
    const luminance = (1 - fy) * ((1 - fx) * pixels[top] + fx * pixels[top + step])
      + fy * ((1 - fx) * pixels[bottom] + fx * pixels[bottom + step]);
    const ink = 1 - luminance / 255;
    values[row * GLYPH_WIDTH + column] = ink;
    square += ink * ink;
  }
  const norm = Math.sqrt(square) || 1;
  for (let i = 0; i < values.length; i++) values[i] /= norm;
  return { pixels: values, aspect: w / h };
}

/** The input is a grayscale 222×54 region relative to the white card. */
export function powerGlyphs(pixels: Uint8ClampedArray) {
  if (pixels.length !== WIDTH * HEIGHT) return { count: 0, glyphs: null };
  const candidates = components(pixels).filter(box => box.h >= 26 && box.h <= 44
    && box.w >= 5 && box.w <= 24 && box.area >= box.w * box.h * .19).sort((a, b) => a.x - b.x);
  const run: Box[] = [];
  for (const box of candidates) {
    const previous = run.at(-1);
    if (previous && (box.x - previous.x - previous.w > 7 || box.x < previous.x + previous.w - 1)) run.length = 0;
    run.push(box);
  }
  const first = run[0], last = run.at(-1);
  if (run.length !== DIGIT_COUNT || !first || !last) return { count: run.length, glyphs: null };
  const right = last.x + last.w, span = right - first.x;
  const tops = run.map(box => box.y), bottoms = run.map(box => box.y + box.h);
  if (first.x < 91 || first.x > 113 || right < 176 || right >= 217 || span < 77 || span > 124
    || Math.max(...tops) - Math.min(...tops) > 6 || Math.max(...bottoms) - Math.min(...bottoms) > 6) {
    return { count: run.length, glyphs: null };
  }
  return { count: run.length, glyphs: run.map(box => normalizeGlyph(pixels, box)) };
}

export function readPower(pixels: Uint8ClampedArray, templates: readonly DigitTemplate[]): PowerReading {
  const { count, glyphs } = powerGlyphs(pixels);
  if (!glyphs) return { digits: null, quality: "incomplete", count, score: null, margin: null };
  if (new Set(templates.map(template => template.digit)).size !== 10) {
    return { digits: null, quality: "no-template", count, score: null, margin: null };
  }
  let digits = "", score = 1, margin = 1;
  for (const glyph of glyphs) {
    const best = Array<number>(10).fill(-1);
    for (const template of templates) {
      let dot = 0;
      for (let i = 0; i < glyph.pixels.length; i++) dot += glyph.pixels[i] * template.glyph.pixels[i];
      const numeral = Number(template.digit);
      const similar = dot - Math.min(.12, Math.abs(glyph.aspect - template.glyph.aspect) * .45);
      best[numeral] = Math.max(best[numeral], similar);
    }
    const order = best.map((value, digit) => ({value, digit})).sort((a, b) => b.value - a.value);
    digits += order[0].digit;
    score = Math.min(score, order[0].value);
    margin = Math.min(margin, order[0].value - order[1].value);
  }
  return score >= MIN_SCORE && margin >= MIN_MARGIN
    ? { digits, quality: "ok", count, score, margin }
    : { digits: null, quality: "uncertain", count, score, margin };
}
