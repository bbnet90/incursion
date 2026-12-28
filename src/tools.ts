// Drawing tools. Every stroke, shape or filled area becomes its own object on the page.
import { FabricImage, IText, Path, Point, util } from "fabric"
import type { FabricObject, ImageSource, PathProps, TMat2D, TPointerEvent, TPointerEventInfo } from "fabric"
import type { Blend, Box, ToolName, ToolOptions, XY } from "./types.ts"
import type { Editor, PageCanvas } from "./editor.ts"
import { canvasOf, rgba } from "./editor.ts"
import { firstColor } from "./gradient.ts"
import { heal } from "./heal.ts"
import { Photo } from "./pictures.ts"
import { floodMask, growMask, maskBounds, maskToImage, trimBounds } from "./raster.ts"
import { polygonPath, shapePath } from "./shapes.ts"

export const BRUSHES = ["pencil", "brush", "calligraphy", "marker", "dotted", "crayon", "charcoal", "drybrush", "spray", "airbrush", "watercolor", "neon", "sketch", "confetti"]
const STAMPED = new Set(["crayon", "charcoal", "drybrush", "spray", "airbrush", "watercolor", "neon", "sketch", "confetti"])
const OPEN = new Set(["line", "curve"])
const MASK_MAX = 1500
const RETOUCH_TOOLS = new Set<ToolName>(["clone", "heal", "mask"])

const hex = ([r, g, b]: Iterable<number>): string => "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")

// Deterministic value noise for charcoal so the paper grain stays put across strokes.
function hash2(x: number, y: number): number {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function paperNoise(x: number, y: number): number {
    const xi = Math.floor(x), yi = Math.floor(y)
    const xf = x - xi, yf = y - yi
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
    const a = hash2(xi, yi), b = hash2(xi + 1, yi)
    const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function paperTooth(px: number, py: number): number {
    return paperNoise(px * .4, py * .4) * .5 + paperNoise(px * .8 + 17, py * .7 + 31) * .3 + hash2(px, py) * .2
}

// Mix an RGB colour toward white (amount > 0) or black (amount < 0).
function shade([r, g, b]: number[], amount: number): string {
    const mix = (v: number): number => Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))
    return `rgb(${mix(r)},${mix(g)},${mix(b)})`
}

function smooth(points: XY[]): string {
    if (points.length === 1) return `M ${points[0].x} ${points[0].y} l 0.01 0`
    let d = `M ${points[0].x} ${points[0].y}`
    for (let i = 1; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1]
        d += ` Q ${a.x} ${a.y} ${(a.x + b.x) / 2} ${(a.y + b.y) / 2}`
    }
    return d + ` L ${points.at(-1)!.x} ${points.at(-1)!.y}`
}

// A slanted pen: every segment is a parallelogram as wide as the nib.
function nib(points: XY[], size: number): string {
    const dx = size * .354, dy = -size * .354
    const list = points.length > 1 ? points : [points[0], { x: points[0].x + .5, y: points[0].y + .5 }]
    let d = ""
    for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i]
        d += `M ${a.x - dx} ${a.y - dy} L ${a.x + dx} ${a.y + dy} L ${b.x + dx} ${b.y + dy} L ${b.x - dx} ${b.y - dy} Z `
    }
    return d
}

const TAPPED = new Set(["polygon", "fill", "gradient", "pick", "zoom", "text"]) // act on one touch, without dragging

interface CropState {
    target: FabricImage; before: Partial<FabricImage>; origin: Point; box: Box; full: Box
    drag?: { handle?: number[]; from: XY; box: Box } | null
}
interface PinchStart { middle: XY; gap: number; view: TMat2D }
interface PrivateCanvas { mainTouchId?: number; _onTouchEnd(e: TouchEvent): void }
interface DragBox extends Box { flipX?: boolean; flipY?: boolean }
interface Bristle {
    offset: number; width: number; alpha: number
    phase: number; freq: number; duty: number; last?: XY
}

export class Tools {
    declare editor: Editor
    declare canvas: PageCanvas
    declare name: ToolName
    declare before: ToolName
    declare options: ToolOptions
    declare points: XY[] | null
    declare tap: XY | null
    declare pan: XY | null
    declare crop?: CropState | null
    declare handPan?: boolean
    declare pinched?: boolean
    declare color: string
    declare anchor: XY
    declare sheet: HTMLCanvasElement | null
    declare sheetScale: number
    declare rest: number
    declare rgb: number[]
    declare airSpot?: HTMLCanvasElement
    declare bristles?: Bristle[]
    declare dryNormal?: XY
    declare dryDist: number
    declare sketchPoints?: XY[]
    declare confettiPalette?: string[]
    declare cutTarget: FabricObject | null
    declare pixels?: Promise<void>
    declare retouchUid: string | null
    declare cloneSource: XY | null
    declare clonePicking: boolean
    declare cloneState: {
        target: Photo; orig: ImageSource; work: HTMLCanvasElement
        origW: number; origH: number; offset: XY; last: XY; radius: number
        minX: number; minY: number; maxX: number; maxY: number; painted: boolean
    } | null
    declare healState: {
        target: Photo; orig: ImageSource; origW: number; origH: number
        radius: number; points: XY[]
    } | null
    declare maskState: {
        target: Photo; work: HTMLCanvasElement; origW: number; origH: number
        maskW: number; maskH: number; last: XY; radius: number
        prevId: string | undefined; prevEl: ImageSource | undefined; painted: boolean
    } | null
    declare patchCanvas?: HTMLCanvasElement
    declare softBrush?: { el: HTMLCanvasElement; radius: number; softness: number }

    constructor(editor: Editor) {
        this.editor = editor
        this.canvas = editor.canvas
        this.name = "select"
        this.options = {
            brush: "pencil", size: 12, color1: "#1b1830", color2: "#ffffff", opacity: 1,
            shape: "rect", outline: false, fill: true, tolerance: 40, eraseAll: false,
            blend: { from: "#ffd21f", to: "#e4572e", direction: "down" },
            maskMode: "hide", maskSoftness: 0.5
        }
        this.points = null
        this.tap = null
        this.retouchUid = null
        this.cloneSource = null
        this.clonePicking = false
        this.cloneState = null
        this.healState = null
        this.maskState = null
        const c = this.canvas
        c.on("mouse:down", e => this.#down(e as TPointerEventInfo<MouseEvent>))
        c.on("mouse:move", e => this.#move(e as TPointerEventInfo<MouseEvent>))
        c.on("mouse:up", e => this.#up(e as TPointerEventInfo<MouseEvent>))
        c.on("mouse:dblclick", () => { if (this.name === "polygon") this.finish() })
        c.on("mouse:out", () => { if (!this.points) this.#clear() })
        c.on("after:render", () => { if (this.crop) this.#drawCrop() })
        // Undo, redo and another page put other objects there: nothing half done may hold on to the old ones.
        editor.addEventListener("leaving", () => {
            if (this.crop) this.cancelCrop()
            this.#cancelRetouchStroke()
            this.pan = this.tap = null
            this.#clearStroke()
            this.#clear()
            if (this.cutTarget) this.use("select")
        })
        editor.addEventListener("pages", () => { if (RETOUCH_TOOLS.has(this.name) && !this.retouchTarget) this.use("select") })
        editor.addEventListener("view", () => { if (this.name === "polygon" && this.points) this.#polygon({ ...this.points.at(-1)! }) })
        this.#pinching()
    }

    // ---- two fingers: zoom and move the view, with any tool ----
    #pinching(): void {
        const { holder } = this.editor, c = this.canvas
        let start: PinchStart | null = null, found = false
        const fingers = (e: TouchEvent): Touch[] => [...e.touches].filter(f => holder.contains(f.target as Node)).slice(0, 2)
        const measure = ([a, b]: Touch[]): { middle: XY; gap: number } => {
            const r = holder.getBoundingClientRect()
            return { middle: { x: (a.clientX + b.clientX) / 2 - r.left, y: (a.clientY + b.clientY) / 2 - r.top }, gap: Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) }
        }
        const stop = (e: TouchEvent): void => { e.preventDefault(); e.stopPropagation() }
        const begin = (pair: Touch[]): void => { start = { ...measure(pair), view: [...c.viewportTransform] as TMat2D } }
        const down = (e: TouchEvent): void => {
            const pair = fingers(e)
            if (!this.pinched && pair.length < 2) return
            stop(e)
            if (!this.pinched) {
                this.pinched = true
                this.#interrupt()
                // Lifting the last finger must not choose or open what is under it.
                found = c.skipTargetFind
                c.skipTargetFind = true
            }
            if (pair.length === 2) begin(pair)
        }
        const move = (e: TouchEvent): void => {
            if (!this.pinched) return
            stop(e)
            const pair = fingers(e)
            if (pair.length < 2 || !start) return
            const now = measure(pair)
            this.editor.pinch(start, now.middle, now.gap / start.gap)
        }
        const up = (e: TouchEvent): void => {
            if (!this.pinched) return
            const pair = fingers(e)
            if (pair.length === 2) begin(pair)
            else start = null
            // Fabric must hear about the last finger, or it keeps waiting for it.
            if (e.touches.length) stop(e)
        }
        const done = (e: TouchEvent): void => {
            if (e.touches.length) return
            if (e.type === "touchcancel") {
                this.#interrupt()
                if ((c as unknown as PrivateCanvas).mainTouchId !== undefined) (c as unknown as PrivateCanvas)._onTouchEnd(e)
            }
            if (!this.pinched) return
            this.pinched = false
            c.skipTargetFind = found
        }
        const early = { capture: true, passive: false }
        holder.addEventListener("touchstart", down, early)
        holder.addEventListener("touchmove", move, early)
        holder.addEventListener("touchend", up, early)
        // After Fabric's own listener on the document
        addEventListener("touchend", done)
        addEventListener("touchcancel", done)
    }

    #clearStroke(): void {
        this.points = null
        this.sheet = null
        this.airSpot = undefined
        this.bristles = undefined
        this.dryNormal = undefined
        this.sketchPoints = undefined
        this.confettiPalette = undefined
    }

    // Forget what the first finger began. The corners of a free polygon stay.
    #interrupt(): void {
        this.pan = this.tap = null
        this.#cancelRetouchStroke()
        if (this.crop?.drag) Object.assign(this.crop, { box: this.crop.drag.box, drag: null })
        if (this.name !== "polygon") { this.#clearStroke(); this.#clear() }
        this.editor.cancelDrag()
    }

    use(name: ToolName): void {
        if (this.name === name && name !== "select") return
        if (this.crop) this.cancelCrop()
        this.#cancelRetouchStroke()
        this.#clearStroke()
        this.cutTarget = null
        if (!RETOUCH_TOOLS.has(name)) {
            this.patchCanvas = this.softBrush = undefined // can be large
            this.retouchUid = null
            this.clonePicking = false
        } else if (name !== "clone") {
            this.clonePicking = false
        }
        this.#clear()
        this.before = this.name
        this.name = name
        this.editor.setInteractive(name === "select")
        const cursors: Partial<Record<ToolName, string>> = { select: "default", text: "text", pan: "grab", zoom: "zoom-in" }
        this.canvas.defaultCursor = cursors[name] ?? "crosshair"
        this.canvas.setCursor(this.canvas.defaultCursor)
        this.editor.emit("tool", { name })
    }

    // Space bar or middle button: move the view without changing the tool.
    set panning(on: boolean) {
        this.handPan = on
        this.canvas.setCursor(on ? "grab" : this.canvas.defaultCursor)
        this.canvas.skipTargetFind = on || Boolean(this.crop) || !this.editor.interactive
        this.canvas.selection = !on && !this.crop && this.editor.interactive && !this.editor.layerMode
    }

    #at(e: TPointerEvent): XY {
        const p = this.canvas.getScenePoint(e)
        return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }
    }

    // ---- preview on the upper canvas, in page coordinates ----
    #clear(): void { this.canvas.clearContext(this.canvas.contextTop) }

    #preview(draw: (ctx: CanvasRenderingContext2D) => void): void {
        this.#clear()
        const ctx = this.canvas.contextTop
        ctx.save()
        ctx.transform(...this.canvas.viewportTransform)
        draw(ctx)
        ctx.restore()
    }

    #drawRing(ctx: CanvasRenderingContext2D, p: XY, size: number): void {
        for (const [color, extra] of [["#ffffff", 2.5], ["#1b1830", 1]] as const) {
            ctx.strokeStyle = color
            ctx.lineWidth = extra / this.editor.zoom
            ctx.beginPath()
            ctx.arc(p.x, p.y, size / 2, 0, Math.PI * 2)
            ctx.stroke()
        }
    }

    #crosshair(ctx: CanvasRenderingContext2D, p: XY): void {
        const arm = 9 / this.editor.zoom
        const gap = 2.5 / this.editor.zoom
        for (const [color, width] of [["#ffffff", 3], ["#1b1830", 1.3]] as const) {
            ctx.strokeStyle = color
            ctx.lineWidth = width / this.editor.zoom
            ctx.beginPath()
            ctx.moveTo(p.x - arm, p.y); ctx.lineTo(p.x - gap, p.y)
            ctx.moveTo(p.x + gap, p.y); ctx.lineTo(p.x + arm, p.y)
            ctx.moveTo(p.x, p.y - arm); ctx.lineTo(p.x, p.y - gap)
            ctx.moveTo(p.x, p.y + gap); ctx.lineTo(p.x, p.y + arm)
            ctx.stroke()
        }
    }

    #ring(p: XY, size: number): void {
        this.#preview(ctx => this.#drawRing(ctx, p, size))
    }

