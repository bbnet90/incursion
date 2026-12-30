// Drawing tools. Every stroke, shape or filled area becomes its own object on the page.
import { FabricImage, IText, Path, Point, util } from "fabric"
import type { FabricObject, ImageSource, PathProps, TMat2D, TPointerEvent, TPointerEventInfo } from "fabric"
import type { Blend, Box, ToolName, ToolOptions, XY } from "./types.ts"
import type { Editor, PageCanvas } from "./editor.ts"
import { canvasOf, rgba } from "./editor.ts"
import { firstColor, reversed } from "./gradient.ts"
import { StrokePainter } from "./brushes.ts"
import type { StrokeSpec } from "./brushes.ts"
import { BrushStroke, cut, cuttable, isEmpty, STAMPED } from "./vector.ts"
import { traceMask } from "./trace.ts"
import { heal } from "./heal.ts"
import { Photo } from "./pictures.ts"
import { floodMask, growMask, maskBounds, maskToImage, trimBounds } from "./raster.ts"
import { polygonPath, shapePath } from "./shapes.ts"

export const BRUSHES = ["pencil", "brush", "calligraphy", "marker", "dotted", "crayon", "charcoal", "drybrush", "spray", "airbrush", "watercolor", "neon", "sketch", "confetti"]
const OPEN = new Set(["line", "curve"])
const MASK_MAX = 1500
const RETOUCH_TOOLS = new Set<ToolName>(["clone", "heal", "mask", "area"])

