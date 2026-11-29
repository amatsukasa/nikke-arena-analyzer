import { findAnalysisPanel } from "./deckAnalysisPanel";

export interface PreparedAnalysisImage {
  file: File;
  preCropped: boolean;
}

export function prepareAnalysisImage(
  file: File,
  options: { maxOutputWidth?: number; filenameSuffix?: string } = {},
): Promise<PreparedAnalysisImage> {
  return new Promise(resolve => {
    const img = new Image();
    const originalUrl = URL.createObjectURL(file);
    const finish = (result: PreparedAnalysisImage) => {
      URL.revokeObjectURL(originalUrl);
      resolve(result);
    };
    img.onload = () => {
      try {
        const scale = Math.min(1, 960 / img.width);
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return finish({ file, preCropped: false });
        context.drawImage(img, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height).data;
        const best = findAnalysisPanel(pixels, width, height);
        if (!best) return finish({ file, preCropped: false });
        const sourceX = Math.max(0, Math.floor(best.x / scale));
        const sourceY = Math.max(0, Math.floor(best.y / scale));
        const sourceWidth = Math.min(img.width - sourceX, Math.ceil(best.width / scale));
        const sourceHeight = Math.min(img.height - sourceY, Math.ceil(best.height / scale));
        const outputScale = options.maxOutputWidth && sourceWidth > options.maxOutputWidth ? options.maxOutputWidth / sourceWidth : 1;
        const output = document.createElement("canvas");
        output.width = Math.max(1, Math.round(sourceWidth * outputScale));
        output.height = Math.max(1, Math.round(sourceHeight * outputScale));
        const outputContext = output.getContext("2d");
        if (!outputContext) return finish({ file, preCropped: false });
        outputContext.imageSmoothingEnabled = true;
        outputContext.imageSmoothingQuality = "high";
        outputContext.drawImage(img, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, output.width, output.height);
        output.toBlob(blob => {
          if (!blob) return finish({ file, preCropped: false });
          const suffix = options.filenameSuffix ?? ".modal.png";
          const name = /\.[^.]+$/.test(file.name) ? file.name.replace(/\.[^.]+$/, suffix) : `${file.name}${suffix}`;
          finish({ file: new File([blob], name, { type: "image/png", lastModified: Date.now() }), preCropped: true });
        }, "image/png");
      } catch {
        finish({ file, preCropped: false });
      }
    };
    img.onerror = () => finish({ file, preCropped: false });
    img.src = originalUrl;
  });
}
