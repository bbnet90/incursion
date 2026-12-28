// The page and its objects. No panels or buttons here: ui.js listens to events.
import {
    ActiveSelection, Canvas, FabricImage, FabricObject, Group, IText, Path, Point, Textbox, filters, util
} from "fabric"
import { pageSVG, paintPage, safeBackground } from "./gradient.js"
import { alignRects, distributeRects, snapAngle, snapRect } from "./snap.js"

Object.assign(FabricObject.ownDefaults, {
    originX: "left", originY: "top", cornerStyle: "circle", cornerSize: 12, touchCornerSize: 28,
    cornerColor: "#ffffff", cornerStrokeColor: "#0b7a5c", borderColor: "#0b7a5c",
    transparentCorners: false, borderScaleFactor: 2, strokeUniform: true
})

// Own fields that must survive saving, undo and copying.
const EXTRA = ["uid", "name", "kind", "shapeId", "assetId", "userLocked", "radius"]
FabricObject.customProperties = EXTRA

const MAX_HISTORY = 80
const clampZoom = zoom => Math.min(16, Math.max(.03, zoom))
let counter = 0
export const newId = () => Date.now().toString(36) + (counter++).toString(36)

export function canvasOf(width, height) {
    const el = document.createElement("canvas")
    el.width = Math.max(1, Math.round(width))
    el.height = Math.max(1, Math.round(height))
    return el
}

export function loadImage(src) {
    return new Promise((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error("image"))
        image.src = src
    })
}

class PageCanvas extends Canvas {
    _renderBackground(ctx) {
        const { page, exporting } = this
        if (exporting) {
            if (page.background && !exporting.transparent) this.#fill(ctx, page.background)
            return
        }
        const v = this.viewportTransform
        ctx.save()
        ctx.transform(...v)
        ctx.shadowColor = "rgba(20,16,50,.22)"
        ctx.shadowBlur = 24
        paintPage(ctx, page.background || "#ffffff", page.width, page.height)
        ctx.restore()
        if (!page.background) this.#checkers(ctx, v)
    }

    #fill(ctx, color) {
        ctx.save()
        ctx.transform(...this.viewportTransform)
        paintPage(ctx, color, this.page.width, this.page.height)
        ctx.restore()
    }

    // The usual grey squares: this part will be see-through in a PNG.
    #checkers(ctx, v) {
        if (!this.checker) {
            const c = canvasOf(20, 20), g = c.getContext("2d")
            g.fillStyle = "#fff"; g.fillRect(0, 0, 20, 20)
            g.fillStyle = "#e3e2ea"; g.fillRect(0, 0, 10, 10); g.fillRect(10, 10, 10, 10)
            this.checker = c
        }
        ctx.save()
        ctx.translate(v[4], v[5])
        ctx.fillStyle = ctx.createPattern(this.checker, "repeat")
        ctx.fillRect(0, 0, this.page.width * v[0], this.page.height * v[3])
        ctx.restore()
    }

    // Objects hanging over the edge stay visible but faded: they are cut off in the download.
    _renderOverlay(ctx) {
        if (this.exporting) return
        const v = this.viewportTransform, { width, height, grid } = this.page
        const x = v[4], y = v[5], w = width * v[0], h = height * v[3]
        ctx.save()
        ctx.globalAlpha = .78
        ctx.fillStyle = this.workspaceColor
        ctx.beginPath()
        ctx.rect(0, 0, this.width, this.height)
        ctx.rect(x, y, w, h)
        ctx.fill("evenodd")
        ctx.globalAlpha = 1
        if (grid) {
            let step = 10
            while (step * v[0] < 14) step *= step.toString().startsWith("2") ? 2.5 : 2
            ctx.strokeStyle = "rgba(11,122,92,.22)"
            ctx.lineWidth = 1
            ctx.beginPath()
            for (let i = step; i < width; i += step) { ctx.moveTo(x + i * v[0], y); ctx.lineTo(x + i * v[0], y + h) }
            for (let i = step; i < height; i += step) { ctx.moveTo(x, y + i * v[3]); ctx.lineTo(x + w, y + i * v[3]) }
            ctx.stroke()
        }
        ctx.restore()
    }
}

