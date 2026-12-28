// Colours that flow into each other: two or more, from the middle, in a straight line at any angle, or along a line that turns.
// On the page it is a Blend; on a shape a Fabric gradient, or a Flow when it has an angle of its own.
import { FabricObject, Gradient, IText, Point, classRegistry } from "fabric"
import type { Background, Blend, Direction, Stop, Tint, Turn, XY } from "./types.ts"

interface GradientLike {
    colorStops: { offset: number; color: string }[]
    coords: { x1: number; y1: number; x2: number; y2: number }
    type?: string
}

// Start and end as parts of the width and height. "out" goes from the middle to the edges.
export const DIRECTIONS: Record<Direction, [number, number, number, number]> = { down: [0, 0, 0, 1], right: [0, 0, 1, 0], "down-right": [0, 0, 1, 1], "up-right": [0, 1, 1, 0], out: [.5, .5, .5, .5] }
export const GRADIENTS: string[][] = [["#ffd21f", "#e4572e"], ["#f5b5d0", "#c9b6ff"], ["#9adbe8", "#1677c9"], ["#d9f24b", "#2e9e5b"],
    ["#0b7a5c", "#1d2a44"], ["#ffc9a9", "#b3261e"], ["#ffffff", "#d5d9dc"], ["#5f6368", "#000000"],
    ["#ffd21f", "#ff5c8a", "#5b2bd6"], ["#1d2a44", "#c4574a", "#ffc53d"], ["#7ae7c7", "#1677c9", "#1a103c"], ["#e4002b", "#ffd21f", "#2e9e5b", "#1677c9"]]
export const MAX_STOPS = 12
export const MAX_TURNS = 8

const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i // with two more digits it is see-through
const isSpec = (v: unknown): v is Blend => Boolean(v) && HEX.test((v as Blend).from) && HEX.test((v as Blend).to) && Object.hasOwn(DIRECTIONS, (v as Blend).direction)
const part = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1
const round = (angle: number): number => ((angle % 360) + 360) % 360

/** A copy with only what is allowed. Anything odd in the extra parts of a file is left out. */
export function cleanBlend(v: unknown): Blend | null {
    if (!isSpec(v)) return null
    const out: Blend = { from: v.from, to: v.to, direction: v.direction }
    const stops = Array.isArray(v.stops) ? v.stops.filter(s => s && part(s.at) && HEX.test(s.color)).slice(0, MAX_STOPS).map(({ at, color }) => ({ at, color })).sort((a, b) => a.at - b.at) : []
    if (stops.length > 2 || (stops.length === 2 && (stops[0].at > 0 || stops[1].at < 1))) Object.assign(out, { from: stops[0].color, to: stops.at(-1)!.color, stops })
    if (out.direction === "out") return out
    if (typeof v.angle === "number" && Number.isFinite(v.angle)) out.angle = round(v.angle)
    const turns = Array.isArray(v.turns) ? v.turns.filter(t => t && part(t.at) && t.at > 0 && t.at < 1 && Number.isFinite(t.angle)).slice(0, MAX_TURNS).map(({ at, angle }) => ({ at, angle: round(angle) })).sort((a, b) => a.at - b.at) : []
    if (turns.length) out.turns = turns
    return out
}

export const stopsOf = (b: Blend): Stop[] => b.stops ?? [{ at: 0, color: b.from }, { at: 1, color: b.to }]
/** The angle it starts with: 0 to the right, 90 down. */
export const angleOf = (b: Blend): number => b.angle ?? { right: 0, down: 90, "down-right": 45, "up-right": 315, out: 90 }[b.direction]
const turning = (b: Blend): boolean => b.direction !== "out" && Boolean(b.turns?.length)
const isFlow = (b: Blend): boolean => b.direction !== "out" && (b.angle !== undefined || turning(b))
export const bent = (v: Background): boolean => isSpec(v) && turning(v)
export const reversed = (b: Blend): Blend => ({ ...b, from: b.to, to: b.from, ...(b.stops ? { stops: b.stops.map(({ at, color }) => ({ at: 1 - at, color })).reverse() } : {}) })
const fabricStops = (b: Blend) => stopsOf(b).map(({ at, color }) => ({ offset: at, color }))