const hex = ([r, g, b]: Iterable<number>): string => "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")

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
        // All outlines run the same way round: where the pen comes back over its own line, opposite ones would cancel each other
        const back = dx * (list[i].y - list[i - 1].y) - dy * (list[i].x - list[i - 1].x) < 0
        const a = list[back ? i : i - 1], b = list[back ? i - 1 : i]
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
export class Tools {
    declare editor: Editor
    declare canvas: PageCanvas
    declare name: ToolName
    declare before: ToolName
    declare options: ToolOptions
    declare keepShape: boolean
    declare points: XY[] | null
    declare tap: XY | null
    declare pan: XY | null
    declare middleAt?: number // when the middle button was last used on the page
    declare crop?: CropState | null
    declare handPan?: boolean
    declare pinched?: boolean
    declare color: string
    declare anchor: XY
    declare sheet: HTMLCanvasElement | null
    declare sheetView?: string
    declare strokeSpec?: StrokeSpec
    declare painter?: StrokePainter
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
    declare areaId: string | null
    declare areaState: {
        target: Photo; areaId: string; work: HTMLCanvasElement; origW: number; origH: number
        maskW: number; maskH: number; last: XY; radius: number
        prevId: string; prevEl: ImageSource | undefined; painted: boolean; neutral: boolean
        raf: number | null; tint?: HTMLCanvasElement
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
            maskMode: "hide", maskSoftness: 0.5,
            areaMode: "add", areaSoftness: 0.6
        }
        this.keepShape = false
        this.points = null
        this.tap = null
        this.retouchUid = null
        this.cloneSource = null
        this.clonePicking = false
        this.cloneState = null
        this.healState = null
        this.areaId = null
        this.areaState = null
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
        this.#middleButton()
    }

    // ---- middle mouse button, or one of the two at the side (in the Linux window its program does those): move the view, with any tool and also beside the page ----
    // Held and dragged it pulls the page along. A single click starts gliding, as in Word: the further the pointer
    // is from where it was clicked, the faster. Any click, key or turn of the wheel ends it.
    #middleButton(): void {
        const { holder } = this.editor
        let last: XY | null = null, start: XY = { x: 0, y: 0 }, held = 0, far = false, since = 0
        let glide: { mark: HTMLElement; from: XY; to: XY; then: number } | null = null, swallow = false
        const stop = (e: Event): void => { e.preventDefault(); e.stopPropagation() }
        const arrow = (): void => this.canvas.setCursor(this.handPan ? "grab" : this.canvas.defaultCursor)
        const end = (): void => { if (last) { last = null; arrow() } }
        const rest = (): void => { if (glide) { glide.mark.remove(); glide = null; arrow() } }
        const move = (now: number): void => {
            if (!glide) return
            const time = Math.min(50, now - glide.then) / 1000
            glide.then = now
            const speed = (d: number): number => Math.sign(d) * Math.min(3000, Math.max(0, Math.abs(d) - 12) ** 1.25 * 2.2)
            const dx = speed(glide.to.x - glide.from.x), dy = speed(glide.to.y - glide.from.y)
            if (dx || dy) this.editor.panBy(-dx * time, -dy * time)
            requestAnimationFrame(move)
        }
        holder.addEventListener("mousedown", e => {
            if (last) return stop(e) // another button meanwhile
            if (![1, 3, 4].includes(e.button)) return
            if (e.buttons & 3) return stop(e) // in the middle of drawing or moving something
            stop(e)
            held = e.button
            far = false
            since = this.middleAt = performance.now()
            last = start = { x: e.clientX, y: e.clientY }
            this.canvas.setCursor("grabbing")
        }, true)
        addEventListener("mousemove", e => {
            if (glide) { glide.to = { x: e.clientX, y: e.clientY }; return stop(e) }
            if (!last) return
            stop(e)
            if (!(e.buttons & ({ 1: 4, 3: 8, 4: 16 } as Record<number, number>)[held])) return end() // it was let go outside the window
            if (!far && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return // a click is never quite still
            far = true
            this.editor.panBy(e.clientX - last.x, e.clientY - last.y)
            last = { x: e.clientX, y: e.clientY }
        }, true)
        addEventListener("mouseup", e => {
            if (!last) return
            stop(e)
            if (e.button !== held) return
            this.middleAt = performance.now()
            end()
            if (held !== 1 || far || this.middleAt - since > 500) return
            const mark = document.createElement("div")
            mark.className = "glide"
            mark.style.left = start.x + "px"
            mark.style.top = start.y + "px"
            document.body.append(mark)
            glide = { mark, from: start, to: start, then: performance.now() }
            this.canvas.setCursor("all-scroll")
            requestAnimationFrame(move)
        }, true)
        // The click that ends it does nothing else.
        addEventListener("pointerdown", e => { swallow = Boolean(glide); if (glide) { rest(); stop(e) } }, true)
        for (const kind of ["mousedown", "mouseup", "click", "auxclick", "touchstart"]) addEventListener(kind, e => { if (swallow) { this.middleAt = performance.now(); stop(e) } }, { capture: true, passive: false })
        addEventListener("keydown", e => { if (glide) { rest(); if (e.key === "Escape") stop(e) } }, true)
        addEventListener("wheel", rest, { capture: true, passive: true })
        addEventListener("blur", () => { end(); rest() })
        holder.addEventListener("auxclick", e => { if (e.button === 1) stop(e) }, true)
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
        this.painter = this.strokeSpec = this.sheetView = undefined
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

    // Space bar: move the view without changing the tool.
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
        if (this.handPan || this.name === "pan") {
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
                const { blend } = this.options
                this.fill(p, second ? reversed(blend) : { ...blend })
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
            if (this.sheetView !== this.canvas.viewportTransform.join()) this.#openSheet() // the view moved meanwhile
            else if (from) this.painter!.move(this.sheet!.getContext("2d")!, from, to!)
            this.#preview(ctx => {
                ctx.globalAlpha = opacity * (brush === "watercolor" ? .55 : 1)
                const v = this.canvas.viewportTransform
                ctx.drawImage(this.sheet!, -v[4] / v[0], -v[5] / v[3], this.canvas.width / v[0], this.canvas.height / v[3])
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

    // The brushes made of many dots: painted as you go on a sheet the size of the window, and later again from the points.
    #startStamp(p: XY): void {
        const { size, brush, color1, color2 } = this.options
        this.strokeSpec = { brush, size, color: this.color, color1, color2, seed: Math.floor(Math.random() * 2 ** 31), points: [p] }
        this.#openSheet()
    }

    #openSheet(): void {
        const { canvas } = this, dpr = canvas.getRetinaScaling(), v = canvas.viewportTransform
        this.sheet = canvasOf(canvas.width * dpr, canvas.height * dpr)
        this.sheetView = v.join()
        this.sheet.getContext("2d")!.setTransform(v[0] * dpr, 0, 0, v[3] * dpr, v[4] * dpr, v[5] * dpr)
        this.painter = new StrokePainter(this.strokeSpec!)
        const g = this.sheet.getContext("2d")!, points = this.points ?? this.strokeSpec!.points
        this.painter.start(g, points[0])
        for (let i = 1; i < points.length; i++) this.painter.move(g, points[i - 1], points[i])
    }

    #endStroke(points: XY[]): void {
        const { brush, opacity } = this.options
        if (!STAMPED.has(brush)) {
            const path = this.#path(points)
            this.editor.add(path, { select: false })
            return
        }
        const spec = { ...this.strokeSpec!, points }
        this.#clearStroke()
        const stroke = new BrushStroke({ spec, kind: "stroke", name: brush, opacity: opacity * (brush === "watercolor" ? .55 : 1) })
        if (!isEmpty(stroke)) this.editor.add(stroke, { select: false })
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
        if (!this.keepShape) this.use("select")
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
        const target = this.cutTarget
        this.use("select")
        if (points.length < 3) return
        const line = polygonPath(points, true), area = new Path2D(line)
        if (target) return this.#cutOut(target, area, line)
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

    #cutOut(target: FabricObject, area: Path2D, line: string): Promise<void> {
        return this.#queue(async () => {
            const parts = cuttable(target)
            if (parts) {
                parts.forEach(o => cut(o, line, 0, true))
                const gone = isEmpty(target)
                if (gone) { this.canvas.discardActiveObject(); this.canvas.remove(target) }
                this.canvas.requestRenderAll()
                this.editor.commit()
                if (!gone && target.selectable) this.editor.select([target])
                return
            }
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
        const way = smooth(points), line = new Path2D(way)
        for (const target of targets) {
            const parts = cuttable(target)
            if (parts) {
                parts.forEach(o => cut(o, way, size))
                if (isEmpty(target)) { if (target.group) this.canvas.discardActiveObject(); this.canvas.remove(target) }
                continue
            }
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
        const line = traceMask(mask, w, h)
        if (!line) return
        const area = new Path(line, { kind: "fill", name: "fill", fill: color, strokeWidth: 0, opacity: this.options.opacity })
        area.set({ left: area.left / scale, top: area.top / scale, scaleX: 1 / scale, scaleY: 1 / scale })
        if (typeof paint !== "string") this.editor.paint(area, paint)
        this.editor.add(area, { select: false })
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

    startArea(target: FabricObject, id: string, mode: "add" | "remove" = this.options.areaMode): void {
        if (!(target instanceof Photo) || !target.areas?.some(a => a.id === id)) return
        this.editor.flushAdjust()
        this.retouchUid = target.uid ?? null
        this.areaId = id
        this.options.areaMode = mode
        this.use("area")
    }

    setClonePicking(on: boolean): void {
        this.clonePicking = on
        this.editor.emit("options")
    }

    finishRetouch(): void {
        const target = this.retouchTarget
        this.#cancelRetouchStroke()
        this.retouchUid = null
        this.areaId = null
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
        if (this.areaState) {
            const st = this.areaState
            if (st.raf !== null) cancelAnimationFrame(st.raf)
            st.target.setAreaMask(st.areaId, st.target.areas?.some(a => a.id === st.areaId) ? st.prevEl : undefined)
            if (st.target._preview) st.target.finishPreview()
            else st.target.applyFilters()
            this.canvas.requestRenderAll()
            this.#clear()
        }
        this.cloneState = null
        this.healState = null
        this.maskState = null
        this.areaState = null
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
            return
        }
        if (this.name === "area") {
            const area = this.areaId ? target.areas?.find(a => a.id === this.areaId) : undefined
            if (!area) {
                this.finishRetouch()
                return
            }
            const { w, h } = this.#origSize(target)
            if (!w || !h) return
            const prevEl = target._areaMasks?.get(area.id)
            const prevId = area.maskId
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
            }
            const ip = this.#toImagePoint(target, p)
            const radius = this.#brushRadius(target)
            target.setAreaMask(area.id, work)
            const neutral = this.editor.isAreaNeutral(target, area.id)
            this.areaState = { target, areaId: area.id, work, origW: w, origH: h, maskW, maskH, last: ip, radius, prevId, prevEl, painted: false, neutral, raf: null }
            this.#areaDab(this.areaState, ip.x, ip.y)
            this.#scheduleAreaRefresh(this.areaState)
            this.#drawAreaPreview(this.areaState, p)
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
        if (this.areaState) {
            const st = this.areaState
            const ip = this.#toImagePoint(target, p)
            const dist = Math.hypot(ip.x - st.last.x, ip.y - st.last.y)
            const step = Math.max(1, st.radius * 0.25)
            const count = Math.max(1, Math.ceil(dist / step))
            for (let i = 1; i <= count; i++) {
                const t = i / count
                this.#areaDab(st, st.last.x + (ip.x - st.last.x) * t, st.last.y + (ip.y - st.last.y) * t)
            }
            st.last = ip
            this.#scheduleAreaRefresh(st)
            this.#drawAreaPreview(st, p)
            return
        }
        if (this.name === "area" && (!this.areaId || !target.areas?.some(a => a.id === this.areaId))) {
            this.finishRetouch()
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
        const hadStroke = Boolean(this.cloneState || this.healState || this.maskState || this.areaState)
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
            return
        }
        if (this.areaState) {
            const st = this.areaState
            this.areaState = null
            if (st.raf !== null) cancelAnimationFrame(st.raf)
            const live = this.retouchTarget
            const idx = live?.areas?.findIndex(a => a.id === st.areaId) ?? -1
            if (!st.painted || !live || idx < 0) {
                st.target.setAreaMask(st.areaId, st.target.areas?.some(a => a.id === st.areaId) ? st.prevEl : undefined)
                if (st.target._preview) st.target.finishPreview()
                else st.target.applyFilters()
                this.canvas.requestRenderAll()
                return
            }
            const nextId = this.editor.keepCanvas(st.work)
            const areas = live.areas!.slice()
            areas[idx] = { ...areas[idx], maskId: nextId }
            live.areas = areas
            live.setAreaMask(st.areaId, st.work)
            if (live._preview) live.finishPreview()
            else live.applyFilters()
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

    #areaDab(st: NonNullable<Tools["areaState"]>, imgX: number, imgY: number): void {
        const sx = st.maskW / st.origW
        const sy = st.maskH / st.origH
        const mx = imgX * sx
        const my = imgY * sy
        const mr = Math.max(1, st.radius * Math.sqrt(sx * sy))
        const alpha = this.#brushAlpha(mr, this.options.areaSoftness)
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
        g.globalCompositeOperation = this.options.areaMode === "remove" ? "destination-out" : "source-over"
        g.drawImage(alpha, mx - half, my - half)
        g.restore()
        st.target.dirty = true
        st.painted = true
    }

    #scheduleAreaRefresh(st: NonNullable<Tools["areaState"]>): void {
        if (st.raf !== null) return
        st.raf = requestAnimationFrame(() => {
            st.raf = null
            if (this.areaState !== st) return
            if (!st.target.previewFilters()) st.target.applyFilters()
            this.canvas.requestRenderAll()
        })
    }

    #drawAreaPreview(st: NonNullable<Tools["areaState"]>, p: XY): void {
        this.#preview(ctx => {
            if (st.neutral) {
                // Show neutral areas as a green tint so people can see where they paint.
                if (!st.tint) st.tint = canvasOf(st.maskW, st.maskH)
                const tg = st.tint.getContext("2d")!
                tg.setTransform(1, 0, 0, 1, 0, 0)
                tg.globalCompositeOperation = "source-over"
                tg.clearRect(0, 0, st.maskW, st.maskH)
                tg.drawImage(st.work, 0, 0)
                tg.globalCompositeOperation = "source-in"
                tg.fillStyle = "rgba(11, 122, 92, 0.45)"
                tg.fillRect(0, 0, st.maskW, st.maskH)
                const sx = st.maskW / st.origW, sy = st.maskH / st.origH
                const cL = Math.max(0, st.target.cropX) * sx
                const cT = Math.max(0, st.target.cropY) * sy
                const cW = Math.min(st.origW - Math.max(0, st.target.cropX), st.target.width) * sx
                const cH = Math.min(st.origH - Math.max(0, st.target.cropY), st.target.height) * sy
                if (cW > 0 && cH > 0) {
                    ctx.save()
                    ctx.transform(...st.target.calcTransformMatrix())
                    ctx.drawImage(st.tint, cL, cT, cW, cH, -st.target.width / 2, -st.target.height / 2, cW / sx, cH / sy)
                    ctx.restore()
                }
            }
            this.#drawRing(ctx, p, this.options.size)
        })
    }
}
