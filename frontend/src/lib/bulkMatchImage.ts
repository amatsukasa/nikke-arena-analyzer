import { findAnalysisPanel, type AnalysisPanel } from "./deckAnalysisPanel";
import { findDeckHeaderTop } from "./bulkDeckProfile";
import { makeFeature } from "./bulkDeckGrouping";
import { powerGlyphs, readPower, type DigitTemplate } from "./bulkMatchPower";
import type { BadgeLabel, CardFeatures, ImageSide, ParticipantCard, RoundBadgePair, RoundEvidence, ScannedMatch } from "./bulkMatchTypes";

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

function visibleText(data: ImageData, ink: "light" | "dark" | "union", rejectBorderInk = false) {
  const { width, height } = data;
  const mask = new Uint8Array(width * height);
  let left = width, right = 0, top = height, bottom = 0, count = 0;
  for (let i = 0; i < mask.length; i++) {
    const r = data.data[i*4], g = data.data[i*4+1], b = data.data[i*4+2];
    const text = ink === "union" ? b - r > 57 && g - r > 37 && b > 115 && r < 145
      : ink === "light" ? Math.min(r,g,b) > 155 : Math.max(r,g,b) < 132;
    if (!text) continue;
    mask[i] = 255;
  }
  if (rejectBorderInk) {
    // Remove components connected to the crop border. The right portrait can
    // enter the widened name strip, but the complete text has a margin.
    const discarded: number[] = [];
    function discard(i: number) {
      if (mask[i]) { mask[i] = 0; discarded.push(i); }
    }
    for (let y=0;y<height;y++) { discard(y*width); discard(y*width+width-1); }
    for (let x=0;x<width;x++) { discard(x); discard((height-1)*width+x); }
    for (let i=0;i<discarded.length;i++) {
      const p=discarded[i], x=p%width, y=Math.floor(p/width);
      if (x>0) discard(p-1);
      if (x<width-1) discard(p+1);
      if (y>0) discard(p-width);
      if (y<height-1) discard(p+width);
    }
  }
  for (let i=0;i<mask.length;i++) {
    if (!mask[i]) continue;
    const x=i%width,y=Math.floor(i/width);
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

export function extractMatchProfile(bitmap: ImageBitmap, geometry: CardGeometry, templates: readonly DigitTemplate[], templateVersion?: string): CardFeatures {
  const canvas = document.createElement("canvas");
  try {
    const crop = cropRegions(bitmap, geometry, canvas, true);
    const sideUnion = visibleText(crop(unionRect, 500, 35), "union");
    const season = crop(seasonRect, 112, 28);
    return {
      power: { ...readPower(grayscale(crop(powerRect, 222, 54)), templates), templateVersion },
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
  let win = 0, lose = 0, winY = 0, loseY = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r,g,b] = [data[i],data[i+1],data[i+2]];
    const row=Math.floor(i/(4*62))-12;
    if (g - r > 70 && b - r > 95 && b > 150) { win++; winY+=row; }
    if (r - g > 75 && r - b > 75 && r > 150) { lose++; loseY+=row; }
  }
  if (win > 40 && win > lose*3) return {label:"WIN" as BadgeLabel, offset:winY/win};
  if (lose > 40 && lose > win*3) return {label:"LOSE" as BadgeLabel, offset:loseY/lose};
  return null;
}

function roundRows(crop: Crop): RoundEvidence | null {
  // Independent absolute row windows anchored to the modal, including the
  // overall badge well above ROUND 01. Color blobs elsewhere cannot add a row.
  const pairs = [332,536,626,717,807,899].map((y): RoundBadgePair => {
    const left = badge(crop, 355, y), right = badge(crop, 580, y);
    return {left:left?.label ?? null,right:right?.label ?? null,aligned:!!left && !!right
      && Math.abs(left.offset)<=8 && Math.abs(right.offset)<=8 && Math.abs(left.offset-right.offset)<=6};
  });
  const side=(pair:RoundBadgePair):ImageSide | null=>pair.aligned && pair.left && pair.right && pair.left!==pair.right
    ? (pair.left==="WIN" ? "left" : "right") : null;
  const [summary,...rounds]=pairs;
  const rows=rounds.map(side) as RoundEvidence["rows"];
  const overall=side(summary);
  if (rows.filter(Boolean).length<3) return null;
  return {overall,rows,badges:{overall:summary,rounds}};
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
  const [x,w] = side==="left" ? [211,194] : [521,206];
  return {
    sideName: visibleText(crop([x,412,w,30],w,30), "dark", true),
    sideUnion: visibleText(crop([x,441,w,29],w,29), "union", true),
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

export async function scanMatchFile(file: File, index: number, templates: readonly DigitTemplate[] = [], templateVersion?: string): Promise<ScannedMatch> {
  return scanMatch(file,index,templates,templateVersion,false);
}

export async function scanMatchAssignment(file: File, index: number, templates: readonly DigitTemplate[] = [], templateVersion?: string): Promise<ScannedMatch> {
  return scanMatch(file,index,templates,templateVersion,true);
}

function matchScreen(bitmap:ImageBitmap,bounds:CardGeometry,canvas:HTMLCanvasElement) {
  const {modal,width}=bounds;
  if (modal.height/modal.width > 1.13 || modal.x < width*.025 || modal.x+modal.width > width*.975) return null;
  return screenType(cropRegions(bitmap,bounds,canvas,true));
}

async function scanMatch(file:File,index:number,templates:readonly DigitTemplate[],templateVersion:string|undefined,deferRounds:boolean):Promise<ScannedMatch> {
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
    const screen=matchScreen(bitmap,bounds,canvas);
    if (!screen) return {index,digest,format:"partial"};
    const rounds:RoundEvidence|null=deferRounds ? {overall:null,rows:[null,null,null,null,null]} : roundRows(crop);
    if (!rounds) return {index,digest,format:"partial"};
    const winner=extractMatchProfile(bitmap,bounds,templates,templateVersion);
    return {index,digest,format:"result",screen,winner,left:sideCard(crop,"left"),right:sideCard(crop,"right"),rounds,
      ...(deferRounds ? {roundsDeferred:true} : {})};
  } catch {
    return { index,digest,format:"invalid" };
  } finally {
    bitmap?.close();
    canvas.width=canvas.height=0;
  }
}

export async function readMatchRounds(file:File):Promise<RoundEvidence|null> {
  if (!validFile(file)) return null;
  let bitmap:ImageBitmap|undefined;
  const canvas=document.createElement("canvas");
  try {
    bitmap=await createImageBitmap(file);
    if (!validBitmap(bitmap)) return null;
    const bounds=geometry(bitmap,canvas);
    if (!bounds || bounds.modal.height/bounds.modal.width < .83 || !matchScreen(bitmap,bounds,canvas)) return null;
    return roundRows(cropRegions(bitmap,bounds,canvas,false));
  } catch { return null; }
  finally {bitmap?.close();canvas.width=canvas.height=0;}
}

export type MatchPreviewRegion = "image" | "modal" | "winner" | "participants" | "rounds";
const previewRects: Record<Exclude<MatchPreviewRegion,"image"|"modal">,{area:Rect;header:boolean;size:[number,number]}> = {
  winner:{area:[25,149,1013,208],header:true,size:[700,144]},
  participants:{area:[48,300,954,176],header:false,size:[700,129]},
  rounds:{area:[49,493,961,448],header:false,size:[650,303]},
};

export async function createMatchPreview(file:File, region:MatchPreviewRegion, thumbnail=false) {
  if (!validFile(file)) return null;
  let bitmap:ImageBitmap|undefined;
  const canvas=document.createElement("canvas");
  try {
    bitmap=await createImageBitmap(file);
    if (!validBitmap(bitmap)) return null;
    if (region==="image") {
      const width=Math.min(bitmap.width,840),height=Math.round(bitmap.height*width/bitmap.width);
      canvas2d(canvas,width,height).drawImage(bitmap,0,0,width,height);
    } else if (region==="modal") {
      const bounds=geometry(bitmap,canvas);
      if (!bounds) return null;
      const {modal,headerTop}=bounds;
      const sx=bitmap.width/bounds.width,sy=bitmap.height/bounds.height;
      const span=modal.height+modal.y-headerTop;
      const width=Math.min(Math.round(modal.width*sx),thumbnail ? 384 : 840);
      const height=Math.round(width*span*sy/(modal.width*sx));
      canvas2d(canvas,width,height).drawImage(bitmap,modal.x*sx,headerTop*sy,modal.width*sx,span*sy,0,0,width,height);
    } else {
      const bounds=geometry(bitmap,canvas), crop=previewRects[region];
      if (!bounds) return null;
      cropRegions(bitmap,bounds,canvas,crop.header)(crop.area,...crop.size);
    }
    return await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/webp",.82));
  } catch {
    return null;
  } finally {
    bitmap?.close();
    canvas.width=canvas.height=0;
  }
}