export class Editor extends EventTarget {
    constructor(element, holder) {
        super()
        this.holder = holder
        this.canvas = new PageCanvas(element, {
            preserveObjectStacking: true, controlsAboveOverlay: true, stopContextMenu: true,
            fireRightClick: true, fireMiddleClick: true, selectionColor: "rgba(11,122,92,.10)", selectionBorderColor: "#0b7a5c",
            selectionKey: ["shiftKey", "ctrlKey", "metaKey"], targetFindTolerance: 6, renderOnAddRemove: false
        })
        this.canvas.page = this.page = { width: 1080, height: 1080, background: "#ffffff", grid: false }
        this.canvas.workspaceColor = "#efeef4"
        this.assets = new Map() // assetId -> data URL, shared by all undo steps
        this.layerMode = false
        this.layerId = null
        this.snapping = true
        this.interactive = true // false while a drawing tool is active
        this.history = []
        this.cursor = -1
        this.busy = Promise.resolve()
        this.guides = []
        this.#events()
        this.resize()
        this.commit()
    }

    emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })) }

    get objects() { return this.canvas.getObjects() }
    get selected() { return this.canvas.getActiveObjects() }
    get active() { return this.canvas.getActiveObject() }
    get zoom() { return this.canvas.getZoom() }
    byId(uid) { return this.objects.find(o => o.uid === uid) }

    #events() {
        const c = this.canvas
        for (const type of ["selection:created", "selection:updated", "selection:cleared"]) {
            c.on(type, () => {
                if (this.layerMode && this.selected.length === 1) this.layerId = this.selected[0].uid
                this.emit("selection")
            })
        }
        c.on("object:modified", ({ target }) => { this.#normalise(target); this.commit() })
        c.on("text:editing:exited", ({ target }) => {
            if (!target.text.trim()) { c.remove(target); c.discardActiveObject() }
            this.commit()
        })
        c.on("text:changed", () => this.emit("selection"))
        c.on("object:moving", e => this.#snapMove(e))
        c.on("object:rotating", ({ target, e }) => {
            if (this.snapping && !e.altKey) target.rotate(snapAngle(target.angle, 45, 4))
            this.emit("transform", { target })
        })
        c.on("object:scaling", ({ target }) => this.emit("transform", { target }))
        c.on("mouse:up", () => { if (this.guides.length) { this.guides = []; c.requestRenderAll() } })
        c.on("after:render", ({ ctx }) => this.#drawGuides(ctx))
        c.on("mouse:wheel", ({ e }) => {
            e.preventDefault(); e.stopPropagation()
            if (e.ctrlKey || e.metaKey) this.zoomTo(this.zoom * Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0025)), c.getViewportPoint(e))
            else this.panBy(e.shiftKey ? -e.deltaY : -e.deltaX, e.shiftKey ? 0 : -e.deltaY, e.deltaMode ? 24 : 1)
        })
    }

    // A resized text box keeps its letters sharp and its font size readable in the bar.
    #normalise(target) {
        for (const o of target instanceof ActiveSelection ? [] : [target]) {
            if (!(o instanceof IText) || o.isEditing) continue
            const s = o.scaleY
            if (Math.abs(s - 1) < .001 && Math.abs(o.scaleX - 1) < .001) continue
            o.set({ fontSize: Math.max(4, Math.round(o.fontSize * s * 10) / 10), width: o.width * o.scaleX, scaleX: 1, scaleY: 1 })
            o.initDimensions()
            o.setCoords()
        }
    }

    // ---- view ----
    resize() {
        const { clientWidth, clientHeight } = this.holder
        const c = this.canvas, v = c.viewportTransform, z = v[0]
        const middle = [(c.width / 2 - v[4]) / z, (c.height / 2 - v[5]) / z]
        c.setDimensions({ width: Math.max(50, clientWidth), height: Math.max(50, clientHeight) })
        if (!this.ownView) return this.fit()
        // Someone zoomed in: a menu or the phone's keyboard must not throw them out again.
        this.#setView(z, c.width / 2 - middle[0] * z, c.height / 2 - middle[1] * z)
    }

    #setView(zoom, x, y) {
        this.canvas.setViewportTransform([zoom, 0, 0, zoom, x, y])
        this.emit("view")
        this.canvas.requestRenderAll()
    }

    fit() {
        this.ownView = false
        const c = this.canvas, pad = Math.min(18, c.width * .025)
        const z = Math.min((c.width - pad * 2) / this.page.width, (c.height - pad * 2) / this.page.height)
        this.#setView(z, (c.width - this.page.width * z) / 2, (c.height - this.page.height * z) / 2)
    }

    zoomTo(zoom, point = new Point(this.canvas.width / 2, this.canvas.height / 2)) {
        this.ownView = true
        this.canvas.zoomToPoint(new Point(point.x, point.y), clampZoom(zoom))
        this.emit("view")
        this.canvas.requestRenderAll()
    }

    // Two fingers: what was between them stays between them. `start` is the view and the middle when they came down.
    pinch(start, middle, factor) {
        const [z] = start.view, zoom = clampZoom(z * factor)
        this.ownView = true
        this.#setView(zoom, middle.x - (start.middle.x - start.view[4]) / z * zoom, middle.y - (start.middle.y - start.view[5]) / z * zoom)
    }

    // The first finger of a pinch may have moved or resized something already: put it back.
    cancelDrag() {
        const c = this.canvas, drag = c._currentTransform
        c._currentTransform = null
        c._groupSelector = null
        this.guides = []
        if (drag?.actionPerformed) {
            const { target, original: { left, top, scaleX, scaleY, skewX, skewY, angle, flipX, flipY }, width } = drag
            target.set({ left, top, scaleX, scaleY, skewX, skewY, angle, flipX, flipY })
            if (target instanceof IText) { target.set({ width }); target.initDimensions() }
            target.isMoving = false
            target.setCoords()
        }
        if (this.active?.isEditing) c.textEditingManager.unregister(this.active)
        c.requestRenderAll()
    }

    panBy(dx, dy, factor = 1) {
        this.ownView = true
        this.canvas.relativePan(new Point(dx * factor, dy * factor))
        this.emit("view")
    }

    // ---- objects ----
    prepare(object, props = {}) {
        object.set({ uid: newId(), ...props })
        this.applyLock(object)
        return object
    }

    add(object, { select = true, commit = true } = {}) {
        if (!object.uid) this.prepare(object)
        this.canvas.add(object)
        if (this.layerMode) { this.layerId = object.uid; this.refreshLocks() }
        if (select && this.interactive) this.canvas.setActiveObject(object)
        this.canvas.requestRenderAll()
        if (commit) this.commit()
        return object
    }

    centre(object) {
        object.setCoords()
        const r = object.getBoundingRect()
        object.set({
            left: object.left + this.page.width / 2 - (r.left + r.width / 2),
            top: object.top + this.page.height / 2 - (r.top + r.height / 2)
        })
        object.setCoords()
        return object
    }

    text(content, props = {}) {
        const { width, ...rest } = props
        return new Textbox(content, {
            fontFamily: "Inter, 'Noto Sans', Arial, sans-serif", fontSize: this.page.width * .05, fill: "#1b1830",
            width: width ?? this.page.width * .6, kind: "text", textAlign: "center", lineHeight: 1.1,
            splitByGrapheme: false, ...rest
        })
    }

    keepAsset(src) {
        for (const [id, value] of this.assets) if (value === src) return id
        const id = newId()
        this.assets.set(id, src)
        return id
    }

    async image(src, props = {}) {
        const element = await loadImage(src)
        // An SVG without a size reports 0 in some browsers.
        const width = element.naturalWidth || 512, height = element.naturalHeight || 512
        if (!element.naturalWidth) { element.width = width; element.height = height }
        return new FabricImage(element, { width, height, assetId: this.keepAsset(src), kind: "image", ...props })
    }

    // Puts a drawn canvas on the page as one object, at its original resolution.
    async imageFromCanvas(el, props) { return this.image(el.toDataURL("image/png"), props) }

    replace(old, next, { select = true } = {}) {
        const index = this.objects.indexOf(old)
        next.set({ uid: old.uid, name: old.name, userLocked: old.userLocked })
        this.canvas.remove(old)
        this.canvas.insertAt(index, next)
        this.applyLock(next)
        if (select && this.interactive) this.canvas.setActiveObject(next)
        this.canvas.requestRenderAll()
    }

    // ---- layer mode and locks ----
    applyLock(object) {
        const chosen = !this.layerMode || object.uid === this.layerId
        const free = this.interactive && chosen && !object.userLocked && object.visible !== false
        object.set({ selectable: free, evented: free })
        object.hoverCursor = free ? "move" : "default"
    }

    refreshLocks() {
        this.objects.forEach(o => this.applyLock(o))
        const keep = this.selected.filter(o => o.selectable)
        if (keep.length !== this.selected.length) this.select(keep)
        this.canvas.selection = this.interactive && !this.layerMode
        this.canvas.requestRenderAll()
        this.emit("layers")
    }

    setInteractive(on) {
        if (!on) this.canvas.discardActiveObject()
        this.interactive = on
        this.canvas.skipTargetFind = !on
        this.refreshLocks()
    }

    setLayerMode(on) {
        this.layerMode = on
        if (on) this.layerId = (this.selected[0] ?? this.byId(this.layerId) ?? this.objects.at(-1))?.uid ?? null
        this.refreshLocks()
        if (on && this.layerId && this.interactive) this.select([this.byId(this.layerId)].filter(o => o?.selectable))
    }

    chooseLayer(uid) {
        const object = this.byId(uid)
        if (!object) return
        this.layerId = uid
        if (this.layerMode) this.refreshLocks()
        if (this.interactive && object.selectable) this.select([object])
        this.emit("layers")
    }

    // Objects a pixel tool may touch: all of them, or the chosen one in layer mode.
    editable() {
        return this.objects.filter(o => o.visible !== false && !o.userLocked && (!this.layerMode || o.uid === this.layerId))
    }

    select(objects) {
        this.canvas.discardActiveObject()
        if (objects.length === 1) this.canvas.setActiveObject(objects[0])
        else if (objects.length > 1) this.canvas.setActiveObject(new ActiveSelection(objects, { canvas: this.canvas }))
        this.canvas.requestRenderAll()
        this.emit("selection")
    }

    toggle(uid, field) {
        const o = this.byId(uid)
        if (!o) return
        if (field === "visible") o.set("visible", o.visible === false)
        else o.set("userLocked", !o.userLocked)
        this.refreshLocks()
        this.commit()
    }

    // ---- changing the selection ----
    update(props) {
        for (const o of this.selected) {
            const own = { ...props }
            if (!(o instanceof IText)) for (const k of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "underline", "linethrough", "textAlign", "lineHeight", "charSpacing"]) delete own[k]
            // While some letters are marked, style only those.
            if (o instanceof IText && o.isEditing && o.selectionStart !== o.selectionEnd && !("textAlign" in own) && !("lineHeight" in own)) o.setSelectionStyles(own)
            else o.set(own)
            if (o instanceof IText) o.initDimensions()
            o.dirty = true
            o.setCoords()
        }
        this.canvas.requestRenderAll()
        this.emit("selection")
        this.commitSoon()
    }

    remove() {
        if (this.active?.isEditing) return
        const gone = this.selected
        if (!gone.length) return
        this.canvas.discardActiveObject()
        this.canvas.remove(...gone)
        this.#keepLayer()
        this.canvas.requestRenderAll()
        this.commit()
    }

    // In layer mode one existing layer is always the chosen one.
    #keepLayer() {
        if (this.byId(this.layerId)) return
        this.layerId = this.objects.at(-1)?.uid ?? null
        this.refreshLocks()
    }

    // Objects in a multi-selection have positions relative to it: leave it first.
    #loose(action) {
        const picked = this.selected
        this.canvas.discardActiveObject()
        const result = action(picked)
        picked.forEach(o => o.setCoords())
        return [picked, result]
    }

    async copy() {
        if (!this.selected.length) return
        const [picked] = this.#loose(() => {})
        this.clipboard = this.objects.filter(o => picked.includes(o)).map(o => this.pack(o))
        this.pasteOffset = 0
        this.select(picked)
    }

    async paste() {
        if (!this.clipboard?.length) return
        this.pasteOffset += Math.round(this.page.width * .02)
        const fresh = await this.unpack(this.clipboard)
        for (const o of fresh) {
            o.set({ uid: newId(), left: o.left + this.pasteOffset, top: o.top + this.pasteOffset, userLocked: false })
            if (this.layerMode) this.layerId = o.uid
            this.canvas.add(o)
        }
        this.refreshLocks()
        this.select(fresh.filter(o => o.selectable))
        this.commit()
    }

    async duplicate() {
        const saved = this.clipboard
        await this.copy()
        await this.paste()
        this.clipboard = saved
    }

    order(where) {
        const [picked] = this.#loose(list => {
            const sorted = this.objects.filter(o => list.includes(o))
            if (where === "front") sorted.forEach(o => this.canvas.bringObjectToFront(o))
            if (where === "back") sorted.reverse().forEach(o => this.canvas.sendObjectToBack(o))
            if (where === "up") sorted.reverse().forEach(o => this.canvas.bringObjectForward(o))
            if (where === "down") sorted.forEach(o => this.canvas.sendObjectBackwards(o))
        })
        this.select(picked)
        this.commit()
    }

    moveTo(uid, index) {
        const o = this.byId(uid)
        if (!o) return
        this.canvas.moveObjectTo(o, index)
        this.canvas.requestRenderAll()
        this.commit()
    }

    #rect(o) {
        const { left, top, width, height } = o.getBoundingRect()
        return { left, top, width, height }
    }

    #place(change) {
        const [picked] = this.#loose(list => {
            const rects = list.map(o => (o.setCoords(), this.#rect(o)))
            change(rects).forEach((p, i) => list[i].set({
                left: list[i].left + p.left - rects[i].left, top: list[i].top + p.top - rects[i].top
            }))
        })
        this.select(picked)
        this.commit()
    }

    align(mode) { this.#place(r => alignRects(r, mode, r.length === 1 ? this.page : undefined)) }
    distribute(axis) { this.#place(r => distributeRects(r, axis)) }

    nudge(dx, dy) {
        const o = this.active
        if (!o || o.isEditing) return
        o.set({ left: o.left + dx, top: o.top + dy })
        o.setCoords()
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    flip(axis) {
        const o = this.active
        if (!o) return
        o.set(axis === "x" ? { flipX: !o.flipX } : { flipY: !o.flipY })
        this.canvas.requestRenderAll()
        this.commit()
    }

    rotateBy(degrees) {
        const o = this.active
        if (!o) return
        o.rotate((o.angle + degrees + 360) % 360)
        o.setCoords()
        this.canvas.requestRenderAll()
        this.commit()
    }

    group() {
        if (this.selected.length < 2) return
        const [, group] = this.#loose(list => {
            const sorted = this.objects.filter(o => list.includes(o))
            const index = this.objects.indexOf(sorted.at(-1)) - sorted.length + 1
            this.canvas.remove(...sorted)
            const g = this.prepare(new Group(sorted, { kind: "group" }))
            this.canvas.insertAt(index, g)
            return g
        })
        this.select([group])
        this.commit()
    }

    ungroup() {
        const group = this.active
        if (!(group instanceof Group) || group instanceof ActiveSelection) return
        const index = this.objects.indexOf(group)
        this.canvas.discardActiveObject()
        const items = group.removeAll()
        this.canvas.remove(group)
        items.forEach((o, i) => { if (!o.uid) o.uid = newId(); this.canvas.insertAt(index + i, o); this.applyLock(o) })
        this.select(items.filter(o => o.selectable))
        this.commit()
    }

    // ---- photo ----
    adjust(values) {
        const o = this.active
        if (!(o instanceof FabricImage)) return
        const now = { ...this.adjustments(o), ...values }
        o.filters = [
            now.brightness && new filters.Brightness({ brightness: now.brightness }),
            now.contrast && new filters.Contrast({ contrast: now.contrast }),
            now.saturation && new filters.Saturation({ saturation: now.saturation }),
            now.blur && new filters.Blur({ blur: now.blur }),
            now.grayscale && new filters.Grayscale()
        ].filter(Boolean)
        o.applyFilters()
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    adjustments(o) {
        const out = { brightness: 0, contrast: 0, saturation: 0, blur: 0, grayscale: false }
        for (const f of o.filters ?? []) {
            const key = f.type.toLowerCase()
            out[key] = key === "grayscale" ? true : f[key]
        }
        return out
    }

    // Rounded corners as a fraction (0 to 0.5) of the short side.
    round(value) {
        for (const o of this.selected) {
            if (!(o instanceof FabricImage)) continue
            o.radius = value
            this.applyRadius(o)
        }
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    applyRadius(o) {
        const r = Math.min(o.width, o.height) * (o.radius || 0), w = o.width, h = o.height
        o.clipPath = r ? new Path(`M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`,
            { originX: "center", originY: "center", left: 0, top: 0 }) : undefined
        o.dirty = true
    }

    // ---- snapping ----
    #snapMove({ target, e }) {
        this.guides = []
        if (this.snapping && !e.altKey) {
            target.setCoords()
            const inside = new Set(target instanceof ActiveSelection ? target.getObjects() : [target])
            const others = this.objects.filter(o => !inside.has(o) && o.visible !== false).map(o => this.#rect(o))
            const s = snapRect(this.#rect(target), others, this.page, 6 / this.zoom)
            target.set({ left: target.left + s.dx, top: target.top + s.dy })
            this.guides = s.guides
        }
        this.emit("transform", { target })
    }

    #drawGuides(ctx) {
        if (!this.guides.length || this.canvas.exporting) return
        const v = this.canvas.viewportTransform
        ctx.save()
        ctx.strokeStyle = "#ff3d81"
        ctx.lineWidth = 1.5
        ctx.beginPath()
        for (const g of this.guides) {
            if (g.axis === "x") {
                const x = g.pos * v[0] + v[4]
                ctx.moveTo(x, g.from * v[3] + v[5]); ctx.lineTo(x, g.to * v[3] + v[5])
            } else {
                const y = g.pos * v[3] + v[5]
                ctx.moveTo(g.from * v[0] + v[4], y); ctx.lineTo(g.to * v[0] + v[4], y)
            }
        }
        ctx.stroke()
        ctx.restore()
    }

    // ---- saving, undo ----
    // Photos are stored once in `assets`; objects only refer to them.
    pack(object) {
        const strip = data => {
            if (data.assetId) data.src = ""
            data.objects?.forEach(strip)
            return data
        }
        return strip(object.toObject())
    }

    async unpack(list) {
        const fill = data => {
            const copy = { ...data }
            if (copy.assetId) copy.src = this.assets.get(copy.assetId) ?? ""
            if (copy.objects) copy.objects = copy.objects.map(fill)
            return copy
        }
        const objects = await util.enlivenObjects(list.map(fill))
        objects.forEach(o => this.applyLock(o))
        return objects
    }

    snapshot() {
        const selection = this.active instanceof ActiveSelection ? this.selected : null
        // toObject of a multi-selected item is relative to the selection.
        if (selection) this.canvas.discardActiveObject()
        const state = { page: { ...this.page }, objects: this.objects.map(o => this.pack(o)) }
        if (selection) this.canvas.setActiveObject(new ActiveSelection(selection, { canvas: this.canvas }))
        return state
    }

    commit() {
        clearTimeout(this.timer)
        this.timer = null
        if (this.restoring) return
        this.history.length = this.cursor + 1
        this.history.push(this.snapshot())
        if (this.history.length > MAX_HISTORY) this.history.shift()
        this.cursor = this.history.length - 1
        this.#dropUnusedAssets()
        this.emit("layers")
        this.emit("change")
    }

    // Forget photos that no undo step and no copy needs any more.
    #dropUnusedAssets() {
        const used = new Set()
        const visit = data => { if (data.assetId) used.add(data.assetId); data.objects?.forEach(visit) }
        this.history.forEach(state => state.objects.forEach(visit))
        this.clipboard?.forEach(visit)
        const now = Date.now()
        for (const id of this.assets.keys()) {
            // A photo that is still being placed is not in any step yet.
            if (!used.has(id) && now - parseInt(id.slice(0, 8), 36) > 60000) this.assets.delete(id)
        }
    }

    commitSoon() {
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.commit(), 350)
    }

    // The steps before this one belong to another design.
    forgetBefore(state) {
        const i = this.history.indexOf(state)
        if (i < 1 || this.cursor < i) return
        this.history.splice(0, i)
        this.cursor -= i
        this.#dropUnusedAssets()
    }

    get canUndo() { return this.cursor > 0 || Boolean(this.timer) }
    get canRedo() { return this.cursor < this.history.length - 1 }

    step(by) {
        if (this.active?.isEditing) this.active.exitEditing()
        if (this.timer) this.commit()
        const next = this.cursor + by
        if (next < 0 || next >= this.history.length) return this.busy
        this.cursor = next
        return this.restore(this.history[next])
    }

    restore(state) {
        this.busy = this.busy.catch(() => {}).then(async () => {
            this.restoring = true
            try {
                const resized = state.page.width !== this.page.width || state.page.height !== this.page.height
                const objects = await this.unpack(state.objects)
                this.canvas.discardActiveObject()
                this.canvas.remove(...this.objects)
                Object.assign(this.page, state.page)
                this.canvas.add(...objects)
                if (this.layerMode && !this.byId(this.layerId)) this.layerId = this.objects.at(-1)?.uid ?? null
                this.refreshLocks()
                if (resized) this.fit()
                this.canvas.requestRenderAll()
            } finally {
                this.restoring = false
            }
            this.emit("selection")
            this.emit("layers")
            this.emit("change", { restored: true })
        })
        return this.busy
    }

    project() {
        const state = this.snapshot(), used = new Set()
        const visit = data => { if (data.assetId) used.add(data.assetId); data.objects?.forEach(visit) }
        state.objects.forEach(visit)
        return {
            app: "tasarim-atolyesi", format: 1, title: this.title ?? "", ...state,
            assets: Object.fromEntries([...this.assets].filter(([id]) => used.has(id)))
        }
    }

    async open(project) {
        if (project?.app !== "tasarim-atolyesi" || project.format !== 1 || !Array.isArray(project.objects)
            || !(project.page?.width > 0) || !(project.page?.height > 0)) throw new Error("format")
        for (const [id, src] of Object.entries(project.assets ?? {})) {
            // Only pictures stored in the file itself: opening a file never loads anything from the internet.
            if (typeof src === "string" && src.startsWith("data:image/")) this.assets.set(id, src)
        }
        const safe = data => {
            if (data.type === "Image" && !this.assets.has(data.assetId)) return null
            const { src, ...rest } = data
            if (rest.objects) rest.objects = rest.objects.map(safe).filter(Boolean)
            return rest
        }
        this.title = project.title ?? ""
        const { width, height, background = null, grid = false } = project.page
        await this.restore({ page: { width, height, background: safeBackground(background), grid }, objects: project.objects.map(safe).filter(Boolean) })
        this.history = []
        this.cursor = -1
        this.commit()
        this.fit()
    }

    // The design stays in the middle of the new page.
    resizePage(width, height) {
        const dx = (width - this.page.width) / 2, dy = (height - this.page.height) / 2
        if (!dx && !dy) return
        this.canvas.discardActiveObject()
        for (const o of this.objects) { o.set({ left: o.left + dx, top: o.top + dy }); o.setCoords() }
        Object.assign(this.page, { width, height })
        this.fit()
        this.commit()
    }

    setPage(props) {
        const { width, height } = this.page
        Object.assign(this.page, props)
        if (width !== this.page.width || height !== this.page.height) this.fit()
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    // The page as pixels, without handles, grid or anything outside it.
    render({ scale = 1, transparent = false, only = null } = {}) {
        const c = this.canvas, view = c.viewportTransform, hidden = []
        if (only) for (const o of this.objects) if (!only.includes(o) && o.visible) { hidden.push(o); o.visible = false }
        c.exporting = { transparent }
        try {
            c.viewportTransform = [1, 0, 0, 1, 0, 0]
            return c.toCanvasElement(scale, { left: 0, top: 0, width: this.page.width, height: this.page.height })
        } finally {
            c.exporting = null
            hidden.forEach(o => { o.visible = true })
            c.setViewportTransform(view)
            c.requestRenderAll()
        }
    }

    toSVG(transparent = false) {
        const { width, height, background } = this.page, c = this.canvas, view = c.viewportTransform
        const selected = this.selected
        c.discardActiveObject()
        c.viewportTransform = [1, 0, 0, 1, 0, 0]
        try {
            const svg = c.toSVG({ width, height, viewBox: { x: 0, y: 0, width, height } })
            return background && !transparent ? svg.replace("</defs>", `</defs>\n${pageSVG(background, width, height)}`) : svg
        } finally {
            c.setViewportTransform(view)
            this.select(selected)
        }
    }
}
