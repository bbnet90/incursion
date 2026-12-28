// Drawing tools. Every stroke, shape or filled area becomes its own object on the page.
import { FabricImage, IText, Path, Point } from "fabric"
import type { FabricObject, PathProps, TMat2D, TPointerEvent, TPointerEventInfo } from "fabric"
import type { Box, ToolName, ToolOptions, XY } from "./types.ts"
import type { Editor, PageCanvas } from "./editor.ts"
import { canvasOf } from "./editor.ts"
import { firstColor } from "./gradient.ts"
import { floodMask, growMask, maskBounds, maskToImage, trimBounds } from "./raster.ts"
import { polygonPath, shapePath } from "./shapes.ts"

export const BRUSHES = ["pencil", "brush", "calligraphy", "marker", "crayon", "spray", "watercolor"]
const STAMPED = new Set(["crayon", "spray", "watercolor"])
const OPEN = new Set(["line", "curve"])

export function rgba(color: string): number[] {
    const g = canvasOf(1, 1).getContext("2d")!
    g.fillStyle = "#000"
    g.fillStyle = color
    g.fillRect(0, 0, 1, 1)
    return [...g.getImageData(0, 0, 1, 1).data]
}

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
        const a = list[i - 1], b = list[i]
        d += `M ${a.x - dx} ${a.y - dy} L ${a.x + dx} ${a.y + dy} L ${b.x + dx} ${b.y + dy} L ${b.x - dx} ${b.y - dy} Z `
    }
    return d
}

const TAPPED = new Set(["polygon", "fill", "pick", "zoom", "text"]) // act on one touch, without dragging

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
    declare cutTarget: FabricObject | null
    declare pixels?: Promise<void>

    constructor(editor: Editor) {
        this.editor = editor
        this.canvas = editor.canvas
        this.name = "select"
        this.options = {
            brush: "pencil", size: 12, color1: "#1b1830", color2: "#ffffff", opacity: 1,
            shape: "rect", outline: false, fill: true, tolerance: 40, eraseAll: false
        }
        this.points = null
        this.tap = null
        const c = this.canvas
        c.on("mouse:down", e => this.#down(e as TPointerEventInfo<MouseEvent>))
        c.on("mouse:move", e => this.#move(e as TPointerEventInfo<MouseEvent>))
        c.on("mouse:up", e => this.#up(e as TPointerEventInfo<MouseEvent>))
        c.on("mouse:dblclick", () => { if (this.name === "polygon") this.finish() })
        c.on("mouse:out", () => { if (!this.points) this.#clear() })
        c.on("after:render", () => { if (this.crop) this.#drawCrop() })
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

    // Forget what the first finger began. The corners of a free polygon stay.
    #interrupt(): void {
        this.pan = this.tap = null
        if (this.crop?.drag) Object.assign(this.crop, { box: this.crop.drag.box, drag: null })
        if (this.name !== "polygon") { this.points = null; this.#clear() }
        this.editor.cancelDrag()
    }

    use(name: ToolName): void {
        if (this.name === name && name !== "select") return
        if (this.crop) this.cancelCrop()
        this.points = null
        this.cutTarget = null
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

    #ring(p: XY, size: number): void {
        this.#preview(ctx => {
            for (const [color, extra] of [["#ffffff", 2.5], ["#1b1830", 1]] as const) {
                ctx.strokeStyle = color
                ctx.lineWidth = extra / this.editor.zoom
                ctx.beginPath()
                ctx.arc(p.x, p.y, size / 2, 0, Math.PI * 2)
                ctx.stroke()
            }
        })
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
            ctx.stroke(new Path2D(smooth(this.points!)))
        })
    }

    // Crayon, spray and watercolour are painted as pixels on a sheet as big as the page.
    #startStamp(p: XY): void {
        const { width, height } = this.editor.page
        this.sheetScale = Math.min(1, 2500 / Math.max(width, height))
        this.sheet = canvasOf(width * this.sheetScale, height * this.sheetScale)
        this.rest = 0
        this.#stamp(p, p)
    }

    #stamp(a: XY, b: XY): void {
        const g = this.sheet!.getContext("2d")!, s = this.sheetScale, { brush } = this.options
        const r = Math.max(1, this.options.size / 2) * s
        const gap = Math.max(.6, r * ({ spray: .5, crayon: .16, watercolor: .22 } as Record<string, number>)[brush])
        const length = Math.hypot(b.x - a.x, b.y - a.y) * s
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

    async #endStroke(points: XY[]): Promise<void> {
        const { brush, opacity } = this.options
        if (!STAMPED.has(brush)) {
            const path = this.#path(points)
            this.editor.add(path, { select: false })
            return
        }
        const sheet = this.sheet!
        this.sheet = null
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
        if (this.points) { this.points = null; this.#clear(); return }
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
        const shot = target.toCanvasElement({ multiplier: scale, enableRetinaScaling: false })
        target.opacity = opacity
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
        const image = await this.editor.imageFromCanvas(cut, {
            left: box.left + bounds.x / scale, top: box.top + bounds.y / scale,
            scaleX: 1 / scale, scaleY: 1 / scale, strokeWidth: 0, opacity,
            globalCompositeOperation: target.globalCompositeOperation,
            kind: target.kind === "stroke" || target.kind === "fill" ? target.kind : "image"
        })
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
    async fill(p: XY, color: string): Promise<void> {
        const { page } = this.editor
        if (p.x < 0 || p.y < 0 || p.x >= page.width || p.y >= page.height) return
        const hit = this.#topAt(p)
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
        if (!this.editor.objects.some(o => o.visible !== false)) return this.editor.setPage({ background: color })
        mask = growMask(mask, w, h, 1) // reach under the soft edge of the outline
        const bounds = maskBounds(mask, w, h)!, out = canvasOf(bounds.w, bounds.h)
        out.getContext("2d")!.putImageData(new ImageData(maskToImage(mask, w, h, bounds, rgba(color)), bounds.w, bounds.h), 0, 0)
        const image = await this.editor.imageFromCanvas(out, {
            left: bounds.x / scale, top: bounds.y / scale, scaleX: 1 / scale, scaleY: 1 / scale, strokeWidth: 0, kind: "fill", name: "fill"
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
        if (!second) this.use(this.before)
    }

    // ---- crop ----
    startCrop(target: FabricObject): void {
        if (!(target instanceof FabricImage)) return
        this.editor.flushAdjust()
        this.use("select")
        const el = target.getElement() as HTMLImageElement, before = target.toObject()
        this.crop = { target, before: { cropX: before.cropX, cropY: before.cropY, width: before.width, height: before.height, left: target.left, top: target.top, angle: target.angle, clipPath: target.clipPath }, origin: target.getCenterPoint() } as CropState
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
        this.crop = null
        this.#clear()
        target.dirty = true
        target.setCoords()
        this.editor.setInteractive(true)
        this.canvas.setActiveObject(target)
        this.canvas.requestRenderAll()
        this.editor.emit("crop", { on: false })
    }
}
