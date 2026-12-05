import { findAnalysisPanel, type AnalysisPanel } from "./deckAnalysisPanel";
import { findDeckHeaderTop } from "./bulkDeckProfile";
import { makeFeature } from "./bulkDeckGrouping";
import { powerGlyphs, readPower, type DigitTemplate } from "./bulkMatchPower";
import type { CardFeatures, ImageSide, ParticipantCard, RoundEvidence, ScannedMatch } from "./bulkMatchTypes";

export const MATCH_IMAGE_TYPES = "image/png,image/jpeg,image/webp";
export const SIDE_SIZE = [72, 24] as const;
const MODAL_WIDTH = 1064, HEADER_HEIGHT = 382;
const MAX_BYTES = 20 * 1024 * 1024;
type Rect = [number, number, number, number];
type Crop = (rect: Rect, width: number, height: number) => ImageData;
const powerRect: Rect = [801, 181, 222, 54];
const commanderRect: Rect = [276, 265, 500, 40];
const unionRect: Rect = [276, 308, 500, 35];
const seasonRect: Rect = [825, 305, 181, 39];
export type CardGeometry = { modal: AnalysisPanel; headerTop: number; width: number; height: number };

function canvas2d(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

function cropRegions(bitmap: ImageBitmap, geometry: CardGeometry, canvas: HTMLCanvasElement, header: boolean): Crop {
  const {modal, headerTop, width, height} = geometry;
  const sx = bitmap.width / width, sy = bitmap.height / height;
  return ([x, y, w, h], outWidth, outHeight) => {
    const span = modal.width / MODAL_WIDTH;
    const rise = header ? (modal.y - headerTop) / HEADER_HEIGHT : span;
    const top = header ? headerTop : modal.y;
    const context = canvas2d(canvas, outWidth, outHeight);
    context.drawImage(bitmap, (modal.x + x * span) * sx, (top + y * rise) * sy,
      w * span * sx, h * rise * sy, 0, 0, outWidth, outHeight);
    return context.getImageData(0, 0, outWidth, outHeight);
  };
}

function grayscale(data: ImageData) {
  const output = new Uint8ClampedArray(data.width * data.height);
  for (let i = 0; i < output.length; i++) {
    const p = i * 4;
    output[i] = .299 * data.data[p] + .587 * data.data[p+1] + .114 * data.data[p+2];
  }
  return output;
}

function edges(data: ImageData) {
  const feature = makeFeature(data.data, data.width, data.height);
  if (!feature) return null;
  const maximum = Math.max(...feature.edges);
  return maximum > 0 ? Uint8Array.from(feature.edges, value => Math.round(value * 255 / maximum)) : null;
}

function visibleText(data: ImageData, ink: "light" | "dark" | "union") {
  const { width, height } = data;
  const mask = new Uint8Array(width * height);
  let left = width, right = 0, top = height, bottom = 0, count = 0;
  for (let i = 0; i < mask.length; i++) {
    const r = data.data[i*4], g = data.data[i*4+1], b = data.data[i*4+2], x = i % width, y = Math.floor(i / width);
    const text = ink === "union" ? b - r > 57 && g - r > 37 && b > 115 && r < 145
      : ink === "light" ? Math.min(r,g,b) > 155 : Math.max(r,g,b) < 132;
    if (!text) continue;
    mask[i] = 255;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    count++;
  }
  if (count < 25 || right-left < 9 || bottom-top < 5 || left <= 0 || right >= width-1
    || top <= 0 || bottom >= height-1) return null;
  const [w,h] = SIDE_SIZE;
  const normalized = new Uint8Array(w*h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const sx = left + Math.round((x-1)*(right-left)/(w-3));
    const sy = top + Math.round((y-1)*(bottom-top)/(h-3));
    normalized[y*w+x] = mask[sy*width+sx];
  }
  return normalized;
}

export function extractMatchProfile(bitmap: ImageBitmap, geometry: CardGeometry, templates: readonly DigitTemplate[]): CardFeatures {
  const canvas = document.createElement("canvas");
  try {
    const crop = cropRegions(bitmap, geometry, canvas, true);
    const sideUnion = visibleText(crop(unionRect, 500, 35), "union");
    const season = crop(seasonRect, 112, 28);
    return {
      power: readPower(grayscale(crop(powerRect, 222, 54)), templates),
      union: sideUnion ? edges(crop(unionRect, 88, 24)) : null,
      season: visibleText(crop(seasonRect, 181, 39), "light") ? edges(season) : null,
      name: edges(crop(commanderRect, 88, 24)),
      sideName: visibleText(crop(commanderRect, 500, 40), "light"), sideUnion,
    };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function badge(crop: Crop, x: number, y: number) {
  const {data} = crop([x - 31, y - 12, 62, 24], 62, 24);
  let win = 0, lose = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r,g,b] = [data[i],data[i+1],data[i+2]];
    if (g - r > 70 && b - r > 95 && b > 150) win++;
    if (r - g > 75 && r - b > 75 && r > 150) lose++;
  }
  return win > 40 && win > lose*3 ? "WIN" : lose > 40 && lose > win*3 ? "LOSE" : null;
}

function roundRows(crop: Crop): RoundEvidence | null {
  const rows = [332,536,626,717,807,899].map((y): ImageSide | null => {
    const left = badge(crop, 355, y), right = badge(crop, 580, y);
    return left && right && left !== right ? (left === "WIN" ? "left" : "right") : null;
  });
  if (rows.some(side => side === null)) return null;
  const [overall, ...rounds] = rows;
  const majority = rounds.filter(value => value === "left").length >= 3 ? "left" : "right";
  return overall === majority ? { overall, rows: rounds as RoundEvidence["rows"] } : null;
}

function screenType(crop: Crop) {
  const {data, width} = crop([245,50,575,63],575,63);
  const bright = new Uint16Array(width);
  for (let i = 0; i < width * 63; i++) {
    const r=data[i*4],g=data[i*4+1],b=data[i*4+2];
    if (Math.min(r,g,b)>200 && Math.max(r,g,b)-Math.min(r,g,b)<50) bright[i % width]++;
  }
  const first=bright.findIndex(value => value>3);
  const last=bright.findLastIndex(value => value>3);
  if (first < 0 || first < 3 || last > width-4) return null;
  const span=last-first;
  return span>=205 && span<=325 ? "promotion" : span>=395 && span<=565 ? "championship" : null;
}

function sideCard(crop: Crop, side: ImageSide): ParticipantCard {
  const [x,w] = side==="left" ? [211,194] : [522,201];
  return {
    sideName: visibleText(crop([x,412,w,30],w,30), "dark"),
    sideUnion: visibleText(crop([x,441,w,29],w,29), "union"),
  };
}

function geometry(bitmap: ImageBitmap, canvas: HTMLCanvasElement): CardGeometry | null {
  const width = Math.min(720,bitmap.width), height = Math.round(bitmap.height * width / bitmap.width);
  const context = canvas2d(canvas,width,height);
  context.drawImage(bitmap,0,0,width,height);
  const pixels=context.getImageData(0,0,width,height).data;
  const modal=findAnalysisPanel(pixels,width,height);
  if (!modal) return null;
  const headerTop=findDeckHeaderTop(pixels,width,modal);
  return headerTop===null ? null : {modal,headerTop,width,height};
}

function validFile(file: File) {
  return MATCH_IMAGE_TYPES.split(",").includes(file.type) && file.size > 0 && file.size <= MAX_BYTES;
}

function validBitmap(bitmap: ImageBitmap) {
  return bitmap.width >= 480 && bitmap.width * bitmap.height <= 16_000_000 &&
    Math.max(bitmap.width,bitmap.height) <= 6000;
}

export async function trainingGlyphs(file: File, confirmedDigits: string) {
  if (!validFile(file) || !/^\d{7}$/.test(confirmedDigits)) throw new Error("Confirm all seven digits");
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const bounds = validBitmap(bitmap) && geometry(bitmap,canvas);
    if (!bounds) throw new Error("Commander card not found");
    const power=cropRegions(bitmap,bounds,canvas,true)(powerRect,222,54);
    const {glyphs}=powerGlyphs(grayscale(power));
    if (!glyphs) throw new Error("Incomplete digit band");
    return glyphs.map((glyph,i) => ({digit:confirmedDigits[i],glyph}));
  } finally {
    bitmap.close();
    canvas.width=canvas.height=0;
  }
}

