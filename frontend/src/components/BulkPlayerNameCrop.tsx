"use client";

import { useRef, useState, type PointerEvent } from "react";

export type Box = [number, number, number, number];
const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value)));

export function shiftNameBox(box: Box, dx: number, dy: number, width: number, height: number): Box {
  const left = clamp(box[0] + dx, width - (box[2] - box[0]));
  const top = clamp(box[1] + dy, height - (box[3] - box[1]));
  return [left, top, left + box[2] - box[0], top + box[3] - box[1]];
}

export async function previewNameCrop(image: ImageBitmap, box: Box) {
  const [x, y, right, bottom] = box;
  const width = right - x, height = bottom - y;
  if (width < 6 || height < 6 || width * height > 140_000 || Math.max(width, height) > 1600) {
    throw new Error("名前1行に範囲を絞ってください。");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("切り出しを表示できませんでした。");
  context.drawImage(image, x, y, width, height, 0, 0, width, height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("切り出し画像を作成できませんでした。");
  return { preview: canvas.toDataURL("image/png"), blob };
}

type Props = {
  source: string; width: number; height: number; card: Box; initial: Box; language: string;
  setLanguage: (language: string) => void; busy: boolean;
  onApply: (box: Box, read: boolean, share: boolean) => void; onClose: () => void;
};

export const OCR_OPTIONS = [
  ["jpn+eng", "日本語・英語"], ["jpn", "日本語"], ["eng", "英語"], ["chi_sim", "中国語（簡体字）"],
  ["chi_tra", "中国語（繁体字）"], ["kor", "韓国語"], ["fra", "フランス語"],
];

export default function BulkPlayerNameCrop({
  source, width, height, card, initial, language, setLanguage, busy, onApply, onClose,
}: Props) {
  const [box, setBox] = useState<Box>(initial);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const scale = card[3] - card[1];
  const left = clamp(Math.min(card[0], initial[0]) - scale * .5, width);
  const top = clamp(Math.min(card[1], initial[1]) - scale * .55, height);
  const right = clamp(Math.max(card[2], initial[2]) + scale * .5, width);
  const bottom = clamp(Math.max(card[3], initial[3]) + scale * .55, height);
  const viewWidth = right - left, viewHeight = bottom - top;
  const boxWidth = box[2] - box[0], boxHeight = box[3] - box[1];
  const valid = boxWidth >= 6 && boxHeight >= 6 && boxWidth * boxHeight <= 140_000 && Math.max(boxWidth, boxHeight) <= 1600;

  function point(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp(left + viewWidth * (event.clientX - bounds.left) / bounds.width, width),
      y: clamp(top + viewHeight * (event.clientY - bounds.top) / bounds.height, height),
    };
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    if (!pointer.current) return;
    const next = point(event);
    const start = pointer.current;
    setBox([Math.min(start.x, next.x), Math.min(start.y, next.y), Math.max(start.x, next.x), Math.max(start.y, next.y)]);
  }

  return <div className="mt-3 space-y-3 rounded-lg border border-slate-600 p-3">
    <p className="text-sm">名前1行をドラッグで囲むか、矩形の端を調整してください。</p>
    <svg viewBox={[left, top, viewWidth, viewHeight].join(" ")} className="block w-full touch-none border border-slate-600"
      role="img" aria-label="指揮官カードの名前切り出し範囲" style={{ aspectRatio: viewWidth + "/" + viewHeight }}
      onPointerDown={event => {
        if (busy || event.button !== 0) return;
        pointer.current = point(event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move} onPointerUp={() => { pointer.current = null; }}
      onPointerCancel={() => { pointer.current = null; }}>
      <image href={source} width={width} height={height} />
      <rect x={box[0]} y={box[1]} width={boxWidth} height={boxHeight} fill="none" stroke="#a3e635"
        strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {["左端", "上端", "右端", "下端"].map((edge, i) => <label key={edge} className="text-xs">
        {edge} px <input type="number" min={0} max={i % 2 ? height : width}
          className="w-full rounded border border-slate-600 bg-slate-900 p-1"
          value={box[i]} onChange={event => {
            const next = [...box] as Box;
            const changed = clamp(Number(event.target.value), i % 2 ? height : width);
            next[i] = i < 2 ? Math.min(changed, next[i + 2]) : Math.max(changed, next[i - 2]);
            setBox(next);
          }} />
      </label>)}
    </div>
    {valid && <div className="flex flex-wrap items-center gap-2 text-sm">
      補正後のプレビュー
      <svg viewBox={[box[0], box[1], boxWidth, boxHeight].join(" ")} role="img" aria-label="補正後の名前画像"
        className="block w-48 rounded border border-slate-600" style={{ aspectRatio: boxWidth + "/" + boxHeight }}>
        <image href={source} width={width} height={height} />
      </svg>
    </div>}
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label>この枠のOCR言語 <select value={language} onChange={event => setLanguage(event.target.value)}
        className="rounded border border-slate-600 bg-slate-900 p-1">
        {OCR_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </select></label>
      <button type="button" className="rounded bg-blue-700 px-2 py-1 disabled:opacity-50" disabled={!valid || busy}
        onClick={() => onApply(box, true, false)}>{busy ? "読み取り中…" : "この枠だけ再読み取り"}</button>
      <button type="button" className="rounded bg-slate-700 px-2 py-1 disabled:opacity-50" disabled={!valid || busy}
        onClick={() => onApply(box, false, false)}>切り出しを適用</button>
      <button type="button" className="rounded bg-slate-700 px-2 py-1 disabled:opacity-50" disabled={!valid || busy}
        onClick={() => onApply(box, false, true)}>未補正枠にも位置の移動を適用</button>
      <button type="button" className="rounded bg-slate-700 px-2 py-1" onClick={onClose}>閉じる</button>
    </div>
  </div>;
}
