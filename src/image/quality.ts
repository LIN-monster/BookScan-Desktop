import { bounds, type Source, type Page } from "../core";
export const presets = [
  { max: Infinity, quality: 0.95, auto: false },
  { max: 3000, quality: 0.9, auto: false },
  { max: 2000, quality: 0.8, auto: false },
  { max: 3000, quality: 0.85, auto: true },
];
export function target(s: Source, p: Page, max: number, auto: boolean) {
  const r = bounds(p);
  const width =
    Math.round((r.x + r.width) * s.width) - Math.round(r.x * s.width);
  const height =
    Math.round((r.y + r.height) * s.height) - Math.round(r.y * s.height);
  const scale = Math.min(1, max / Math.max(width, height));
  // Skip marginal resampling when fewer than 20% of pixels would be saved.
  const resize = scale < 1 && (!auto || scale * scale <= 0.8);
  return {
    width,
    height,
    limit: resize ? max : Infinity,
    pixels: width * height * (resize ? scale ** 2 : 1),
    whole:
      p.side === "single" &&
      !p.rotation &&
      !r.x &&
      !r.y &&
      r.width === 1 &&
      r.height === 1,
  };
}

// Compare at native resolution in bounded strips, including vertical edges
// crossing strip boundaries. Keep the clean original on any uncertainty.
export function oversized(bytes: number, pixels: number) {
  return bytes >= 1_000_000 && bytes > pixels * 0.35;
}
export async function detailOK(source: ImageBitmap, jpeg: ArrayBuffer) {
  const { width, height } = source;
  const canvas = new OffscreenCanvas(width, 129);
  let candidate: ImageBitmap | undefined;
  try {
    candidate = await createImageBitmap(
      new Blob([jpeg], { type: "image/jpeg" }),
    );
    if (candidate.width !== width || candidate.height !== height) return false;
    const g = canvas.getContext("2d", { willReadFrequently: true })!;
    let squared = 0,
      edges = 0,
      lost = 0;
    for (let y = 0; y < height; y += 128) {
      const h = Math.min(129, height - y);
      const strip = (im: ImageBitmap) => {
        g.drawImage(im, 0, y, width, h, 0, 0, width, h);
        return g.getImageData(0, 0, width, h).data;
      };
      const a = strip(source),
        b = strip(candidate);
      const edge = (i: number, j: number) => {
        const d = a[i] - a[j];
        if (Math.abs(d) < 60) return;
        edges++;
        if ((b[i] - b[j]) / d < 0.75) lost++;
      };
      for (let i = 0; i < Math.min(h, 128) * width * 4; i += 4) {
        for (let j = i; j < i + 3; j++) squared += (a[j] - b[j]) ** 2;
        if ((i + 4) % (width * 4)) edge(i + 1, i + 5);
        if (i + 4 * width < a.length) edge(i + 1, i + 1 + 4 * width);
      }
    }
    return (
      squared <= width * height * 3 * 64 && edges >= 100 && lost <= edges * 0.02
    );
  } catch {
    return false;
  } finally {
    candidate?.close();
    canvas.width = canvas.height = 1;
  }
}