/** The line the colours follow, inside a box of w x h. Its corners sit at `at` of the way. */
export function flowLine(b: Blend, w: number, h: number): (XY & { at: number })[] {
    const step = (angle: number, length: number): XY => ({ x: Math.cos(angle * Math.PI / 180) * length, y: Math.sin(angle * Math.PI / 180) * length })
    if (!turning(b)) {
        // As long as it takes for both ends to reach the outermost corners
        const one = step(angleOf(b), 1), half = step(angleOf(b), (Math.abs(w * one.x) + Math.abs(h * one.y)) / 2)
        return [{ x: w / 2 - half.x, y: h / 2 - half.y, at: 0 }, { x: w / 2 + half.x, y: h / 2 + half.y, at: 1 }]
    }
    const line = [{ x: 0, y: 0, at: 0 }]
    const legs: Turn[] = [{ at: 0, angle: angleOf(b) }, ...b.turns!]
    legs.forEach(({ at, angle }, i) => {
        const end = legs[i + 1]?.at ?? 1
        if (end <= at) return
        const from = line.at(-1)!, s = step(angle, end - at)
        line.push({ x: from.x + s.x, y: from.y + s.y, at: end })
    })
    const xs = line.map(p => p.x), ys = line.map(p => p.y), x0 = Math.min(...xs), y0 = Math.min(...ys), lw = Math.max(...xs) - x0, lh = Math.max(...ys) - y0
    const s = Math.min(lw > .001 ? w / lw : Infinity, lh > .001 ? h / lh : Infinity), scale = Number.isFinite(s) ? s : Math.min(w, h)
    return line.map(p => ({ x: (p.x - x0 - lw / 2) * scale + w / 2, y: (p.y - y0 - lh / 2) * scale + h / 2, at: p.at }))
}

// How far along the line a point is. Near a turn both legs count, the nearer one more, so the colours bend without a seam.
function along(line: (XY & { at: number })[], x: number, y: number, size: number): number {
    let sum = 0, all = 0
    for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y
        const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
        const d = ((x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2) / (size * size) + .0004, weight = 1 / (d * d)
        sum += (a.at + (b.at - a.at) * t) * weight
        all += weight
    }
    return sum / all
}

const rgbOf = (hex: string): number[] => [1, 3, 5, 7].map(i => parseInt(hex.slice(i, i + 2) || "ff", 16))
function mix(stops: { at: number; rgb: number[] }[], at: number): number[] {
    let i = 0
    while (i < stops.length && stops[i].at <= at) i++
    if (!i) return stops[0].rgb
    if (i === stops.length) return stops[i - 1].rgb
    const a = stops[i - 1], b = stops[i], t = (at - a.at) / (b.at - a.at || 1)
    return a.rgb.map((v, k) => v + (b.rgb[k] - v) * t)
}

// A turning gradient has no formula on a canvas. It is worked out once in small and stretched: it has no edges that could show it.
const FIELD = 400, MARGIN = .25 // around the box too: outlines and slanted letters stand out
const fields = new WeakMap<Blend, { ratio: number; el: HTMLCanvasElement }>()
function field(b: Blend, w: number, h: number): HTMLCanvasElement {
    const ratio = w / h, old = fields.get(b)
    if (old && Math.abs(old.ratio / ratio - 1) < .001) return old.el
    const el = document.createElement("canvas"), big = Math.max(w, h)
    el.width = Math.max(8, Math.round(FIELD * w / big))
    el.height = Math.max(8, Math.round(FIELD * h / big))
    const g = el.getContext("2d")!, image = g.createImageData(el.width, el.height), line = flowLine(b, w, h), size = Math.hypot(w, h)
    const table = new Uint8ClampedArray(1025 * 4), stops = stopsOf(b).map(s => ({ at: s.at, rgb: rgbOf(s.color) }))
    for (let i = 0; i <= 1024; i++) table.set(mix(stops, i / 1024), i * 4)
    for (let y = 0, k = 0; y < el.height; y++) for (let x = 0; x < el.width; x++, k += 4) {
        const at = along(line, ((x + .5) / el.width * (1 + 2 * MARGIN) - MARGIN) * w, ((y + .5) / el.height * (1 + 2 * MARGIN) - MARGIN) * h, size), i = Math.round(at * 1024) * 4
        image.data[k] = table[i]; image.data[k + 1] = table[i + 1]; image.data[k + 2] = table[i + 2]; image.data[k + 3] = table[i + 3]
    }
    g.putImageData(image, 0, 0)
    fields.set(b, { ratio, el })
    return el
}

