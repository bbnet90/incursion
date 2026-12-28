import type { XY } from "./types.ts"

/**
 * Shape identifiers in display order.
 * @type {string[]}
 */
export const SHAPES: string[] = [
  'line',
  'curve',
  'oval',
  'rect',
  'roundrect',
  'triangle',
  'righttriangle',
  'diamond',
  'pentagon',
  'hexagon',
  'arrow-right',
  'arrow-left',
  'arrow-up',
  'arrow-down',
  'star4',
  'star5',
  'star6',
  'callout-rect',
  'callout-oval',
  'callout-cloud',
  'heart',
  'lightning',
];

/**
 * Format a finite number with at most 2 decimals, never exponent or NaN.
 * @param {number} n
 * @returns {string}
 */
function fmt(n: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  const v = Math.round(n * 100) / 100;
  if (v === 0) return '0';
  let s = String(v);
  if (/[eE]/.test(s)) {
    // Expand exponent notation for large/small finite values.
    const neg = v < 0;
    const abs = Math.abs(v);
    s = abs.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 2 });
    if (neg) s = '-' + s;
  }
  return s;
}

/**
 * Clamp a number to an interval.
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Normalize points so their bounding box maps exactly onto 0..w by 0..h.
 * @param {{x:number,y:number}[]} points
 * @param {number} w
 * @param {number} h
 * @returns {{x:number,y:number}[]}
 */
function fitPoints(points: XY[], w: number, h: number): XY[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const dx = maxX - minX;
  const dy = maxY - minY;
  return points.map((p) => ({
    x: dx === 0 ? 0 : ((p.x - minX) / dx) * w,
    y: dy === 0 ? 0 : ((p.y - minY) / dy) * h,
  }));
}

/**
 * Generate a regular polygon with unit radius.
 * @param {number} n
 * @param {number} startAngle
 * @returns {{x:number,y:number}[]}
 */
function regularPoints(n: number, startAngle: number): XY[] {
  const pts: XY[] = [];
  const step = (Math.PI * 2) / n;
  for (let i = 0; i < n; i++) {
    const a = startAngle + i * step;
    pts.push({ x: Math.cos(a), y: Math.sin(a) });
  }
  return pts;
}

/**
 * Generate a star with alternating outer and inner points.
 * @param {number} n
 * @param {number} innerRatio
 * @returns {{x:number,y:number}[]}
 */
function starPoints(n: number, innerRatio: number): XY[] {
  const pts: XY[] = [];
  const step = (Math.PI * 2) / n;
  const start = -Math.PI / 2;
  for (let i = 0; i < n; i++) {
    const a = start + i * step;
    pts.push({ x: Math.cos(a), y: Math.sin(a) });
    const b = start + (i + 0.5) * step;
    pts.push({ x: Math.cos(b) * innerRatio, y: Math.sin(b) * innerRatio });
  }
  return pts;
}

/**
 * Build the cloud callout path with smooth lobes and a bottom tail.
 * @param {number} W
 * @param {number} H
 * @returns {string}
 */
function cloudPath(W: number, H: number): string {
  const bodyH = H * 0.75;
  const cx = W / 2;
  const cy = bodyH / 2;
  const rx = W / 2;
  const ry = bodyH / 2;
  const BL = { x: W * 0.4, y: bodyH };
  const BR = { x: W * 0.58, y: bodyH };
  const peakAngles = [135, 180, 225, 270, 315, 0, 45];
  const valleyAngles = [157.5, 202.5, 247.5, 292.5, 337.5, 22.5, 67.5];
  const inner = 0.78;
  const pts = [BL];
  for (let i = 0; i < peakAngles.length; i++) {
    const pa = (peakAngles[i] * Math.PI) / 180;
    pts.push({ x: cx + rx * Math.cos(pa), y: cy + ry * Math.sin(pa) });
    const va = (valleyAngles[i] * Math.PI) / 180;
    pts.push({
      x: cx + rx * inner * Math.cos(va),
      y: cy + ry * inner * Math.sin(va),
    });
  }
  pts.push(BR);

  let d = `M ${fmt(BL.x)} ${fmt(BL.y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const prev = i > 0 ? pts[i - 1] : p0;
    const next = i + 2 < pts.length ? pts[i + 2] : p1;
    const c1x = clamp(p0.x + (p1.x - prev.x) / 6, 0, W);
    const c1y = clamp(p0.y + (p1.y - prev.y) / 6, 0, bodyH);
    const c2x = clamp(p1.x - (next.x - p0.x) / 6, 0, W);
    const c2y = clamp(p1.y - (next.y - p0.y) / 6, 0, bodyH);
    d +=
      ` C ${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)}` +
      ` ${fmt(p1.x)} ${fmt(p1.y)}`;
  }
  d += ` L ${fmt(W * 0.3)} ${fmt(H)} Z`;
  return d;
}

/**
 * Convert a list of points into an absolute SVG path string.
 * @param {{x:number,y:number}[]} points
 * @param {boolean} [closed]
 * @returns {string}
 */
export function polygonPath(points: XY[], closed?: boolean): string {
  if (!Array.isArray(points) || points.length < 2) return '';
  let d = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${fmt(points[i].x)} ${fmt(points[i].y)}`;
  }
  if (closed) d += ' Z';
  return d;
}

