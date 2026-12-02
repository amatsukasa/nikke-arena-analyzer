export type AnalysisPanel = { x: number; y: number; width: number; height: number; area: number };

export function findAnalysisPanel(pixels: Uint8ClampedArray, width: number, height: number): AnalysisPanel | null {
  const mask = new Uint8Array(width * height);
  for (let index = 0; index < mask.length; index += 1) {
    const offset = index * 4;
    const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
    const maximum = Math.max(red, green, blue), minimum = Math.min(red, green, blue);
    const saturation = maximum === 0 ? 0 : ((maximum - minimum) * 255) / maximum;
    if (maximum > 200 && saturation < 50) mask[index] = 1;
  }
  let best: { x: number; y: number; width: number; height: number; area: number } | null = null;
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] !== 1) continue;
    mask[start] = 2; stack.length = 0; stack.push(start);
    let cursor = 0, area = 0, minX = width, maxX = 0, minY = height, maxY = 0;
    while (cursor < stack.length) {
      const current = stack[cursor++], x = current % width, y = Math.floor(current / width);
      area += 1; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (const neighbour of [x > 0 ? current - 1 : -1, x + 1 < width ? current + 1 : -1, y > 0 ? current - width : -1, y + 1 < height ? current + width : -1]) {
        if (neighbour >= 0 && mask[neighbour] === 1) { mask[neighbour] = 2; stack.push(neighbour); }
      }
    }
    const boxWidth = maxX - minX + 1, boxHeight = maxY - minY + 1;
    if (boxWidth > width * .25 && boxHeight > height * .15 && (!best || area > best.area)) best = { x: minX, y: minY, width: boxWidth, height: boxHeight, area };
  }
  return best;
}
