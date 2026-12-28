/**
 * Alignment guide maths: snapping, alignment, distribution, angle snapping
 * and aspect-fit scaling. All exports are pure (inputs are never changed).
 */

type Axis = "x" | "y"
export interface Rect { left: number; top: number; width: number; height: number }
interface Size { width: number; height: number }
interface Pos { left: number; top: number }
export interface Guide { axis: Axis; pos: number; from: number; to: number }
export interface ExtraGuides { x?: number[]; y?: number[] }
interface SnapResult { dx: number; dy: number; guides: Guide[] }
interface FitResult { width: number; height: number; scale: number }
interface SnapCandidate {
  diff: number
  sourceRank: number
  movingRank: number
  targetRank: number
  offset: number
  pos: number
  source: "page" | "guide" | "other"
  index: number | null
}

/**
 * Snap `moving` against `others` and `page` on each axis independently.
 * Compares moving start/centre/end with each other rect's and the page's
 * (0, size/2, size), taking the smallest difference <= threshold.
 * Ties: page first, then others in order, then moving centre, start, end.
 * Returns {dx, dy, guides}: offset to add to left/top (0 when nothing
 * matches) and at most one guide per axis ('x' first). Each guide is
 * {axis, pos, from, to}, where from/to cover the snapped moving rect and
 * the matched rect along the other axis (page: 0 and its size).
 * @param {{left:number,top:number,width:number,height:number}} moving
 * @param {{left:number,top:number,width:number,height:number}[]} others
 * @param {{width:number,height:number}} [page]
 * @param {number} threshold
 * @returns {{dx:number,dy:number,guides:{axis:string,pos:number,from:number,to:number}[]}}
 */
export function snapRect(moving: Rect, others: Rect[] | null | undefined, page: Size | null | undefined, threshold: number, extra?: ExtraGuides | null): SnapResult {
  const x = snapAxis('x', moving, others, page, threshold, extra?.x);
  const y = snapAxis('y', moving, others, page, threshold, extra?.y);

  const dx = x ? x.offset : 0;
  const dy = y ? y.offset : 0;
  const mx = moving.left + dx;
  const my = moving.top + dy;

  const guides: Guide[] = [];
  if (x) {
    const extent = crossExtent('y', mx, my, moving, x, others, page);
    guides.push({ axis: 'x', pos: x.pos, from: extent.from, to: extent.to });
  }
  if (y) {
    const extent = crossExtent('x', mx, my, moving, y, others, page);
    guides.push({ axis: 'y', pos: y.pos, from: extent.from, to: extent.to });
  }
  return { dx, dy, guides };
}

/**
 * Best single-axis snap: smallest |target - moving| <= threshold, with
 * tie-breaks (page first, others in order, moving centre/start/end).
 * Returns {offset, pos, source, index} or null when nothing matches.
 */
function snapAxis(axis: Axis, moving: Rect, others: Rect[] | null | undefined, page: Size | null | undefined, threshold: number, extra?: number[] | null): SnapCandidate | null {
  const isX = axis === 'x';
  const mStart = isX ? moving.left : moving.top;
  const mSize = isX ? moving.width : moving.height;
  const movingSides = [
    { rank: 0, pos: mStart + mSize / 2 }, // centre
    { rank: 1, pos: mStart },             // start
    { rank: 2, pos: mStart + mSize },     // end
  ];

  let best: SnapCandidate | null = null;

  const consider = (target: number, mPos: number, sourceRank: number, movingRank: number, targetRank: number, source: "page" | "guide" | "other", index: number | null): void => {
    const diff = Math.abs(target - mPos);
    if (diff > threshold) return;
    const cand = {
      diff, sourceRank, movingRank, targetRank,
      offset: target - mPos, pos: target, source, index,
    };
    if (!best || better(cand, best)) best = cand;
  };

  if (page) {
    const size = isX ? page.width : page.height;
    const sides = [0, size / 2, size]; // start, centre, end
    for (let t = 0; t < 3; t++) {
      for (const ms of movingSides) {
        consider(sides[t], ms.pos, 0, ms.rank, t, 'page', null);
      }
    }
  }

  if (extra) {
    for (let g = 0; g < extra.length; g++) {
      for (const ms of movingSides) {
        consider(extra[g], ms.pos, 1, ms.rank, g, 'guide', g);
      }
    }
  }

  const list = others || [];
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    const oStart = isX ? o.left : o.top;
    const oSize = isX ? o.width : o.height;
    const sides = [oStart, oStart + oSize / 2, oStart + oSize];
    for (let t = 0; t < 3; t++) {
      for (const ms of movingSides) {
        consider(sides[t], ms.pos, i + 2, ms.rank, t, 'other', i);
      }
    }
  }

  return best;
}

function better(a: SnapCandidate, b: SnapCandidate): boolean {
  if (a.diff !== b.diff) return a.diff < b.diff;
  if (a.sourceRank !== b.sourceRank) return a.sourceRank < b.sourceRank;
  if (a.movingRank !== b.movingRank) return a.movingRank < b.movingRank;
  return a.targetRank < b.targetRank;
}

/**
 * Extent along `extentAxis` ('x' or 'y') covering the snapped moving rect
 * and the matched rect (page: 0 and its size).
 */
