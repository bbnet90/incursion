// Two colours that flow into each other. On the page it is { from, to, direction }; on a shape it is a Fabric gradient.
import { Gradient } from "fabric"

// Start and end as parts of the width and height
export const DIRECTIONS = { down: [0, 0, 0, 1], right: [0, 0, 1, 0], "down-right": [0, 0, 1, 1], "up-right": [0, 1, 1, 0] }
export const GRADIENTS = [["#ffd21f", "#e4572e"], ["#f5b5d0", "#c9b6ff"], ["#9adbe8", "#1677c9"], ["#d9f24b", "#2e9e5b"],
    ["#0b7a5c", "#1d2a44"], ["#ffc9a9", "#b3261e"], ["#ffffff", "#d5d9dc"], ["#5f6368", "#000000"]]

const HEX = /^#[0-9a-f]{6}$/i
const isSpec = v => Boolean(v) && HEX.test(v.from) && HEX.test(v.to) && Object.hasOwn(DIRECTIONS, v.direction)

export function shapeGradient({ from, to, direction }) {
    const [x1, y1, x2, y2] = DIRECTIONS[direction]
    return new Gradient({ type: "linear", gradientUnits: "percentage", coords: { x1, y1, x2, y2 }, colorStops: [{ offset: 0, color: from }, { offset: 1, color: to }] })
}

// { from, to, direction } of a page colour or a shape's fill, or null for a plain colour
export function gradientOf(fill) {
    if (!fill || typeof fill !== "object") return null
    if (isSpec(fill)) return fill
    if (!Array.isArray(fill.colorStops) || !fill.coords) return null
    const stops = [...fill.colorStops].sort((a, b) => a.offset - b.offset), { x1, y1, x2, y2 } = fill.coords
    const direction = Object.keys(DIRECTIONS).find(k => String(DIRECTIONS[k]) === String([x1, y1, x2, y2])) ?? "down"
    const spec = { from: stops[0]?.color, to: stops.at(-1)?.color, direction }
    return isSpec(spec) ? spec : null
}

// One colour that stands for the fill, where only one is possible
export const firstColor = fill => typeof fill === "string" ? fill : gradientOf(fill)?.from ?? null

// A page colour from a file: anything unknown becomes "no background".
export function safeBackground(value) {
    if (typeof value === "string") return /^[#\w(),.%\s-]{1,60}$/.test(value) ? value : null
    return isSpec(value) ? { from: value.from, to: value.to, direction: value.direction } : null
}

export function paintPage(ctx, background, width, height) {
    ctx.fillStyle = background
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

export function pageSVG(background, width, height) {
    if (!isSpec(background)) return `<rect width="${width}" height="${height}" fill="${background}"/>`
    const [x1, y1, x2, y2] = DIRECTIONS[background.direction]
    return `<linearGradient id="page-colour" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="${background.from}"/><stop offset="1" stop-color="${background.to}"/></linearGradient>
<rect width="${width}" height="${height}" fill="url(#page-colour)"/>`
}
