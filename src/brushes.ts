import type { XY } from "./types.ts"

type RGB = [number, number, number]

interface Bristle {
    offset: number
    width: number
    alpha: number
    phase: number
    freq: number
    duty: number
    last?: XY
}

export interface StrokeSpec {
    brush: string
    size: number
    color: string // #rrggbb
    color1: string
    color2: string
    seed: number
    points: { x: number, y: number }[]
}

const TAU = Math.PI * 2
const CRAYON_ALPHAS = [0.23, 0.33, 0.43, 0.53]
const CHARCOAL_ALPHAS = [0.14, 0.3, 0.46, 0.62, 0.78]
const skipDryTap = new WeakSet<StrokePainter>()

function mulberry32(seed: number): () => number {
    let a = seed >>> 0
    return (): number => {
        a = (a + 0x6D2B79F5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function rgbOf(hex: string): RGB {
    const s = hex.startsWith("#") ? hex.slice(1) : hex
    if (s.length === 3) {
        return [
            parseInt(s[0] + s[0], 16) || 0,
            parseInt(s[1] + s[1], 16) || 0,
            parseInt(s[2] + s[2], 16) || 0
        ]
    }
    const n = parseInt(s.slice(0, 6), 16) || 0
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function hash2(x: number, y: number): number {
    // Floor avoids mirroring around 0 when strokes cross negative coordinates.
    let h = Math.imul(Math.floor(x), 374761393) + Math.imul(Math.floor(y), 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function paperNoise(x: number, y: number): number {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const xf = x - xi
    const yf = y - yi
    const u = xf * xf * (3 - 2 * xf)
    const v = yf * yf * (3 - 2 * yf)
    const a = hash2(xi, yi)
    const b = hash2(xi + 1, yi)
    const c = hash2(xi, yi + 1)
    const d = hash2(xi + 1, yi + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function paperTooth(px: number, py: number): number {
    return paperNoise(px * 0.4, py * 0.4) * 0.5 + paperNoise(px * 0.8 + 17, py * 0.7 + 31) * 0.3 + hash2(px, py) * 0.2
}

// Mix an RGB colour toward white (amount > 0) or black (amount < 0).
function shade([r, g, b]: number[], amount: number): string {
    const mix = (v: number): number => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))
    return `rgb(${mix(r)},${mix(g)},${mix(b)})`
}

// One grain: a crumb with five uneven corners around the middle of its square. Plain squares would look like pixels when zoomed in.
function grain(g: CanvasRenderingContext2D, x: number, y: number, size: number, grow = 1): void {
    const turn = hash2(x * 97, y * 89), cx = x + size / 2, cy = y + size / 2, r = size * .6 * grow
    for (let i = 0; i < 5; i++) {
        const angle = (i + turn) * TAU / 5, far = r * (.75 + .5 * ((turn * (i * 7 + 3)) % 1))
        if (i) g.lineTo(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far)
        else g.moveTo(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far)
    }
    g.closePath()
}

function buildNeonLayers(size: number, rgb: RGB): [number, string][] {
    const [cr, cg, cb] = rgb
    const layers: [number, string][] = []
    // Many faint strokes, each a little thinner, make a glow without visible steps.
    for (let i = 0; i < 9; i++) {
        layers.push([size * (2.4 - i * 0.2), `rgba(${cr},${cg},${cb},${(0.03 + i * 0.021).toFixed(3)})`])
    }
    layers.push(
        [size * 0.56, `rgb(${cr},${cg},${cb})`],
        [size * 0.4, shade(rgb, 0.4)],
        [size * 0.28, shade(rgb, 0.75)]
    )
    return layers
}

function drawNeon(g: CanvasRenderingContext2D, pts: readonly XY[], layers: readonly [number, string][]): void {
    if (!pts.length) return
    g.save()
    g.lineCap = "round"
    g.lineJoin = "round"
    g.globalAlpha = 1
    g.beginPath()
    if (pts.length === 1) {
        g.moveTo(pts[0].x, pts[0].y)
        g.lineTo(pts[0].x + 0.01, pts[0].y)
    } else {
        g.moveTo(pts[0].x, pts[0].y)
        for (let i = 1; i < pts.length - 1; i++) {
            const a = pts[i]
            const b = pts[i + 1]
            g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2)
        }
        const last = pts[pts.length - 1]
        g.lineTo(last.x, last.y)
    }
    for (const [width, stroke] of layers) {
        g.lineWidth = width
        g.strokeStyle = stroke
        g.stroke()
    }
    g.restore()
}

function hasMovement(pts: readonly XY[]): boolean {
    for (let i = 1; i < pts.length; i++) {
        if (pts[i].x !== pts[i - 1].x || pts[i].y !== pts[i - 1].y) return true
    }
    return false
}

export function strokeReach(brush: string, size: number): number {
    const r = Math.max(1, size / 2)
    switch (brush) {
        case "neon":
            return size * 1.25 + 1
        case "watercolor":
            return r * 1.4 + 1
        case "charcoal":
            return r * 1.15 + Math.max(0.7, size / 45) + 1
        case "drybrush":
            return r * 1.12 + 1.5
        case "crayon":
            return r + 3
        case "spray":
            return r + 2.5
        case "airbrush":
            return r + 1
        case "confetti":
            return r * 1.15 + 1.5
        case "sketch":
            // Web chords always stay inside the stroke points' convex hull.
            return Math.max(1, size / 24) + 1
        default:
            return r + 1
    }
}

export class StrokePainter {
    #spec: Omit<StrokeSpec, "points">
    #r: number
    #rgb: RGB
    #rng: () => number
    #rest = 0
    #airCtx?: CanvasRenderingContext2D
    #airGrad?: CanvasGradient
    #waterStops?: [string, string, string]
    #crayonBins?: number[][]
    #charcoalBins?: number[][]
    #charcoalSeen?: Map<number, number>
    #charcoalPrev?: XY
    #charcoalStep = 0
    #bristles?: Bristle[]
    #dryNormal?: XY
    #dryDist = 0
    #dryTapped = false
    #dryTapPos?: XY
    #neonLayers?: [number, string][]
    #neonPts?: XY[]
    #minX = 0
    #minY = 0
    #maxX = 0
    #maxY = 0
    #sketchPoints?: XY[]
    #confettiPalette?: string[]

    constructor(spec: Omit<StrokeSpec, "points">) {
        this.#spec = spec
        this.#r = Math.max(1, spec.size / 2)
        this.#rgb = rgbOf(spec.color)
        this.#rng = mulberry32(spec.seed)
        const { brush, size, color1, color2 } = spec
        if (brush === "watercolor") {
            const [cr, cg, cb] = this.#rgb
            this.#waterStops = [
                `rgba(${cr},${cg},${cb},0.16)`,
                `rgba(${cr},${cg},${cb},0.13)`,
                `rgba(${cr},${cg},${cb},0)`
            ]
        } else if (brush === "crayon") {
            this.#crayonBins = [[], [], [], []]
        } else if (brush === "charcoal") {
            this.#charcoalBins = [[], [], [], [], []]
            this.#charcoalSeen = new Map()
        } else if (brush === "drybrush") {
            const count = Math.round(12 + Math.min(1, Math.max(0, (size - 1) / 150)) * 28)
            const r = this.#r
            const rng = this.#rng
            this.#bristles = Array.from({ length: count }, (_, i) => {
                const even = count > 1 ? -0.9 + (1.8 * i) / (count - 1) : 0
                const offset = Math.max(-1, Math.min(1, even + (rng() - 0.5) * (1.8 / count)))
                return {
                    offset,
                    width: Math.max(0.7, r * (0.045 + rng() * 0.085)),
                    alpha: 0.35 + rng() * 0.55,
                    phase: rng() * TAU,
                    freq: 0.02 + rng() * 0.035,
                    duty: -0.35 + rng() * 0.65
                }
            })
        } else if (brush === "neon") {
            this.#neonLayers = buildNeonLayers(size, this.#rgb)
        } else if (brush === "confetti") {
            const c1 = rgbOf(color1)
            const c2 = rgbOf(color2)
            this.#confettiPalette = [
                shade(c1, 0), shade(c1, 0.38), shade(c1, -0.32),
                shade(c2, 0), shade(c2, 0.38), shade(c2, -0.32)
            ]
        }
    }

    start(g: CanvasRenderingContext2D, p: XY): void {
        this.#rest = 0
        switch (this.#spec.brush) {
            case "neon":
                this.#neonPts = [{ x: p.x, y: p.y }]
                this.#minX = this.#maxX = p.x
                this.#minY = this.#maxY = p.y
                drawNeon(g, this.#neonPts, this.#neonLayers!)
                return
            case "charcoal":
                this.#startCharcoal(g, p)
                return
            case "drybrush":
                this.#startDrybrush(g, p, !skipDryTap.has(this))
                return
            case "sketch":
                this.#startSketch(g, p)
                return
            case "confetti":
                this.#stampConfetti(g, p, p, true)
                return
            case "airbrush":
                this.#stampAirbrush(g, p, p, true)
                return
            case "watercolor":
                this.#stampWatercolor(g, p, p, true)
                return
            case "spray":
                this.#stampSpray(g, p, p, true)
                return
            case "crayon":
                this.#stampCrayon(g, p, p, true)
                return
        }
    }

    move(g: CanvasRenderingContext2D, a: XY, b: XY): void {
        switch (this.#spec.brush) {
            case "neon":
                this.#moveNeon(g, b)
                return
            case "charcoal":
                this.#moveCharcoal(g, a, b)
                return
            case "drybrush":
                this.#moveDrybrush(g, a, b)
                return
            case "sketch":
                this.#moveSketch(g, a, b)
                return
            case "confetti":
                this.#stampConfetti(g, a, b, false)
                return
            case "airbrush":
                this.#stampAirbrush(g, a, b, false)
                return
            case "watercolor":
                this.#stampWatercolor(g, a, b, false)
                return
            case "spray":
                this.#stampSpray(g, a, b, false)
                return
            case "crayon":
                this.#stampCrayon(g, a, b, false)
                return
        }
    }

    #getAirGrad(g: CanvasRenderingContext2D): CanvasGradient {
        if (this.#airGrad && this.#airCtx === g) return this.#airGrad
        const [cr, cg, cb] = this.#rgb
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, this.#r)
        grad.addColorStop(0, `rgba(${cr},${cg},${cb},1)`)
        grad.addColorStop(0.25, `rgba(${cr},${cg},${cb},0.78)`)
        grad.addColorStop(0.5, `rgba(${cr},${cg},${cb},0.38)`)
        grad.addColorStop(0.75, `rgba(${cr},${cg},${cb},0.11)`)
        grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`)
        this.#airCtx = g
        this.#airGrad = grad
        return grad
    }

    #stampAirbrush(g: CanvasRenderingContext2D, a: XY, b: XY, isStart: boolean): void {
        const r = this.#r
        const gap = Math.max(0.5, r * 0.15)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = isStart ? 0 : Math.hypot(dx, dy)
        if (!isStart && length === 0) return
        let at = isStart ? 0 : this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        g.save()
        g.globalAlpha = 0.15
        g.fillStyle = this.#getAirGrad(g)
        const d = r * 2
        let px = 0
        let py = 0
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const x = a.x + dx * t
            const y = a.y + dy * t
            // Reuse one origin-centered gradient instead of reallocating per stamp.
            g.translate(x - px, y - py)
            px = x
            py = y
            g.fillRect(-r, -r, d, d)
        }
        g.restore()
        this.#rest = at - length
    }

    #stampWatercolor(g: CanvasRenderingContext2D, a: XY, b: XY, isStart: boolean): void {
        const r = this.#r
        const gap = Math.max(0.6, r * 0.22)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = isStart ? 0 : Math.hypot(dx, dy)
        if (!isStart && length === 0) return
        let at = isStart ? 0 : this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        const [s0, s1, s2] = this.#waterStops!
        const rng = this.#rng
        g.save()
        g.globalAlpha = 1
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const w = r * (0.8 + rng() * 0.35)
            const cx = a.x + dx * t + (rng() - 0.5) * r * 0.3
            const cy = a.y + dy * t + (rng() - 0.5) * r * 0.3
            const paint = g.createRadialGradient(cx, cy, 0, cx, cy, w)
            paint.addColorStop(0, s0)
            paint.addColorStop(0.8, s1)
            paint.addColorStop(1, s2)
            g.fillStyle = paint
            g.fillRect(cx - w, cy - w, w * 2, w * 2)
        }
        g.restore()
        this.#rest = at - length
    }

    #stampSpray(g: CanvasRenderingContext2D, a: XY, b: XY, isStart: boolean): void {
        const r = this.#r
        const gap = Math.max(0.6, r * 0.5)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = isStart ? 0 : Math.hypot(dx, dy)
        if (!isStart && length === 0) return
        let at = isStart ? 0 : this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        const dots = Math.ceil(r * 1.2)
        const rng = this.#rng
        g.save()
        g.fillStyle = this.#spec.color
        g.globalAlpha = 0.75
        g.beginPath()
        let batched = 0
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const x = a.x + dx * t
            const y = a.y + dy * t
            for (let i = 0; i < dots; i++) {
                const angle = rng() * TAU
                const far = r * (rng() ** 0.7)
                grain(g, x + Math.cos(angle) * far, y + Math.sin(angle) * far, 1.2)
            }
            if (++batched >= 8) {
                g.fill()
                g.beginPath()
                batched = 0
            }
        }
        if (batched > 0) g.fill()
        g.restore()
        this.#rest = at - length
    }

    #flushCrayon(g: CanvasRenderingContext2D): void {
        const bins = this.#crayonBins!
        for (let b = 0; b < 4; b++) {
            const buf = bins[b]
            if (!buf.length) continue
            g.globalAlpha = CRAYON_ALPHAS[b]
            g.beginPath()
            for (let i = 0; i < buf.length; i += 3) {
                grain(g, buf[i], buf[i + 1], buf[i + 2])
            }
            g.fill()
            buf.length = 0
        }
    }

    #stampCrayon(g: CanvasRenderingContext2D, a: XY, b: XY, isStart: boolean): void {
        const r = this.#r
        const gap = Math.max(0.6, r * 0.16)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = isStart ? 0 : Math.hypot(dx, dy)
        if (!isStart && length === 0) return
        let at = isStart ? 0 : this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        const dots = Math.ceil(r * 1.5)
        const bins = this.#crayonBins!
        const rng = this.#rng
        g.save()
        g.fillStyle = this.#spec.color
        let batched = 0
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const x = a.x + dx * t
            const y = a.y + dy * t
            for (let i = 0; i < dots; i++) {
                const angle = rng() * TAU
                const far = r * Math.sqrt(rng())
                const dot = 0.7 + rng() * 1.3
                const bin = bins[(rng() * 4) | 0]
                bin.push(x + Math.cos(angle) * far, y + Math.sin(angle) * far, dot)
            }
            // Flush periodically so long straight moves still layer opacity like short moves.
            if (++batched >= 4) {
                this.#flushCrayon(g)
                batched = 0
            }
        }
        if (batched > 0) this.#flushCrayon(g)
        g.restore()
        this.#rest = at - length
    }

    #startCharcoal(g: CanvasRenderingContext2D, p: XY): void {
        this.#charcoalPrev = { x: p.x, y: p.y }
        this.#charcoalStep = 0
        this.#charcoalSeen!.clear()
        this.#rest = Math.max(1, this.#r * 0.65)
        g.save()
        g.fillStyle = this.#spec.color
        this.#paintCharcoalStep(g, p.x, p.y, p.x, p.y)
        g.restore()
    }

    #moveCharcoal(g: CanvasRenderingContext2D, a: XY, b: XY): void {
        const prev = this.#charcoalPrev
        if (!prev) return
        const gap = Math.max(1, this.#r * 0.65)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = Math.hypot(dx, dy)
        if (length === 0) return
        let at = this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        g.save()
        g.fillStyle = this.#spec.color
        for (; at <= length; at += gap) {
            const t = at / length
            const cx = a.x + dx * t
            const cy = a.y + dy * t
            this.#paintCharcoalStep(g, prev.x, prev.y, cx, cy)
            prev.x = cx
            prev.y = cy
        }
        g.restore()
        this.#rest = at - length
    }

    #paintCharcoalStep(g: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number): void {
        const r = this.#r
        const cell = Math.max(0.7, this.#spec.size / 45)
        const inner = r * 0.65
        const inner2 = inner * inner
        const maxR = r * 1.14
        const maxR2 = maxR * maxR
        const minEdge = r * 0.86
        const edgeSpan = r * 0.28
        const step = ++this.#charcoalStep
        const seen = this.#charcoalSeen!
        const bins = this.#charcoalBins!
        const vx = bx - ax
        const vy = by - ay
        const len2 = vx * vx + vy * vy
        const gx0 = Math.floor((Math.min(ax, bx) - maxR) / cell)
        const gy0 = Math.floor((Math.min(ay, by) - maxR) / cell)
        const gx1 = Math.ceil((Math.max(ax, bx) + maxR) / cell)
        const gy1 = Math.ceil((Math.max(ay, by) + maxR) / cell)
        let any = false
        for (let gy = gy0; gy <= gy1; gy++) {
            const py = (gy + 0.5) * cell
            const uy = py - ay
            const ey0 = py - by
            for (let gx = gx0; gx <= gx1; gx++) {
                const px = (gx + 0.5) * cell
                const ux = px - ax
                let d2: number
                if (len2 > 0) {
                    const proj = ux * vx + uy * vy
                    if (proj <= 0) d2 = ux * ux + uy * uy
                    else if (proj >= len2) {
                        const ex = px - bx
                        d2 = ex * ex + ey0 * ey0
                    } else {
                        const t = proj / len2
                        const ex = ux - vx * t
                        const ey = uy - vy * t
                        d2 = ex * ex + ey * ey
                    }
                } else {
                    d2 = ux * ux + uy * uy
                }
                if (d2 > maxR2) continue
                const key = (gx + 1048576) * 2097152 + (gy + 1048576)
                const packed = seen.get(key)
                let prevA = 0
                if (packed !== undefined) {
                    const prevStep = Math.floor(packed / 256)
                    // Refresh while still under the brush; reset once clear so a second pass darkens.
                    if (step - prevStep < 2) {
                        const prevByte = packed & 255
                        seen.set(key, step * 256 + prevByte)
                        prevA = prevByte / 255
                        if (prevA >= 0.76) continue
                    }
                }
                // Fixed page-space tooth: valleys stay empty no matter how often passed.
                const tooth = paperTooth(px, py)
                if (tooth < 0.43) continue
                let fall = 1
                if (d2 > inner2) {
                    const dist = Math.sqrt(d2)
                    const edge = minEdge + edgeSpan * paperNoise(px * 0.14 + 7, py * 0.14 + 13)
                    if (dist > edge) continue
                    fall = (edge - dist) / Math.max(0.001, edge - inner)
                }
                const strength = Math.min(1, (tooth - 0.43) / 0.3)
                const s1 = strength * fall
                const targetA = s1 * (0.95 - 0.15 * s1)
                if (targetA <= prevA + 0.12) continue
                const needA = (targetA - prevA) / Math.max(0.01, 1 - prevA)
                if (needA < 0.05) continue
                const bucket = Math.min(4, Math.floor(needA * 6.25))
                const drawnA = CHARCOAL_ALPHAS[bucket]
                const nextA = Math.min(1, prevA + drawnA * (1 - prevA))
                seen.set(key, step * 256 + Math.round(nextA * 255))
                bins[bucket].push(gx * cell, gy * cell)
                any = true
            }
        }
        if (!any) return
        for (let b = 0; b < 5; b++) {
            const buf = bins[b]
            if (!buf.length) continue
            g.globalAlpha = CHARCOAL_ALPHAS[b]
            g.beginPath()
            for (let i = 0; i < buf.length; i += 2) {
                grain(g, buf[i], buf[i + 1], cell, 1)
            }
            g.fill()
            buf.length = 0
        }
    }

    #startDrybrush(g: CanvasRenderingContext2D, p: XY, drawTap: boolean): void {
        this.#dryNormal = undefined
        this.#dryDist = 0
        this.#dryTapped = drawTap
        this.#dryTapPos = { x: p.x, y: p.y }
        if (!drawTap) return
        const r = this.#r
        g.save()
        g.fillStyle = this.#spec.color
        g.globalAlpha = 1
        g.beginPath()
        for (const br of this.#bristles!) {
            const far = Math.sqrt(Math.abs(br.offset)) * r * 0.9
            const cx = p.x + Math.cos(br.phase) * far
            const cy = p.y + Math.sin(br.phase) * far
            const rad = br.width * 0.7
            g.moveTo(cx + rad, cy)
            g.arc(cx, cy, rad, 0, TAU)
        }
        g.fill()
        g.restore()
    }

    #moveDrybrush(g: CanvasRenderingContext2D, a: XY, b: XY): void {
        const bristles = this.#bristles!
        const r = this.#r
        const gap = Math.max(1.5, r * 0.25)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = Math.hypot(dx, dy)
        if (length === 0) return
        const tnx = -dy / length
        const tny = dx / length
        if (!this.#dryNormal) {
            this.#dryNormal = { x: tnx, y: tny }
            if (this.#dryTapped && this.#dryTapPos) {
                // Remove the initial tap mark now that this stroke is a line.
                const reach = strokeReach("drybrush", this.#spec.size)
                g.clearRect(this.#dryTapPos.x - reach, this.#dryTapPos.y - reach, reach * 2, reach * 2)
                this.#dryTapped = false
            }
            for (const br of bristles) {
                br.last = { x: a.x + tnx * br.offset * r, y: a.y + tny * br.offset * r }
            }
        }
        let at = this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        g.save()
        g.strokeStyle = this.#spec.color
        g.lineCap = "round"
        g.globalAlpha = 1
        let prevAt = 0
        for (; at <= length; at += gap) {
            const stepLen = at - prevAt
            prevAt = at
            this.#dryDist += stepLen
            const blend = Math.min(1, Math.max(0.2, stepLen / Math.max(4, r * 0.8)))
            let nx = this.#dryNormal.x + (tnx - this.#dryNormal.x) * blend
            let ny = this.#dryNormal.y + (tny - this.#dryNormal.y) * blend
            const nl = Math.hypot(nx, ny)
            if (nl > 0.001) {
                nx /= nl
                ny /= nl
            } else {
                nx = tnx
                ny = tny
            }
            this.#dryNormal.x = nx
            this.#dryNormal.y = ny
            const t = at / length
            const cx = a.x + dx * t
            const cy = a.y + dy * t
            for (const br of bristles) {
                const tx = cx + nx * br.offset * r
                const ty = cy + ny * br.offset * r
                const last = br.last!
                const wave = Math.sin(this.#dryDist * br.freq + br.phase) + 0.45 * Math.sin(this.#dryDist * br.freq * 2.13 + br.phase * 1.7)
                const wet = Math.max(0, Math.min(1, (wave - br.duty) / 0.45))
                if (wet > 0.04) {
                    // Thinner instead of see-through: translucent pieces show dots at joints.
                    g.lineWidth = br.width * (0.35 + br.alpha) * (0.25 + 0.75 * wet)
                    g.beginPath()
                    g.moveTo(last.x, last.y)
                    g.lineTo(tx, ty)
                    g.stroke()
                }
                br.last = { x: tx, y: ty }
            }
        }
        g.restore()
        this.#rest = at - length
    }

    #moveNeon(g: CanvasRenderingContext2D, b: XY): void {
        const pts = this.#neonPts
        if (!pts) return
        const last = pts[pts.length - 1]
        if (last && last.x === b.x && last.y === b.y) return
        // Redraw the whole stroke so layered translucent glows never show darker joints.
        const reach = strokeReach("neon", this.#spec.size)
        g.clearRect(
            this.#minX - reach,
            this.#minY - reach,
            this.#maxX - this.#minX + reach * 2,
            this.#maxY - this.#minY + reach * 2
        )
        pts.push({ x: b.x, y: b.y })
        if (b.x < this.#minX) this.#minX = b.x
        if (b.x > this.#maxX) this.#maxX = b.x
        if (b.y < this.#minY) this.#minY = b.y
        if (b.y > this.#maxY) this.#maxY = b.y
        drawNeon(g, pts, this.#neonLayers!)
    }

    #startSketch(g: CanvasRenderingContext2D, p: XY): void {
        const size = this.#spec.size
        const mainW = Math.max(0.7, size / 12)
        this.#sketchPoints = [{ x: p.x, y: p.y }]
        this.#rest = Math.max(2, size * 0.25)
        g.save()
        g.fillStyle = this.#spec.color
        g.globalAlpha = 0.85
        g.beginPath()
        g.arc(p.x, p.y, Math.max(0.8, mainW / 2), 0, TAU)
        g.fill()
        g.restore()
    }

    #moveSketch(g: CanvasRenderingContext2D, a: XY, b: XY): void {
        const pts = this.#sketchPoints
        if (!pts) return
        const size = this.#spec.size
        const mainW = Math.max(0.7, size / 12)
        const webW = Math.max(0.5, mainW * 0.5)
        const reach = size * 3
        const reach2 = reach * reach
        const gap = Math.max(2, size * 0.25)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = Math.hypot(dx, dy)
        if (length === 0) return
        let at = this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        g.save()
        g.strokeStyle = this.#spec.color
        g.lineCap = g.lineJoin = "round"
        for (; at <= length; at += gap) {
            const t = at / length
            const px = a.x + dx * t
            const py = a.y + dy * t
            const prev = pts[pts.length - 1]
            g.globalAlpha = 0.85
            g.lineWidth = mainW
            g.beginPath()
            g.moveTo(prev.x, prev.y)
            g.lineTo(px, py)
            g.stroke()
            // Only look back at the last 400 points so long strokes stay fast.
            let found = false
            g.beginPath()
            const from = Math.max(0, pts.length - 400)
            for (let i = from; i < pts.length; i++) {
                const q = pts[i]
                const qx = px - q.x
                const qy = py - q.y
                const d2 = qx * qx + qy * qy
                if (d2 > 0 && d2 < reach2) {
                    found = true
                    g.moveTo(q.x + qx * 0.1, q.y + qy * 0.1)
                    g.lineTo(px - qx * 0.1, py - qy * 0.1)
                }
            }
            if (found) {
                g.globalAlpha = 0.14
                g.lineWidth = webW
                g.stroke()
            }
            pts.push({ x: px, y: py })
        }
        g.restore()
        this.#rest = at - length
    }

    #stampConfetti(g: CanvasRenderingContext2D, a: XY, b: XY, isStart: boolean): void {
        const palette = this.#confettiPalette!
        const r = this.#r
        const gap = Math.max(1, r * 0.45)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const length = isStart ? 0 : Math.hypot(dx, dy)
        if (!isStart && length === 0) return
        let at = isStart ? 0 : this.#rest
        if (at > length) {
            this.#rest = at - length
            return
        }
        const pieces = Math.max(2, Math.min(6, Math.ceil(r / 6)))
        const n = isStart ? Math.max(3, pieces) : pieces
        const rng = this.#rng
        g.save()
        g.globalAlpha = 1
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const x = a.x + dx * t
            const y = a.y + dy * t
            for (let i = 0; i < n; i++) {
                const piece = Math.max(1.5, r * (0.16 + rng() * 0.2))
                const angle = rng() * TAU
                const far = Math.sqrt(rng()) * Math.max(0, r - piece * 0.5)
                const kind = Math.floor(rng() * 3)
                g.save()
                g.translate(x + Math.cos(angle) * far, y + Math.sin(angle) * far)
                g.rotate(rng() * TAU)
                g.fillStyle = palette[Math.floor(rng() * palette.length)]
                if (kind === 0) {
                    g.fillRect(-piece * 0.7, -piece * 0.35, piece * 1.4, piece * 0.7)
                } else if (kind === 1) {
                    g.beginPath()
                    g.arc(0, 0, piece * 0.45, 0, TAU)
                    g.fill()
                } else {
                    g.beginPath()
                    g.moveTo(0, -piece * 0.6)
                    g.lineTo(piece * 0.55, piece * 0.45)
                    g.lineTo(-piece * 0.55, piece * 0.45)
                    g.closePath()
                    g.fill()
                }
                g.restore()
            }
        }
        g.restore()
        this.#rest = at - length
    }
}

export function paintStroke(g: CanvasRenderingContext2D, spec: StrokeSpec): void {
    const pts = spec.points
    if (!pts.length) return
    if (spec.brush === "neon") {
        drawNeon(g, pts, buildNeonLayers(spec.size, rgbOf(spec.color)))
        return
    }
    const painter = new StrokePainter(spec)
    // Skip drawing/clearing the drybrush tap mark on moving strokes so shared canvases aren't erased.
    if (spec.brush === "drybrush" && hasMovement(pts)) {
        skipDryTap.add(painter)
    }
    painter.start(g, pts[0])
    for (let i = 1; i < pts.length; i++) {
        painter.move(g, pts[i - 1], pts[i])
    }
}