export async function scanMatchFile(file: File, index: number, templates: readonly DigitTemplate[] = []): Promise<ScannedMatch> {
  if (!validFile(file)) return { index, digest: "", format: "invalid" };
  let digest = "", bitmap: ImageBitmap | undefined;
  const canvas=document.createElement("canvas");
  try {
    digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())),
      n => n.toString(16).padStart(2,"0")).join("");
    bitmap=await createImageBitmap(file);
    if (!validBitmap(bitmap)) return {index,digest,format:"partial"};
    const bounds=geometry(bitmap,canvas);
    if (!bounds || bounds.modal.height/bounds.modal.width < .83) return {index,digest,format:"other"};
    const crop=cropRegions(bitmap,bounds,canvas,false);
    const screen=screenType(cropRegions(bitmap,bounds,canvas,true));
    // Require the complete modal and every opposing WIN/LOSE pair.
    if (!screen || bounds.modal.height/bounds.modal.width > 1.13
      || bounds.modal.x < bounds.width*.025 || bounds.modal.x+bounds.modal.width > bounds.width*.975) {
      return {index,digest,format:"partial"};
    }
    const rounds=roundRows(crop);
    if (!rounds) return {index,digest,format:"partial"};
    const winner=extractMatchProfile(bitmap,bounds,templates);
    return { index,digest,format:"result",screen,winner,left:sideCard(crop,"left"),right:sideCard(crop,"right"),rounds };
  } catch {
    return { index,digest,format:"invalid" };
  } finally {
    bitmap?.close();
    canvas.width=canvas.height=0;
  }
}