    // ---- mouse and touch ----
    #down({ e }: TPointerEventInfo<MouseEvent>): void {
        if (this.handPan || this.name === "pan" || e.button === 1) {
            this.pan = { x: e.clientX, y: e.clientY }
            this.canvas.setCursor("grabbing")
            return
        }
        const p = this.#at(e)
        if (this.crop) return this.#cropDown(p)
        if (RETOUCH_TOOLS.has(this.name)) return this.#retouchDown(p, e)
        const second = e.button === 2
        if (TAPPED.has(this.name)) {
            // A finger on the screen can be the first of two: wait until it is lifted.
            if (e.type === "touchstart") this.tap = p
            else this.#tapped(p, second, e.altKey)
            return
        }
        switch (this.name) {
            case "draw": case "erase": {
                this.points = [p]
                this.color = second ? this.options.color2 : this.options.color1
                if (this.name === "draw" && STAMPED.has(this.options.brush)) this.#startStamp(p)
                this.#stroke()
                break
            }
            case "shape": case "lasso": this.points = [p]; this.anchor = p; break
        }
    }

    #tapped(p: XY, second: boolean, alt: boolean): void {
        const [x, y] = this.#viewport(p)
        switch (this.name) {
            case "polygon": (this.points ??= []).push(p); this.#polygon(p); break
            case "fill": this.fill(p, second ? this.options.color2 : this.options.color1); break
            case "gradient": {
                const { from, to, direction } = this.options.blend
                this.fill(p, second ? { from: to, to: from, direction } : { from, to, direction })
                break
            }
            case "pick": this.pick(p, second); break
            case "zoom": this.editor.zoomTo(this.editor.zoom * (alt || second ? 1 / 1.5 : 1.5), { x, y }); break
            case "text": this.#placeText(p); break
        }
    }

    #move({ e }: TPointerEventInfo<MouseEvent>): void {
        if (this.pan) {
            this.editor.panBy(e.clientX - this.pan.x, e.clientY - this.pan.y)
            this.pan = { x: e.clientX, y: e.clientY }
            return
        }
        const p = this.#at(e)
        if (this.crop) return this.#cropMove(p)
        if (RETOUCH_TOOLS.has(this.name)) return this.#retouchMove(p)
        if (this.name === "polygon" && this.points) return this.#polygon(p)
        if (!this.points) {
            if (this.name === "draw" || this.name === "erase") this.#ring(p, this.options.size)
            return
        }
        if (this.name === "shape") return this.#shape(p, e.shiftKey)
        const last = this.points.at(-1)!
        if (Math.hypot(p.x - last.x, p.y - last.y) * this.editor.zoom < 1.5) return
        this.points.push(p)
        if (this.name === "lasso") this.#lasso()
        else this.#stroke(last, p)
    }

    #up({ e }: TPointerEventInfo<MouseEvent>): void {
        if (this.pan) { this.pan = null; this.canvas.setCursor(this.handPan || this.name === "pan" ? "grab" : this.canvas.defaultCursor); return }
        if (this.crop) { this.crop.drag = null; return }
        if (this.tap && this.name === "clone") {
            const p = this.tap
            this.tap = null
            this.#pickCloneSource(p)
            return
        }
        if (RETOUCH_TOOLS.has(this.name)) return this.#retouchUp()
        if (this.tap) { const p = this.tap; this.tap = null; return this.#tapped(p, false, false) }
        if (!this.points || this.name === "polygon") return
        const points = this.points, p = this.#at(e)
        this.points = null
        this.#clear()
        if (this.name === "draw") this.#endStroke(points)
        if (this.name === "erase") this.erase(points)
        if (this.name === "shape") this.#endShape(p, e.shiftKey)
        if (this.name === "lasso") this.#endLasso(points)
    }

    // ---- pencil and brushes ----
    #path(points: XY[]): Path {
        const { brush, size, opacity } = this.options, color = this.color
        const common = { kind: "stroke", name: brush, opacity }
        if (brush === "calligraphy") return new Path(nib(points, size), { ...common, fill: color, stroke: color, strokeWidth: .5, strokeLineJoin: "round" })
        if (brush === "dotted") return new Path(smooth(points), {
            ...common, fill: null, stroke: color, strokeWidth: size,
            strokeLineCap: "round", strokeLineJoin: "round", strokeDashArray: [0, size * 1.8]
        })
        return new Path(smooth(points), {
            ...common, fill: null, stroke: color, strokeWidth: size,
            strokeLineCap: brush === "marker" ? "square" : "round", strokeLineJoin: "round",
            opacity: brush === "marker" ? opacity * .45 : opacity
        })
    }

    #stroke(from?: XY, to?: XY): void {
        const { size, brush, opacity } = this.options
        if (this.name === "erase") {
            this.#preview(ctx => {
                ctx.strokeStyle = firstColor(this.editor.page.background) || "#ffffff"
                ctx.globalAlpha = .85
                ctx.lineWidth = size
                ctx.lineCap = ctx.lineJoin = "round"
                ctx.stroke(new Path2D(smooth(this.points!)))
            })
            return
        }
        if (STAMPED.has(brush)) {
            if (from) this.#stamp(from, to!)
            this.#preview(ctx => {
                ctx.globalAlpha = opacity * (brush === "watercolor" ? .55 : 1)
                ctx.drawImage(this.sheet!, 0, 0, this.editor.page.width, this.editor.page.height)
            })
            return
        }
        this.#preview(ctx => {
            ctx.globalAlpha = brush === "marker" ? opacity * .45 : opacity
            ctx.strokeStyle = ctx.fillStyle = this.color
            ctx.lineJoin = "round"
            if (brush === "calligraphy") return ctx.fill(new Path2D(nib(this.points!, size)))
            ctx.lineCap = brush === "marker" ? "square" : "round"
            ctx.lineWidth = size
            if (brush === "dotted") ctx.setLineDash([0, size * 1.8])
            ctx.stroke(new Path2D(smooth(this.points!)))
        })
    }

    // Pixel brushes are painted on a sheet as big as the page.
    #startStamp(p: XY): void {
        const { width, height } = this.editor.page, { brush, size, color1, color2 } = this.options
        this.sheetScale = Math.min(1, 2500 / Math.max(width, height))
        this.sheet = canvasOf(width * this.sheetScale, height * this.sheetScale)
        this.rest = 0
        this.rgb = rgba(this.color)
        const s = this.sheetScale, r = Math.max(1, size / 2) * s
        if (brush === "airbrush") {
            const d = Math.ceil(r * 2) + 2, half = d / 2
            const spot = canvasOf(d, d), sg = spot.getContext("2d")!
            const [cr, cg, cb] = this.rgb
            const paint = sg.createRadialGradient(half, half, 0, half, half, r)
            paint.addColorStop(0, `rgba(${cr},${cg},${cb},1)`)
            paint.addColorStop(.25, `rgba(${cr},${cg},${cb},.78)`)
            paint.addColorStop(.5, `rgba(${cr},${cg},${cb},.38)`)
            paint.addColorStop(.75, `rgba(${cr},${cg},${cb},.11)`)
            paint.addColorStop(1, `rgba(${cr},${cg},${cb},0)`)
            sg.fillStyle = paint
            sg.fillRect(0, 0, d, d)
            this.airSpot = spot
        } else if (brush === "drybrush") {
            const count = Math.round(12 + Math.min(1, Math.max(0, (size - 1) / 150)) * 28)
            this.bristles = Array.from({ length: count }, (_, i) => {
                const even = count > 1 ? -.9 + (1.8 * i) / (count - 1) : 0
                const offset = Math.max(-1, Math.min(1, even + (Math.random() - .5) * (1.8 / count)))
                return {
                    offset,
                    width: Math.max(.7 * s, r * (.045 + Math.random() * .085)),
                    alpha: .35 + Math.random() * .55,
                    phase: Math.random() * Math.PI * 2,
                    freq: (.02 + Math.random() * .035) / s,
                    duty: -.35 + Math.random() * .65
                }
            })
            this.dryNormal = undefined
            this.dryDist = 0
        } else if (brush === "sketch") {
            this.sketchPoints = [{ x: p.x * s, y: p.y * s }]
            this.rest = Math.max(2, size * .25) * s
        } else if (brush === "confetti") {
            const c1 = rgba(color1), c2 = rgba(color2)
            this.confettiPalette = [
                shade(c1, 0), shade(c1, .38), shade(c1, -.32),
                shade(c2, 0), shade(c2, .38), shade(c2, -.32)
            ]
        }
        this.#stamp(p, p)
    }

    #stamp(a: XY, b: XY): void {
        const g = this.sheet!.getContext("2d")!, s = this.sheetScale, { brush } = this.options
        const r = Math.max(1, this.options.size / 2) * s
        if (brush === "neon") return this.#drawNeon(g, s)
        if (brush === "charcoal") return this.#stampCharcoal(g, a, b, s, r)
        if (brush === "drybrush") return this.#stampDrybrush(g, a, b, s, r)
        if (brush === "sketch") return this.#stampSketch(g, a, b, s)
        if (brush === "confetti") return this.#stampConfetti(g, a, b, s, r)
        const length = Math.hypot(b.x - a.x, b.y - a.y) * s
        if (brush === "airbrush") {
            const spot = this.airSpot!, half = spot.width / 2
            const airGap = Math.max(.5, r * .15)
            g.globalAlpha = .15
            let at = length ? this.rest : 0
            for (; at <= length; at += airGap) {
                const t = length ? at / length : 0
                const x = (a.x + (b.x - a.x) * t) * s, y = (a.y + (b.y - a.y) * t) * s
                g.drawImage(spot, x - half, y - half)
            }
            g.globalAlpha = 1
            this.rest = at - length
            return
        }
        const gap = Math.max(.6, r * ({ spray: .5, crayon: .16, watercolor: .22 } as Record<string, number>)[brush])
        g.fillStyle = this.color
        let at = length ? this.rest : 0
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const x = (a.x + (b.x - a.x) * t) * s, y = (a.y + (b.y - a.y) * t) * s
            if (brush === "watercolor") {
                const w = r * (.8 + Math.random() * .35), ox = (Math.random() - .5) * r * .3, oy = (Math.random() - .5) * r * .3
                const paint = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, w)
                const [cr, cg, cb] = rgba(this.color)
                paint.addColorStop(0, `rgba(${cr},${cg},${cb},.16)`)
                paint.addColorStop(.8, `rgba(${cr},${cg},${cb},.13)`)
                paint.addColorStop(1, `rgba(${cr},${cg},${cb},0)`)
                g.fillStyle = paint
                g.beginPath(); g.arc(x + ox, y + oy, w, 0, Math.PI * 2); g.fill()
                continue
            }
            const dots = brush === "spray" ? Math.ceil(r * 1.2) : Math.ceil(r * 1.5)
            for (let i = 0; i < dots; i++) {
                const angle = Math.random() * Math.PI * 2
                const far = r * (brush === "spray" ? Math.random() ** .7 : Math.sqrt(Math.random()))
                const dot = brush === "spray" ? 1.2 : .7 + Math.random() * 1.3
                g.globalAlpha = brush === "spray" ? .75 : .18 + Math.random() * .4
                g.fillRect(x + Math.cos(angle) * far, y + Math.sin(angle) * far, dot, dot)
            }
            g.globalAlpha = 1
        }
        this.rest = at - length
    }

    #stampCharcoal(g: CanvasRenderingContext2D, a: XY, b: XY, s: number, r: number): void {
        const sheet = g.canvas, [cr, cg, cb] = this.rgb
        const gap = Math.max(1, r * .45)
        const length = Math.hypot(b.x - a.x, b.y - a.y) * s
        const pad = Math.ceil(r * 1.15) + 1
        const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) * s - pad))
        const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) * s - pad))
        const x1 = Math.min(sheet.width, Math.ceil(Math.max(a.x, b.x) * s + pad))
        const y1 = Math.min(sheet.height, Math.ceil(Math.max(a.y, b.y) * s + pad))
        const bw = x1 - x0, bh = y1 - y0
        if (bw <= 0 || bh <= 0) {
            if (length) this.rest = ((this.rest - length) % gap + gap) % gap
            return
        }
        const img = g.getImageData(x0, y0, bw, bh), data = img.data
        const inner = r * .65, maxR = r * 1.14, maxR2 = maxR * maxR
        let at = length ? this.rest : 0
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const cx = (a.x + (b.x - a.x) * t) * s, cy = (a.y + (b.y - a.y) * t) * s
            const sx0 = Math.max(x0, Math.floor(cx - maxR))
            const sy0 = Math.max(y0, Math.floor(cy - maxR))
            const sx1 = Math.min(x1, Math.ceil(cx + maxR))
            const sy1 = Math.min(y1, Math.ceil(cy + maxR))
            for (let py = sy0; py < sy1; py++) {
                const dy = py - cy, dy2 = dy * dy
                for (let px = sx0; px < sx1; px++) {
                    const dx = px - cx, d2 = dx * dx + dy2
                    if (d2 > maxR2) continue
                    // Fixed paper texture: valley pixels stay empty no matter how often you pass over them.
                    const tooth = paperTooth(px, py)
                    if (tooth < .43) continue
                    const dist = Math.sqrt(d2)
                    const edge = r * (.86 + .28 * paperNoise(px * .14 + 7, py * .14 + 13))
                    if (dist > edge) continue
                    const fall = dist <= inner ? 1 : (edge - dist) / Math.max(.001, edge - inner)
                    const strength = Math.min(1, (tooth - .43) / .3)
                    const srcA = .38 * strength * fall
                    if (srcA <= 0) continue
                    const idx = ((py - y0) * bw + (px - x0)) * 4
                    const dstA = data[idx + 3] / 255
                    data[idx] = cr
                    data[idx + 1] = cg
                    data[idx + 2] = cb
                    data[idx + 3] = Math.round((srcA + dstA * (1 - srcA)) * 255)
                }
            }
        }
        g.putImageData(img, x0, y0)
        this.rest = at - length
    }

    #stampDrybrush(g: CanvasRenderingContext2D, a: XY, b: XY, s: number, r: number): void {
        const bristles = this.bristles!
        const gap = Math.max(1.5, r * .25)
        const dx = (b.x - a.x) * s, dy = (b.y - a.y) * s
        const length = Math.hypot(dx, dy)
        g.strokeStyle = g.fillStyle = this.color
        g.lineCap = "round"
        if (!length) {
            const x = a.x * s, y = a.y * s
            for (const br of bristles) {
                const far = Math.sqrt(Math.abs(br.offset)) * r * .9
                g.beginPath(); g.arc(x + Math.cos(br.phase) * far, y + Math.sin(br.phase) * far, br.width * .7, 0, Math.PI * 2); g.fill()
            }
            return
        }
        const tnx = -dy / length, tny = dx / length
        if (!this.dryNormal) {
            this.dryNormal = { x: tnx, y: tny }
            g.clearRect(0, 0, g.canvas.width, g.canvas.height) // the mark of a tap: this is a line after all
            for (const br of bristles) br.last = { x: a.x * s + tnx * br.offset * r, y: a.y * s + tny * br.offset * r }
        }
        let at = this.rest
        let prevAt = 0
        for (; at <= length; at += gap) {
            const stepLen = at - prevAt
            prevAt = at
            this.dryDist += stepLen
            const blend = Math.min(1, Math.max(.2, stepLen / Math.max(4, r * .8)))
            let nx = this.dryNormal.x + (tnx - this.dryNormal.x) * blend
            let ny = this.dryNormal.y + (tny - this.dryNormal.y) * blend
            const nl = Math.hypot(nx, ny)
            if (nl > .001) { nx /= nl; ny /= nl } else { nx = tnx; ny = tny }
            this.dryNormal.x = nx
            this.dryNormal.y = ny
            const t = at / length
            const cx = a.x * s + dx * t, cy = a.y * s + dy * t
            for (const br of bristles) {
                const tx = cx + nx * br.offset * r, ty = cy + ny * br.offset * r
                const last = br.last!
                const wave = Math.sin(this.dryDist * br.freq + br.phase) + .45 * Math.sin(this.dryDist * br.freq * 2.13 + br.phase * 1.7)
                const wet = Math.max(0, Math.min(1, (wave - br.duty) / .45))
                if (wet > .04) {
                    // Thinner instead of see-through: see-through pieces would show a dot at every joint.
                    g.lineWidth = br.width * (.35 + br.alpha) * (.25 + .75 * wet)
                    g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(tx, ty); g.stroke()
                }
                br.last = { x: tx, y: ty }
            }
        }
        this.rest = at - length
    }

    // Redraw the whole stroke per move so layered translucent glows never show darker joints.
    #drawNeon(g: CanvasRenderingContext2D, s: number): void {
        const pts = this.points!, size = this.options.size * s
        const [cr, cg, cb] = this.rgb
        const wr = Math.round(cr + (255 - cr) * .75)
        const wg = Math.round(cg + (255 - cg) * .75)
        const wb = Math.round(cb + (255 - cb) * .75)
        g.clearRect(0, 0, g.canvas.width, g.canvas.height)
        g.lineCap = "round"
        g.lineJoin = "round"
        g.globalAlpha = 1
        g.beginPath()
        if (pts.length === 1) {
            g.moveTo(pts[0].x * s, pts[0].y * s)
            g.lineTo(pts[0].x * s + .01, pts[0].y * s)
        } else {
            g.moveTo(pts[0].x * s, pts[0].y * s)
            for (let i = 1; i < pts.length - 1; i++) {
                const a = pts[i], b = pts[i + 1]
                g.quadraticCurveTo(a.x * s, a.y * s, ((a.x + b.x) / 2) * s, ((a.y + b.y) / 2) * s)
            }
            const last = pts.at(-1)!
            g.lineTo(last.x * s, last.y * s)
        }
        // Many faint strokes, each a little thinner, make a glow without visible steps.
        const layers = Array.from({ length: 9 }, (_, i): [number, string] => [size * (2.4 - i * .2), `rgba(${cr},${cg},${cb},${(.03 + i * .021).toFixed(3)})`])
        layers.push([size * .56, `rgb(${cr},${cg},${cb})`], [size * .4, shade(this.rgb, .4)], [size * .28, `rgb(${wr},${wg},${wb})`])
        for (const [width, stroke] of layers) {
            g.lineWidth = width
            g.strokeStyle = stroke
            g.stroke()
        }
    }

    #stampSketch(g: CanvasRenderingContext2D, a: XY, b: XY, s: number): void {
        const pts = this.sketchPoints!, size = this.options.size
        const mainW = Math.max(.7, size / 12) * s
        const webW = Math.max(.5, mainW * .5)
        const reach = size * 3 * s, reach2 = reach * reach
        const gap = Math.max(2, size * .25) * s
        const length = Math.hypot(b.x - a.x, b.y - a.y) * s
        g.strokeStyle = g.fillStyle = this.color
        g.lineCap = g.lineJoin = "round"
        if (!length) {
            const p = pts[0]
            g.globalAlpha = .85
            g.beginPath(); g.arc(p.x, p.y, Math.max(.8 * s, mainW / 2), 0, Math.PI * 2); g.fill()
            g.globalAlpha = 1
            return
        }
        let at = this.rest
        for (; at <= length; at += gap) {
            const t = at / length
            const px = (a.x + (b.x - a.x) * t) * s, py = (a.y + (b.y - a.y) * t) * s
            const prev = pts.at(-1)!
            g.globalAlpha = .85
            g.lineWidth = mainW
            g.beginPath(); g.moveTo(prev.x, prev.y); g.lineTo(px, py); g.stroke()
            // Only look back at the last 400 points so long strokes stay fast.
            let found = false
            g.beginPath()
            const start = Math.max(0, pts.length - 400)
            for (let i = start; i < pts.length; i++) {
                const q = pts[i], dx = px - q.x, dy = py - q.y, d2 = dx * dx + dy * dy
                if (d2 > 0 && d2 < reach2) {
                    found = true
                    g.moveTo(q.x + dx * .1, q.y + dy * .1)
                    g.lineTo(px - dx * .1, py - dy * .1)
                }
            }
            if (found) {
                g.globalAlpha = .14
                g.lineWidth = webW
                g.stroke()
            }
            pts.push({ x: px, y: py })
        }
        this.rest = at - length
        g.globalAlpha = 1
    }

    #stampConfetti(g: CanvasRenderingContext2D, a: XY, b: XY, s: number, r: number): void {
        const palette = this.confettiPalette!
        const gap = Math.max(1, r * .45)
        const length = Math.hypot(b.x - a.x, b.y - a.y) * s
        const pieces = Math.max(2, Math.min(6, Math.ceil(r / 6)))
        g.globalAlpha = 1
        let at = length ? this.rest : 0
        for (; at <= length; at += gap) {
            const t = length ? at / length : 0
            const x = (a.x + (b.x - a.x) * t) * s, y = (a.y + (b.y - a.y) * t) * s
            const n = length ? pieces : Math.max(3, pieces)
            for (let i = 0; i < n; i++) {
                const piece = Math.max(1.5 * s, r * (.16 + Math.random() * .2))
                const angle = Math.random() * Math.PI * 2
                const far = Math.sqrt(Math.random()) * Math.max(0, r - piece * .5)
                const kind = Math.floor(Math.random() * 3)
                g.save()
                g.translate(x + Math.cos(angle) * far, y + Math.sin(angle) * far)
                g.rotate(Math.random() * Math.PI * 2)
                g.fillStyle = palette[Math.floor(Math.random() * palette.length)]
                if (kind === 0) g.fillRect(-piece * .7, -piece * .35, piece * 1.4, piece * .7)
                else if (kind === 1) { g.beginPath(); g.arc(0, 0, piece * .45, 0, Math.PI * 2); g.fill() }
                else {
                    g.beginPath()
                    g.moveTo(0, -piece * .6)
                    g.lineTo(piece * .55, piece * .45)
                    g.lineTo(-piece * .55, piece * .45)
                    g.closePath()
                    g.fill()
                }
                g.restore()
            }
        }
        this.rest = at - length
    }

    async #endStroke(points: XY[]): Promise<void> {
        const { brush, opacity } = this.options
        if (!STAMPED.has(brush)) {
            const path = this.#path(points)
            this.editor.add(path, { select: false })
            return
        }
        const sheet = this.sheet!
        this.sheet = null
        this.airSpot = undefined
        this.bristles = undefined
        this.dryNormal = undefined
        this.sketchPoints = undefined
        this.confettiPalette = undefined
        await this.#addPixels(sheet, 1 / this.sheetScale, { kind: "stroke", name: brush, opacity: opacity * (brush === "watercolor" ? .55 : 1) })
    }

    // Cuts away the empty part of a page-sized canvas and adds the rest as one object.
    async #addPixels(el: HTMLCanvasElement, scale: number, props: Partial<FabricObject>, index?: number): Promise<FabricImage | null> {
        const g = el.getContext("2d")!
        const box = trimBounds(g.getImageData(0, 0, el.width, el.height).data, el.width, el.height)
        if (!box) return null
        const cut = canvasOf(box.w, box.h)
        cut.getContext("2d")!.drawImage(el, -box.x, -box.y)
        const image = await this.editor.imageFromCanvas(cut, { left: box.x * scale, top: box.y * scale, scaleX: scale, scaleY: scale, strokeWidth: 0, ...props })
        this.editor.add(image, { select: false, commit: false })
        if (index !== undefined) this.canvas.moveObjectTo(image, index)
        this.editor.commit()
        return image
    }

    // ---- shapes ----
    #box(p: XY, square: boolean): DragBox {
        const a = this.anchor
        let w = p.x - a.x, h = p.y - a.y
        if (square) {
            const m = Math.max(Math.abs(w), Math.abs(h))
            w = Math.sign(w || 1) * m
            h = Math.sign(h || 1) * m
        }
        return { x: Math.min(a.x, a.x + w), y: Math.min(a.y, a.y + h), w: Math.abs(w), h: Math.abs(h), flipX: w < 0, flipY: h < 0 }
    }

    shapeObject(id: string, w: number, h: number, props: Partial<PathProps> = {}): Path {
        const { color1, color2, size, outline, fill, opacity } = this.options
        const open = OPEN.has(id)
        return new Path(shapePath(id, w, h), {
            kind: "shape", shapeId: id, name: id, opacity,
            fill: open || !fill ? "transparent" : color1,
            stroke: open || !fill ? color1 : outline ? color2 : null,
            strokeWidth: open || outline || !fill ? size : 0,
            strokeLineJoin: "round", strokeLineCap: "round", ...props
        })
    }

    #shape(p: XY, square: boolean): void {
        const b = this.#box(p, square), { shape, fill, outline, color1, color2, size } = this.options
        if (b.w < 1 && b.h < 1) return
        this.#preview(ctx => {
            ctx.translate(b.x + (b.flipX ? b.w : 0), b.y + (b.flipY ? b.h : 0))
            ctx.scale(b.flipX ? -1 : 1, b.flipY ? -1 : 1)
            const path = new Path2D(shapePath(shape, b.w, b.h)), open = OPEN.has(shape)
            ctx.lineJoin = ctx.lineCap = "round"
            ctx.lineWidth = size
            if (!open && fill) { ctx.fillStyle = color1; ctx.fill(path) }
            if (open || !fill || outline) { ctx.strokeStyle = open || !fill ? color1 : color2; ctx.stroke(path) }
        })
    }

    #endShape(p: XY, square: boolean): void {
        const { shape } = this.options
        let b: DragBox = this.#box(p, square)
        // A simple click places a shape of a sensible size.
        if (b.w * this.editor.zoom < 6 && b.h * this.editor.zoom < 6) {
            const s = this.editor.page.width * .25
            b = { x: b.x - s / 2, y: b.y - s / 2, w: s, h: OPEN.has(shape) ? s * .6 : s }
        }
        const o = this.shapeObject(shape, b.w, b.h, { flipX: Boolean(b.flipX), flipY: Boolean(b.flipY) })
        const half = o.strokeWidth / 2
        o.set({ left: b.x - half, top: b.y - half })
        this.use("select")
        this.editor.add(o)
    }

    #polygon(p: XY): void {
        const all = [...this.points!, p], first = this.points![0]
        if (this.points!.length > 2 && this.points!.at(-1) === p && Math.hypot(p.x - first.x, p.y - first.y) * this.editor.zoom < 12) {
            this.points!.pop()
            return this.finish()
        }
        this.#preview(ctx => {
            ctx.strokeStyle = this.options.color1
            ctx.lineWidth = Math.max(1.5 / this.editor.zoom, this.options.fill ? 0 : this.options.size)
            ctx.lineJoin = "round"
            ctx.stroke(new Path2D(polygonPath(all, false)))
            ctx.fillStyle = "#0b7a5c"
            ctx.beginPath()
            ctx.arc(first.x, first.y, 5 / this.editor.zoom, 0, Math.PI * 2)
            ctx.fill()
        })
    }

    // Enter, double click or a click on the first point closes a polygon.
    finish(): void {
        if (this.name !== "polygon" || !this.points) return
        const points = this.points.filter((p, i, all) => !i || Math.hypot(p.x - all[i - 1].x, p.y - all[i - 1].y) > 1)
        this.points = null
        this.#clear()
        if (points.length < 3) return
        const { fill, outline, color1, color2, size, opacity } = this.options
        this.use("select")
        this.editor.add(new Path(polygonPath(points, true), {
            kind: "shape", name: "polygon", opacity, fill: fill ? color1 : "transparent",
            stroke: !fill ? color1 : outline ? color2 : null, strokeWidth: !fill || outline ? size : 0, strokeLineJoin: "round"
        }))
    }

    cancel(): void {
        if (this.crop) return this.cancelCrop()
        if (RETOUCH_TOOLS.has(this.name)) return this.finishRetouch()
        if (this.points) { this.#clearStroke(); this.#clear(); return }
        if (this.name !== "select") this.use("select")
        else { this.canvas.discardActiveObject(); this.canvas.requestRenderAll() }
    }

    #placeText(p: XY): void {
        const t = this.editor.text("", { left: p.x, top: p.y, width: this.editor.page.width * .4, textAlign: "left", fill: this.options.color1 })
        t.top -= t.fontSize / 2
        this.use("select")
        this.editor.add(t, { commit: false })
        t.enterEditing()
    }

    // ---- free-form selection ----
    #lasso(): void {
        this.#preview(ctx => {
            const path = new Path2D(polygonPath(this.points!, true))
            ctx.fillStyle = "rgba(11,122,92,.12)"
            ctx.fill(path)
            ctx.strokeStyle = "#0b7a5c"
            ctx.lineWidth = 1.5 / this.editor.zoom
            ctx.setLineDash([6 / this.editor.zoom, 4 / this.editor.zoom])
            ctx.stroke(path)
        })
    }

    #endLasso(points: XY[]): Promise<void> | undefined {
        const cut = this.cutTarget
        this.use("select")
        if (points.length < 3) return
        const area = new Path2D(polygonPath(points, true))
        if (cut) return this.#cutOut(cut, area)
        const g = canvasOf(1, 1).getContext("2d")!
        this.editor.select(this.editor.objects.filter(o => {
            const c = o.getCenterPoint()
            return o.selectable && g.isPointInPath(area, c.x, c.y)
        }))
    }

    // Keep only the part of a photo inside a hand-drawn line.
    startCutOut(target: FabricObject): void {
        this.use("lasso")
        this.cutTarget = target
    }

    #cutOut(target: FabricObject, area: Path2D): Promise<void> {
        return this.#queue(async () => {
            const image = await this.#repaint(target, (g, scale) => {
                g.globalCompositeOperation = "destination-in"
                g.scale(scale, scale)
                g.fill(area)
            })
            this.canvas.requestRenderAll()
            this.editor.commit()
            if (image?.selectable) this.editor.select([image])
        })
    }

    // Pixel changes take a moment: a second one must start from the result of the first.
    #queue(action: () => Promise<void>): Promise<void> {
        this.pixels = (this.pixels ?? Promise.resolve()).catch(() => {}).then(action)
        return this.pixels
    }

    // Turns one object into pixels, lets `paint` change them in page coordinates and puts it back.
    async #repaint(target: FabricObject, paint: (g: CanvasRenderingContext2D, scale: number) => void): Promise<FabricImage | null> {
        target.setCoords()
        const box = target.getBoundingRect()
        const own = target instanceof FabricImage ? 1 / Math.min(Math.abs(target.scaleX), Math.abs(target.scaleY)) : 2
        const limit = 4096 / Math.max(box.width, box.height, 1)
        const scale = Math.max(.1, Math.min(4, limit, Math.max(1, own)))
        const { opacity } = target
        target.opacity = 1
        // Temporarily unmask photos so cut-out and eraser work on the unmasked pixels and keep the mask.
        const maskEl = target instanceof Photo ? target._maskEl : undefined
        const maskId = target instanceof Photo ? target.maskId : undefined
        if (maskEl && target instanceof Photo) {
            target._maskEl = undefined
            target.dirty = true
        }
        let shot: HTMLCanvasElement
        try {
            // The shadow stays a shadow. In the picture it would also move everything: Fabric makes room for it on all sides.
            shot = target.toCanvasElement({ multiplier: scale, enableRetinaScaling: false, withoutShadow: true })
        } finally {
            target.opacity = opacity
            if (maskEl && target instanceof Photo) {
                target._maskEl = maskEl
                target.dirty = true
            }
        }
        const g = shot.getContext("2d")!
        g.save()
        g.translate(-box.left * scale, -box.top * scale)
        paint(g, scale)
        g.restore()
        const bounds = trimBounds(g.getImageData(0, 0, shot.width, shot.height).data, shot.width, shot.height)
        if (!bounds) {
            this.canvas.remove(target)
            return null
        }
        const cut = canvasOf(bounds.w, bounds.h)
        cut.getContext("2d")!.drawImage(shot, -bounds.x, -bounds.y)
        let nextMaskId: string | undefined
        let nextMaskEl: HTMLCanvasElement | undefined
        if (maskEl && maskId && target instanceof Photo) {
            const { w: origW, h: origH } = this.#origSize(target)
            const maskW = "naturalWidth" in maskEl ? (maskEl.naturalWidth || maskEl.width) : maskEl.width
            const maskH = "naturalHeight" in maskEl ? (maskEl.naturalHeight || maskEl.height) : maskEl.height
            if (maskW > 0 && maskH > 0 && origW > 0 && origH > 0) {
                const ms = Math.min(1, MASK_MAX / Math.max(bounds.w, bounds.h))
                nextMaskEl = canvasOf(bounds.w * ms, bounds.h * ms)
                const mg = nextMaskEl.getContext("2d")!
                mg.save()
                mg.scale(nextMaskEl.width / bounds.w, nextMaskEl.height / bounds.h)
                mg.translate(-bounds.x, -bounds.y)
                mg.scale(scale, scale)
                mg.translate(-box.left, -box.top)
                mg.transform(...target.calcTransformMatrix())
                const msx = maskW / origW, msy = maskH / origH
                const cX = Math.max(0, target.cropX), cY = Math.max(0, target.cropY)
                const mSW = Math.min(target.width * msx, maskW - cX * msx)
                const mSH = Math.min(target.height * msy, maskH - cY * msy)
                if (mSW > 0 && mSH > 0) {
                    mg.drawImage(maskEl, cX * msx, cY * msy, mSW, mSH, -target.width / 2, -target.height / 2, target.width, target.height)
                }
                mg.restore()
                nextMaskId = this.editor.keepCanvas(nextMaskEl)
            }
        }
        const image = await this.editor.imageFromCanvas(cut, {
            left: box.left + bounds.x / scale, top: box.top + bounds.y / scale,
            scaleX: 1 / scale, scaleY: 1 / scale, strokeWidth: 0, opacity,
            globalCompositeOperation: target.globalCompositeOperation, shadow: target.shadow,
            maskId: nextMaskId,
            kind: target.kind === "stroke" || target.kind === "fill" ? target.kind : "image"
        })
        if (nextMaskEl) image.setMask(nextMaskEl)
        this.editor.replace(target, image, { select: false })
        return image
    }

    // ---- eraser: cleans drawings only, unless "everything" is on ----
    erase(points: XY[]): Promise<void> {
        const { size, eraseAll } = this.options
        return this.#queue(() => this.#erase(points, size, eraseAll))
    }

    async #erase(points: XY[], size: number, eraseAll: boolean): Promise<void> {
        const drawn = (o: FabricObject): boolean => o.kind === "stroke" || o.kind === "fill"
        const near = (o: FabricObject): boolean => {
            o.setCoords()
            const b = o.getBoundingRect(), r = size / 2
            return points.some((p, i) => {
                const q = points[i - 1] ?? p
                return Math.max(p.x, q.x) + r >= b.left && Math.min(p.x, q.x) - r <= b.left + b.width
                    && Math.max(p.y, q.y) + r >= b.top && Math.min(p.y, q.y) - r <= b.top + b.height
            })
        }
        const targets = this.editor.editable().filter(o => near(o) && (eraseAll || this.editor.layerMode || drawn(o)))
        if (!targets.length) return this.editor.emit("hint", { key: "eraseNothing" })
        const line = new Path2D(smooth(points))
        for (const target of targets) {
            await this.#repaint(target, (g, scale) => {
                g.globalCompositeOperation = "destination-out"
                g.scale(scale, scale)
                g.lineWidth = size
                g.lineCap = g.lineJoin = "round"
                g.stroke(line)
            })
        }
        this.canvas.requestRenderAll()
        this.editor.commit()
    }

    // ---- bucket ----
    #topAt(p: XY): FabricObject | undefined {
        const point = new Point(p.x, p.y)
        return this.editor.editable().reverse().find(o => (o.setCoords(), o.containsPoint(point))
            && !this.canvas.isTargetTransparent(o, ...this.#viewport(p)))
    }

    #viewport(p: XY): [number, number] {
        const v = this.canvas.viewportTransform
        return [p.x * v[0] + v[4], p.y * v[3] + v[5]]
    }

    // On a shape or text: change its colour. Anywhere else: fill the closed area under the pointer.
    // A gradient goes on whatever is touched, also on photos, drawings and groups.
    async fill(p: XY, paint: string | Blend): Promise<void> {
        const { page } = this.editor
        if (p.x < 0 || p.y < 0 || p.x >= page.width || p.y >= page.height) return
        const hit = this.#topAt(p)
        if (hit && typeof paint !== "string") {
            this.editor.paint(hit, paint)
            this.canvas.requestRenderAll()
            return this.editor.commit()
        }
        const color = typeof paint === "string" ? paint : paint.from
        if (hit && ((hit.kind === "shape" && !OPEN.has(hit.shapeId!)) || hit instanceof IText || hit.kind === "fill")) {
            if (hit instanceof FabricImage) return this.#recolor(hit, color)
            hit.set({ fill: color, dirty: true })
            this.canvas.requestRenderAll()
            return this.editor.commit()
        }
        const scale = Math.min(1, 2000 / Math.max(page.width, page.height))
        const el = this.editor.render({ scale })
        const w = el.width, h = el.height
        const { data } = el.getContext("2d")!.getImageData(0, 0, w, h)
        let mask = floodMask(data, w, h, p.x * scale, p.y * scale, this.options.tolerance)
        const box = maskBounds(mask, w, h)
        if (!box) return
        if (!this.editor.objects.some(o => o.visible !== false)) return this.editor.setPage({ background: paint })
        mask = growMask(mask, w, h, 1) // reach under the soft edge of the outline
        const bounds = maskBounds(mask, w, h)!, out = canvasOf(bounds.w, bounds.h)
        out.getContext("2d")!.putImageData(new ImageData(maskToImage(mask, w, h, bounds, rgba(color)), bounds.w, bounds.h), 0, 0)
        const image = await this.editor.imageFromCanvas(out, {
            left: bounds.x / scale, top: bounds.y / scale, scaleX: 1 / scale, scaleY: 1 / scale, strokeWidth: 0, kind: "fill", name: "fill",
            ...(typeof paint === "string" ? {} : { tint: { ...paint, strength: 1 } })
        })
        this.editor.add(image, { select: false })
    }

    async #recolor(target: FabricImage, color: string): Promise<void> {
        const el = canvasOf(target.width, target.height), g = el.getContext("2d")!
        g.drawImage(target.getElement(), 0, 0)
        g.globalCompositeOperation = "source-in"
        g.fillStyle = color
        g.fillRect(0, 0, el.width, el.height)
        const { left, top, scaleX, scaleY, angle, flipX, flipY, opacity, kind } = target
        this.editor.replace(target, await this.editor.imageFromCanvas(el, { left, top, scaleX, scaleY, angle, flipX, flipY, opacity, kind, strokeWidth: 0 }), { select: false })
        this.editor.commit()
    }

    pick(p: XY, second?: boolean): void {
        const { page } = this.editor
        if (p.x < 0 || p.y < 0 || p.x >= page.width || p.y >= page.height) return
        const el = this.editor.render()
        const pixel = el.getContext("2d")!.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data
        this.options[second ? "color2" : "color1"] = pixel[3] ? hex(pixel) : "#ffffff"
        this.editor.emit("options")
        // Retouching ended when the colour picker was chosen
        if (!second) this.use(RETOUCH_TOOLS.has(this.before) ? "select" : this.before)
    }

    // ---- crop ----
    startCrop(target: FabricObject): void {
        if (!(target instanceof FabricImage)) return
        this.editor.flushAdjust()
        this.use("select")
        const el = target.getElement() as HTMLImageElement, before = target.toObject()
        this.crop = { target, before: { cropX: before.cropX, cropY: before.cropY, width: before.width, height: before.height, left: target.left, top: target.top, angle: target.angle, clipPath: target.clipPath }, origin: target.getCenterPoint() } as CropState
        this.editor.cropping = this.crop
        // Work upright and show the whole photo while cropping.
        const w = el.naturalWidth || el.width, h = el.naturalHeight || el.height
        const sx = target.scaleX, sy = target.scaleY
        const centre = target.getCenterPoint()
        target.set({ angle: 0, clipPath: undefined })
        target.setPositionByOrigin(centre, "center", "center")
        const cx = target.flipX ? w - before.cropX - before.width : before.cropX
        const cy = target.flipY ? h - before.cropY - before.height : before.cropY
        const box = { x: target.left, y: target.top, w: before.width * sx, h: before.height * sy }
        target.set({ cropX: 0, cropY: 0, width: w, height: h, left: target.left - cx * sx, top: target.top - cy * sy })
        target.setCoords()
        Object.assign(this.crop, { box, full: { x: target.left, y: target.top, w: w * sx, h: h * sy } })
        this.canvas.discardActiveObject()
        this.canvas.skipTargetFind = true
        this.canvas.selection = false
        this.canvas.requestRenderAll()
        this.editor.emit("crop", { on: true })
    }

    #drawCrop(): void {
        this.#preview(ctx => {
            const { box: b, full: f } = this.crop!, z = this.editor.zoom
            ctx.fillStyle = "rgba(15,12,35,.55)"
            ctx.beginPath(); ctx.rect(f.x, f.y, f.w, f.h); ctx.rect(b.x, b.y, b.w, b.h); ctx.fill("evenodd")
            ctx.strokeStyle = "#fff"; ctx.lineWidth = 2 / z; ctx.strokeRect(b.x, b.y, b.w, b.h)
            ctx.lineWidth = .7 / z
            ctx.beginPath()
            for (const t of [1 / 3, 2 / 3]) {
                ctx.moveTo(b.x + b.w * t, b.y); ctx.lineTo(b.x + b.w * t, b.y + b.h)
                ctx.moveTo(b.x, b.y + b.h * t); ctx.lineTo(b.x + b.w, b.y + b.h * t)
            }
            ctx.stroke()
            ctx.fillStyle = "#fff"; ctx.strokeStyle = "#0b7a5c"; ctx.lineWidth = 2 / z
            for (const [hx, hy] of this.#handles()) { ctx.beginPath(); ctx.arc(b.x + b.w * hx, b.y + b.h * hy, 7 / z, 0, 7); ctx.fill(); ctx.stroke() }
        })
    }

    #handles(): number[][] { return [[0, 0], [.5, 0], [1, 0], [1, .5], [1, 1], [.5, 1], [0, 1], [0, .5]] }

    #cropDown(p: XY): void {
        const { box: b } = this.crop!, reach = 18 / this.editor.zoom
        const handle = this.#handles().find(([x, y]) => Math.hypot(b.x + b.w * x - p.x, b.y + b.h * y - p.y) < reach)
        const inside = p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h
        this.crop!.drag = handle || inside ? { handle, from: p, box: { ...b } } : null
    }

    #cropMove(p: XY): void {
        const { drag, full: f } = this.crop!
        if (!drag) return
        const s = drag.box, dx = p.x - drag.from.x, dy = p.y - drag.from.y, min = 8
        let l = s.x, t = s.y, r = s.x + s.w, b = s.y + s.h
        if (!drag.handle) {
            const mx = Math.min(Math.max(dx, f.x - l), f.x + f.w - r), my = Math.min(Math.max(dy, f.y - t), f.y + f.h - b)
            l += mx; r += mx; t += my; b += my
        } else {
            const [hx, hy] = drag.handle
            if (hx === 0) l = Math.min(Math.max(f.x, l + dx), r - min)
            if (hx === 1) r = Math.max(Math.min(f.x + f.w, r + dx), l + min)
            if (hy === 0) t = Math.min(Math.max(f.y, t + dy), b - min)
            if (hy === 1) b = Math.max(Math.min(f.y + f.h, b + dy), t + min)
        }
        this.crop!.box = { x: l, y: t, w: r - l, h: b - t }
        this.#drawCrop()
    }

    cropRatio(ratio: number): void {
        const f = this.crop!.full
        const w = Math.min(f.w, f.h * ratio), h = w / ratio
        this.crop!.box = { x: f.x + (f.w - w) / 2, y: f.y + (f.h - h) / 2, w, h }
        this.#drawCrop()
    }

    applyCrop(): void {
        const { target, box: b, full: f, before, origin } = this.crop!
        const sx = target.scaleX, sy = target.scaleY
        const w = b.w / sx, h = b.h / sy
        const x = (b.x - f.x) / sx, y = (b.y - f.y) / sy
        target.set({
            cropX: target.flipX ? target.width - x - w : x, cropY: target.flipY ? target.height - y - h : y,
            width: w, height: h, left: b.x, top: b.y
        })
        // The crop was made on the upright photo: turn its new centre back with the photo.
        const centre = target.getCenterPoint().rotate(before.angle! * Math.PI / 180, origin)
        target.set({ angle: before.angle })
        target.setPositionByOrigin(centre, "center", "center")
        this.editor.applyRadius(target)
        this.#endCrop(target)
        this.editor.commit()
    }

    cancelCrop(): void {
        const { target, before } = this.crop!
        target.set(before)
        this.#endCrop(target)
    }

    #endCrop(target: FabricImage): void {
        this.crop = this.editor.cropping = null
        this.#clear()
        target.dirty = true
        target.setCoords()
        this.editor.setInteractive(true)
        if (this.editor.objects.includes(target)) this.canvas.setActiveObject(target)
        this.canvas.requestRenderAll()
        this.editor.emit("crop", { on: false })
    }

    // ---- clone stamp, spot healing and layer mask ----
    get retouchTarget(): Photo | null {
        const o = this.retouchUid ? this.editor.byId(this.retouchUid) : undefined
        return o instanceof Photo ? o : null
    }

    startRetouch(mode: "clone" | "heal", target: FabricObject): void {
        if (!(target instanceof Photo)) return
        this.editor.flushAdjust()
        if (this.retouchUid !== target.uid) {
            this.cloneSource = null
            this.clonePicking = false
        }
        this.retouchUid = target.uid ?? null
        this.use(mode)
    }

    startMask(target: FabricObject, mode: "hide" | "show" = this.options.maskMode): void {
        if (!(target instanceof Photo)) return
        this.editor.flushAdjust()
        this.retouchUid = target.uid ?? null
        this.options.maskMode = mode
        this.use("mask")
    }

    setClonePicking(on: boolean): void {
        this.clonePicking = on
        this.editor.emit("options")
    }

    finishRetouch(): void {
        const target = this.retouchTarget
        this.#cancelRetouchStroke()
        this.retouchUid = null
        this.clonePicking = false
        this.use("select")
        if (target?.selectable) this.editor.select([target])
    }

    #cancelRetouchStroke(): void {
        if (this.maskState) {
            const { target, prevEl, prevId } = this.maskState
            target.maskId = prevId
            target.setMask(prevEl)
            this.canvas.requestRenderAll()
        }
        this.cloneState = null
        this.healState = null
        this.maskState = null
    }

    #origSize(target: Photo): { orig: ImageSource; w: number; h: number } {
        const orig = target._originalElement
        const w = "naturalWidth" in orig ? (orig.naturalWidth || orig.width) : orig.width
        const h = "naturalHeight" in orig ? (orig.naturalHeight || orig.height) : orig.height
        return { orig, w, h }
    }

    #toImagePoint(target: Photo, p: XY): XY {
        const local = util.transformPoint(new Point(p.x, p.y), util.invertTransform(target.calcTransformMatrix()))
        return { x: local.x + target.width / 2 + target.cropX, y: local.y + target.height / 2 + target.cropY }
    }

    #toPagePoint(target: Photo, ip: XY): XY {
        const local = new Point(ip.x - target.cropX - target.width / 2, ip.y - target.cropY - target.height / 2)
        const p = util.transformPoint(local, target.calcTransformMatrix())
        return { x: p.x, y: p.y }
    }

    #brushRadius(target: Photo): number {
        const s = Math.max(0.01, Math.sqrt(Math.abs(target.scaleX * target.scaleY)))
        // Wider than 4096 pixels it covers the whole photo anyway, and the brush picture would need gigabytes.
        return Math.min(2048, Math.max(1, this.options.size / 2 / s))
    }

    #brushAlpha(radius: number, softness: number): HTMLCanvasElement {
        const r = Math.max(1, Math.round(radius * 2) / 2)
        const s = Math.max(0, Math.min(1, softness))
        if (this.softBrush && this.softBrush.radius === r && this.softBrush.softness === s) return this.softBrush.el
        const d = Math.ceil(r * 2) + 2
        const half = d / 2
        const el = canvasOf(d, d)
        const g = el.getContext("2d")!
        if (s <= 0.01) {
            g.fillStyle = "#ffffff"
            g.beginPath()
            g.arc(half, half, r, 0, Math.PI * 2)
            g.fill()
        } else {
            const inner = Math.min(r * 0.98, r * (1 - s))
            const grad = g.createRadialGradient(half, half, inner, half, half, r)
            grad.addColorStop(0, "rgba(255,255,255,1)")
            grad.addColorStop(1, "rgba(255,255,255,0)")
            g.fillStyle = grad
            g.fillRect(0, 0, d, d)
        }
        this.softBrush = { el, radius: r, softness: s }
        return el
    }

    #pickCloneSource(p: XY): void {
        const target = this.retouchTarget
        if (!target) return
        const ip = this.#toImagePoint(target, p)
        this.cloneSource = ip
        this.clonePicking = false
        this.editor.emit("options")
        this.#preview(ctx => {
            this.#drawRing(ctx, p, this.options.size)
            this.#crosshair(ctx, p)
        })
    }

    #retouchDown(p: XY, e: MouseEvent): void {
        const target = this.retouchTarget
        if (!target) {
            this.finishRetouch()
            return
        }
        if (this.name === "clone") {
            if (e.altKey || this.clonePicking) {
                if (e.type === "touchstart") this.tap = p
                else this.#pickCloneSource(p)
                return
            }
            if (!this.cloneSource) {
                this.editor.emit("hint", { key: "cloneHint" })
                return
            }
            const { orig, w, h } = this.#origSize(target)
            if (!w || !h) return
            const work = canvasOf(w, h)
            work.getContext("2d")!.drawImage(orig, 0, 0, w, h)
            const ip = this.#toImagePoint(target, p)
            const offset = { x: this.cloneSource.x - ip.x, y: this.cloneSource.y - ip.y }
            const radius = this.#brushRadius(target)
            this.cloneState = {
                target, orig, work, origW: w, origH: h, offset, last: ip, radius,
                minX: w, minY: h, maxX: 0, maxY: 0, painted: false
            }
            this.#cloneDab(this.cloneState, ip.x, ip.y)
            this.#clonePreview(this.cloneState, p, { x: ip.x + offset.x, y: ip.y + offset.y })
            return
        }
        if (this.name === "heal") {
            const { orig, w, h } = this.#origSize(target)
            if (!w || !h) return
            const ip = this.#toImagePoint(target, p)
            this.healState = { target, orig, origW: w, origH: h, radius: this.#brushRadius(target), points: [ip] }
            this.#healPreview(this.healState, p)
            return
        }
        if (this.name === "mask") {
            const { w, h } = this.#origSize(target)
            if (!w || !h) return
            const prevEl = target._maskEl
            const prevId = target.maskId
            let maskW: number, maskH: number
            let work: HTMLCanvasElement
            if (prevEl) {
                maskW = ("naturalWidth" in prevEl ? (prevEl.naturalWidth || prevEl.width) : prevEl.width) || 1
                maskH = ("naturalHeight" in prevEl ? (prevEl.naturalHeight || prevEl.height) : prevEl.height) || 1
                work = canvasOf(maskW, maskH)
                work.getContext("2d")!.drawImage(prevEl, 0, 0, maskW, maskH)
            } else {
                const ratio = Math.min(1, MASK_MAX / Math.max(w, h))
                maskW = Math.max(1, Math.round(w * ratio))
                maskH = Math.max(1, Math.round(h * ratio))
                work = canvasOf(maskW, maskH)
                const g = work.getContext("2d")!
                g.fillStyle = "#ffffff"
                g.fillRect(0, 0, maskW, maskH)
            }
            const ip = this.#toImagePoint(target, p)
            const radius = this.#brushRadius(target)
            target.setMask(work)
            this.maskState = { target, work, origW: w, origH: h, maskW, maskH, last: ip, radius, prevId, prevEl, painted: false }
            this.#maskDab(this.maskState, ip.x, ip.y)
            this.canvas.requestRenderAll()
            this.#ring(p, this.options.size)
        }
    }

    #retouchMove(p: XY): void {
        const target = this.retouchTarget
        if (!target) return
        if (this.cloneState) {
            const st = this.cloneState
            const ip = this.#toImagePoint(target, p)
            const dist = Math.hypot(ip.x - st.last.x, ip.y - st.last.y)
            const step = Math.max(1, st.radius * 0.25)
            const count = Math.max(1, Math.ceil(dist / step))
            for (let i = 1; i <= count; i++) {
                const t = i / count
                this.#cloneDab(st, st.last.x + (ip.x - st.last.x) * t, st.last.y + (ip.y - st.last.y) * t)
            }
            st.last = ip
            this.#clonePreview(st, p, { x: ip.x + st.offset.x, y: ip.y + st.offset.y })
            return
        }
        if (this.healState) {
            const st = this.healState
            const ip = this.#toImagePoint(target, p)
            const last = st.points.at(-1)!
            if (Math.hypot(ip.x - last.x, ip.y - last.y) * Math.abs(target.scaleX) * this.editor.zoom >= 1.5) {
                st.points.push(ip)
            }
            this.#healPreview(st, p)
            return
        }
        if (this.maskState) {
            const st = this.maskState
            const ip = this.#toImagePoint(target, p)
            const dist = Math.hypot(ip.x - st.last.x, ip.y - st.last.y)
            const step = Math.max(1, st.radius * 0.25)
            const count = Math.max(1, Math.ceil(dist / step))
            for (let i = 1; i <= count; i++) {
                const t = i / count
                this.#maskDab(st, st.last.x + (ip.x - st.last.x) * t, st.last.y + (ip.y - st.last.y) * t)
            }
            st.last = ip
            this.canvas.requestRenderAll()
            this.#ring(p, this.options.size)
            return
        }
        this.#preview(ctx => {
            this.#drawRing(ctx, p, this.options.size)
            if (this.name === "clone" && this.cloneSource) {
                this.#crosshair(ctx, this.#toPagePoint(target, this.cloneSource))
            }
        })
    }

    #retouchUp(): void {
        const hadStroke = Boolean(this.cloneState || this.healState || this.maskState)
        if (hadStroke) this.#clear()
        if (this.cloneState) {
            const st = this.cloneState
            this.cloneState = null
            if (!st.painted) return
            this.editor.replacePhotoCanvas(st.target, st.work)
            return
        }
        if (this.healState) {
            const st = this.healState
            this.healState = null
            this.#applyHeal(st)
            return
        }
        if (this.maskState) {
            const st = this.maskState
            this.maskState = null
            if (!st.painted) {
                st.target.maskId = st.prevId
                st.target.setMask(st.prevEl)
                this.canvas.requestRenderAll()
                return
            }
            const nextId = this.editor.keepCanvas(st.work)
            st.target.maskId = nextId
            st.target.setMask(st.work)
            this.canvas.requestRenderAll()
            this.editor.commit()
            this.editor.emit("selection")
        }
    }

    #cloneDab(st: NonNullable<Tools["cloneState"]>, dstX: number, dstY: number): void {
        const r = st.radius
        const srcX = dstX + st.offset.x
        const srcY = dstY + st.offset.y
        const alpha = this.#brushAlpha(r, 0.5)
        const d = alpha.width
        const half = d / 2
        const sx0 = Math.max(0, Math.floor(srcX - half))
        const sy0 = Math.max(0, Math.floor(srcY - half))
        const sx1 = Math.min(st.origW, Math.ceil(srcX + half))
        const sy1 = Math.min(st.origH, Math.ceil(srcY + half))
        const sw = sx1 - sx0, sh = sy1 - sy0
        if (sw <= 0 || sh <= 0) return

        const cL = Math.max(0, st.target.cropX)
        const cT = Math.max(0, st.target.cropY)
        const cR = Math.min(st.origW, st.target.cropX + st.target.width)
        const cB = Math.min(st.origH, st.target.cropY + st.target.height)
        const dx0 = Math.max(cL, Math.floor(dstX - half))
        const dy0 = Math.max(cT, Math.floor(dstY - half))
        const dx1 = Math.min(cR, Math.ceil(dstX + half))
        const dy1 = Math.min(cB, Math.ceil(dstY + half))
        if (dx1 <= dx0 || dy1 <= dy0) return

        if (!this.patchCanvas) this.patchCanvas = canvasOf(d, d)
        else if (this.patchCanvas.width < d || this.patchCanvas.height < d) {
            this.patchCanvas.width = Math.max(this.patchCanvas.width, d)
            this.patchCanvas.height = Math.max(this.patchCanvas.height, d)
        }
        const pg = this.patchCanvas.getContext("2d")!
        pg.globalCompositeOperation = "source-over"
        pg.clearRect(0, 0, d, d)
        pg.drawImage(st.orig, sx0, sy0, sw, sh, sx0 - (srcX - half), sy0 - (srcY - half), sw, sh)
        pg.globalCompositeOperation = "destination-in"
        pg.drawImage(alpha, 0, 0)

        // Clip to the dab box inside crop and use source-atop so transparent pixels stay transparent.
        const wg = st.work.getContext("2d")!
        wg.save()
        wg.beginPath()
        wg.rect(dx0, dy0, dx1 - dx0, dy1 - dy0)
        wg.clip()
        wg.globalCompositeOperation = "source-atop"
        wg.drawImage(this.patchCanvas, 0, 0, d, d, dstX - half, dstY - half, d, d)
        wg.restore()

        if (dx0 < st.minX) st.minX = dx0
        if (dy0 < st.minY) st.minY = dy0
        if (dx1 > st.maxX) st.maxX = dx1
        if (dy1 > st.maxY) st.maxY = dy1
        st.painted = true
    }

    #clonePreview(st: NonNullable<Tools["cloneState"]>, cursor: XY, srcImg: XY): void {
        this.#preview(ctx => {
            if (st.painted && st.maxX > st.minX && st.maxY > st.minY) {
                const t = st.target
                ctx.save()
                ctx.transform(...t.calcTransformMatrix())
                ctx.beginPath()
                ctx.rect(-t.width / 2, -t.height / 2, t.width, t.height)
                ctx.clip()
                const sw = st.maxX - st.minX, sh = st.maxY - st.minY
                const dx = st.minX - t.cropX - t.width / 2
                const dy = st.minY - t.cropY - t.height / 2
                ctx.drawImage(st.work, st.minX, st.minY, sw, sh, dx, dy, sw, sh)
                ctx.restore()
            }
            this.#drawRing(ctx, cursor, this.options.size)
            this.#crosshair(ctx, this.#toPagePoint(st.target, srcImg))
        })
    }

    #healPreview(st: NonNullable<Tools["healState"]>, cursor: XY): void {
        const t = st.target
        this.#preview(ctx => {
            ctx.save()
            ctx.transform(...t.calcTransformMatrix())
            ctx.beginPath()
            ctx.rect(-t.width / 2, -t.height / 2, t.width, t.height)
            ctx.clip()
            ctx.fillStyle = "rgba(11,122,92,.45)"
            ctx.strokeStyle = "rgba(11,122,92,.45)"
            ctx.lineCap = "round"
            ctx.lineJoin = "round"
            ctx.lineWidth = st.radius * 2
            const ox = -t.cropX - t.width / 2
            const oy = -t.cropY - t.height / 2
            if (st.points.length === 1) {
                const p = st.points[0]
                ctx.beginPath()
                ctx.arc(p.x + ox, p.y + oy, st.radius, 0, Math.PI * 2)
                ctx.fill()
            } else {
                ctx.beginPath()
                st.points.forEach((p, i) => {
                    if (i === 0) ctx.moveTo(p.x + ox, p.y + oy)
                    else ctx.lineTo(p.x + ox, p.y + oy)
                })
                ctx.stroke()
            }
            ctx.restore()
            this.#drawRing(ctx, cursor, this.options.size)
        })
    }

    #applyHeal(st: NonNullable<Tools["healState"]>): void {
        const { target, orig, origW, origH, radius, points } = st
        if (!points.length) return
        let minX = origW, minY = origH, maxX = 0, maxY = 0
        for (const p of points) {
            if (p.x - radius < minX) minX = p.x - radius
            if (p.y - radius < minY) minY = p.y - radius
            if (p.x + radius > maxX) maxX = p.x + radius
            if (p.y + radius > maxY) maxY = p.y + radius
        }
        const bw = Math.max(1, maxX - minX)
        const bh = Math.max(1, maxY - minY)
        const margin = Math.max(24, Math.round(Math.max(bw, bh) * 1.6)) // room for a whole patch next to the stroke
        const x0 = Math.max(0, Math.floor(minX - margin))
        const y0 = Math.max(0, Math.floor(minY - margin))
        const x1 = Math.min(origW, Math.ceil(maxX + margin))
        const y1 = Math.min(origH, Math.ceil(maxY + margin))
        const rw = x1 - x0, rh = y1 - y0
        if (rw <= 0 || rh <= 0) return

        // Read only the small region around the stroke, never the whole photo.
        const box = canvasOf(rw, rh)
        const bg = box.getContext("2d")!
        bg.drawImage(orig, x0, y0, rw, rh, 0, 0, rw, rh)
        const pixels = bg.getImageData(0, 0, rw, rh)

        const maskCanvas = canvasOf(rw, rh)
        const mg = maskCanvas.getContext("2d")!
        const cL = Math.max(0, target.cropX) - x0
        const cT = Math.max(0, target.cropY) - y0
        const cW = Math.min(origW, target.cropX + target.width) - Math.max(0, target.cropX)
        const cH = Math.min(origH, target.cropY + target.height) - Math.max(0, target.cropY)
        mg.save()
        mg.beginPath()
        mg.rect(cL, cT, cW, cH)
        mg.clip()
        mg.fillStyle = "#ffffff"
        mg.strokeStyle = "#ffffff"
        mg.lineCap = "round"
        mg.lineJoin = "round"
        mg.lineWidth = radius * 2
        if (points.length === 1) {
            mg.beginPath()
            mg.arc(points[0].x - x0, points[0].y - y0, radius, 0, Math.PI * 2)
            mg.fill()
        } else {
            mg.beginPath()
            points.forEach((p, i) => {
                if (i === 0) mg.moveTo(p.x - x0, p.y - y0)
                else mg.lineTo(p.x - x0, p.y - y0)
            })
            mg.stroke()
        }
        mg.restore()

        const md = mg.getImageData(0, 0, rw, rh).data
        const mask = new Uint8Array(rw * rh)
        let any = false
        for (let i = 0; i < mask.length; i++) {
            if (md[i * 4 + 3] > 127 && pixels.data[i * 4 + 3] > 0) {
                mask[i] = 1
                any = true
            }
        }
        if (!any) return

        heal(pixels, mask)
        bg.putImageData(pixels, 0, 0)

        const work = canvasOf(origW, origH)
        const wg = work.getContext("2d")!
        wg.drawImage(orig, 0, 0, origW, origH)
        wg.drawImage(box, x0, y0)
        this.editor.replacePhotoCanvas(target, work)
    }

    #maskDab(st: NonNullable<Tools["maskState"]>, imgX: number, imgY: number): void {
        const sx = st.maskW / st.origW
        const sy = st.maskH / st.origH
        const mx = imgX * sx
        const my = imgY * sy
        const mr = Math.max(1, st.radius * Math.sqrt(sx * sy))
        const alpha = this.#brushAlpha(mr, this.options.maskSoftness)
        const d = alpha.width
        const half = d / 2
        const cL = Math.max(0, st.target.cropX) * sx
        const cT = Math.max(0, st.target.cropY) * sy
        const cW = Math.min(st.origW - Math.max(0, st.target.cropX), st.target.width) * sx
        const cH = Math.min(st.origH - Math.max(0, st.target.cropY), st.target.height) * sy
        const g = st.work.getContext("2d")!
        g.save()
        g.beginPath()
        g.rect(cL, cT, cW, cH)
        g.clip()
        g.globalCompositeOperation = this.options.maskMode === "hide" ? "destination-out" : "source-over"
        g.drawImage(alpha, mx - half, my - half)
        g.restore()
        st.target.dirty = true
        st.painted = true
    }
}
