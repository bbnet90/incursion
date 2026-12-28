import type { Box } from "./types.ts"

/**
 * Flood fill a 4-connected region of pixels matching the start pixel's colour.
 * @param {Uint8ClampedArray} data RGBA pixel buffer.
 * @param {number} w Image width.
 * @param {number} h Image height.
 * @param {number} x Seed x coordinate.
 * @param {number} y Seed y coordinate.
 * @param {number} tol Maximum channel difference (0..255).
 * @returns {Uint8Array} Mask of w*h bytes with 1 for filled pixels.
 */
export function floodMask(data: Uint8ClampedArray, w: number, h: number, x: number, y: number, tol: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const sx = Math.floor(x);
  const sy = Math.floor(y);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return mask;

  const startOff = (sy * w + sx) * 4;
  const sr = data[startOff];
  const sg = data[startOff + 1];
  const sb = data[startOff + 2];
  const sa = data[startOff + 3];
  const startZero = sa === 0;

  const matches = (off: number): boolean => {
    const a = data[off + 3];
    if (startZero && a === 0) return true;
    let d = data[off] > sr ? data[off] - sr : sr - data[off];
    let t = data[off + 1] > sg ? data[off + 1] - sg : sg - data[off + 1];
    if (t > d) d = t;
    t = data[off + 2] > sb ? data[off + 2] - sb : sb - data[off + 2];
    if (t > d) d = t;
    t = a > sa ? a - sa : sa - a;
    if (t > d) d = t;
    return d <= tol;
  };

  let stack = new Int32Array(1024);
  let sp = 0;
  const push = (v: number): void => {
    if (sp === stack.length) {
      const next = new Int32Array(stack.length * 2);
      next.set(stack);
      stack = next;
    }
    stack[sp++] = v;
  };

  push(sy * w + sx);
  while (sp > 0) {
    const idx = stack[--sp];
    if (mask[idx]) continue;
    if (!matches(idx * 4)) continue;
    const py = (idx / w) | 0;
    const px = idx - py * w;
    const row = py * w;

    let l = px;
    while (l > 0 && !mask[row + l - 1] && matches((row + l - 1) * 4)) l--;
    let r = px;
    while (r < w - 1 && !mask[row + r + 1] && matches((row + r + 1) * 4)) r++;

    for (let i = l; i <= r; i++) mask[row + i] = 1;

    if (py > 0) {
      const nrow = row - w;
      let i = l;
      while (i <= r) {
        while (i <= r && (mask[nrow + i] || !matches((nrow + i) * 4))) i++;
        if (i > r) break;
        push(nrow + i);
        i++;
        while (i <= r && !mask[nrow + i] && matches((nrow + i) * 4)) i++;
      }
    }
    if (py < h - 1) {
      const nrow = row + w;
      let i = l;
      while (i <= r) {
        while (i <= r && (mask[nrow + i] || !matches((nrow + i) * 4))) i++;
        if (i > r) break;
        push(nrow + i);
        i++;
        while (i <= r && !mask[nrow + i] && matches((nrow + i) * 4)) i++;
      }
    }
  }
  return mask;
}

/**
 * Compute the bounding box of the 1-pixels in a mask.
 * @param {Uint8Array} mask Mask of w*h bytes.
 * @param {number} w Image width.
 * @param {number} h Image height.
 * @returns {{x:number,y:number,w:number,h:number}|null} Bounding box or null if empty.
 */
export function maskBounds(mask: Uint8Array, w: number, h: number): Box | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[row + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Dilate a mask by r pixels using a square (Chebyshev) neighbourhood.
 * @param {Uint8Array} mask Mask of w*h bytes.
 * @param {number} w Image width.
 * @param {number} h Image height.
 * @param {number} r Dilation radius (integer >= 0).
 * @returns {Uint8Array} New dilated mask.
 */
export function growMask(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const rr = Math.max(0, Math.floor(r));
  const tmp = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    let count = 0;
    const end = Math.min(w - 1, rr);
    for (let k = 0; k <= end; k++) if (mask[row + k]) count++;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = count > 0 ? 1 : 0;
      const rem = x - rr;
      if (rem >= 0 && mask[row + rem]) count--;
      const add = x + rr + 1;
      if (add < w && mask[row + add]) count++;
    }
  }

  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let count = 0;
    const end = Math.min(h - 1, rr);
    for (let k = 0; k <= end; k++) if (tmp[k * w + x]) count++;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = count > 0 ? 1 : 0;
      const rem = y - rr;
      if (rem >= 0 && tmp[rem * w + x]) count--;
      const add = y + rr + 1;
      if (add < h && tmp[add * w + x]) count++;
    }
  }
  return out;
}

/**
 * Render a cropped mask region as an RGBA image using a single colour.
 * @param {Uint8Array} mask Mask of w*h bytes.
 * @param {number} w Image width.
 * @param {number} h Image height.
 * @param {{x:number,y:number,w:number,h:number}} bounds Region to render.
 * @param {ArrayLike<number>} rgba Colour [r,g,b,a] for masked pixels.
 * @returns {Uint8ClampedArray} New RGBA image of bounds.w*bounds.h pixels.
 */
export function maskToImage(mask: Uint8Array, w: number, h: number, bounds: Box, rgba: ArrayLike<number>): Uint8ClampedArray<ArrayBuffer> {
  const bw = bounds.w > 0 ? bounds.w : 0;
  const bh = bounds.h > 0 ? bounds.h : 0;
  const out = new Uint8ClampedArray(bw * bh * 4);
  const r = rgba[0];
  const g = rgba[1];
  const b = rgba[2];
  const a = rgba[3];
  for (let y = 0; y < bh; y++) {
    const my = bounds.y + y;
    if (my < 0 || my >= h) continue;
    const mrow = my * w;
    const orow = y * bw;
    for (let x = 0; x < bw; x++) {
      const mx = bounds.x + x;
      if (mx < 0 || mx >= w) continue;
      if (mask[mrow + mx]) {
        const o = (orow + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = a;
      }
    }
  }
  return out;
}

/**
 * Compute the bounding box of pixels with alpha greater than zero.
 * @param {Uint8ClampedArray} data RGBA pixel buffer.
 * @param {number} w Image width.
 * @param {number} h Image height.
 * @returns {{x:number,y:number,w:number,h:number}|null} Bounding box or null if empty.
 */
export function trimBounds(data: Uint8ClampedArray, w: number, h: number): Box | null {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}
