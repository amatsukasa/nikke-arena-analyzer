import { findAnalysisPanel } from "./deckAnalysisPanel";
import { findAbsoluteRound, makeFeature, REGIONS, type DeckFrame, type DeckImageStatus, type Rect, type Region } from "./bulkDeckGrouping";

// Fractions of the detected white panel. This region may include the header above it.
export type DeckImageProfile = {
  preview: Rect;
  regions: Record<Region, Rect>;
  roundTop?: [number, number];
  panelAspect?: [number, number];
};
export type ScannedDeckFrame = DeckFrame & {
  status: DeckImageStatus;
  panel: Rect | null;
  preview: Blob | null;
  annotations: Partial<Record<Region, Rect>>;
};

function validRect(rect: unknown): rect is Rect {
  return Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite) && rect[2] > 0 && rect[3] > 0;
}

export function validProfile(profile: unknown): profile is DeckImageProfile {
  if (typeof profile !== "object" || profile == null) return false;
  const { preview, regions, roundTop, panelAspect } = profile as DeckImageProfile;
  for (const range of [roundTop, panelAspect]) {
    if (range !== undefined && (!Array.isArray(range) || range.length !== 2 ||
      !range.every(Number.isFinite) || range[0] < 0 || range[0] > range[1])) return false;
  }
  if (!validRect(preview) || !regions) return false;
  if (preview[0] > 0 || preview[1] > 0 || preview[0] + preview[2] < 1 || preview[1] + preview[3] < 1) return false;
  return REGIONS.every(key => {
    const box = regions[key];
    return validRect(box) && box[0] >= 0 && box[1] >= 0 && box[0] + box[2] <= 1 && box[1] + box[3] <= 1;
  });
}

function setCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas unavailable");
  context.imageSmoothingQuality = "high";
  return context;
}

function previewBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", .78));
}

export async function scanDeckFile(file: File, index: number, profile?: DeckImageProfile): Promise<ScannedDeckFrame> {
  const frame: ScannedDeckFrame = {
    index, status: "unreadable", panel: null, preview: null, round: null, digest: "", features: {}, annotations: {}, issues: [],
  };
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || !file.size || file.size > 20 * 1024 * 1024) {
    frame.issues.push("対応する画像形式または容量を確認");
    return frame;
  }
  let bitmap: ImageBitmap | undefined;
  const canvas = document.createElement("canvas");
  const detail = document.createElement("canvas");
  try {
    const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    frame.digest = Array.from(new Uint8Array(hash), number => number.toString(16).padStart(2, "0")).join("");
    bitmap = await createImageBitmap(file);
    if (bitmap.width * bitmap.height > 16_000_000 || Math.max(bitmap.width, bitmap.height) > 6000) {
      frame.issues.push("画像解像度が上限を超過");
      return frame;
    }
    frame.status = "crop_failed";
    const width = Math.min(720, bitmap.width);
    const height = Math.max(1, Math.round(bitmap.height * width / bitmap.width));
    const context = setCanvas(canvas, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const box = findAnalysisPanel(context.getImageData(0, 0, width, height).data, width, height);
    if (!box) {
      frame.status = "not_deck";
      frame.issues.push("白いモーダル領域を検出できない");
      frame.preview = await previewBlob(canvas);
      return frame;
    }
    frame.panel = [box.x / width, box.y / height, box.width / width, box.height / height];
    if (profile?.panelAspect && (box.width / box.height < profile.panelAspect[0] || box.width / box.height > profile.panelAspect[1])) {
      frame.status = "not_deck";
      frame.issues.push("モーダルの縦横比が検証対象外");
      frame.preview = await previewBlob(canvas);
      return frame;
    }
    const probeWidth = 480, probeHeight = Math.max(1, Math.round(box.height * probeWidth / box.width));
    const probe = setCanvas(detail, probeWidth, probeHeight);
    probe.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, probeWidth, probeHeight);
    frame.round = findAbsoluteRound(probe.getImageData(0, 0, probeWidth, probeHeight).data, probeWidth, probeHeight, profile?.roundTop);
    if (frame.round == null) frame.issues.push("ROUNDを一意に判定できない");
    if (!profile) {
      frame.preview = await previewBlob(canvas);
      frame.issues.push("確認用モーダルとヘッダー領域が未校正");
      return frame;
    }

    const [left, top, spanX, spanY] = profile.preview;
    const panelX = frame.panel[0] * bitmap.width, panelY = frame.panel[1] * bitmap.height;
    const panelWidth = frame.panel[2] * bitmap.width, panelHeight = frame.panel[3] * bitmap.height;
    const x = panelX + left * panelWidth, y = panelY + top * panelHeight;
    const w = spanX * panelWidth, h = spanY * panelHeight;
    if (x < -1 || y < -1 || x + w > bitmap.width + 1 || y + h > bitmap.height + 1) {
      frame.issues.push("確認用モーダルが元画像の範囲外");
      frame.preview = await previewBlob(canvas);
      return frame;
    }

    const normalizedWidth = 600, normalizedHeight = Math.max(1, Math.round(h * normalizedWidth / w));
    const normalized = setCanvas(canvas, normalizedWidth, normalizedHeight);
    normalized.drawImage(bitmap, x, y, w, h, 0, 0, normalizedWidth, normalizedHeight);
    frame.preview = await previewBlob(canvas);
    if (!frame.preview) {
      frame.issues.push("確認用モーダルの書き出しに失敗");
      return frame;
    }
    for (const key of REGIONS) {
      const [rx, ry, rw, rh] = profile.regions[key];
      const featureWidth = 88, featureHeight = 24;
      const small = setCanvas(detail, featureWidth, featureHeight);
      small.drawImage(bitmap, x + rx * w, y + ry * h, rw * w, rh * h, 0, 0, featureWidth, featureHeight);
      frame.features[key] = makeFeature(small.getImageData(0, 0, featureWidth, featureHeight).data, featureWidth, featureHeight);
      frame.annotations[key] = profile.regions[key];
    }
    if (!frame.features.commander) frame.issues.push("指揮官名の輪郭を確認できない");
    frame.status = "valid";
    return frame;
  } catch {
    frame.issues.push("画像の読み込みまたは切り抜きに失敗");
    return frame;
  } finally {
    bitmap?.close();
    canvas.width = canvas.height = detail.width = detail.height = 0;
  }
}
