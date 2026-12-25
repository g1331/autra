/**
 * Soft pixel diffing (`pixelmatch`) and pure-PNGJS changed-only Before|After|Diff collage generator.
 *
 * Soft thresholds (#1128):
 *   - `pixelmatch` threshold: `0.12`
 *   - `< 0.15%`: `unchanged` (green, ignored font anti-aliasing noise)
 *   - `0.15% <= pct <= 2.0%`: `minor` (yellow, minor change notice; never fails exit code)
 *   - `> 2.0%`: `major` (orange, significant visual change; highlighted at top of report.html)
 */
import fs from 'node:fs';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export const PIXELMATCH_THRESHOLD = 0.12;
export const SOFT_DIFF_IGNORE_PCT = 0.15;
export const SOFT_DIFF_MAJOR_PCT = 2.0;

export function classifyDiffPercent(diffPercent) {
  if (diffPercent === null || diffPercent === undefined) return 'no-base';
  if (diffPercent < SOFT_DIFF_IGNORE_PCT) return 'unchanged';
  if (diffPercent <= SOFT_DIFF_MAJOR_PCT) return 'minor';
  return 'major';
}

export function readPngSync(filePath) {
  return PNG.sync.read(fs.readFileSync(filePath));
}

export function writePngSync(filePath, png) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, PNG.sync.write(png));
}

/**
 * Compares a baseline screenshot against the current screenshot using pixelmatch.
 * Produces a red-green diff PNG when compared (red = changed pixels, faint green-tinted background).
 */
export function compareScreenshots({ beforePath, afterPath, diffOutPath }) {
  if (!beforePath || !fs.existsSync(beforePath)) {
    return {
      status: 'no-base',
      diffPixels: null,
      totalPixels: null,
      diffPercent: null,
      diffPath: null,
      beforePath: null,
      dimensionMismatch: false,
    };
  }

  const before = readPngSync(beforePath);
  const after = readPngSync(afterPath);

  if (before.width !== after.width || before.height !== after.height) {
    const w = Math.max(before.width, after.width);
    const h = Math.max(before.height, after.height);
    const diff = new PNG({ width: w, height: h });
    for (let i = 0; i < diff.data.length; i += 4) {
      diff.data[i] = 224;
      diff.data[i + 1] = 93;
      diff.data[i + 2] = 93;
      diff.data[i + 3] = 255;
    }
    writePngSync(diffOutPath, diff);
    return {
      status: 'major',
      diffPixels: w * h,
      totalPixels: w * h,
      diffPercent: 100,
      diffPath: diffOutPath,
      beforePath,
      dimensionMismatch: true,
    };
  }

  const { width, height } = after;
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(before.data, after.data, diff.data, width, height, {
    threshold: PIXELMATCH_THRESHOLD,
    includeAA: false,
    alpha: 0.25,
    diffColor: [230, 57, 70], // Red highlight for changed pixels
    diffColorAlt: [42, 157, 143], // Teal-green highlight for anti-aliased/alt changes
  });

  const totalPixels = width * height;
  const diffPercent = totalPixels > 0 ? Number(((diffPixels / totalPixels) * 100).toFixed(4)) : 0;
  const status = classifyDiffPercent(diffPercent);

  writePngSync(diffOutPath, diff);

  return {
    status,
    diffPixels,
    totalPixels,
    diffPercent,
    diffPath: diffOutPath,
    beforePath,
    dimensionMismatch: false,
  };
}

/**
 * Nearest-neighbor / box-sample downscale of a PNG into a target width × height.
 */
function resizePng(src, dstW, dstH) {
  const dst = new PNG({ width: dstW, height: dstH });
  const xRatio = src.width / dstW;
  const yRatio = src.height / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(src.height - 1, Math.floor(y * yRatio));
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(src.width - 1, Math.floor(x * xRatio));
      const si = (sy * src.width + sx) * 4;
      const di = (y * dstW + x) * 4;
      dst.data[di] = src.data[si];
      dst.data[di + 1] = src.data[si + 1];
      dst.data[di + 2] = src.data[si + 2];
      dst.data[di + 3] = src.data[si + 3];
    }
  }
  return dst;
}