function flowPaint(ctx: CanvasRenderingContext2D, b: Blend, x: number, y: number, w: number, h: number): CanvasGradient | CanvasPattern {
    w = Math.max(w, .01); h = Math.max(h, .01)
    if (turning(b)) {
        const el = field(b, w, h), pattern = ctx.createPattern(el, "no-repeat")!
        pattern.setTransform(new DOMMatrix([w * (1 + 2 * MARGIN) / el.width, 0, 0, h * (1 + 2 * MARGIN) / el.height, x - w * MARGIN, y - h * MARGIN]))
        return pattern
    }
    const [p, q] = flowLine(b, w, h), paint = ctx.createLinearGradient(x + p.x, y + p.y, x + q.x, y + q.y)
    for (const { at, color } of stopsOf(b)) paint.addColorStop(at, color)
    return paint
}

function flowSVG(b: Blend, id: string, x: number, y: number, w: number, h: number, move = ""): string {
    w = Math.max(w, .01); h = Math.max(h, .01)
    if (turning(b)) {
        const url = field(b, w, h).toDataURL()
        return `<pattern id="${id}" patternUnits="userSpaceOnUse" ${move && `patternTransform="${move}"`} x="${x - w * MARGIN}" y="${y - h * MARGIN}" width="${w * (1 + 2 * MARGIN)}" height="${h * (1 + 2 * MARGIN)}"><image width="${w * (1 + 2 * MARGIN)}" height="${h * (1 + 2 * MARGIN)}" preserveAspectRatio="none" href="${url}" xlink:href="${url}"/></pattern>`
    }
    const [p, q] = flowLine(b, w, h)
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${move && `gradientTransform="${move}"`} x1="${x + p.x}" y1="${y + p.y}" x2="${x + q.x}" y2="${y + q.y}">${svgStops(b)}</linearGradient>`
}
const svgStops = (b: Blend): string => stopsOf(b).map(({ at, color }) => `<stop offset="${at}" stop-color="${color.slice(0, 7)}"${color.length > 7 ? ` stop-opacity="${rgbOf(color)[3] / 255}"` : ""}/>`).join("")

/** The fill or outline of an object with a gradient at its own angle. It always fits the size the object has now. */
let flows = 0
export class Flow {
    static type = "Flow"
    blend: Blend
    offsetX = 0
    offsetY = 0
    id = "flow" + flows++
    // A copy of its own: what is worked out for it is kept by this object
    constructor(blend: Blend) { this.blend = { ...blend } }
    // Fabric asks for this without saying for what. The real colour is set just after, below.
    toLive(): string { return this.blend.from }
    toObject(): { type: string; blend: Blend } { return { type: "Flow", blend: this.blend } }
    toSVG(o: FabricObject): string {
        const line = o.fill !== (this as unknown), edge = line ? o.strokeWidth : 0, s = line && o.strokeUniform ? o.getObjectScaling() : new Point(1, 1)
        // A path is written with the numbers it was drawn with, not from its middle.
        const middle = (o as FabricObject & { pathOffset?: Point }).pathOffset ?? new Point(0, 0), w = o.width * s.x + edge, h = o.height * s.y + edge
        return flowSVG(this.blend, "SVGID_" + this.id, -w / 2, -h / 2, w, h, `translate(${middle.x} ${middle.y}) scale(${1 / (s.x || 1)} ${1 / (s.y || 1)})`)
    }
    static async fromObject(data: { blend?: unknown }): Promise<Flow | string> {
        const blend = cleanBlend(data.blend)
        return blend ? new Flow(blend) : "#888888"
    }
}
classRegistry.setClass(Flow as never, "Flow")

type Painted = { _setFillStyles(ctx: CanvasRenderingContext2D, style: { fill?: unknown }): unknown; _setStrokeStyles(ctx: CanvasRenderingContext2D, style: Record<string, unknown>): unknown }
const base = FabricObject.prototype as unknown as Painted, plainFill = base._setFillStyles, plainStroke = base._setStrokeStyles
base._setFillStyles = function (this: FabricObject, ctx, style) {
    if (!(style.fill instanceof Flow)) return plainFill.call(this, ctx, style)
    ctx.fillStyle = flowPaint(ctx, style.fill.blend, -this.width / 2, -this.height / 2, this.width, this.height)
}
base._setStrokeStyles = function (this: FabricObject, ctx, style) {
    if (!(style.stroke instanceof Flow)) return plainStroke.call(this, ctx, style)
    plainStroke.call(this, ctx, { ...pickLine(this), stroke: "#000000" })
    // An outline that keeps its thickness is drawn without the object's scale: the box grows instead.
    const s = this.strokeUniform ? this.getObjectScaling() : new Point(1, 1), w = this.width * s.x + this.strokeWidth, h = this.height * s.y + this.strokeWidth
    ctx.strokeStyle = flowPaint(ctx, style.stroke.blend, -w / 2, -h / 2, w, h)
}
const pickLine = ({ strokeWidth, strokeLineCap, strokeDashOffset, strokeLineJoin, strokeMiterLimit }: FabricObject) => ({ strokeWidth, strokeLineCap, strokeDashOffset, strokeLineJoin, strokeMiterLimit })
const text = IText.prototype as unknown as { handleFiller(ctx: CanvasRenderingContext2D, property: "fillStyle" | "strokeStyle", filler: unknown): { offsetX: number; offsetY: number } }, plainFiller = text.handleFiller
text.handleFiller = function (this: IText, ctx, property, filler) {
    if (!(filler instanceof Flow)) return plainFiller.call(this, ctx, property, filler)
    ctx[property] = flowPaint(ctx, filler.blend, -this.width / 2, -this.height / 2, this.width, this.height)
    return { offsetX: 0, offsetY: 0 }
}

export type Paint = Gradient<"linear"> | Gradient<"radial">
export function shapeGradient(b: Blend): Paint {
    if (isFlow(b)) return new Flow(b) as unknown as Paint
    const [x1, y1, x2, y2] = DIRECTIONS[b.direction], colorStops = fabricStops(b)
    if (b.direction === "out") return new Gradient<"radial">({ type: "radial", gradientUnits: "percentage", coords: { x1, y1, x2, y2, r1: 0, r2: .5 }, colorStops })
    return new Gradient<"linear">({ type: "linear", gradientUnits: "percentage", coords: { x1, y1, x2, y2 }, colorStops })
}

// For an outline or a drawn line. A straight line has no width or no height, so the thickness of the line counts too.
export function strokeGradient(b: Blend, width: number, height: number, thickness: number): Paint {
    if (isFlow(b)) return new Flow(b) as unknown as Paint
    const [x1, y1, x2, y2] = DIRECTIONS[b.direction], w = width + thickness, h = height + thickness, edge = thickness / 2
    const colorStops = fabricStops(b)
    const coords = { x1: x1 * w - edge, y1: y1 * h - edge, x2: x2 * w - edge, y2: y2 * h - edge }
    if (b.direction === "out") return new Gradient<"radial">({ type: "radial", gradientUnits: "pixels", coords: { ...coords, r1: 0, r2: Math.max(w, h) / 2 }, colorStops })
    return new Gradient<"linear">({ type: "linear", gradientUnits: "pixels", coords, colorStops })
}

// Lays the colours over what is already painted inside the box
export function paintTint(ctx: CanvasRenderingContext2D, tint: Tint, x: number, y: number, width: number, height: number): void {
    ctx.save()
    ctx.globalCompositeOperation = "source-atop"
    ctx.globalAlpha = tint.strength
    ctx.translate(x, y)
    ctx.beginPath()
    ctx.rect(0, 0, width, height)
    ctx.clip()
    paintPage(ctx, tint, width, height)
    ctx.restore()
}

export function safeTint(value: unknown): Tint | undefined {
    const blend = cleanBlend(value)
    if (!blend) return undefined
    const { strength } = value as Partial<Tint>
    return { ...blend, strength: typeof strength === "number" && strength >= 0 && strength <= 1 ? strength : 1 }
}

// { from, to, direction } of a page colour or a shape's fill, or null for a plain colour
export function gradientOf(fill: unknown): Blend | null {
    if (!fill || typeof fill !== "object") return null
    if (isSpec(fill)) return fill
    if (isSpec((fill as Flow).blend)) return (fill as Flow).blend
    if (!Array.isArray((fill as GradientLike).colorStops) || !(fill as GradientLike).coords) return null
    const stops = [...(fill as GradientLike).colorStops].sort((a, b) => a.offset - b.offset), { x1, y1, x2, y2 } = (fill as GradientLike).coords
    const direction: Direction = (fill as GradientLike).type === "radial" ? "out" : x1 === x2 ? "down" : y1 === y2 ? "right" : y2 > y1 ? "down-right" : "up-right"
    return cleanBlend({ from: stops[0]?.color, to: stops.at(-1)?.color, direction, stops: stops.map(({ offset, color }) => ({ at: offset, color })) })
}

// The colour at one point, given as parts of the width and height
export function colourAt(b: Blend, x: number, y: number, w = 1, h = 1): string {
    x = Number.isFinite(x) ? x : .5; y = Number.isFinite(y) ? y : .5
    const { direction } = b, stops = stopsOf(b).map(s => ({ at: s.at, rgb: rgbOf(s.color) }))
    const hex = (at: number) => "#" + mix(stops, at).map(v => Math.round(v).toString(16).padStart(2, "0")).join("").replace(/ff$/, "")
    if (isFlow(b)) return hex(along(flowLine(b, w, h), x * w, y * h, Math.hypot(w, h)))
    const [x1, y1, x2, y2] = DIRECTIONS[direction], dx = x2 - x1, dy = y2 - y1
    const place = direction === "out" ? Math.hypot(x - x1, y - y1) / .5 : ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)
    const at = Math.min(1, Math.max(0, place || 0))
    return hex(at)
}

// One colour that stands for the fill, where only one is possible
export const firstColor = (fill: unknown): string | null => typeof fill === "string" ? fill : gradientOf(fill)?.from ?? null

// A page colour from a file: anything unknown becomes "no background".
export function safeBackground(value: unknown): Background {
    if (typeof value === "string") return /^[#\w(),.%\s-]{1,60}$/.test(value) ? value : null
    return cleanBlend(value)
}

export function paintPage(ctx: CanvasRenderingContext2D, background: Background, width: number, height: number): void {
    ctx.fillStyle = background as string
    if (isSpec(background) && isFlow(background)) {
        ctx.fillStyle = flowPaint(ctx, background, 0, 0, width, height)
        return ctx.fillRect(0, 0, width, height)
    }
    if (isSpec(background)) {
        const [x1, y1, x2, y2] = DIRECTIONS[background.direction]
        // In a 1 x 1 square stretched to the page, like a shape's gradient
        ctx.scale(width, height)
        const paint = background.direction === "out" ? ctx.createRadialGradient(x1, y1, 0, x2, y2, .5) : ctx.createLinearGradient(x1, y1, x2, y2)
        for (const { at, color } of stopsOf(background)) paint.addColorStop(at, color)
        ctx.fillStyle = paint
        return ctx.fillRect(0, 0, 1, 1)
    }
    ctx.fillRect(0, 0, width, height)
}

export function pageSVG(background: Background, width: number, height: number): string {
    if (!isSpec(background)) return `<rect width="${width}" height="${height}" fill="${background}"/>`
    if (isFlow(background)) return `${flowSVG(background, "page-colour", 0, 0, width, height)}\n<rect width="${width}" height="${height}" fill="url(#page-colour)"/>`
    const [x1, y1, x2, y2] = DIRECTIONS[background.direction], stops = svgStops(background)
    return `${background.direction === "out" ? `<radialGradient id="page-colour" cx=".5" cy=".5" r=".5">${stops}</radialGradient>`
        : `<linearGradient id="page-colour" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`}
<rect width="${width}" height="${height}" fill="url(#page-colour)"/>`
}
