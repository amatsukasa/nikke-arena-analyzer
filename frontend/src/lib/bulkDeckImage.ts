import { findAnalysisPanel } from "./deckAnalysisPanel";
import { findAbsoluteRound, makeFeature, REGIONS, type DeckFrame, type DeckImageStatus, type Rect, type Region } from "./bulkDeckGrouping";
import { BULK_DECK_HEADER_REGIONS, findDeckHeaderTop } from "./bulkDeckProfile";
import type { CardFeatures } from "./bulkMatchTypes";
import type { CardGeometry } from "./bulkMatchImage";

export type ScannedDeckFrame = DeckFrame & {
  status: DeckImageStatus;
  panel: Rect | null;
  preview: Blob | null;
  annotations: Partial<Record<Region, Rect>>;
  matchProfile?: CardFeatures;
};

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

export async function scanDeckFile(file: File, index: number,
  capture?: (bitmap: ImageBitmap, geometry: CardGeometry) => CardFeatures): Promise<ScannedDeckFrame> {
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
    const pixels = context.getImageData(0, 0, width, height).data;
    const box = findAnalysisPanel(pixels, width, height);
    if (!box) {
      frame.status = "not_deck";
      frame.issues.push("白いモーダル領域を検出できない");
      frame.preview = await previewBlob(canvas);
      return frame;
    }
    frame.panel = [box.x / width, box.y / height, box.width / width, box.height / height];
    const headerTop = findDeckHeaderTop(pixels, width, box);
    if (headerTop == null) {
      frame.status = "not_deck";
      frame.issues.push("編成モーダルのプロフィール領域を検出できない");
      frame.preview = await previewBlob(canvas);
      return frame;
    }
    const probeWidth = 480, probeHeight = Math.max(1, Math.round(box.height * probeWidth / box.width));
    const probe = setCanvas(detail, probeWidth, probeHeight);
    probe.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, probeWidth, probeHeight);
    frame.round = findAbsoluteRound(probe.getImageData(0, 0, probeWidth, probeHeight).data, probeWidth, probeHeight);
    if (frame.round == null) frame.issues.push("ROUNDを一意に判定できない");

    const scaleX = bitmap.width / width, scaleY = bitmap.height / height;
    const previewTop = Math.max(0, headerTop - box.width * .024);
    const x = box.x * scaleX, y = previewTop * scaleY;
    const w = box.width * scaleX, h = (box.y + box.height - previewTop) * scaleY;
    const headerHeight = (box.y - headerTop) * scaleY;

    const normalizedWidth = 600, normalizedHeight = Math.max(1, Math.round(h * normalizedWidth / w));
    const normalized = setCanvas(canvas, normalizedWidth, normalizedHeight);
    normalized.drawImage(bitmap, x, y, w, h, 0, 0, normalizedWidth, normalizedHeight);
    frame.preview = await previewBlob(canvas);
    if (!frame.preview) {
      frame.issues.push("確認用モーダルの書き出しに失敗");
      return frame;
    }
    for (const key of REGIONS) {
      const [rx, ry, rw, rh] = BULK_DECK_HEADER_REGIONS[key];
      const offsetY = (headerTop - previewTop) * scaleY + ry * headerHeight;
      const regionHeight = rh * headerHeight;
      const featureWidth = 88, featureHeight = 24;
      const small = setCanvas(detail, featureWidth, featureHeight);
      small.drawImage(bitmap, x + rx * w, y + offsetY, rw * w, regionHeight, 0, 0, featureWidth, featureHeight);
      frame.features[key] = makeFeature(small.getImageData(0, 0, featureWidth, featureHeight).data, featureWidth, featureHeight);
      frame.annotations[key] = [rx, offsetY / h, rw, regionHeight / h];
    }
    if (!frame.features.commander) frame.issues.push("指揮官名の輪郭を確認できない");
    frame.status = "valid";
    if (capture) {
      try {
        frame.matchProfile = capture(bitmap, { modal: box, headerTop, width, height });
      } catch {
        // Local reference capture must never affect the existing deck flow.
      }
    }
    return frame;
  } catch {
    frame.issues.push("画像の読み込みまたは切り抜きに失敗");
    return frame;
  } finally {
    bitmap?.close();
    canvas.width = canvas.height = detail.width = detail.height = 0;
  }
}