/**
 * Return an SVG path `d` string for a shape filling the box 0,0..w,h.
 * @param {string} id One of SHAPES.
 * @param {number} w Box width (values below 1 are treated as 1).
 * @param {number} h Box height (values below 1 are treated as 1).
 * @returns {string}
 * @throws {RangeError} When id is unknown.
 */
export function shapePath(id: string, w: number, h: number): string {
  const W = Number.isFinite(w) && w >= 1 ? w : 1;
  const H = Number.isFinite(h) && h >= 1 ? h : 1;

  switch (id) {
    case 'line':
      return `M 0 0 L ${fmt(W)} ${fmt(H)}`;

    case 'curve':
      return (
        `M 0 ${fmt(H)}` +
        ` C ${fmt(W * 0.33)} ${fmt(H * 0.1)}` +
        ` ${fmt(W * 0.67)} ${fmt(H * 0.9)}` +
        ` ${fmt(W)} 0`
      );

    case 'oval': {
      const cx = W / 2;
      const cy = H / 2;
      const kx = cx * 0.5522847498307936;
      const ky = cy * 0.5522847498307936;
      return (
        `M 0 ${fmt(cy)}` +
        ` C 0 ${fmt(cy - ky)} ${fmt(cx - kx)} 0 ${fmt(cx)} 0` +
        ` C ${fmt(cx + kx)} 0 ${fmt(W)} ${fmt(cy - ky)} ${fmt(W)} ${fmt(cy)}` +
        ` C ${fmt(W)} ${fmt(cy + ky)} ${fmt(cx + kx)} ${fmt(H)} ${fmt(cx)} ${fmt(H)}` +
        ` C ${fmt(cx - kx)} ${fmt(H)} 0 ${fmt(cy + ky)} 0 ${fmt(cy)} Z`
      );
    }

    case 'rect':
      return `M 0 0 L ${fmt(W)} 0 L ${fmt(W)} ${fmt(H)} L 0 ${fmt(H)} Z`;

    case 'roundrect': {
      const r = Math.min(W, H) * 0.15;
      return (
        `M ${fmt(r)} 0 L ${fmt(W - r)} 0` +
        ` Q ${fmt(W)} 0 ${fmt(W)} ${fmt(r)}` +
        ` L ${fmt(W)} ${fmt(H - r)}` +
        ` Q ${fmt(W)} ${fmt(H)} ${fmt(W - r)} ${fmt(H)}` +
        ` L ${fmt(r)} ${fmt(H)}` +
        ` Q 0 ${fmt(H)} 0 ${fmt(H - r)}` +
        ` L 0 ${fmt(r)}` +
        ` Q 0 0 ${fmt(r)} 0 Z`
      );
    }

    case 'triangle':
      return (
        `M ${fmt(W / 2)} 0 L ${fmt(W)} ${fmt(H)} L 0 ${fmt(H)} Z`
      );

    case 'righttriangle':
      return `M 0 0 L ${fmt(W)} ${fmt(H)} L 0 ${fmt(H)} Z`;

    case 'diamond':
      return (
        `M ${fmt(W / 2)} 0 L ${fmt(W)} ${fmt(H / 2)}` +
        ` L ${fmt(W / 2)} ${fmt(H)} L 0 ${fmt(H / 2)} Z`
      );

    case 'pentagon': {
      const pts = fitPoints(regularPoints(5, -Math.PI / 2), W, H);
      return polygonPath(pts, true);
    }

    case 'hexagon': {
      const pts = fitPoints(regularPoints(6, 0), W, H);
      return polygonPath(pts, true);
    }

    case 'arrow-right':
      return (
        `M 0 ${fmt(H * 0.3)} L ${fmt(W * 0.55)} ${fmt(H * 0.3)}` +
        ` L ${fmt(W * 0.55)} 0 L ${fmt(W)} ${fmt(H * 0.5)}` +
        ` L ${fmt(W * 0.55)} ${fmt(H)} L ${fmt(W * 0.55)} ${fmt(H * 0.7)}` +
        ` L 0 ${fmt(H * 0.7)} Z`
      );

    case 'arrow-left':
      return (
        `M ${fmt(W)} ${fmt(H * 0.3)} L ${fmt(W * 0.45)} ${fmt(H * 0.3)}` +
        ` L ${fmt(W * 0.45)} 0 L 0 ${fmt(H * 0.5)}` +
        ` L ${fmt(W * 0.45)} ${fmt(H)} L ${fmt(W * 0.45)} ${fmt(H * 0.7)}` +
        ` L ${fmt(W)} ${fmt(H * 0.7)} Z`
      );

    case 'arrow-up':
      return (
        `M ${fmt(W * 0.3)} ${fmt(H)} L ${fmt(W * 0.3)} ${fmt(H * 0.45)}` +
        ` L 0 ${fmt(H * 0.45)} L ${fmt(W * 0.5)} 0` +
        ` L ${fmt(W)} ${fmt(H * 0.45)} L ${fmt(W * 0.7)} ${fmt(H * 0.45)}` +
        ` L ${fmt(W * 0.7)} ${fmt(H)} Z`
      );

    case 'arrow-down':
      return (
        `M ${fmt(W * 0.5)} ${fmt(H)} L 0 ${fmt(H * 0.55)}` +
        ` L ${fmt(W * 0.3)} ${fmt(H * 0.55)} L ${fmt(W * 0.3)} 0` +
        ` L ${fmt(W * 0.7)} 0 L ${fmt(W * 0.7)} ${fmt(H * 0.55)}` +
        ` L ${fmt(W)} ${fmt(H * 0.55)} Z`
      );

    case 'star4': {
      const pts = fitPoints(starPoints(4, 0.38), W, H);
      return polygonPath(pts, true);
    }

    case 'star5': {
      const pts = fitPoints(starPoints(5, 0.4), W, H);
      return polygonPath(pts, true);
    }

    case 'star6': {
      const pts = fitPoints(starPoints(6, 0.5), W, H);
      return polygonPath(pts, true);
    }

    case 'callout-rect': {
      const by = H * 0.75;
      return (
        `M 0 0 L ${fmt(W)} 0 L ${fmt(W)} ${fmt(by)}` +
        ` L ${fmt(W * 0.35)} ${fmt(by)} L ${fmt(W * 0.2)} ${fmt(H)}` +
        ` L ${fmt(W * 0.25)} ${fmt(by)} L 0 ${fmt(by)} Z`
      );
    }

    case 'callout-oval': {
      const cx = W / 2;
      const cy = H * 0.375;
      const kx = (W / 2) * 0.5522847498307936;
      const ky = (H * 0.375) * 0.5522847498307936;
      const by = H * 0.75;
      return (
        `M 0 ${fmt(cy)}` +
        ` C 0 ${fmt(cy - ky)} ${fmt(cx - kx)} 0 ${fmt(cx)} 0` +
        ` C ${fmt(cx + kx)} 0 ${fmt(W)} ${fmt(cy - ky)} ${fmt(W)} ${fmt(cy)}` +
        ` C ${fmt(W)} ${fmt(cy + ky)} ${fmt(cx + kx)} ${fmt(by)} ${fmt(cx)} ${fmt(by)}` +
        ` L ${fmt(W * 0.36)} ${fmt(by)} L ${fmt(W * 0.32)} ${fmt(H)}` +
        ` L ${fmt(W * 0.24)} ${fmt(by)}` +
        ` C ${fmt(W * 0.1)} ${fmt(by)} 0 ${fmt(cy + ky)} 0 ${fmt(cy)} Z`
      );
    }

    case 'callout-cloud':
      return cloudPath(W, H);

    case 'heart': {
      const cx = W / 2;
      return (
        `M ${fmt(cx)} ${fmt(H)}` +
        ` C ${fmt(W * 0.2)} ${fmt(H * 0.72)} 0 ${fmt(H * 0.48)} 0 ${fmt(H * 0.27)}` +
        ` C 0 ${fmt(H * 0.1)} ${fmt(W * 0.12)} 0 ${fmt(W * 0.25)} 0` +
        ` C ${fmt(W * 0.38)} 0 ${fmt(W * 0.5)} ${fmt(H * 0.08)} ${fmt(cx)} ${fmt(H * 0.22)}` +
        ` C ${fmt(cx)} ${fmt(H * 0.08)} ${fmt(W * 0.62)} 0 ${fmt(W * 0.75)} 0` +
        ` C ${fmt(W * 0.88)} 0 ${fmt(W)} ${fmt(H * 0.1)} ${fmt(W)} ${fmt(H * 0.27)}` +
        ` C ${fmt(W)} ${fmt(H * 0.48)} ${fmt(W * 0.8)} ${fmt(H * 0.72)} ${fmt(cx)} ${fmt(H)} Z`
      );
    }

    case 'lightning': {
      const raw = [
        { x: 0.65, y: 0 },
        { x: 0.15, y: 0.55 },
        { x: 0.42, y: 0.55 },
        { x: 0.28, y: 1 },
        { x: 0.85, y: 0.4 },
        { x: 0.58, y: 0.4 },
      ];
      const pts = fitPoints(raw, W, H);
      return polygonPath(pts, true);
    }

    default:
      throw new RangeError(`Unknown shape id: ${id}`);
  }
}
