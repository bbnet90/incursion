// Two colours that flow into each other. On the page it is { from, to, direction }; on a shape it is a Fabric gradient.
import { Gradient } from "fabric"
import type { Background, Blend, Direction, Tint } from "./types.ts"

interface GradientLike {
    colorStops: { offset: number; color: string }[]
    coords: { x1: number; y1: number; x2: number; y2: number }
    type?: string
}

// Start and end as parts of the width and height. "out" goes from the middle to the edges.
export const DIRECTIONS: Record<Direction, [number, number, number, number]> = { down: [0, 0, 0, 1], right: [0, 0, 1, 0], "down-right": [0, 0, 1, 1], "up-right": [0, 1, 1, 0], out: [.5, .5, .5, .5] }
export const GRADIENTS: [string, string][] = [["#ffd21f", "#e4572e"], ["#f5b5d0", "#c9b6ff"], ["#9adbe8", "#1677c9"], ["#d9f24b", "#2e9e5b"],
    ["#0b7a5c", "#1d2a44"], ["#ffc9a9", "#b3261e"], ["#ffffff", "#d5d9dc"], ["#5f6368", "#000000"]]

const HEX = /^#[0-9a-f]{6}$/i
const isSpec = (v: unknown): v is Blend => Boolean(v) && HEX.test((v as Blend).from) && HEX.test((v as Blend).to) && Object.hasOwn(DIRECTIONS, (v as Blend).direction)

export function shapeGradient({ from, to, direction }: Blend): Gradient<"linear"> | Gradient<"radial"> {
    const [x1, y1, x2, y2] = DIRECTIONS[direction], colorStops = [{ offset: 0, color: from }, { offset: 1, color: to }]
    if (direction === "out") return new Gradient<"radial">({ type: "radial", gradientUnits: "percentage", coords: { x1, y1, x2, y2, r1: 0, r2: .5 }, colorStops })
    return new Gradient<"linear">({ type: "linear", gradientUnits: "percentage", coords: { x1, y1, x2, y2 }, colorStops })
}

// For an outline or a drawn line. A straight line has no width or no height, so the thickness of the line counts too.
export function strokeGradient({ from, to, direction }: Blend, width: number, height: number, thickness: number): Gradient<"linear"> | Gradient<"radial"> {
    const [x1, y1, x2, y2] = DIRECTIONS[direction], w = width + thickness, h = height + thickness, edge = thickness / 2
    const colorStops = [{ offset: 0, color: from }, { offset: 1, color: to }]
    const coords = { x1: x1 * w - edge, y1: y1 * h - edge, x2: x2 * w - edge, y2: y2 * h - edge }
    if (direction === "out") return new Gradient<"radial">({ type: "radial", gradientUnits: "pixels", coords: { ...coords, r1: 0, r2: Math.max(w, h) / 2 }, colorStops })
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
    if (!isSpec(value)) return undefined
    const { strength } = value as Partial<Tint>
    return { from: value.from, to: value.to, direction: value.direction, strength: typeof strength === "number" && strength >= 0 && strength <= 1 ? strength : 1 }
}

// { from, to, direction } of a page colour or a shape's fill, or null for a plain colour
export function gradientOf(fill: unknown): Blend | null {
    if (!fill || typeof fill !== "object") return null
    if (isSpec(fill)) return fill
    if (!Array.isArray((fill as GradientLike).colorStops) || !(fill as GradientLike).coords) return null
    const stops = [...(fill as GradientLike).colorStops].sort((a, b) => a.offset - b.offset), { x1, y1, x2, y2 } = (fill as GradientLike).coords
    const direction: Direction = (fill as GradientLike).type === "radial" ? "out" : x1 === x2 ? "down" : y1 === y2 ? "right" : y2 > y1 ? "down-right" : "up-right"
    const spec = { from: stops[0]?.color, to: stops.at(-1)?.color, direction }
    return isSpec(spec) ? spec : null
}

// The colour at one point, given as parts of the width and height
export function colourAt({ from, to, direction }: Blend, x: number, y: number): string {
    const [x1, y1, x2, y2] = DIRECTIONS[direction], dx = x2 - x1, dy = y2 - y1
    const part = direction === "out" ? Math.hypot(x - x1, y - y1) / .5 : ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)
    const at = Math.min(1, Math.max(0, part || 0))
    return "#" + [1, 3, 5].map(i => { const a = parseInt(from.slice(i, i + 2), 16), b = parseInt(to.slice(i, i + 2), 16); return Math.round(a + (b - a) * at).toString(16).padStart(2, "0") }).join("")
}

// One colour that stands for the fill, where only one is possible
export const firstColor = (fill: unknown): string | null => typeof fill === "string" ? fill : gradientOf(fill)?.from ?? null

// A page colour from a file: anything unknown becomes "no background".
export function safeBackground(value: unknown): Background {
    if (typeof value === "string") return /^[#\w(),.%\s-]{1,60}$/.test(value) ? value : null
    return isSpec(value) ? { from: value.from, to: value.to, direction: value.direction } : null
}

export function paintPage(ctx: CanvasRenderingContext2D, background: Background, width: number, height: number): void {
    ctx.fillStyle = background as string
    if (isSpec(background)) {
        const [x1, y1, x2, y2] = DIRECTIONS[background.direction]
        // In a 1 x 1 square stretched to the page, like a shape's gradient
        ctx.scale(width, height)
        const paint = background.direction === "out" ? ctx.createRadialGradient(x1, y1, 0, x2, y2, .5) : ctx.createLinearGradient(x1, y1, x2, y2)
        paint.addColorStop(0, background.from)
        paint.addColorStop(1, background.to)
        ctx.fillStyle = paint
        return ctx.fillRect(0, 0, 1, 1)
    }
    ctx.fillRect(0, 0, width, height)
}

export function pageSVG(background: Background, width: number, height: number): string {
    if (!isSpec(background)) return `<rect width="${width}" height="${height}" fill="${background}"/>`
    const [x1, y1, x2, y2] = DIRECTIONS[background.direction]
    const stops = `<stop offset="0" stop-color="${background.from}"/><stop offset="1" stop-color="${background.to}"/>`
    return `${background.direction === "out" ? `<radialGradient id="page-colour" cx=".5" cy=".5" r=".5">${stops}</radialGradient>`
        : `<linearGradient id="page-colour" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`}
<rect width="${width}" height="${height}" fill="url(#page-colour)"/>`
}