function blitPng(canvas, src, offsetX, offsetY) {
  for (let y = 0; y < src.height; y += 1) {
    const dy = offsetY + y;
    if (dy < 0 || dy >= canvas.height) continue;
    for (let x = 0; x < src.width; x += 1) {
      const dx = offsetX + x;
      if (dx < 0 || dx >= canvas.width) continue;
      const si = (y * src.width + x) * 4;
      const di = (dy * canvas.width + dx) * 4;
      canvas.data[di] = src.data[si];
      canvas.data[di + 1] = src.data[si + 1];
      canvas.data[di + 2] = src.data[si + 2];
      canvas.data[di + 3] = src.data[si + 3];
    }
  }
}

function fillRect(canvas, x0, y0, w, h, rgba) {
  const [r, g, b, a] = rgba;
  for (let y = y0; y < y0 + h; y += 1) {
    if (y < 0 || y >= canvas.height) continue;
    for (let x = x0; x < x0 + w; x += 1) {
      if (x < 0 || x >= canvas.width) continue;
      const idx = (y * canvas.width + x) * 4;
      canvas.data[idx] = r;
      canvas.data[idx + 1] = g;
      canvas.data[idx + 2] = b;
      canvas.data[idx + 3] = a;
    }
  }
}

/**
 * Generates a changed-only Before | After | Diff collage PNG (or flagship gallery collage when no base).
 * Returns `{ path, count }` or `null` if empty.
 */
export function buildChangedCollagePng(results, outPath, { fallbackToFlagships = false } = {}) {
  const changed = results.filter(
    (item) => item.diff?.status === 'major' || item.diff?.status === 'minor',
  );
  const targets =
    changed.length > 0
      ? changed
      : fallbackToFlagships
        ? results.filter((item) => item.flagship || item.kind === 'modal').slice(0, 8)
        : [];

  if (targets.length === 0) return null;

  const isTriplet = changed.length > 0;
  const tileW = isTriplet ? 420 : 540;
  const tileH = isTriplet ? 264 : 338;
  const pad = 16;
  const headerH = 12;
  const cols = isTriplet ? 3 : 2;
  const rows = isTriplet ? targets.length : Math.ceil(targets.length / cols);

  const canvasW = pad + cols * (tileW + pad);
  const canvasH = pad + rows * (tileH + headerH + pad);
  const canvas = new PNG({ width: canvasW, height: canvasH });
  fillRect(canvas, 0, 0, canvasW, canvasH, [18, 19, 22, 255]);

  if (isTriplet) {
    targets.forEach((item, rowIdx) => {
      const y = pad + rowIdx * (tileH + headerH + pad);
      const accent = item.diff.status === 'major' ? [234, 138, 46, 255] : [212, 168, 58, 255];
      fillRect(canvas, pad, y, canvasW - pad * 2, 4, accent);
      const imgY = y + headerH;
      const panels = [item.diff.beforePath, item.screenshotPath, item.diff.diffPath];
      panels.forEach((p, colIdx) => {
        if (!p || !fs.existsSync(p)) return;
        const resized = resizePng(readPngSync(p), tileW, tileH);
        blitPng(canvas, resized, pad + colIdx * (tileW + pad), imgY);
      });
    });
  } else {
    targets.forEach((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * (tileW + pad);
      const y = pad + row * (tileH + headerH + pad);
      fillRect(canvas, x, y, tileW, 4, [59, 116, 232, 255]);
      if (item.screenshotPath && fs.existsSync(item.screenshotPath)) {
        const resized = resizePng(readPngSync(item.screenshotPath), tileW, tileH);
        blitPng(canvas, resized, x, y + headerH);
      }
    });
  }

  writePngSync(outPath, canvas);
  return { path: outPath, count: targets.length, mode: isTriplet ? 'changed-diff' : 'gallery' };
}
