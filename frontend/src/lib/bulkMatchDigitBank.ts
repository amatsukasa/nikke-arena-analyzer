import type { DigitTemplate } from "./bulkMatchPower";

export const DIGIT_BANK_VERSION = "digits-ja-7-v1";
const ASSET = "/bulk-match-assets/" + DIGIT_BANK_VERSION + ".json";
export type DigitBank = { version: string; templates: DigitTemplate[] };
let cached: Promise<DigitBank | null> | undefined;

export function decodeDigitBank(payload: unknown): DigitBank | null {
  if (!payload || typeof payload !== "object" || !("version" in payload) || payload.version !== DIGIT_BANK_VERSION
    || !("glyphs" in payload) || !Array.isArray(payload.glyphs) || payload.glyphs.length > 280) return null;
  const templates: DigitTemplate[] = [];
  for (const item of payload.glyphs) {
    if (!item || typeof item.digit !== "string" || !/^[0-9]$/.test(item.digit)
      || !Number.isFinite(item.aspect) || item.aspect < .1 || item.aspect > .8
      || !Array.isArray(item.pixels) || item.pixels.length !== 512 ||
      !item.pixels.every((value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255)) return null;
    const norm = Math.sqrt(item.pixels.reduce((sum: number, value: number) => sum+value*value,0));
    if (norm===0) return null;
    templates.push({digit:item.digit,glyph:{pixels:Float32Array.from(item.pixels,(value:number)=>value/norm),aspect:item.aspect}});
  }
  if (new Set(templates.map(item=>item.digit)).size!==10) return null;
  return { version:DIGIT_BANK_VERSION, templates };
}

/** Shared read-only deployment asset. No image or user data is included in this request. */
export function loadMatchDigitBank() {
  if (process.env.NEXT_PUBLIC_BULK_MATCH_DIGIT_BANK_DISABLED === "1") {
    return Promise.resolve(null);
  }
  cached ??= fetch(ASSET,{cache:"force-cache",credentials:"same-origin"})
    .then(async response => response.ok ? decodeDigitBank(await response.json()) : null)
    .catch(()=>null);
  return cached;
}
