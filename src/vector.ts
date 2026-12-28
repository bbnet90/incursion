// Everything that is not a text or a photo stays sharp at every zoom: brush strokes are painted again from their points,
// the eraser and the scissors keep lines instead of pixels, and the working copy of an object covers only the part in view.
import { ActiveSelection, FabricImage, FabricObject, Group, IText, Path, Point, StaticCanvas, classRegistry, util } from "fabric"
import type { TMat2D } from "fabric"
import { paintStroke, strokeReach } from "./brushes.ts"
import type { StrokeSpec } from "./brushes.ts"
import { paintTint } from "./gradient.ts"
import type { Cut } from "./types.ts"

export const STAMPED = new Set(["crayon", "charcoal", "drybrush", "spray", "airbrush", "watercolor", "neon", "sketch", "confetti"])
export const MAX_CUTS = 200
const MAX_POINTS = 50000

// ---- brush strokes ----
export class BrushStroke extends FabricObject {
    static override type = "BrushStroke"
    declare spec: StrokeSpec
    declare middle: Point // of the points, on the page where it was drawn

    constructor(options: Partial<FabricObject> & { spec: StrokeSpec }) {
        const { spec } = options, reach = strokeReach(spec.brush, spec.size)
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
        for (const { x, y } of spec.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
        super({ left: x0 - reach, top: y0 - reach, ...options, width: x1 - x0 + reach * 2, height: y1 - y0 + reach * 2, strokeWidth: 0, fill: null } as object)
        this.middle = new Point((x0 + x1) / 2, (y0 + y1) / 2)
    }

    // The brushes set their own transparency and clear parts: only on a canvas of their own.
    override needsItsOwnCache(): boolean { return true }

    override _render(ctx: CanvasRenderingContext2D): void {
        ctx.save()
        ctx.translate(-this.middle.x, -this.middle.y)
        paintStroke(ctx, this.spec)
        ctx.restore()
        if (this.tint) paintTint(ctx, this.tint, -this.width / 2, -this.height / 2, this.width, this.height)
    }

    // Thousands of dots would make a huge file: in an SVG a stroke is a picture with plenty of pixels.
    override _toSVG(): string[] {
        const { width, height } = this, scale = Math.min(4, 4096 / Math.max(width, height)), el = document.createElement("canvas")
        el.width = Math.max(1, Math.round(width * scale))
        el.height = Math.max(1, Math.round(height * scale))
        const g = el.getContext("2d")!
        g.scale(el.width / width, el.height / height)
        g.translate(width / 2, height / 2)
        this._render(g)
        return [`<image x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" preserveAspectRatio="none" xlink:href="${el.toDataURL()}"/>\n`]
    }
}
classRegistry.setClass(BrushStroke)

const HEX = /^#[0-9a-f]{6}$/i
const finite = (...list: unknown[]): boolean => list.every(v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e6)
export function safeStroke(v: unknown): StrokeSpec | null {
    const s = v as StrokeSpec
    if (!s || !STAMPED.has(s.brush) || !finite(s.size, s.seed % 1e6) || s.size <= 0 || s.size > 400 || ![s.color, s.color1, s.color2].every(c => HEX.test(c))) return null
    if (!Array.isArray(s.points) || !s.points.length || s.points.length > MAX_POINTS || !s.points.every(p => p && finite(p.x, p.y))) return null
    return { brush: s.brush, size: s.size, color: s.color, color1: s.color1, color2: s.color2, seed: s.seed, points: s.points.map(({ x, y }) => ({ x, y })) }
}

// ---- parts taken away by the eraser or the scissors ----
export function safeCuts(v: unknown): Cut[] | undefined {
    if (!Array.isArray(v)) return undefined
    const list = v.filter((c: Cut) => c && typeof c.d === "string" && /^[MLQCZ\d\s.,eE+-]+$/i.test(c.d) && Array.isArray(c.at) && c.at.length === 6 && finite(...c.at) && finite(c.width) && c.width >= 0)
        .slice(0, MAX_CUTS).map(({ d, at, width, keep }: Cut): Cut => ({ d, at, width, ...(keep ? { keep: true } : {}) }))
    return list.length ? list : undefined
}

/** The parts of an object that can be cut as lines, or null when a text or a photo is among them. */
export function cuttable(o: FabricObject): FabricObject[] | null {
    if (o instanceof ActiveSelection || o instanceof FabricImage || o instanceof IText || o.clipPath) return null
    if (!(o instanceof Group)) return (o.cuts?.length ?? 0) < MAX_CUTS ? [o] : null
    const parts = o.getObjects().map(cuttable)
    return parts.every(Boolean) ? parts.flat() as FabricObject[] : null
}

// `d` is in page coordinates. Kept with the way back from the page, the cut moves, turns and grows with the object.
export function cut(o: FabricObject, d: string, width: number, keep = false): void {
    o.cuts = [...(o.cuts ?? []), { d, at: util.invertTransform(o.calcTransformMatrix()), width, ...(keep ? { keep } : {}) }]
    o.dirty = true
    for (let g = o.group; g; g = g.group) g.dirty = true
}

/** Nothing left to see */
export function isEmpty(o: FabricObject): boolean {
    const { width, height } = o.getBoundingRect(), opacity = o.opacity
    o.opacity = 1
    try {
        const el = o.toCanvasElement({ multiplier: Math.min(1, 500 / Math.max(width, height, 1)), enableRetinaScaling: false, withoutShadow: true })
        const { data } = el.getContext("2d")!.getImageData(0, 0, el.width, el.height)
        for (let i = 3; i < data.length; i += 4) if (data[i] > 8) return false
        return true
    } finally { o.opacity = opacity }
}

const lines = new Map<string, Path2D>()
const drawObject = FabricObject.prototype.drawObject
FabricObject.prototype.drawObject = function (this: FabricObject, ctx, forClipping, context) {
    drawObject.call(this, ctx, forClipping, context)
    for (const { d, at, width, keep } of this.cuts ?? []) {
        ctx.save()
        ctx.globalAlpha = 1
        ctx.shadowColor = "transparent"
        ctx.globalCompositeOperation = keep ? "destination-in" : "destination-out"
        ctx.fillStyle = ctx.strokeStyle = "#000"
        ctx.setLineDash([])
        ctx.transform(...(at as TMat2D))
        const path = lines.get(d) ?? new Path2D(d)
        if (lines.size > 1000) lines.clear()
        lines.set(d, path)
        if (width) { ctx.lineWidth = width; ctx.lineCap = ctx.lineJoin = "round"; ctx.stroke(path) } else ctx.fill(path)
        ctx.restore()
    }
}
const ownCache = FabricObject.prototype.needsItsOwnCache
FabricObject.prototype.needsItsOwnCache = function (this: FabricObject): boolean { return Boolean(this.cuts) || ownCache.call(this) }

let masks = 0
/** The drawing inside an object's <g>, without its cut parts */
export function cutSVG(o: FabricObject, inside: string): string {
    const m = Math.max(o.width, o.height) * 2 + o.strokeWidth * 4 + 100
    for (const { d, at, width, keep } of o.cuts ?? []) {
        const id = "cut" + masks++, [back, front] = keep ? ["#000", "#fff"] : ["#fff", "#000"]
        const look = width ? `fill="none" stroke="${front}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"` : `fill="${front}"`
        inside = `<mask id="${id}" maskUnits="userSpaceOnUse" x="${-m}" y="${-m}" width="${m * 2}" height="${m * 2}"><rect x="${-m}" y="${-m}" width="${m * 2}" height="${m * 2}" fill="${back}"/><path transform="matrix(${at.join(" ")})" d="${d}" ${look}/></mask>\n<g mask="url(#${id})">\n${inside}</g>\n`
    }
    return inside
}

// ---- working copies ----
// Fabric paints an object on a canvas of its own and makes that smaller than needed when it would get large: then it looks
// blurry. Here such a copy covers only what is in view, plus a margin for moving around, with all the pixels it needs.
const LIMIT = 2_000_000, SIDE = 4096, MARGIN = .35, REST = 140
interface Area { x0: number; y0: number; x1: number; y1: number }
interface Lod { zoomX: number; zoomY: number; area: Area; all: boolean }
type Cached = FabricObject & { _lod?: Lod; _cacheCanvas?: HTMLCanvasElement; _cacheContext: CanvasRenderingContext2D | null }
type Watched = StaticCanvas & { exporting?: unknown; movedAt?: number; restTimer?: ReturnType<typeof setTimeout> }

const setView = StaticCanvas.prototype.setViewportTransform
StaticCanvas.prototype.setViewportTransform = function (this: Watched, m: TMat2D) {
    const now = this.viewportTransform
    if (m[0] !== now[0]) {
        // While zooming the copies are only stretched. Once it rests they are painted again.
        this.movedAt = performance.now()
        clearTimeout(this.restTimer)
        this.restTimer = setTimeout(() => { if (!this.destroyed) this.requestRenderAll() }, REST + 20)
    }
    return setView.call(this, m)
}

const inside = (a: Area, b: Area): boolean => a.x0 >= b.x0 - .01 && a.y0 >= b.y0 - .01 && a.x1 <= b.x1 + .01 && a.y1 <= b.y1 + .01
const mapArea = (a: Area, m: TMat2D): Area => {
    const p = [[a.x0, a.y0], [a.x1, a.y0], [a.x0, a.y1], [a.x1, a.y1]].map(([x, y]) => util.transformPoint(new Point(x, y), m))
    const xs = p.map(q => q.x), ys = p.map(q => q.y)
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}
const usual = FabricObject.prototype._updateCacheCanvas
// Half steps between powers of two, so that slow brushes are not painted again for every small change of the zoom
const step = (zoom: number): number => 2 ** (Math.ceil(Math.log2(zoom) * 2 - .001) / 2)

FabricObject.prototype._updateCacheCanvas = function (this: Cached): boolean {
    const canvas = this.canvas as Watched | undefined, el = this._cacheCanvas, ctx = this._cacheContext
    const brush = this instanceof BrushStroke
    if (!canvas || !el || !ctx || this instanceof FabricImage || this instanceof IText) return usual.call(this)
    const need = this._getCacheCanvasDimensions()
    let { zoomX, zoomY } = need
    const large = need.width * need.height > LIMIT || need.width > SIDE || need.height > SIDE
    if (!large && !brush) {
        if (this._lod) { this._lod = undefined; this.zoomX = 0 } // so that it is set up again
        return usual.call(this)
    }
    if (!(zoomX > 0 && zoomY > 0)) return usual.call(this)
    if (brush) { zoomX = step(zoomX); zoomY = step(zoomY) }
    const w = need.x / need.zoomX, h = need.y / need.zoomY, whole: Area = { x0: -w / 2 - 1 / zoomX, y0: -h / 2 - 1 / zoomY, x1: w / 2 + 1 / zoomX, y1: h / 2 + 1 / zoomY }
    // In a group: what the group's own copy covers. Otherwise what the window shows.
    let copy = this.group as (Group & Cached) | undefined, way = this.calcTransformMatrix(true)
    while (copy && !copy.ownCaching) { way = util.multiplyTransformMatrices(copy.calcTransformMatrix(true), way); copy = copy.group as (Group & Cached) | undefined }
    let seen = whole
    if (copy) { if (copy._lod) seen = mapArea(copy._lod.area, util.invertTransform(way)) }
    else seen = mapArea({ x0: 0, y0: 0, x1: canvas.width, y1: canvas.height }, util.invertTransform(util.multiplyTransformMatrices(canvas.viewportTransform, this.calcTransformMatrix())))
    const clip = (a: Area): Area => ({ x0: Math.max(whole.x0, a.x0), y0: Math.max(whole.y0, a.y0), x1: Math.min(whole.x1, a.x1), y1: Math.min(whole.y1, a.y1) })
    const wanted = clip(seen), old = this._lod
    if (wanted.x1 <= wanted.x0 || wanted.y1 <= wanted.y0) return false // nothing of it is in view
    // What a group has painted into its copy stays there: no waiting for that.
    const resting = copy || canvas.exporting || performance.now() - (canvas.movedAt ?? -1e4) > REST
    if (old && (old.all || inside(wanted, old.area)) && ((old.zoomX === zoomX && old.zoomY === zoomY) || !resting)) return false
    const fits = (a: Area): boolean => (a.x1 - a.x0) * zoomX * (a.y1 - a.y0) * zoomY <= LIMIT && (a.x1 - a.x0) * zoomX <= SIDE && (a.y1 - a.y0) * zoomY <= SIDE
    let area = whole
    if (!fits(whole)) {
        const mx = copy || canvas.exporting ? 0 : (wanted.x1 - wanted.x0) * MARGIN, my = copy || canvas.exporting ? 0 : (wanted.y1 - wanted.y0) * MARGIN
        area = clip({ x0: wanted.x0 - mx, y0: wanted.y0 - my, x1: wanted.x1 + mx, y1: wanted.y1 + my })
    }
    // Far beyond any screen, only for huge downloads: less sharp is better than no memory left.
    const pixels = (area.x1 - area.x0) * zoomX * (area.y1 - area.y0) * zoomY, shrink = Math.min(1, Math.sqrt(40_000_000 / pixels), 16000 / ((area.x1 - area.x0) * zoomX), 16000 / ((area.y1 - area.y0) * zoomY))
    const sx = zoomX * shrink, sy = zoomY * shrink
    // On whole pixels, or the copy would be a little soft
    const px = Math.floor(area.x0 * sx), py = Math.floor(area.y0 * sy)
    el.width = Math.max(1, Math.ceil(area.x1 * sx) - px)
    el.height = Math.max(1, Math.ceil(area.y1 * sy) - py)
    this.cacheTranslationX = -px
    this.cacheTranslationY = -py
    ctx.setTransform(sx, 0, 0, sy, -px, -py)
    this.zoomX = sx
    this.zoomY = sy
    this._lod = { zoomX, zoomY, area, all: area === whole }
    return true
}

const drop = FabricObject.prototype._removeCacheCanvas
FabricObject.prototype._removeCacheCanvas = function (this: Cached): void { this._lod = undefined; drop.call(this) }
const create = FabricObject.prototype._createCacheCanvas
FabricObject.prototype._createCacheCanvas = function (this: Cached): void { this._lod = undefined; create.call(this) }
const copies = FabricObject.prototype as unknown as { drawCacheOnCanvas(this: Cached, ctx: CanvasRenderingContext2D): void }
const show = copies.drawCacheOnCanvas
copies.drawCacheOnCanvas = function (ctx) {
    show.call(this, ctx)
    // A download can need very large copies. They are not kept.
    if ((this.canvas as Watched | undefined)?.exporting && this._lod && this._cacheCanvas!.width * this._cacheCanvas!.height > LIMIT * 2) this._removeCacheCanvas()
}

// Fabric draws every object to a canvas of its own first. For a simple outline that is about ten times slower than
// drawing it directly. Only where the two look different (see-through fill with an outline, shadow) is it still needed.
const cached = Path.prototype.shouldCache
Path.prototype.shouldCache = function (this: Path): boolean {
    const plain = this.path.length < 200 && !this.shadow && (this.opacity === 1 || !this.hasFill() || !this.hasStroke())
    if (!plain) return cached.call(this)
    this.ownCaching = this.needsItsOwnCache()
    return this.ownCaching
}
