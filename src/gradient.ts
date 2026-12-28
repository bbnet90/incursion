// Two colours that flow into each other. On the page it is { from, to, direction }; on a shape it is a Fabric gradient.
import { Gradient } from "fabric"
import type { Background, Blend, Direction } from "./types.ts"

interface GradientLike {
    colorStops: { offset: number; color: string }[]
    coords: { x1: number; y1: number; x2: number; y2: number }
}

// Start and end as parts of the width and height
export const DIRECTIONS: Record<Direction, [number, number, number, number]> = { down: [0, 0, 0, 1], right: [0, 0, 1, 0], "down-right": [0, 0, 1, 1], "up-right": [0, 1, 1, 0] }
export const GRADIENTS: [string, string][] = [["#ffd21f", "#e4572e"], ["#f5b5d0", "#c9b6ff"], ["#9adbe8", "#1677c9"], ["#d9f24b", "#2e9e5b"],
    ["#0b7a5c", "#1d2a44"], ["#ffc9a9", "#b3261e"], ["#ffffff", "#d5d9dc"], ["#5f6368", "#000000"]]

const HEX = /^#[0-9a-f]{6}$/i
const isSpec = (v: unknown): v is Blend => Boolean(v) && HEX.test((v as Blend).from) && HEX.test((v as Blend).to) && Object.hasOwn(DIRECTIONS, (v as Blend).direction)

export function shapeGradient({ from, to, direction }: Blend): Gradient<"linear"> {
    const [x1, y1, x2, y2] = DIRECTIONS[direction]
    return new Gradient<"linear">({ type: "linear", gradientUnits: "percentage", coords: { x1, y1, x2, y2 }, colorStops: [{ offset: 0, color: from }, { offset: 1, color: to }] })
}

// { from, to, direction } of a page colour or a shape's fill, or null for a plain colour
export function gradientOf(fill: unknown): Blend | null {
    if (!fill || typeof fill !== "object") return null
    if (isSpec(fill)) return fill
    if (!Array.isArray((fill as GradientLike).colorStops) || !(fill as GradientLike).coords) return null
    const stops = [...(fill as GradientLike).colorStops].sort((a, b) => a.offset - b.offset), { x1, y1, x2, y2 } = (fill as GradientLike).coords
    const direction = Object.keys(DIRECTIONS).find(k => String(DIRECTIONS[k as Direction]) === String([x1, y1, x2, y2])) ?? "down"
    const spec = { from: stops[0]?.color, to: stops.at(-1)?.color, direction }
    return isSpec(spec) ? spec : null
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
        const paint = ctx.createLinearGradient(x1, y1, x2, y2)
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
    return `<linearGradient id="page-colour" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${background.from}"/><stop offset="1" stop-color="${background.to}"/></linearGradient>
<rect width="${width}" height="${height}" fill="url(#page-colour)"/>`
}