function crossExtent(extentAxis: Axis, mx: number, my: number, moving: Rect, snap: SnapCandidate, others: Rect[] | null | undefined, page: Size | null | undefined): { from: number; to: number } {
  const isY = extentAxis === 'y';
  const mStart = isY ? my : mx;
  const mEnd = mStart + (isY ? moving.height : moving.width);
  let oStart: number;
  let oEnd: number;
  if (snap.source === 'page' || snap.source === 'guide') {
    oStart = 0;
    oEnd = page ? (isY ? page.height : page.width) : mEnd;
  } else {
    const o = others![snap.index!];
    oStart = isY ? o.top : o.left;
    oEnd = oStart + (isY ? o.height : o.width);
  }
  return { from: Math.min(mStart, oStart), to: Math.max(mEnd, oEnd) };
}

/**
 * Align `rects` by `mode` (left, center, right, top, middle, bottom)
 * against their bounding box, or against `page` when given. Returns
 * {left, top} per rect in the same order. No page and one rect returns
 * it unchanged.
 * @param {{left:number,top:number,width:number,height:number}[]} rects
 * @param {'left'|'center'|'right'|'top'|'middle'|'bottom'} mode
 * @param {{width:number,height:number}} [page]
 * @returns {{left:number,top:number}[]}
 */
export function alignRects(rects: Rect[], mode: string, page?: Size | null): Pos[] {
  if (!page && rects.length <= 1) {
    return rects.map(r => ({ left: r.left, top: r.top }));
  }

  const ref = page
    ? { left: 0, top: 0, width: page.width, height: page.height }
    : boundingBox(rects);

  const centreX = ref.left + ref.width / 2;
  const centreY = ref.top + ref.height / 2;
  const right = ref.left + ref.width;
  const bottom = ref.top + ref.height;

  return rects.map(r => {
    const left = r.left;
    const top = r.top;
    if (mode === 'left') return { left: ref.left, top };
    if (mode === 'right') return { left: right - r.width, top };
    if (mode === 'center') return { left: centreX - r.width / 2, top };
    if (mode === 'top') return { left, top: ref.top };
    if (mode === 'bottom') return { left, top: bottom - r.height };
    if (mode === 'middle') return { left, top: centreY - r.height / 2 };
    return { left, top };
  });
}

function boundingBox(rects: Rect[]): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    if (r.left < left) left = r.left;
    if (r.top < top) top = r.top;
    const rRight = r.left + r.width;
    const rBottom = r.top + r.height;
    if (rRight > right) right = rRight;
    if (rBottom > bottom) bottom = rBottom;
  }
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Distribute `rects` along `axis` ('x' or 'y') with equal gaps between
 * neighbours sorted by start then original index. First and last stay,
 * gaps may be negative, fewer than 3 rects unchanged. Returns {left, top}
 * per rect in the original order.
 * @param {{left:number,top:number,width:number,height:number}[]} rects
 * @param {'x'|'y'} axis
 * @returns {{left:number,top:number}[]}
 */
export function distributeRects(rects: Rect[], axis: string): Pos[] {
  const isX = axis === 'x';
  const n = rects.length;
  const result = rects.map(r => ({ left: r.left, top: r.top }));
  if (n < 3) return result;

  const order = rects
    .map((r, i) => ({ i, start: isX ? r.left : r.top, size: isX ? r.width : r.height }))
    .sort((a, b) => a.start - b.start || a.i - b.i);

  const first = order[0];
  const last = order[n - 1];
  let sum = 0;
  for (let k = 0; k < n - 1; k++) sum += order[k].size;
  const gap = (last.start - first.start - sum) / (n - 1);

  let pos = first.start;
  for (let k = 0; k < n; k++) {
    const item = order[k];
    const value = k === 0 || k === n - 1 ? item.start : pos;
    if (isX) result[item.i].left = value;
    else result[item.i].top = value;
    pos += item.size + gap;
  }
  return result;
}

/**
 * Snap `angle` to the nearest multiple of `step` when within `threshold`
 * degrees; otherwise leave it unchanged. Result is normalised to
 * 0 <= a < 360 in both cases.
 * @param {number} angle
 * @param {number} step
 * @param {number} threshold
 * @returns {number}
 */
export function snapAngle(angle: number, step: number, threshold: number): number {
  let result = angle;
  if (step > 0) {
    const multiple = Math.round(angle / step) * step;
    if (Math.abs(angle - multiple) <= threshold) result = multiple;
  }
  return ((result % 360) + 360) % 360;
}

/**
 * Fit `w` by `h` inside `maxW` by `maxH`, keeping the ratio and never
 * enlarging (scale <= 1). Returns {width, height, scale}.
 * @param {number} w
 * @param {number} h
 * @param {number} maxW
 * @param {number} maxH
 * @returns {{width:number,height:number,scale:number}}
 */
export function fitRect(w: number, h: number, maxW: number, maxH: number): FitResult {
  let scale = 1;
  if (w > 0) scale = Math.min(scale, maxW / w);
  if (h > 0) scale = Math.min(scale, maxH / h);
  scale = Math.min(scale, 1);
  return { width: w * scale, height: h * scale, scale };
}
