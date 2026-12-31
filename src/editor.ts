// The page and its objects. No panels or buttons here: ui.js listens to events.
import {
    ActiveSelection, Canvas, FabricImage, FabricObject, Group, IText, Path, Point, StaticCanvas, Textbox, classRegistry, filters, util
} from "fabric"
import type { ImageProps, TSVGReviver, TextStyle, TextStyleDeclaration, TMat2D, TMatColorMatrix } from "fabric"
import type { Area, Blend, Background, ObjectData, Page, PageGuides, Project, State, Step, XY } from "./types.ts"
import type { Guide, Rect } from "./snap.ts"
import type { Slide, SlideText } from "./pptx.ts"
import { exportOwnFonts, importOwnFonts, primaryFont } from "./fonts.ts"
import { bent, colourAt, gradientOf, pageSVG, paintPage, safeBackground, safeTint, shapeGradient, strokeGradient } from "./gradient.ts"
import { slowFilters, Photo, dataURL, encode, setAreaFilters, setPhotoLookup } from "./pictures.ts"
import { DEFAULT_CURVE, isDefaultCurve, safeCurve, safeNum, sharpenMatrix, temperatureMatrix, Tone } from "./tone.ts"
import type { Curve } from "./tone.ts"
import { trimBounds } from "./raster.ts"
import { SHAPES, shapePath } from "./shapes.ts"
import { BrushStroke, cutSVG, safeCuts, safeStroke } from "./vector.ts"
import { alignRects, distributeRects, snapAngle, snapRect } from "./snap.ts"

interface DragTransform {
    actionPerformed?: boolean
    target: FabricObject
    original: { left: number; top: number; scaleX: number; scaleY: number; skewX: number; skewY: number; angle: number; flipX: boolean; flipY: boolean }
    width?: number
}
interface CanvasInternals {
    _currentTransform: DragTransform | null
    _groupSelector: unknown
    textEditingManager: { unregister(target: FabricObject): void }
    requestRenderAll(): void
}
interface PinchStart { view: TMat2D; middle: XY }

Object.assign(FabricObject.ownDefaults, {
    originX: "left", originY: "top", cornerStyle: "circle", cornerSize: 12, touchCornerSize: 28,
    cornerColor: "#ffffff", cornerStrokeColor: "#0b7a5c", borderColor: "#0b7a5c",
    transparentCorners: false, borderScaleFactor: 2, strokeUniform: true
})

// Own fields that must survive saving, undo and copying.
const EXTRA = ["uid", "name", "kind", "shapeId", "assetId", "maskId", "areas", "userLocked", "radius", "frame", "look", "curve", "boxWidth", "temperature", "sharpness", "tint", "spec", "cuts"]
FabricObject.customProperties = EXTRA

const MAX_GUIDES = 50
const MAX_ARC = (340 * Math.PI) / 180 // nearly a full circle with a small gap so ends do not collide

export const safeBend = (v: unknown): number =>
    typeof v === "number" && Number.isInteger(v) && v >= -100 && v <= 100 ? v : 0

function safeGuides(raw: unknown, width: number, height: number): PageGuides | undefined {
    if (!raw || typeof raw !== "object") return undefined
    const rec = raw as { x?: unknown; y?: unknown }
    const clean = (list: unknown, max: number): number[] => {
        if (!Array.isArray(list)) return []
        const out: number[] = []
        for (const v of list) {
            if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) continue
            out.push(v)
            if (out.length >= MAX_GUIDES) break
        }
        return out
    }
    const x = clean(rec.x, width), y = clean(rec.y, height)
    return x.length || y.length ? { x, y } : undefined
}

const AREA_MAX = 1536
export const AREA_LIMIT = 12
const AREA_NUM_KEYS = ["brightness", "contrast", "saturation", "temperature", "hue", "shadows", "highlights", "blacks", "whites", "midtones", "blur", "sharpness"] as const

export function neutral(): Adjustments {
    return {
        brightness: 0, contrast: 0, saturation: 0, blur: 0, grayscale: false,
        look: "none", temperature: 0, hue: 0,
        shadows: 0, highlights: 0, blacks: 0, whites: 0, midtones: 0,
        sharpness: 0, curve: [...DEFAULT_CURVE],
    }
}

export function photoFilters(now: Adjustments): filters.BaseFilter<string>[] {
    const look = isLook(now.look) ? now.look : "none"
    const temperature = safeNum(now.temperature, -1, 1, 0)
    const hue = safeNum(now.hue, -1, 1, 0)
    const sharpness = safeNum(now.sharpness, 0, 1, 0)
    const curve = safeCurve(now.curve)
    const tone = new Tone({
        blacks: safeNum(now.blacks, -1, 1, 0),
        whites: safeNum(now.whites, -1, 1, 0),
        midtones: safeNum(now.midtones, -1, 1, 0),
        shadows: safeNum(now.shadows, -1, 1, 0),
        highlights: safeNum(now.highlights, -1, 1, 0),
        curve,
    })
    const matrix = LOOKS[look]
    return [
        now.brightness && new filters.Brightness({ brightness: now.brightness }),
        now.contrast && new filters.Contrast({ contrast: now.contrast }),
        now.saturation && new filters.Saturation({ saturation: now.saturation }),
        temperature && new filters.ColorMatrix({ matrix: temperatureMatrix(temperature) }),
        hue && new filters.HueRotation({ rotation: hue }),
        !tone.isNeutralState() && tone,
        now.blur && new filters.Blur({ blur: now.blur }),
        sharpness && new filters.Convolute({ opaque: false, matrix: sharpenMatrix(sharpness) }),
        now.grayscale && new filters.Grayscale(),
        matrix && new filters.ColorMatrix({ matrix })
    ].filter(Boolean) as filters.BaseFilter<string>[]
}

function areaAdjustments(raw: Record<string, unknown>): Adjustments {
    const base = neutral()
    return {
        brightness: safeNum(raw.brightness, -1, 1, base.brightness),
        contrast: safeNum(raw.contrast, -1, 1, base.contrast),
        saturation: safeNum(raw.saturation, -1, 1, base.saturation),
        blur: safeNum(raw.blur, 0, 1, base.blur),
        grayscale: raw.grayscale === true,
        look: isLook(raw.look) ? raw.look : base.look,
        temperature: safeNum(raw.temperature, -1, 1, base.temperature),
        hue: safeNum(raw.hue, -1, 1, base.hue),
        shadows: safeNum(raw.shadows, -1, 1, base.shadows),
        highlights: safeNum(raw.highlights, -1, 1, base.highlights),
        blacks: safeNum(raw.blacks, -1, 1, base.blacks),
        whites: safeNum(raw.whites, -1, 1, base.whites),
        midtones: safeNum(raw.midtones, -1, 1, base.midtones),
        sharpness: safeNum(raw.sharpness, 0, 1, base.sharpness),
        curve: safeCurve(raw.curve),
    }
}

setAreaFilters(values => photoFilters(areaAdjustments(values)))

function collectFontFamilies(pages: State[]): Set<string> {
    const families = new Set<string>()
    const walkStyles = (node: unknown): void => {
        if (!node || typeof node !== "object") return
        const rec = node as Record<string, unknown>
        if (typeof rec.fontFamily === "string") families.add(rec.fontFamily)
        for (const v of Object.values(rec)) {
            if (v && typeof v === "object") walkStyles(v)
        }
    }
    const visit = (data: ObjectData): void => {
        if (typeof data?.fontFamily === "string") families.add(data.fontFamily)
        if (data?.styles) walkStyles(data.styles)
        if (Array.isArray(data?.objects)) data.objects.forEach(visit)
    }
    pages.forEach(p => Array.isArray(p?.objects) && p.objects.forEach(visit))
    return families
}

function buildArcPath(curve: number, length: number, fontSize: number): { path: Path; arcLength: number } {
    const theta = (Math.abs(curve) / 100) * MAX_ARC
    const minRadius = Math.max(10, fontSize * 0.6)
    const radius = Math.max(length / theta, minRadius)
    const arcLength = radius * theta
    const up = curve > 0
    // +y is down: top of circle (-PI/2) bends up like a rainbow, bottom (+PI/2) bends down like a smile.
    const startAngle = up ? -Math.PI / 2 - theta / 2 : Math.PI / 2 + theta / 2
    const dir = up ? 1 : -1
    const count = Math.max(1, Math.ceil(theta / (Math.PI / 2)))
    const step = (theta / count) * dir
    const k = (4 / 3) * Math.tan(step / 4)
    let d = `M ${radius * Math.cos(startAngle)} ${radius * Math.sin(startAngle)}`
    for (let i = 0; i < count; i++) {
        const a1 = startAngle + i * step
        const a2 = a1 + step
        const cos1 = Math.cos(a1), sin1 = Math.sin(a1)
        const cos2 = Math.cos(a2), sin2 = Math.sin(a2)
        const x1 = radius * cos1, y1 = radius * sin1
        const x2 = radius * cos2, y2 = radius * sin2
        d += ` C ${x1 - k * radius * sin1} ${y1 + k * radius * cos1} ${x2 + k * radius * sin2} ${y2 - k * radius * cos2} ${x2} ${y2}`
    }
    const path = new Path(d, { visible: false, fill: null, stroke: null, strokeWidth: 0 })
    return { path, arcLength }
}

/** Textbox that supports bending along an invisible circular arc while keeping original lines and width. */
export class CurvedText extends Textbox {
    static override type = "Textbox"
    declare curve?: number
    declare boxWidth?: number
    declare _rebuildingArc?: boolean

    constructor(text: string, options?: ConstructorParameters<typeof Textbox>[1]) {
        super(text, options)
        this.curve = safeBend(this.curve)
    }

    isCurved(): boolean {
        return Boolean(this.curve && !this.isEditing)
    }

    // Show line breaks as spaces while curved without modifying this.text.
    override _splitTextIntoLines(text: string) {
        if (!this.isCurved()) return super._splitTextIntoLines(text)
        const flat = text.replace(/\r?\n/g, " ")
        const graphemes = this.graphemeSplit(flat)
        return {
            _unwrappedLines: [graphemes],
            lines: [flat],
            graphemeText: graphemes,
            graphemeLines: [graphemes]
        }
    }

    // Map flat curved index back to the real line and character in this.styles.
    override _getStyleDeclaration(lineIndex: number, charIndex: number): TextStyleDeclaration {
        if (!this.isCurved()) return super._getStyleDeclaration(lineIndex, charIndex)
        const lines = this.text.split(/\r?\n/)
        let pos = charIndex
        for (let i = 0; i < lines.length; i++) {
            const len = this.graphemeSplit(lines[i]).length
            if (pos < len) return this.styles?.[i]?.[pos] ?? {}
            if (pos === len) return {}
            pos -= len + 1
        }
        return {}
    }

    override styleHas(property: keyof TextStyleDeclaration, lineIndex: number): boolean {
        if (!this.isCurved()) return super.styleHas(property, lineIndex)
        if (!this.styles) return false
        for (const p1 in this.styles) {
            for (const p2 in this.styles[p1]) {
                if (this.styles[p1][p2][property] !== undefined) return true
            }
        }
        return false
    }

    override isEmptyStyles(lineIndex: number): boolean {
        if (!this.isCurved()) return super.isEmptyStyles(lineIndex)
        if (!this.styles) return true
        for (const p1 in this.styles) {
            for (const p2 in this.styles[p1]) {
                for (const p3 in this.styles[p1][p2]) return false
            }
        }
        return true
    }

    override _removeExtraneousStyles(): void {
        if (this.isCurved()) return
        super._removeExtraneousStyles()
    }

    override initDimensions(): void {
        if (!this.initialized) return
        this.curve = safeBend(this.curve)
        if (!this.isCurved()) {
            if (this.path) this.path = undefined
            super.initDimensions()
            return
        }
        this._styleMap = { 0: { line: 0, offset: 0 } } // one line; Fabric reads this map in many places
        if (this._rebuildingArc) {
            this._clearCache()
            this._splitText()
            if (this.path) {
                const pad = Math.max(this.fontSize * 1.2, this.strokeWidth || 0)
                this.width = Math.max(this.path.width, this.MIN_TEXT_WIDTH) + pad
                this.height = Math.max(this.path.height, this.fontSize) + pad
            } else {
                this.width = this.calcTextWidth() || this.cursorWidth || this.MIN_TEXT_WIDTH
                this.height = this.calcTextHeight()
            }
            return
        }
        this._rebuildArc(true)
    }

    // Not a #private method: Fabric calls initDimensions from its own constructor, before those exist.
    _rebuildArc(keepCenter: boolean): void {
        if (this._rebuildingArc) return
        const curve = safeBend(this.curve)
        this.curve = curve
        if (!curve || this.isEditing) return
        if (typeof this.boxWidth !== "number" || !Number.isFinite(this.boxWidth) || this.boxWidth <= 0) {
            this.boxWidth = this.width
        }
        const center = keepCenter ? this.getCenterPoint() : null
        this._rebuildingArc = true
        try {
            // Measure straight single-line width before generating the fitted arc.
            this.path = undefined
            this._clearCache()
            this._splitText()
            const textWidth = this.calcTextWidth()
            if (textWidth < 1) {
                this.width = this.MIN_TEXT_WIDTH
                this.height = this.calcTextHeight()
                return
            }
            const { path, arcLength } = buildArcPath(curve, textWidth, this.fontSize)
            this.path = path
            this.pathAlign = "center"
            this.pathSide = "left"
            const slack = Math.max(0, arcLength - textWidth)
            this.pathStartOffset = this.textAlign === "left" ? slack / 2 : this.textAlign === "right" ? -slack / 2 : 0
            this.setPathInfo()
            this._clearCache()
            this._splitText()
            this.calcTextWidth()
            const pad = Math.max(this.fontSize * 1.2, this.strokeWidth || 0)
            this.width = Math.max(path.width, this.MIN_TEXT_WIDTH) + pad
            this.height = Math.max(path.height, this.fontSize) + pad
            this.dirty = true
        } finally {
            this._rebuildingArc = false
        }
        if (center) this.setPositionByOrigin(center, "center", "center")
        this.setCoords()
    }

    setCurve(value: number): void {
        const next = Math.max(-100, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)))
        const prev = safeBend(this.curve)
        if (next === prev) return
        const center = this.getCenterPoint()
        if (!prev && next) this.boxWidth = this.width
        this.curve = next
        if (next === 0) {
            this.path = undefined
            this.pathStartOffset = 0
            this.width = this.boxWidth ?? this.width
            this.boxWidth = undefined
            this.initDimensions()
        } else {
            this._rebuildArc(false)
        }
        this.setPositionByOrigin(center, "center", "center")
        this.dirty = true
        this.setCoords()
    }

    override enterEditingImpl(): void {
        const center = this.curve ? this.getCenterPoint() : null
        if (this.curve) {
            this.path = undefined
            if (this.boxWidth) this.width = this.boxWidth
        }
        super.enterEditingImpl()
        if (center) {
            this.initDimensions()
            this.setPositionByOrigin(center, "center", "center")
            this.setCoords()
            this.canvas?.requestRenderAll()
        }
    }

    // Leaving a text is reported once. Fabric would report a changed text a second time (a second undo step),
    // and break when the first report has already taken an empty text off the page.
    override exitEditing(): this {
        (this as unknown as { _textBeforeEdit: string })._textBeforeEdit = this.text
        return super.exitEditing()
    }

    override exitEditingImpl(): void {
        const center = this.curve ? this.getCenterPoint() : null
        super.exitEditingImpl()
        if (this.curve) {
            this._rebuildArc(false)
            if (center) this.setPositionByOrigin(center, "center", "center")
            this.setCoords()
            this.canvas?.requestRenderAll()
        }
    }

    // Curved letters are drawn one by one, each around its own middle, so a gradient would look the same on all of them.
    // Every letter gets the one colour of its place instead.
    override getCompleteStyleDeclaration(line: number, char: number): ReturnType<Textbox["getCompleteStyleDeclaration"]> {
        const style = super.getCompleteStyleDeclaration(line, char)
        const blend = this.isCurved() && this.path ? gradientOf(style.fill) : null
        const place = blend && this.__charBounds?.[line]?.[char]
        if (blend && place) style.fill = colourAt(blend, .5 + (place.renderLeft ?? 0) / this.path!.width, .5 + (place.renderTop ?? 0) / this.path!.height, this.path!.width, this.path!.height)
        return style
    }

    override toSVG(reviver?: TSVGReviver): string {
        if (!this.isCurved()) return super.toSVG(reviver)
        // Fabric's TextSVGExportMixin also emits the hidden helper path; keep only the curved text.
        const markup = this._createBaseSVGMarkup(this._toSVG(), { reviver, noStyle: true, withShadow: true })
        const blend = gradientOf(this.fill)
        let char = 0
        return markup.replace(/<text\b/, '<text dominant-baseline="central"')
            // Fabric forgets the space before style on turned letters, which breaks the whole file. One tspan is one letter.
            .replace(/<tspan\b([^>]*)>/g, (_, rest: string) => `<tspan${blend ? ` fill="${this.getCompleteStyleDeclaration(0, char++).fill}"` : ""}${rest.replace(/"style=/, '" style=')}>`)
    }
}
classRegistry.setClass(CurvedText, "Textbox")

export const FRAMES = SHAPES.filter(id => id !== "line" && id !== "curve")
export const isFrame = (id: unknown): id is string => typeof id === "string" && FRAMES.includes(id)
export const isClosedShape = (o: FabricObject | undefined): o is FabricObject => Boolean(o && o.kind === "shape" && isFrame(o.shapeId))

export const BLENDS = ["source-over", "multiply", "darken", "screen", "lighten", "overlay", "soft-light", "difference"] as const
export type BlendMode = typeof BLENDS[number]
export const safeBlend = (v: unknown): BlendMode => typeof v === "string" && (BLENDS as readonly string[]).includes(v) ? v as BlendMode : "source-over"

export type LookId = "none" | "warm" | "cool" | "vivid" | "faded" | "old" | "noir"
export const LOOKS: Record<LookId, TMatColorMatrix | null> = {
    none: null,
    warm: [1.12, 0.04, -0.02, 0, 0.03, 0.02, 1.03, 0, 0, 0.01, -0.02, -0.04, 0.88, 0, -0.02, 0, 0, 0, 1, 0],
    cool: [0.90, 0, 0.02, 0, -0.02, 0, 0.99, 0.04, 0, 0, 0.02, 0.05, 1.14, 0, 0.03, 0, 0, 0, 1, 0],
    vivid: [1.44, -0.34, -0.03, 0, -0.03, -0.10, 1.20, -0.03, 0, -0.03, -0.10, -0.34, 1.50, 0, -0.03, 0, 0, 0, 1, 0],
    faded: [0.65, 0.17, 0.02, 0, 0.09, 0.05, 0.77, 0.02, 0, 0.09, 0.05, 0.17, 0.62, 0, 0.09, 0, 0, 0, 1, 0],
    old: [0.393, 0.769, 0.189, 0, 0.04, 0.349, 0.686, 0.168, 0, 0.02, 0.272, 0.534, 0.131, 0, 0, 0, 0, 0, 1, 0],
    noir: [0.395, 0.775, 0.150, 0, -0.14, 0.395, 0.775, 0.150, 0, -0.14, 0.395, 0.775, 0.150, 0, -0.14, 0, 0, 0, 1, 0]
}
export const isLook = (id: unknown): id is LookId => typeof id === "string" && Object.hasOwn(LOOKS, id)

// Put CSS mix-blend-mode on the object's outer <g> so blended objects match the canvas in SVG.
const baseSVG = FabricObject.prototype._createBaseSVGMarkup
FabricObject.prototype._createBaseSVGMarkup = function (this: FabricObject, objectMarkup: string[], options?: Parameters<typeof baseSVG>[1]): string {
    const plain = baseSVG.call(this, objectMarkup, options)
    // Inside the outer <g>, so that the shadow is that of the part that is left
    const start = plain.indexOf(">") + 1, end = plain.lastIndexOf("</g>")
    const out = this.cuts ? plain.slice(0, start) + "\n" + cutSVG(this, plain.slice(start, end)) + plain.slice(end) : plain
    const mode = safeBlend(this.globalCompositeOperation)
    if (mode === "source-over") return out
    const css = `mix-blend-mode: ${mode};`
    return out.replace(/^<g\b([^>]*)>/, (_, attrs: string) =>
        /style="/.test(attrs) ? `<g${attrs.replace('style="', `style="${css} `)}>` : `<g${attrs} style="${css}">`)
}

const MAX_HISTORY = 80
const MAX_PAGES = 100
const MAX_SIDE = 20000 // pixels; a file that asks for more would only crash the app
const MAX_CANVAS_PIXELS = 40_000_000
const MAX_RENDER_PIXELS = 100_000_000
const MAX_RENDER_SIDE = 16_000
const clampZoom = (zoom: number): number => Math.min(16, Math.max(.03, zoom))
const copyPage = (page: Page): Page => ({
    ...page,
    background: page.background && typeof page.background === "object" ? { ...page.background } : page.background,
    ...(page.guides ? { guides: { x: [...page.guides.x], y: [...page.guides.y] } } : {})
})
const validPage = (state: State | undefined): state is State =>
    Boolean(state) && Array.isArray(state!.objects)
    && [state!.page?.width, state!.page?.height].every(v => Number.isFinite(v) && v >= 1 && v <= MAX_SIDE)
// A very flat page made small must keep at least one pixel, or there is no picture at all.
const pictureScale = (scale: number, { width, height }: Page): number => Math.max(scale, 1 / Math.min(width, height))
function safePictureScale(scale: number, page: Page): { scale: number; capped: boolean } {
    const wanted = pictureScale(scale, page)
    const w = Math.max(1, page.width), h = Math.max(1, page.height)
    const bySide = MAX_RENDER_SIDE / Math.max(w, h)
    const byArea = Math.sqrt(MAX_RENDER_PIXELS / (w * h))
    let limit = Math.min(bySide, byArea)
    if (wanted <= limit && Math.round(w * wanted) <= MAX_RENDER_SIDE && Math.round(h * wanted) <= MAX_RENDER_SIDE && Math.round(w * wanted) * Math.round(h * wanted) <= MAX_RENDER_PIXELS) {
        return { scale: wanted, capped: false }
    }
    while (Math.ceil(w * limit) > MAX_RENDER_SIDE || Math.ceil(h * limit) > MAX_RENDER_SIDE || Math.ceil(w * limit) * Math.ceil(h * limit) > MAX_RENDER_PIXELS) {
        const next = Math.min(
            (Math.max(1, Math.floor(w * limit)) - 1e-6) / w,
            (Math.max(1, Math.floor(h * limit)) - 1e-6) / h,
            limit * (1 - 1e-4)
        )
        if (next >= limit || next <= 0) break
        limit = next
    }
    const finalScale = Math.max(pictureScale(0, page), Math.min(wanted, limit))
    return { scale: finalScale, capped: finalScale < wanted - 1e-9 }
}
const known = (data: unknown): boolean => { try { return Boolean(classRegistry.getClass(String((data as ObjectData).type))) } catch { return false } }
let counter = 0
export const newId = (): string => Date.now().toString(36) + (counter++).toString(36)

export function canvasOf(width: number, height: number): HTMLCanvasElement {
    const el = document.createElement("canvas")
    el.width = Math.max(1, Math.round(width))
    el.height = Math.max(1, Math.round(height))
    return el
}

export function rgba(color: string): number[] {
    const g = canvasOf(1, 1).getContext("2d")!
    g.fillStyle = "#000"
    g.fillStyle = color
    g.fillRect(0, 0, 1, 1)
    return [...g.getImageData(0, 0, 1, 1).data]
}

const toHex = (color: string): string => "#" + rgba(color).slice(0, 3).map(v => v.toString(16).padStart(2, "0")).join("")

export function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error("image"))
        image.src = src
    })
}

class PageCanvas extends Canvas {
    declare page: Page
    declare workspaceColor: string
    declare checker?: HTMLCanvasElement
    /** Set while a picture of the page is made. */
    declare exporting?: { transparent?: boolean } | null

    _renderBackground(ctx: CanvasRenderingContext2D): void {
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

    #fill(ctx: CanvasRenderingContext2D, color: Background): void {
        ctx.save()
        ctx.transform(...this.viewportTransform)
        paintPage(ctx, color, this.page.width, this.page.height)
        ctx.restore()
    }

    // The usual grey squares: this part will be see-through in a PNG.
    #checkers(ctx: CanvasRenderingContext2D, v: TMat2D): void {
        if (!this.checker) {
            const c = canvasOf(20, 20), g = c.getContext("2d")!
            g.fillStyle = "#fff"; g.fillRect(0, 0, 20, 20)
            g.fillStyle = "#e3e2ea"; g.fillRect(0, 0, 10, 10); g.fillRect(10, 10, 10, 10)
            this.checker = c
        }
        ctx.save()
        ctx.translate(v[4], v[5])
        ctx.fillStyle = ctx.createPattern(this.checker, "repeat")!
        ctx.fillRect(0, 0, this.page.width * v[0], this.page.height * v[3])
        ctx.restore()
    }

    // Objects hanging over the edge stay visible but faded: they are cut off in the download.
    _renderOverlay(ctx: CanvasRenderingContext2D): void {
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
        if (this.page.guides) {
            ctx.strokeStyle = "#0094c6"
            ctx.lineWidth = 1
            ctx.beginPath()
            for (const gx of this.page.guides.x) {
                const sx = Math.round(x + gx * v[0]) + 0.5
                ctx.moveTo(sx, 0); ctx.lineTo(sx, this.height)
            }
            for (const gy of this.page.guides.y) {
                const sy = Math.round(y + gy * v[3]) + 0.5
                ctx.moveTo(0, sy); ctx.lineTo(this.width, sy)
            }
            ctx.stroke()
        }
        ctx.restore()
    }
}

class OffscreenPage extends StaticCanvas {
    declare page: Page
    declare transparent: boolean
    exporting = true // never a copy that is only stretched

    _renderBackground(ctx: CanvasRenderingContext2D): void {
        if (!this.page.background || this.transparent) return
        ctx.save()
        ctx.transform(...this.viewportTransform)
        paintPage(ctx, this.page.background, this.page.width, this.page.height)
        ctx.restore()
    }
}

export type { PageCanvas }
export interface Adjustments {
    brightness: number; contrast: number; saturation: number; blur: number; grayscale: boolean; look: LookId
    temperature: number; hue: number; shadows: number; highlights: number
    blacks: number; whites: number; midtones: number; sharpness: number; curve: Curve
}

export class Editor extends EventTarget {
    declare holder: HTMLElement
    declare canvas: PageCanvas
    declare cropping: { target: FabricObject; before: Partial<FabricObject> } | null // set by the crop tool
    declare page: Page
    declare pages: State[]
    declare pageIndex: number
    declare assets: Map<string, string>
    declare canvases: Map<string, HTMLCanvasElement>
    declare encodings: Map<string, Promise<string>>
    declare title?: string
    declare layerMode: boolean
    declare layerId: string | null
    declare snapping: boolean
    declare showRuler: boolean
    declare interactive: boolean
    declare ownView?: boolean
    declare restoring?: boolean
    declare history: Step[]
    declare cursor: number
    declare busy: Promise<void>
    declare guides: Guide[]
    declare timer: ReturnType<typeof setTimeout> | null | undefined
    declare adjustTarget: Photo | null
    declare adjustTimer: ReturnType<typeof setTimeout> | null
    declare clipboard?: ObjectData[]
    declare pasteOffset: number

    constructor(element: HTMLCanvasElement, holder: HTMLElement) {
        super()
        this.holder = holder
        this.canvas = new PageCanvas(element, {
            preserveObjectStacking: true, controlsAboveOverlay: true, stopContextMenu: true,
            fireRightClick: true, fireMiddleClick: true, selectionColor: "rgba(11,122,92,.10)", selectionBorderColor: "#0b7a5c",
            selectionKey: ["shiftKey", "ctrlKey", "metaKey"], targetFindTolerance: 6, renderOnAddRemove: false
        })
        this.canvas.page = this.page = { width: 1080, height: 1080, background: "#ffffff", grid: false }
        this.pages = []
        this.pageIndex = 0
        this.canvas.workspaceColor = "#efeef4"
        this.assets = new Map() // assetId -> data URL, shared by all undo steps
        this.canvases = new Map() // assetId -> live canvas, in least- to most-recently-used order
        this.encodings = new Map() // assetId -> running background PNG encode
        setPhotoLookup({
            url: id => this.assets.get(id),
            canvas: id => this.#canvasFor(id),
        })
        this.layerMode = false
        this.layerId = null
        this.snapping = true
        this.showRuler = false
        this.interactive = true // false while a drawing tool is active
        this.history = []
        this.cursor = -1
        this.busy = Promise.resolve()
        this.guides = []
        this.adjustTarget = null
        this.adjustTimer = null
        this.#events()
        this.resize()
        this.commit()
    }

    emit(type: string, detail?: unknown): void { this.dispatchEvent(new CustomEvent(type, { detail })) }

    get objects(): FabricObject[] { return this.canvas.getObjects() }
    get selected(): FabricObject[] { return this.canvas.getActiveObjects() }
    get active(): FabricObject | undefined { return this.canvas.getActiveObject() }
    get zoom(): number { return this.canvas.getZoom() }
    byId(uid: string | null | undefined): FabricObject | undefined { return this.objects.find(o => o.uid === uid) }

    #events(): void {
        const c = this.canvas
        for (const type of ["selection:created", "selection:updated", "selection:cleared"] as const) {
            c.on(type, () => {
                if (this.adjustTarget && !this.selected.includes(this.adjustTarget)) this.flushAdjust()
                if (this.layerMode && this.selected.length === 1) this.layerId = this.selected[0].uid!
                this.emit("selection")
            })
        }
        c.on("object:modified", ({ target }) => { this.#normalise(target); this.commit() })
        c.on("text:editing:exited", ({ target }) => {
            if (!target.text.trim()) { c.remove(target); c.discardActiveObject() }
            else if (!this.timer) {
                // Only looked at, not changed: no undo step
                const last = this.history[this.cursor]?.pages[this.pageIndex]?.objects.find(o => o.uid === target.uid)
                if (last && JSON.stringify(last) === JSON.stringify(this.#packInPlace(target))) return
            }
            this.commit()
        })
        c.on("text:changed", () => this.emit("selection"))
        c.on("object:removed", ({ target }) => {
            const free = (o: FabricObject): void => { if (o instanceof Photo) o.freeTextures(); else if (o instanceof Group) o.getObjects().forEach(free) }
            free(target)
        })
        c.on("object:moving", e => this.#snapMove(e))
        c.on("object:rotating", ({ target, e }) => {
            if (this.snapping && !e.altKey) target.rotate(snapAngle(target.angle, 45, 4))
            this.emit("transform", { target })
        })
        c.on("object:scaling", ({ target }) => this.emit("transform", { target }))
        c.on("object:resizing", ({ target }) => this.emit("transform", { target }))
        // Alt + click reaches what lies behind something else.
        let before: FabricObject | undefined
        c.on("mouse:down:before", () => { before = this.active })
        c.on("mouse:up", ({ e, isClick }) => {
            if (!isClick || !e.altKey || !this.interactive || this.layerMode || c.skipTargetFind || (this.active as IText | undefined)?.isEditing) return
            if ("button" in e && e.button) return
            this.selectBelow(c.getScenePoint(e), before)
        })
        c.on("mouse:up", () => { if (this.guides.length) { this.guides = []; c.requestRenderAll() } })
        c.on("after:render", ({ ctx }) => this.#drawGuides(ctx))
        c.on("mouse:wheel", ({ e }) => {
            e.preventDefault(); e.stopPropagation()
            if (e.ctrlKey || e.metaKey) this.zoomTo(this.zoom * Math.exp(-e.deltaY * (e.deltaMode ? .05 : .0025)), c.getViewportPoint(e))
            else this.panBy(e.shiftKey ? -e.deltaY : -e.deltaX, e.shiftKey ? 0 : -e.deltaY, e.deltaMode ? 24 : 1)
        })
    }

    // A resized text box keeps its letters sharp and its font size readable in the bar.
    #normalise(target: FabricObject): void {
        for (const o of target instanceof ActiveSelection ? [] : [target]) {
            if (!(o instanceof IText) || o.isEditing) continue
            const s = o.scaleY
            if (Math.abs(s - 1) < .001 && Math.abs(o.scaleX - 1) < .001) continue
            const fontSize = Math.max(4, Math.round(o.fontSize * s * 10) / 10)
            if (o instanceof CurvedText && o.curve) {
                const center = o.getCenterPoint()
                if (o.boxWidth) o.boxWidth = o.boxWidth * o.scaleX
                o.set({ fontSize, scaleX: 1, scaleY: 1 })
                o.initDimensions()
                o.setPositionByOrigin(center, "center", "center")
            } else {
                o.set({ fontSize, width: o.width * o.scaleX, scaleX: 1, scaleY: 1 })
                o.initDimensions()
            }
            o.setCoords()
        }
    }

    // ---- view ----
    resize(): void {
        const { clientWidth, clientHeight } = this.holder
        const c = this.canvas, v = c.viewportTransform, z = v[0]
        const middle = [(c.width / 2 - v[4]) / z, (c.height / 2 - v[5]) / z]
        c.setDimensions({ width: Math.max(50, clientWidth), height: Math.max(50, clientHeight) })
        if (!this.ownView) return this.fit()
        // Someone zoomed in: a menu or the phone's keyboard must not throw them out again.
        this.#setView(z, c.width / 2 - middle[0] * z, c.height / 2 - middle[1] * z)
    }

    #setView(zoom: number, x: number, y: number): void {
        this.canvas.setViewportTransform([zoom, 0, 0, zoom, x, y])
        this.emit("view")
        this.canvas.requestRenderAll()
    }

    fit(): void {
        this.ownView = false
        const c = this.canvas, pad = Math.min(18, c.width * .025)
        const z = Math.min((c.width - pad * 2) / this.page.width, (c.height - pad * 2) / this.page.height)
        this.#setView(z, (c.width - this.page.width * z) / 2, (c.height - this.page.height * z) / 2)
    }

    zoomTo(zoom: number, point: XY = new Point(this.canvas.width / 2, this.canvas.height / 2)): void {
        this.ownView = true
        this.canvas.zoomToPoint(new Point(point.x, point.y), clampZoom(zoom))
        this.emit("view")
        this.canvas.requestRenderAll()
    }

    // Two fingers: what was between them stays between them. `start` is the view and the middle when they came down.
    pinch(start: PinchStart, middle: XY, factor: number): void {
        const [z] = start.view, zoom = clampZoom(z * factor)
        this.ownView = true
        this.#setView(zoom, middle.x - (start.middle.x - start.view[4]) / z * zoom, middle.y - (start.middle.y - start.view[5]) / z * zoom)
    }

    // The first finger of a pinch may have moved or resized something already: put it back.
    cancelDrag(): void {
        const c = this.canvas as unknown as CanvasInternals, drag = c._currentTransform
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
        if ((this.active as IText | undefined)?.isEditing) c.textEditingManager.unregister(this.active!)
        c.requestRenderAll()
    }

    panBy(dx: number, dy: number, factor = 1): void {
        this.ownView = true
        this.canvas.relativePan(new Point(dx * factor, dy * factor))
        this.emit("view")
        this.canvas.requestRenderAll() // Fabric itself does not paint after this
    }

    // ---- objects ----
    prepare<T extends FabricObject>(object: T, props: Record<string, unknown> = {}): T {
        object.set({ uid: newId(), ...props })
        this.applyLock(object)
        return object
    }

    add<T extends FabricObject>(object: T, { select = true, commit = true } = {}): T {
        if (!object.uid) this.prepare(object)
        this.canvas.add(object)
        if (this.layerMode) { this.layerId = object.uid!; this.refreshLocks() }
        if (select && this.interactive) this.canvas.setActiveObject(object)
        this.canvas.requestRenderAll()
        if (commit) this.commit()
        return object
    }

    centre<T extends FabricObject>(object: T): T {
        object.setCoords()
        const r = object.getBoundingRect()
        object.set({
            left: object.left + this.page.width / 2 - (r.left + r.width / 2),
            top: object.top + this.page.height / 2 - (r.top + r.height / 2)
        })
        object.setCoords()
        return object
    }

    text(content: string, props: Record<string, unknown> = {}): CurvedText {
        const { width, ...rest } = props
        return new CurvedText(content, {
            fontFamily: "Inter, 'Noto Sans', Arial, sans-serif", fontSize: this.page.width * .05, fill: "#1b1830",
            width: (width as number | undefined) ?? this.page.width * .6, kind: "text", textAlign: "center", lineHeight: 1.1,
            splitByGrapheme: false, ...rest
        })
    }

    keepAsset(src: string): string {
        for (const [id, value] of this.assets) if (value === src) return id
        const id = newId()
        this.assets.set(id, src)
        return id
    }

    #canvasFor(id: string): HTMLCanvasElement | undefined {
        const el = this.canvases.get(id)
        if (!el) return undefined
        // Move to the end so eviction drops the least recently used canvases first.
        this.canvases.delete(id)
        this.canvases.set(id, el)
        return el
    }

    async image(src: string, props: Record<string, unknown> = {}): Promise<Photo> {
        const element = await loadImage(src)
        // An SVG without a size reports 0 in some browsers.
        const width = element.naturalWidth || 512, height = element.naturalHeight || 512
        if (!element.naturalWidth) { element.width = width; element.height = height }
        return new Photo(element, { width, height, assetId: this.keepAsset(src), kind: "image", ...props } as Partial<ImageProps>)
    }

    keepCanvas(el: HTMLCanvasElement): string {
        const id = newId()
        this.canvases.set(id, el)
        this.#encode(id, el)
        return id
    }

    // Puts a drawn canvas on the page immediately and encodes its PNG in the background.
    imageFromCanvas(el: HTMLCanvasElement, props: Record<string, unknown> = {}): Photo {
        const id = this.keepCanvas(el)
        return new Photo(el, { width: el.width, height: el.height, assetId: id, kind: "image", ...props } as Partial<ImageProps>)
    }

    // Replaces a photo's pixels while keeping its placement, crop, mask, frame, filters and look.
    replacePhotoCanvas(target: Photo, el: HTMLCanvasElement): void {
        const index = this.objects.indexOf(target)
        if (index < 0) return // undone while the stroke was still being made
        this.flushAdjust()
        const id = this.keepCanvas(el)
        const next = new Photo(el, {
            uid: target.uid,
            name: target.name,
            userLocked: target.userLocked,
            kind: target.kind || "image",
            assetId: id,
            maskId: target.maskId,
            areas: target.areas,
            width: target.width,
            height: target.height,
            cropX: target.cropX,
            cropY: target.cropY,
            left: target.left,
            top: target.top,
            scaleX: target.scaleX,
            scaleY: target.scaleY,
            angle: target.angle,
            flipX: target.flipX,
            flipY: target.flipY,
            skewX: target.skewX,
            skewY: target.skewY,
            originX: target.originX,
            originY: target.originY,
            opacity: target.opacity,
            globalCompositeOperation: target.globalCompositeOperation,
            shadow: target.shadow,
            stroke: target.stroke,
            strokeWidth: target.strokeWidth,
            radius: target.radius,
            frame: target.frame,
            look: target.look,
            temperature: target.temperature,
            sharpness: target.sharpness,
            tint: target.tint,
            filters: target.filters ? [...target.filters] : [],
            imageSmoothing: target.imageSmoothing,
        } as Partial<ImageProps>)
        if (target._maskEl) next.setMask(target._maskEl)
        if (target._areaMasks) {
            for (const [areaId, maskEl] of target._areaMasks) next.setAreaMask(areaId, maskEl)
        }
        if (target.areas?.length) next.applyFilters()
        if (isFrame(next.frame) || next.radius) this.applyRadius(next)
        this.canvas.remove(target)
        this.canvas.insertAt(index, next)
        this.applyLock(next)
        this.canvas.requestRenderAll()
        this.commit()
    }

    // A cut-out is a mask: nothing of the photo is lost, and the mask brush can bring parts back.
    cutBackground(target: Photo, el: HTMLCanvasElement): void {
        if (target._maskEl) {
            const g = el.getContext("2d")!
            g.globalCompositeOperation = "destination-in"
            g.drawImage(target._maskEl, 0, 0, el.width, el.height)
            g.globalCompositeOperation = "source-over"
        }
        target.maskId = this.keepCanvas(el)
        target.setMask(el)
        this.canvas.requestRenderAll()
        this.commit()
        this.emit("selection")
    }

    async cutBackgroundById(uid: string, assetId: string | undefined, el: HTMLCanvasElement, wanted = (): boolean => true): Promise<boolean> {
        const findLive = (list: FabricObject[]): { photo: Photo; groups: Group[] } | null => {
            for (const o of list) {
                if (o instanceof Photo && o.uid === uid && o.assetId === assetId) return { photo: o, groups: [] }
                if (o instanceof Group) {
                    const hit = findLive(o.getObjects())
                    if (hit) return { photo: hit.photo, groups: [o, ...hit.groups] }
                }
            }
            return null
        }
        const live = findLive(this.objects)
        if (live) {
            this.cutBackground(live.photo, el)
            live.groups.forEach(g => { g.dirty = true })
            if (live.groups.length) this.canvas.requestRenderAll()
            return true
        }
        const findData = (list: ObjectData[]): ObjectData | undefined => {
            for (const d of list) {
                if (d.uid === uid && d.type === "Image" && d.assetId === assetId) return d
                if (d.objects) {
                    const hit = findData(d.objects)
                    if (hit) return hit
                }
            }
            return undefined
        }
        const locatePage = (): { index: number; data: ObjectData } | null => {
            for (let i = 0; i < this.pages.length; i++) {
                if (i === this.pageIndex) continue
                const data = findData(this.pages[i].objects)
                if (data) return { index: i, data }
            }
            return null
        }
        let found = locatePage()
        if (!found) return false
        const prevId = found.data.maskId
        if (prevId) {
            const prevUrl = this.assets.get(prevId)
            const prevEl = this.canvases.get(prevId) ?? (prevUrl ? await loadImage(prevUrl).catch(() => undefined) : undefined)
            if (!wanted()) return false
            if (prevEl) {
                const g = el.getContext("2d")!
                g.globalCompositeOperation = "destination-in"
                g.drawImage(prevEl, 0, 0, el.width, el.height)
                g.globalCompositeOperation = "source-over"
            }
            const nowLive = findLive(this.objects)
            if (nowLive) {
                nowLive.photo.maskId = this.keepCanvas(el)
                nowLive.photo.setMask(el)
                nowLive.groups.forEach(g => { g.dirty = true })
                this.canvas.requestRenderAll()
                this.commit()
                this.emit("selection")
                return true
            }
            found = locatePage()
            if (!found) return false
        }
        const maskId = this.keepCanvas(el)
        const patch = (data: ObjectData): ObjectData => {
            if (data.uid === uid && data.type === "Image" && data.assetId === assetId) return { ...data, maskId }
            if (data.objects) {
                let changed = false
                const next = data.objects.map(child => {
                    const out = patch(child)
                    if (out !== child) changed = true
                    return out
                })
                if (changed) return { ...data, objects: next }
            }
            return data
        }
        const nextPages = this.pages.slice()
        const targetPage = nextPages[found.index]
        nextPages[found.index] = { ...targetPage, objects: targetPage.objects.map(patch) }
        this.pages = nextPages
        this.commit()
        this.emit("pages", { all: true })
        return true
    }

    removeMask(target: FabricObject | undefined = this.active): void {
        if (!(target instanceof Photo) || !target.maskId) return
        target.maskId = undefined
        target.setMask(undefined)
        this.canvas.requestRenderAll()
        this.commit()
        this.emit("selection")
    }

    // WebKit copies a big canvas for every frame, but not a loaded picture: put that in its place when it is ready.
    async #settle(id: string, el: HTMLCanvasElement, url: string): Promise<void> {
        const image = await loadImage(url).catch(() => null)
        await image?.decode().catch(() => {})
        if (!image) return
        this.canvases.delete(id)
        const visit = (o: FabricObject): void => {
            if (o instanceof Group) o.getObjects().forEach(visit)
            if (!(o instanceof Photo)) return
            if (o.maskId === id && o._maskEl === el) o.setMask(image)
            if (o.areas && o._areaMasks) {
                for (const area of o.areas) {
                    if (area.maskId === id && o._areaMasks.get(area.id) === el) o.setAreaMask(area.id, image)
                }
            }
            if (o.assetId !== id || (o._originalElement !== el && o.getElement() !== el)) return
            if (o === this.adjustTarget) this.flushAdjust()
            o.setElement(image, { width: o.width, height: o.height })
            if (o.filters?.length || o.areas?.length) o.applyFilters()
            o.dirty = true
        }
        this.objects.forEach(visit)
        this.canvas.requestRenderAll()
    }

    #encode(id: string, el: HTMLCanvasElement): Promise<string> {
        const task = encode(el, "image/png").then(dataURL)
        this.encodings.set(id, task)
        task.then(url => {
            if (this.encodings.get(id) !== task) return
            this.encodings.delete(id)
            this.assets.set(id, url)
            this.#trimCanvases()
            this.#settle(id, el, url)
        }, () => {
            if (this.encodings.get(id) === task) this.encodings.delete(id)
        })
        return task
    }

    replace(old: FabricObject, next: FabricObject, { select = true } = {}): void {
        const index = this.objects.indexOf(old)
        if (index < 0) return // undone, or on another page by now
        next.set({ uid: old.uid, name: old.name, userLocked: old.userLocked })
        this.canvas.remove(old)
        this.canvas.insertAt(index, next)
        this.applyLock(next)
        if (select && this.interactive) this.canvas.setActiveObject(next)
        this.canvas.requestRenderAll()
    }

    // ---- layer mode and locks ----
    applyLock(object: FabricObject): void {
        const chosen = !this.layerMode || object.uid === this.layerId
        const free = this.interactive && chosen && !object.userLocked && object.visible !== false
        object.set({ selectable: free, evented: free })
        object.hoverCursor = free ? "move" : "default"
    }

    refreshLocks(): void {
        this.objects.forEach(o => this.applyLock(o))
        const keep = this.selected.filter(o => o.selectable)
        if (keep.length !== this.selected.length) this.select(keep)
        this.canvas.selection = this.interactive && !this.layerMode
        this.canvas.requestRenderAll()
        this.emit("layers")
    }

    setInteractive(on: boolean): void {
        if (!on) this.canvas.discardActiveObject()
        this.interactive = on
        this.canvas.skipTargetFind = !on
        this.refreshLocks()
    }

    setLayerMode(on: boolean): void {
        this.layerMode = on
        if (on) this.layerId = (this.selected[0] ?? this.byId(this.layerId) ?? this.objects.at(-1))?.uid ?? null
        this.refreshLocks()
        if (on && this.layerId && this.interactive) this.select([this.byId(this.layerId)].filter((o): o is FabricObject => o?.selectable as boolean))
    }

    chooseLayer(uid: string): void {
        const object = this.byId(uid)
        if (!object) return
        this.layerId = uid
        if (this.layerMode) this.refreshLocks()
        if (this.interactive && object.selectable) this.select([object])
        this.emit("layers")
    }

    // Objects a pixel tool may touch: all of them, or the chosen one in layer mode.
    editable(): FabricObject[] {
        return this.objects.filter(o => o.visible !== false && !o.userLocked && (!this.layerMode || o.uid === this.layerId))
    }

    objectAt(p: XY): FabricObject | undefined {
        const v = this.canvas.viewportTransform, vx = p.x * v[0] + v[4], vy = p.y * v[3] + v[5]
        const point = new Point(p.x, p.y)
        return this.editable().reverse().find(o => (o.setCoords(), o.containsPoint(point))
            && !this.canvas.isTargetTransparent(o, vx, vy))
    }

    select(objects: FabricObject[]): void {
        this.canvas.discardActiveObject()
        if (objects.length === 1) this.canvas.setActiveObject(objects[0])
        else if (objects.length > 1) this.canvas.setActiveObject(new ActiveSelection(objects, { canvas: this.canvas }))
        this.canvas.requestRenderAll()
        this.emit("selection")
    }

    toggle(uid: string, field: string): void {
        const o = this.byId(uid)
        if (!o) return
        if (field === "visible") o.set("visible", o.visible === false)
        else o.set("userLocked", !o.userLocked)
        this.refreshLocks()
        this.commit()
    }

    // ---- changing the selection ----
    // One gradient or one plain colour for anything: letters and closed shapes inside, lines along the line, pictures on top.
    paint(o: FabricObject, paint: Blend | string): void {
        const blend = typeof paint === "string" ? null : paint
        if (o instanceof Group) o.getObjects().forEach(child => this.paint(child, paint))
        else if (o instanceof FabricImage || o instanceof BrushStroke) {
            const drawn = o.kind === "stroke" || o.kind === "fill"
            if (blend) o.tint = { ...blend, strength: o.tint?.strength ?? (drawn ? 1 : .6) }
            else o.tint = drawn ? { from: paint as string, to: paint as string, direction: "down", strength: 1 } : undefined
        } else {
            const line = () => o.set({ stroke: blend ? strokeGradient(blend, o.width, o.height, o.strokeWidth) : paint })
            const empty = !o.fill || o.fill === "transparent"
            if (!empty) o.set({ fill: blend ? shapeGradient(blend) : paint })
            // The slanted pen has a thin outline of its own colour
            if (empty || o.kind === "stroke") line()
        }
        o.dirty = true
    }

    paintOf(o: FabricObject | undefined): Blend | null {
        if (!o) return null
        if (o instanceof Group) return o.getObjects().map(child => this.paintOf(child)).find(Boolean) ?? null
        if (o instanceof FabricImage || o instanceof BrushStroke) return o.tint && (o.tint.stops || o.tint.from !== o.tint.to) ? o.tint : null
        return gradientOf(!o.fill || o.fill === "transparent" ? o.stroke : o.fill)
    }

    setTintStrength(strength: number): void {
        for (const o of this.selected) if (o.tint) { o.tint = { ...o.tint, strength }; o.dirty = true }
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    paintSelected(paint: Blend | string): void {
        const text = this.active
        // While some letters are marked, only those.
        if (text instanceof IText && text.isEditing) return this.update({ fill: typeof paint === "string" ? paint : shapeGradient(paint) })
        this.selected.forEach(o => this.paint(o, paint))
        this.canvas.requestRenderAll()
        this.emit("selection")
        this.commitSoon()
    }

    update(props: Record<string, unknown>): void {
        for (const o of this.selected) {
            const own: Record<string, unknown> = { ...props }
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

    setCurve(value: number): void {
        const o = this.active
        if (!(o instanceof CurvedText)) return
        o.setCurve(value)
        this.canvas.requestRenderAll()
        this.emit("selection")
        this.commitSoon()
    }

    toggleList(): void {
        const o = this.active
        if (!(o instanceof IText)) return
        const bullet = "• ", lines = o.text.split("\n"), nonEmpty = lines.filter(l => l.trim().length > 0)
        if (!nonEmpty.length) return
        const remove = nonEmpty.every(l => l.startsWith(bullet))
        const styles: TextStyle = {}
        const nextText = lines.map((line, i) => {
            const lineStyles = o.styles?.[i]
            // Lines that are fine already stay as they are.
            if (!line.trim().length || (!remove && line.startsWith(bullet))) {
                if (lineStyles) styles[i] = { ...lineStyles }
                return line
            }
            // Shift per-character styles along with the added or removed bullet so they stay on their letters.
            if (lineStyles) {
                const shifted: { [char: number | string]: TextStyleDeclaration } = {}
                for (const [k, v] of Object.entries(lineStyles)) {
                    const n = Number(k) + (remove ? -bullet.length : bullet.length)
                    if (Number.isInteger(n) && n >= 0) shifted[n] = v
                }
                if (Object.keys(shifted).length) styles[i] = shifted
            }
            return remove ? line.slice(bullet.length) : bullet + line
        }).join("\n")
        o.set({ text: nextText, styles })
        if (o.isEditing && o.hiddenTextarea) {
            o.hiddenTextarea.value = nextText
            const len = o.text.length
            o.selectionStart = Math.min(o.selectionStart, len)
            o.selectionEnd = Math.min(o.selectionEnd, len)
        }
        o.initDimensions()
        o.dirty = true
        o.setCoords()
        this.canvas.requestRenderAll()
        this.emit("selection")
        this.commit()
    }

    remove(): void {
        if ((this.active as IText | undefined)?.isEditing) return
        const gone = this.selected
        if (!gone.length) return
        this.canvas.discardActiveObject()
        this.canvas.remove(...gone)
        this.#keepLayer()
        this.canvas.requestRenderAll()
        this.commit()
    }

    // In layer mode one existing layer is always the chosen one.
    #keepLayer(): void {
        if (this.byId(this.layerId)) return
        this.layerId = this.objects.at(-1)?.uid ?? null
        this.refreshLocks()
    }

    // Objects in a multi-selection have positions relative to it: leave it first.
    #loose<T>(action: (picked: FabricObject[]) => T): [FabricObject[], T] {
        const picked = this.selected
        this.canvas.discardActiveObject()
        const result = action(picked)
        picked.forEach(o => o.setCoords())
        return [picked, result]
    }

    async copy(): Promise<void> {
        if (!this.selected.length) return
        const [picked] = this.#loose(() => {})
        this.clipboard = this.objects.filter(o => picked.includes(o)).map(o => this.pack(o))
        this.pasteOffset = 0
        this.select(picked)
    }

    async paste(): Promise<void> {
        if (!this.clipboard?.length) return
        this.pasteOffset += Math.round(this.page.width * .02)
        const fresh = await this.unpack(this.clipboard)
        const reid = (o: FabricObject): void => {
            o.uid = newId()
            if (o instanceof Group) o.getObjects().forEach(reid)
        }
        for (const o of fresh) {
            reid(o)
            o.set({ left: o.left + this.pasteOffset, top: o.top + this.pasteOffset, userLocked: false })
            if (this.layerMode) this.layerId = o.uid!
            this.canvas.add(o)
        }
        this.refreshLocks()
        this.select(fresh.filter(o => o.selectable))
        this.commit()
    }

    async duplicate(): Promise<void> {
        const saved = this.clipboard
        await this.copy()
        await this.paste()
        this.clipboard = saved
    }

    // "front", "back", "up", "down", or a place counted from the back, starting with 1
    order(where: string | number): void {
        let moved = false
        const [picked] = this.#loose(list => {
            const all = [...this.objects], chosen = new Set(list), sorted = all.filter(o => chosen.has(o)), rest = all.filter(o => !chosen.has(o))
            if (!sorted.length) return
            let at: number // how many of the others end up below
            if (typeof where === "number") at = Math.min(rest.length, Math.max(0, Math.round(where) - 1))
            else if (where === "front") at = rest.length
            else if (where === "back") at = 0
            else {
                // One step that can be seen: past the next item that touches this one. Without one, a plain step.
                const rects = sorted.map(o => (o.setCoords(), this.#rect(o)))
                const touches = (o: FabricObject): boolean => {
                    if (o.visible === false) return false
                    o.setCoords()
                    const b = this.#rect(o)
                    return rects.some(a => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height)
                }
                const up = where === "up", edge = all.indexOf(up ? sorted.at(-1)! : sorted[0])
                const beyond = up ? all.slice(edge + 1) : all.slice(0, edge).reverse()
                const past = beyond.find(touches) ?? beyond[0]
                at = past ? rest.indexOf(past) + (up ? 1 : 0) : up ? rest.length : 0
            }
            const next = [...rest.slice(0, at), ...sorted, ...rest.slice(at)]
            next.forEach((o, i) => { if (this.canvas.item(i) !== o) { this.canvas.moveObjectTo(o, i); moved = true } })
        })
        this.select(picked)
        if (moved) this.commit()
    }

    // The next item under this point, below the chosen one; from the lowest it goes back to the top.
    selectBelow(p: XY, chosen: FabricObject | undefined): void {
        const point = new Point(p.x, p.y), v = this.canvas.viewportTransform
        const here = this.objects.filter(o => o.selectable && o.visible !== false && (o.setCoords(), o.containsPoint(point))
            && (o instanceof IText || !this.canvas.isTargetTransparent(o, p.x * v[0] + v[4], p.y * v[3] + v[5]))).reverse()
        if (!here.length) return
        // Nothing chosen here yet: the first click takes the second one, because a plain click already takes the top one.
        const at = here.indexOf(chosen!)
        this.select([here[((at < 0 ? 0 : at) + 1) % here.length]])
    }

    moveTo(uid: string, index: number): void {
        const o = this.byId(uid)
        if (!o) return
        this.canvas.moveObjectTo(o, index)
        this.canvas.requestRenderAll()
        this.commit()
    }

    #rect(o: FabricObject): Rect {
        const { left, top, width, height } = o.getBoundingRect()
        return { left, top, width, height }
    }

    #place(change: (rects: Rect[]) => { left: number; top: number }[]): void {
        const [picked] = this.#loose(list => {
            const rects = list.map(o => (o.setCoords(), this.#rect(o)))
            change(rects).forEach((p, i) => list[i].set({
                left: list[i].left + p.left - rects[i].left, top: list[i].top + p.top - rects[i].top
            }))
        })
        this.select(picked)
        this.commit()
    }

    align(mode: string): void { this.#place(r => alignRects(r, mode, r.length === 1 ? this.page : undefined)) }
    distribute(axis: string): void { this.#place(r => distributeRects(r, axis)) }

    nudge(dx: number, dy: number): void {
        const o = this.active
        if (!o || (o as IText).isEditing) return
        o.set({ left: o.left + dx, top: o.top + dy })
        o.setCoords()
        this.canvas.requestRenderAll()
        this.emit("transform", { target: o })
        this.commitSoon()
    }

    readBox(o: FabricObject): { x: number; y: number; w: number; h: number; angle: number } {
        o.setCoords()
        const r = o.getBoundingRect()
        const angle = ((o.angle % 360) + 360) % 360
        return { x: r.left, y: r.top, w: r.width, h: r.height, angle }
    }

    setBox(o: FabricObject, prop: "x" | "y" | "w" | "h" | "angle", value: number, commit = false): boolean {
        if (!Number.isFinite(value) || o.userLocked || (o.lockMovementX && o.lockMovementY)) return false
        if (o instanceof IText && o.isEditing) o.exitEditing()
        o.setCoords()
        const r = o.getBoundingRect()
        if (prop === "x") {
            if (Math.abs(value) > 50000) return false
            o.set({ left: o.left + (value - r.left) })
        } else if (prop === "y") {
            if (Math.abs(value) > 50000) return false
            o.set({ top: o.top + (value - r.top) })
        } else if (prop === "angle") {
            o.rotate(((value % 360) + 360) % 360)
        } else {
            if (value < 1 || value > 50000) return false
            const cur = prop === "w" ? r.width : r.height
            if (!(cur > 0)) return false
            const proportional = o instanceof FabricImage || o instanceof IText || o instanceof Group
            const rad = (o.angle * Math.PI) / 180
            const sin = Math.abs(Math.sin(rad)), cos = Math.abs(Math.cos(rad))
            if (proportional || (sin >= 0.001 && cos >= 0.001)) {
                const k = value / cur
                o.set({ scaleX: o.scaleX * k, scaleY: o.scaleY * k })
                if (o instanceof IText) this.#normalise(o)
            } else {
                const useX = (prop === "w") === (cos >= 0.001)
                const base = useX ? o.width : o.height
                const curScale = useX ? o.scaleX : o.scaleY
                if (!(base > 0)) return false
                const pad = Math.max(0, cur - base * Math.abs(curScale))
                const nextScale = Math.max(1, value - pad) / base
                o.set(useX ? { scaleX: nextScale } : { scaleY: nextScale })
            }
            o.setCoords()
            const after = o.getBoundingRect()
            o.set({ left: o.left + (r.left - after.left), top: o.top + (r.top - after.top) })
        }
        o.dirty = true
        o.setCoords()
        this.canvas.requestRenderAll()
        this.emit("transform", { target: o, fromInput: true })
        if (commit) this.commit()
        else this.commitSoon()
        return true
    }

    flip(axis: string): void {
        const o = this.active
        if (!o) return
        o.set(axis === "x" ? { flipX: !o.flipX } : { flipY: !o.flipY })
        this.canvas.requestRenderAll()
        this.commit()
    }

    rotateBy(degrees: number): void {
        const o = this.active
        if (!o) return
        o.rotate((o.angle + degrees + 360) % 360)
        o.setCoords()
        this.canvas.requestRenderAll()
        this.commit()
    }

    group(): void {
        if (this.selected.length < 2) return
        const [, group] = this.#loose(list => {
            const sorted = this.objects.filter(o => list.includes(o))
            const index = this.objects.indexOf(sorted.at(-1)!) - sorted.length + 1
            this.canvas.remove(...sorted)
            const g = this.prepare(new Group(sorted, { kind: "group" } as object))
            this.canvas.insertAt(index, g)
            return g
        })
        this.select([group])
        this.commit()
    }

    ungroup(): void {
        const group = this.active
        if (!(group instanceof Group) || group instanceof ActiveSelection) return
        const index = this.objects.indexOf(group)
        this.canvas.discardActiveObject()
        const items = group.removeAll()
        this.canvas.remove(group)
        const used = new Set<string>()
        const collect = (o: FabricObject): void => {
            if (o.uid) used.add(o.uid)
            if (o instanceof Group) o.getObjects().forEach(collect)
        }
        this.objects.forEach(collect)
        const ensureUnique = (o: FabricObject): void => {
            if (!o.uid || used.has(o.uid)) o.uid = newId()
            used.add(o.uid)
            if (o instanceof Group) o.getObjects().forEach(ensureUnique)
        }
        items.forEach((o, i) => { ensureUnique(o); this.canvas.insertAt(index + i, o); this.applyLock(o) })
        this.select(items.filter(o => o.selectable))
        this.commit()
    }

    // ---- photo ----
    adjust(values: Partial<Adjustments>): void {
        const o = this.active
        if (!(o instanceof FabricImage)) return
        if (this.adjustTarget && this.adjustTarget !== o) this.flushAdjust()
        const now = { ...this.adjustments(o), ...values }
        const look = isLook(now.look) ? now.look : "none"
        const temperature = safeNum(now.temperature, -1, 1, 0)
        const sharpness = safeNum(now.sharpness, 0, 1, 0)
        o.look = look === "none" ? undefined : look
        o.temperature = temperature || undefined
        o.sharpness = sharpness || undefined
        o.filters = photoFilters(now)



        if (o instanceof Photo && o.previewFilters()) {
            this.adjustTarget = o
            clearTimeout(this.adjustTimer!)
            this.adjustTimer = setTimeout(() => this.flushAdjust(), slowFilters() ? 600 : 250)
        } else {
            clearTimeout(this.adjustTimer!)
            this.adjustTimer = null
            this.adjustTarget = null
            o.applyFilters()
        }
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    flushAdjust(): void {
        if (this.adjustTimer) {
            clearTimeout(this.adjustTimer)
            this.adjustTimer = null
        }
        const target = this.adjustTarget
        this.adjustTarget = null
        if (!target) return
        target.finishPreview()
        this.canvas.requestRenderAll()
    }

    areaValues(o: Photo, id: string): Adjustments {
        const area = o.areas?.find(a => a.id === id)
        return area ? areaAdjustments(area.values) : neutral()
    }

    isAreaNeutral(o: Photo, id: string): boolean {
        return !photoFilters(this.areaValues(o, id)).length
    }

    addArea(o: Photo): string {
        const orig = o._originalElement
        const origW = orig ? (("naturalWidth" in orig && orig.naturalWidth) || orig.width) : o.width
        const origH = orig ? (("naturalHeight" in orig && orig.naturalHeight) || orig.height) : o.height
        const w = Math.max(1, origW || 1), h = Math.max(1, origH || 1)
        const ratio = Math.min(1, AREA_MAX / Math.max(w, h))
        const el = document.createElement("canvas")
        el.width = Math.max(1, Math.round(w * ratio))
        el.height = Math.max(1, Math.round(h * ratio))
        const maskId = this.keepCanvas(el)
        const id = newId()
        o.areas = [...(o.areas ?? []), { id, maskId, values: {} }]
        o.setAreaMask(id, el)
        return id
    }

    removeArea(o: Photo, id: string): void {
        if (!o.areas?.some(a => a.id === id)) return
        if (this.adjustTarget === o) this.flushAdjust()
        const next = o.areas.filter(a => a.id !== id)
        o.areas = next.length ? next : undefined
        o.setAreaMask(id, undefined)
        o.applyFilters()
        this.canvas.requestRenderAll()
        this.commit()
        this.emit("selection")
    }

    adjustArea(o: Photo, id: string, values: Partial<Adjustments>): void {
        if (!o.areas?.length) return
        const index = o.areas.findIndex(a => a.id === id)
        if (index < 0) return
        if (this.adjustTarget && this.adjustTarget !== o) this.flushAdjust()
        const next = { ...this.areaValues(o, id), ...values }
        const areas = o.areas.slice()
        areas[index] = { ...o.areas[index], values: { ...next, curve: safeCurve(next.curve) } }
        o.areas = areas
        if (o.previewFilters()) {
            this.adjustTarget = o
            clearTimeout(this.adjustTimer!)
            this.adjustTimer = setTimeout(() => this.flushAdjust(), slowFilters() ? 600 : 250)
        } else {
            clearTimeout(this.adjustTimer!)
            this.adjustTimer = null
            this.adjustTarget = null
            o.applyFilters()
        }
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    adjustments(o: FabricImage): Adjustments {
        const out: Adjustments = {
            brightness: 0, contrast: 0, saturation: 0, blur: 0, grayscale: false,
            look: isLook(o.look) ? o.look : "none",
            temperature: safeNum(o.temperature, -1, 1, 0),
            hue: 0, shadows: 0, highlights: 0, blacks: 0, whites: 0, midtones: 0,
            sharpness: safeNum(o.sharpness, 0, 1, 0),
            curve: [...DEFAULT_CURVE],
        }
        for (const f of o.filters ?? []) {
            const key = f.type.toLowerCase()
            if (key === "brightness" || key === "contrast" || key === "saturation" || key === "blur") {
                out[key] = (f as unknown as Record<string, number>)[key]
            } else if (key === "grayscale") {
                out.grayscale = true
            } else if (key === "huerotation") {
                out.hue = safeNum((f as unknown as Record<string, unknown>).rotation, -1, 1, 0)
            } else if (key === "tone") {
                const tf = f as Tone
                out.blacks = safeNum(tf.blacks, -1, 1, 0)
                out.whites = safeNum(tf.whites, -1, 1, 0)
                out.midtones = safeNum(tf.midtones, -1, 1, 0)
                out.shadows = safeNum(tf.shadows, -1, 1, 0)
                out.highlights = safeNum(tf.highlights, -1, 1, 0)
                out.curve = safeCurve(tf.curve)
            }
        }
        return out
    }

    // Rounded corners as a fraction (0 to 0.5) of the short side.
    round(value: number): void {
        for (const o of this.selected) {
            if (!(o instanceof FabricImage)) continue
            o.radius = value
            this.applyRadius(o)
        }
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    setFrame(id: string | null): void {
        const o = this.active
        if (!(o instanceof FabricImage) || (id && !isFrame(id))) return
        this.flushAdjust()
        if (id && id !== "rect" && id !== "roundrect") {
            // Crop the visible part to a centred square so shapes keep balanced proportions.
            const vw = o.width * o.scaleX, vh = o.height * o.scaleY
            if (Math.abs(vw - vh) > 0.5) {
                const centre = o.getCenterPoint(), side = Math.min(vw, vh)
                const nw = side / o.scaleX, nh = side / o.scaleY
                o.set({ cropX: o.cropX + (o.width - nw) / 2, cropY: o.cropY + (o.height - nh) / 2, width: nw, height: nh })
                o.setPositionByOrigin(centre, "center", "center")
            }
        }
        o.frame = id || undefined
        this.applyRadius(o)
        o.setCoords()
        this.canvas.requestRenderAll()
        this.commit()
    }

    async photoInShape(shape: FabricObject, src: string, name?: string): Promise<Photo> {
        const frame = shape.shapeId
        if (!isFrame(frame)) throw new Error("frame")
        const element = await loadImage(src)
        if (!this.objects.includes(shape)) throw new Error("gone") // another page was opened meanwhile
        const natW = element.naturalWidth || 512, natH = element.naturalHeight || 512
        if (!element.naturalWidth) { element.width = natW; element.height = natH }
        const sw = shape.width * shape.scaleX, sh = shape.height * shape.scaleY
        const scale = Math.max(sw / natW, sh / natH)
        const cropW = sw / scale, cropH = sh / scale
        const centre = shape.getCenterPoint()
        const photo = new Photo(element, {
            assetId: this.keepAsset(src), kind: "image",
            width: cropW, height: cropH, cropX: (natW - cropW) / 2, cropY: (natH - cropH) / 2,
            scaleX: scale, scaleY: scale, angle: shape.angle, flipX: shape.flipX, flipY: shape.flipY,
            opacity: shape.opacity, globalCompositeOperation: shape.globalCompositeOperation, shadow: shape.shadow,
            frame, strokeWidth: 0
        } as Partial<ImageProps>)
        photo.setPositionByOrigin(centre, "center", "center")
        this.applyRadius(photo)
        const oldName = shape.name
        this.replace(shape, photo)
        if (name && (!oldName || oldName === frame)) photo.name = name
        photo.setCoords()
        this.canvas.requestRenderAll()
        this.commit()
        return photo
    }

    applyRadius(o: FabricImage): void {
        const w = o.width, h = o.height
        if (isFrame(o.frame)) {
            o.clipPath = new Path(shapePath(o.frame, w, h), { originX: "center", originY: "center", left: 0, top: 0, strokeWidth: 0 })
        } else {
            const r = Math.min(w, h) * (o.radius || 0)
            o.clipPath = r ? new Path(`M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`,
                { originX: "center", originY: "center", left: 0, top: 0, strokeWidth: 0 }) : undefined
        }
        o.dirty = true
    }

    // ---- snapping ----
    #snapMove({ target, e }: { target: FabricObject; e: MouseEvent | PointerEvent | TouchEvent }): void {
        this.guides = []
        if (this.snapping && !e.altKey) {
            target.setCoords()
            const inside = new Set(target instanceof ActiveSelection ? target.getObjects() : [target])
            const others = this.objects.filter(o => !inside.has(o) && o.visible !== false).map(o => this.#rect(o))
            const s = snapRect(this.#rect(target), others, this.page, 6 / this.zoom, this.page.guides)
            target.set({ left: target.left + s.dx, top: target.top + s.dy })
            this.guides = s.guides
        }
        this.emit("transform", { target })
    }

    #drawGuides(ctx: CanvasRenderingContext2D): void {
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
    pack(object: FabricObject): ObjectData {
        const strip = (data: ObjectData): ObjectData => {
            if (data.assetId) data.src = ""
            if (data.curve) delete data.path
            data.objects?.forEach(strip)
            return data
        }
        return strip(object.toObject())
    }

    async unpack(list: ObjectData[]): Promise<FabricObject[]> {
        const fill = (data: ObjectData): ObjectData => {
            const copy = { ...data }
            // Skip passing large data URLs when a live canvas is ready; Photo.fromObject falls back to assets if evicted.
            if (copy.assetId) copy.src = this.canvases.has(copy.assetId) ? "" : this.assets.get(copy.assetId) ?? ""
            if (copy.objects) copy.objects = copy.objects.map(fill)
            return copy
        }
        const objects = await util.enlivenObjects<FabricObject>(list.map(fill))
        const frames = (o: FabricObject): void => {
            // The outline in a file could be anything: make it again from the name of the shape.
            if (o instanceof Group) o.getObjects().forEach(frames)
            else if (o instanceof FabricImage && isFrame(o.frame)) this.applyRadius(o)
        }
        objects.forEach(o => { this.applyLock(o); frames(o) })
        return objects
    }

    snapshot(): State {
        this.flushAdjust()
        return { page: copyPage(this.page), objects: this.objects.map(o => this.#packInPlace(o)) }
    }

    // The place of an item in a multi-selection is relative to that selection. Give it its place on the page only while it is packed.
    // The selection itself must stay: letting go of it at the end of a drag makes Fabric report the drag again, which commits again, without end.
    #packInPlace(o: FabricObject): ReturnType<Editor["pack"]> {
        // A photo that is being cropped lies there upright and whole. What gets saved is the photo as it was.
        if (this.cropping?.target === o) {
            const { before } = this.cropping, shown = Object.fromEntries(Object.keys(before).map(key => [key, o.get(key)]))
            o.set(before)
            try { return this.pack(o) }
            finally { o.set(shown) }
        }
        const selection = o.group
        if (!(selection instanceof ActiveSelection)) return this.pack(o)
        const { left, top, scaleX, scaleY, skewX, skewY, angle, flipX, flipY } = o
        util.addTransformToObject(o, selection.calcOwnMatrix())
        try { return this.pack(o) }
        finally { o.set({ left, top, scaleX, scaleY, skewX, skewY, angle, flipX, flipY }) }
    }

    commit(): void {
        this.flushAdjust()
        clearTimeout(this.timer!)
        this.timer = null
        if (this.restoring) return
        const live = this.snapshot()
        this.pages = this.pages.slice()
        this.pages[this.pageIndex] = live
        this.history.length = this.cursor + 1
        this.history.push({ pages: this.pages.slice(), index: this.pageIndex })
        if (this.history.length > MAX_HISTORY) this.history.shift()
        this.cursor = this.history.length - 1
        this.#dropUnusedAssets()
        this.emit("layers")
        this.emit("change")
    }

    // Release off-page live canvases that already have a PNG, keeping the newest up to 40 MP total.
    #trimCanvases(): void {
        const onPage = new Set<string>()
        const visitObject = (o: FabricObject): void => {
            if (o.assetId) onPage.add(o.assetId)
            if (o.maskId) onPage.add(o.maskId)
            o.areas?.forEach(a => onPage.add(a.maskId))
            if (o instanceof Group) o.getObjects().forEach(visitObject)
        }
        const visitData = (data: ObjectData): void => {
            if (data.assetId) onPage.add(data.assetId)
            if (data.maskId) onPage.add(data.maskId)
            data.areas?.forEach(a => onPage.add(a.maskId))
            data.objects?.forEach(visitData)
        }
        this.objects.forEach(visitObject)
        // Other current pages stay pinned too, while history-only canvases can be evicted when over budget.
        this.pages.forEach((state, i) => { if (i !== this.pageIndex) state.objects.forEach(visitData) })
        let pixels = 0
        const evictable: [string, HTMLCanvasElement][] = []
        for (const entry of [...this.canvases.entries()].reverse()) {
            const [id, el] = entry
            if (onPage.has(id) || !this.assets.has(id)) pixels += el.width * el.height
            else evictable.push(entry)
        }
        for (const [id, el] of evictable) {
            const px = el.width * el.height
            if (pixels + px <= MAX_CANVAS_PIXELS) pixels += px
            else this.canvases.delete(id)
        }
    }

    // Forget photos that no undo step and no copy needs any more.
    #dropUnusedAssets(): void {
        const used = new Set<string>()
        const visit = (data: ObjectData): void => {
            if (data.assetId) used.add(data.assetId)
            if (data.maskId) used.add(data.maskId)
            data.areas?.forEach(a => used.add(a.maskId))
            data.objects?.forEach(visit)
        }
        this.history.forEach(step => step.pages.forEach(state => state.objects.forEach(visit)))
        this.pages.forEach(state => state.objects.forEach(visit))
        this.clipboard?.forEach(visit)
        const now = Date.now()
        // A photo that is still being placed is not in any step yet.
        const stale = (id: string): boolean => !used.has(id) && now - parseInt(id.slice(0, 8), 36) > 60000
        for (const id of [...this.assets.keys()]) if (stale(id)) this.assets.delete(id)
        for (const id of [...this.canvases.keys()]) if (stale(id)) this.canvases.delete(id)
        for (const id of [...this.encodings.keys()]) if (stale(id)) this.encodings.delete(id)
        this.#trimCanvases()
    }

    commitSoon(): void {
        clearTimeout(this.timer!)
        this.timer = setTimeout(() => this.commit(), 350)
    }

    // The steps before this one belong to another design.
    forgetBefore(step: Step): void {
        const i = this.history.indexOf(step)
        if (i < 1 || this.cursor < i) return
        this.history.splice(0, i)
        this.cursor -= i
        this.#dropUnusedAssets()
    }

    get canUndo(): boolean { return this.cursor > 0 || Boolean(this.timer) }
    get canRedo(): boolean { return this.cursor < this.history.length - 1 }

    #preparePageSwitch(): void {
        this.emit("leaving")
        this.flushAdjust()
        if ((this.active as IText | undefined)?.isEditing) (this.active as IText).exitEditing()
        if (this.timer) this.commit()
    }

    // `place` sets the page list at the same moment as the objects change. Doing it earlier would let an autosave
    // in between store the old objects under the new page.
    async #applyLive(state: State, place: () => void, wanted = (): boolean => true): Promise<boolean> {
        this.restoring = true
        clearTimeout(this.adjustTimer!)
        this.adjustTimer = null
        this.adjustTarget = null
        try {
            const resized = state.page.width !== this.page.width || state.page.height !== this.page.height
            const objects = await this.unpack(state.objects)
            if (!wanted()) return false
            this.canvas.discardActiveObject()
            place()
            this.canvas.remove(...this.objects)
            const nextPage = copyPage(state.page)
            if (!nextPage.guides) delete this.page.guides
            Object.assign(this.page, nextPage)
            this.canvas.add(...objects)
            if (this.layerMode) this.layerId = this.byId(this.layerId)?.uid ?? this.objects.at(-1)?.uid ?? null
            else if (!this.byId(this.layerId)) this.layerId = null
            this.refreshLocks()
            if (resized) this.fit()
            this.canvas.requestRenderAll()
        } finally {
            this.restoring = false
        }
        this.emit("selection")
        this.emit("layers")
        return true
    }

    step(by: number): Promise<void> {
        this.#preparePageSwitch()
        // In turn: a page that is still being added or copied must be in the history first.
        this.busy = this.busy.catch(() => {}).then(async () => {
            this.#preparePageSwitch()
            const next = this.cursor + by
            if (next < 0 || next >= this.history.length) return
            const from = this.history[this.cursor].pages, to = this.history[next]
            this.cursor = next
            // Show the page where something changes, not the one where the older step happened to be made.
            const changed = to.pages.flatMap((page, i) => page === from[i] ? [] : [i])
            const here = to.pages.length > from.length || (to.pages.length === from.length && changed.length === 1)
            await this.#show(here ? { pages: to.pages, index: changed[0] } : to)
        })
        return this.busy
    }

    // `wanted` is asked again after the pictures are read: by then another design may have been chosen.
    restore(step: Step, wanted?: () => boolean): Promise<void> {
        this.busy = this.busy.catch(() => {}).then(() => this.#show(step, wanted))
        return this.busy
    }

    async #show(step: Step, wanted?: () => boolean): Promise<void> {
        const pages = step.pages.slice()
        const index = Math.max(0, Math.min(pages.length - 1, step.index))
        if (!await this.#applyLive(pages[index], () => { this.pages = pages; this.pageIndex = index }, wanted)) return
        this.emit("pages", { all: true })
        this.emit("change", { restored: true })
    }

    // The open page as it is now. Unchanged it stays the same object: undo compares pages, and its small picture is kept.
    #liveState(): State {
        const live = this.snapshot(), old = this.pages[this.pageIndex]
        return old && JSON.stringify(live) === JSON.stringify(old) ? old : live
    }

    // ---- pages ----
    addPage(): Promise<void> {
        this.#preparePageSwitch()
        this.busy = this.busy.catch(() => {}).then(async () => {
            if (this.pages.length >= MAX_PAGES) return
            this.#preparePageSwitch()
            const fresh: State = { page: copyPage(this.page), objects: [] }
            const nextPages = this.pages.slice(), nextIndex = this.pageIndex + 1
            nextPages[this.pageIndex] = this.#liveState()
            nextPages.splice(nextIndex, 0, fresh)
            await this.#applyLive(fresh, () => { this.pages = nextPages; this.pageIndex = nextIndex })
            this.commit()
            this.emit("pages", { all: true })
        })
        return this.busy
    }

    copyPage(): Promise<void> {
        if (this.pages.length >= MAX_PAGES) return this.busy
        this.#preparePageSwitch()
        this.busy = this.busy.catch(() => {}).then(async () => {
            if (this.pages.length >= MAX_PAGES) return
            this.#preparePageSwitch()
            const snap = this.#liveState()
            const cloneData = (data: ObjectData): ObjectData => ({
                ...data,
                uid: newId(),
                ...(data.objects ? { objects: data.objects.map(cloneData) } : {})
            })
            const copy: State = { page: copyPage(snap.page), objects: snap.objects.map(cloneData) }
            const nextPages = this.pages.slice()
            nextPages[this.pageIndex] = snap
            const nextIndex = this.pageIndex + 1
            nextPages.splice(nextIndex, 0, copy)
            await this.#applyLive(copy, () => { this.pages = nextPages; this.pageIndex = nextIndex })
            this.commit()
            this.emit("pages", { all: true })
        })
        return this.busy
    }

    removePage(): Promise<void> {
        if (this.pages.length <= 1) return this.busy
        this.#preparePageSwitch()
        this.busy = this.busy.catch(() => {}).then(async () => {
            if (this.pages.length <= 1) return
            this.#preparePageSwitch()
            const nextPages = this.pages.slice()
            nextPages.splice(this.pageIndex, 1)
            const nextIndex = Math.min(this.pageIndex, nextPages.length - 1)
            await this.#applyLive(nextPages[nextIndex], () => { this.pages = nextPages; this.pageIndex = nextIndex })
            this.commit()
            this.emit("pages", { all: true })
        })
        return this.busy
    }

    movePage(by: number): Promise<void> {
        this.#preparePageSwitch()
        this.busy = this.busy.catch(() => {}).then(() => {
            const to = this.pageIndex + by
            if (to < 0 || to >= this.pages.length || !by) return
            this.#preparePageSwitch()
            const nextPages = this.pages.slice()
            const [moved] = nextPages.splice(this.pageIndex, 1)
            nextPages.splice(to, 0, moved)
            this.pages = nextPages
            this.pageIndex = to
            this.commit()
            this.emit("pages", { all: true })
        })
        return this.busy
    }

    goTo(index: number): Promise<void> {
        if (!Number.isInteger(index) || index < 0 || index >= this.pages.length || index === this.pageIndex) return this.busy
        this.#preparePageSwitch()
        this.busy = this.busy.catch(() => {}).then(async () => {
            if (index < 0 || index >= this.pages.length || index === this.pageIndex) return
            this.#preparePageSwitch()
            const pages = this.pages.slice()
            pages[this.pageIndex] = this.#liveState()
            await this.#applyLive(pages[index], () => { this.pages = pages; this.pageIndex = index })
            this.emit("pages", { index })
        })
        return this.busy
    }

    async project({ includeFonts = true } = {}): Promise<Project> {
        // Read all pages and running encodings synchronously before the first await.
        const live = this.snapshot()
        const pages = this.pages.length ? this.pages.map((p, i) => i === this.pageIndex ? live : p) : [live]
        const title = this.title ?? "", used = new Set<string>()
        const visit = (data: ObjectData): void => {
            if (data.assetId) used.add(data.assetId)
            if (data.maskId) used.add(data.maskId)
            data.areas?.forEach(a => used.add(a.maskId))
            data.objects?.forEach(visit)
        }
        pages.forEach(p => p.objects.forEach(visit))
        const fonts = includeFonts ? exportOwnFonts(collectFontFamilies(pages)) : {}
        const ready: Record<string, string> = {}
        const pending: [string, Promise<string>][] = []
        for (const id of used) {
            const src = this.assets.get(id)
            if (src !== undefined) ready[id] = src
            else {
                // Not running any more means it failed: try once more rather than lose the picture.
                const el = this.canvases.get(id), task = this.encodings.get(id) ?? (el && this.#encode(id, el))
                if (task) pending.push([id, task])
            }
        }
        const finished = await Promise.all(pending.map(([id, task]) => task.then(url => [id, url] as const)))
        for (const [id, url] of finished) ready[id] = url
        const extra = Object.keys(fonts).length ? { fonts } : {}
        if (pages.length === 1) return { app: "tasarim-atolyesi", format: 1, title, ...pages[0], assets: ready, ...extra }
        return { app: "tasarim-atolyesi", format: 2, title, ...pages[0], more: pages.slice(1), assets: ready, ...extra }
    }

    // False when it was not wanted any more before it was ready.
    async open(project: Project, wanted = (): boolean => true): Promise<boolean> {
        if (project?.app !== "tasarim-atolyesi" || (project.format !== 1 && project.format !== 2)) throw new Error("format")
        const rawPages: State[] = [{ page: project.page, objects: project.objects }]
        if (project.format === 2) {
            if (!Array.isArray(project.more)) throw new Error("format")
            rawPages.push(...project.more)
        }
        if (rawPages.length > MAX_PAGES || !rawPages.every(validPage)) throw new Error("format")
        const incoming = new Map<string, string>()
        for (const [id, src] of Object.entries(project.assets ?? {})) {
            // Only pictures stored in the file itself: opening a file never loads anything from the internet.
            if (typeof src === "string" && src.startsWith("data:image/")) incoming.set(id, src)
        }
        for (const [id, src] of incoming) this.assets.set(id, src)
        const safe = (data: ObjectData): ObjectData | null => {
            if (!data || typeof data !== "object" || !known(data)) return null
            // One unknown part would keep the whole page from opening.
            for (const key of ["fill", "stroke", "clipPath", "shadow", "path"] as const) {
                const part = (data as unknown as Record<string, unknown>)[key]
                if (part && typeof part === "object" && !Array.isArray(part) && "type" in part && !known(part)) return null
            }
            if (data.type === "Image" && !this.assets.has(data.assetId!)) return null
            const { src, ...rest } = data
            if (rest.globalCompositeOperation !== undefined) rest.globalCompositeOperation = safeBlend(rest.globalCompositeOperation)
            const cuts = safeCuts(rest.cuts)
            if (cuts) rest.cuts = cuts; else delete rest.cuts
            if (rest.type !== "Image") delete rest.areas
            if (rest.type === "BrushStroke") {
                const spec = safeStroke(rest.spec), tint = safeTint(rest.tint)
                if (!spec) return null
                rest.spec = spec
                if (tint) rest.tint = tint; else delete rest.tint
            }
            if (rest.type === "Image") {
                if (rest.maskId !== undefined && (typeof rest.maskId !== "string" || !incoming.has(rest.maskId))) delete rest.maskId
                if (Array.isArray(rest.areas)) {
                    const nextAreas: Area[] = []
                    for (const raw of rest.areas) {
                        if (nextAreas.length >= AREA_LIMIT) break
                        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue
                        const item = raw as unknown as Record<string, unknown>
                        if (typeof item.id !== "string" || !item.id || item.id.length > 40) continue
                        if (typeof item.maskId !== "string" || !incoming.has(item.maskId)) continue
                        const values: Record<string, unknown> = {}
                        if (item.values && typeof item.values === "object" && !Array.isArray(item.values)) {
                            const rv = item.values as Record<string, unknown>
                            for (const key of AREA_NUM_KEYS) {
                                const v = rv[key]
                                if (typeof v === "number" && Number.isFinite(v)) values[key] = v
                            }
                            if (typeof rv.grayscale === "boolean") values.grayscale = rv.grayscale
                            if (typeof rv.look === "string") values.look = rv.look
                            if (Array.isArray(rv.curve)) values.curve = safeCurve(rv.curve)
                        }
                        nextAreas.push({ id: item.id, maskId: item.maskId, values })
                    }
                    if (nextAreas.length) rest.areas = nextAreas
                    else delete rest.areas
                } else delete rest.areas
                if (rest.frame !== undefined && !isFrame(rest.frame)) { delete rest.frame; delete rest.clipPath }
                const validLook = isLook(rest.look) ? rest.look : "none"
                if (validLook === "none") delete rest.look
                const tint = safeTint(rest.tint)
                if (tint) rest.tint = tint; else delete rest.tint
                const validTemp = safeNum(rest.temperature, -1, 1, 0)
                if (validTemp) rest.temperature = validTemp; else delete rest.temperature
                const validSharp = safeNum(rest.sharpness, 0, 1, 0)
                if (validSharp) rest.sharpness = validSharp; else delete rest.sharpness
                const nextFilters: Record<string, unknown>[] = []
                if (Array.isArray(rest.filters)) {
                    for (const raw of rest.filters) {
                        if (!raw || typeof raw !== "object") continue
                        const f = raw as Record<string, unknown>
                        if (f.type === "Brightness" || f.type === "Contrast" || f.type === "Saturation") {
                            const key = f.type.toLowerCase()
                            const v = safeNum(f[key], -1, 1, 0)
                            if (v) nextFilters.push({ type: f.type, [key]: v })
                        } else if (f.type === "Blur") {
                            const v = safeNum(f.blur, 0, 1, 0)
                            if (v) nextFilters.push({ type: "Blur", blur: v })
                        } else if (f.type === "Grayscale") {
                            nextFilters.push({ type: "Grayscale" })
                        } else if (f.type === "HueRotation") {
                            const r = safeNum(f.rotation, -1, 1, 0)
                            if (r) nextFilters.push({ type: "HueRotation", rotation: r })
                        } else if (f.type === "Tone") {
                            const blacks = safeNum(f.blacks, -1, 1, 0)
                            const whites = safeNum(f.whites, -1, 1, 0)
                            const midtones = safeNum(f.midtones, -1, 1, 0)
                            const shadows = safeNum(f.shadows, -1, 1, 0)
                            const highlights = safeNum(f.highlights, -1, 1, 0)
                            const curve = safeCurve(f.curve)
                            if (blacks || whites || midtones || shadows || highlights || !isDefaultCurve(curve)) {
                                nextFilters.push({ type: "Tone", blacks, whites, midtones, shadows, highlights, curve })
                            }
                        }
                    }
                }
                if (validTemp) nextFilters.push({ type: "ColorMatrix", colorsOnly: true, matrix: temperatureMatrix(validTemp) })
                if (validSharp) nextFilters.push({ type: "Convolute", opaque: false, matrix: sharpenMatrix(validSharp) })
                const lookMatrix = LOOKS[validLook]
                if (lookMatrix) nextFilters.push({ type: "ColorMatrix", colorsOnly: true, matrix: lookMatrix })
                // The same order as in adjust(), or the photo would look different after opening.
                const order = ["Brightness", "Contrast", "Saturation", "ColorMatrix", "HueRotation", "Tone", "Blur", "Convolute", "Grayscale"]
                const rank = (f: Record<string, unknown>) => f.matrix === lookMatrix ? order.length : order.indexOf(String(f.type))
                rest.filters = nextFilters.sort((a, b) => rank(a) - rank(b))
            }
            if (rest.type === "Textbox" || rest.type === "IText" || rest.type === "Text") {
                rest.curve = safeBend(rest.curve)
                if (!rest.curve || typeof rest.boxWidth !== "number" || !Number.isFinite(rest.boxWidth) || rest.boxWidth <= 0) delete rest.boxWidth
                delete rest.path // rebuilt from curve + text
            }
            if (rest.objects) rest.objects = Array.isArray(rest.objects) ? rest.objects.map(safe).filter(Boolean) as ObjectData[] : []
            return rest
        }
        const cleanPages: State[] = rawPages.map(p => {
            const guides = safeGuides(p.page.guides, p.page.width, p.page.height)
            return {
                page: {
                    width: p.page.width, height: p.page.height,
                    background: safeBackground(p.page.background),
                    grid: Boolean(p.page.grid),
                    ...(guides ? { guides } : {})
                },
                objects: p.objects.map(safe).filter(Boolean) as ObjectData[]
            }
        })
        if (project.fonts) await importOwnFonts(project.fonts, collectFontFamilies(cleanPages))
        if (!wanted()) return false
        await this.restore({ pages: cleanPages, index: 0 }, wanted)
        if (!wanted()) return false
        this.title = typeof project.title === "string" ? project.title : ""
        this.history = []
        this.cursor = -1
        this.commit()
        this.fit()
        this.emit("pages", { all: true })
        return true
    }

    // The design stays in the middle of the new page.
    resizePage(width: number, height: number): void {
        const dx = (width - this.page.width) / 2, dy = (height - this.page.height) / 2
        if (!dx && !dy) return
        this.canvas.discardActiveObject()
        for (const o of this.objects) { o.set({ left: o.left + dx, top: o.top + dy }); o.setCoords() }
        if (this.page.guides) {
            const shift = (list: number[], delta: number, max: number): number[] =>
                list.map(v => Math.round(Math.max(0, Math.min(max, v + delta)) * 10) / 10)
            this.page.guides = {
                x: shift(this.page.guides.x, dx, width),
                y: shift(this.page.guides.y, dy, height),
            }
        }
        Object.assign(this.page, { width, height })
        this.fit()
        this.commit()
    }

    setPage(props: Partial<Page>): void {
        const { width, height } = this.page
        Object.assign(this.page, props)
        if (width !== this.page.width || height !== this.page.height) this.fit()
        this.canvas.requestRenderAll()
        this.commitSoon()
    }

    setRuler(on: boolean): void {
        if (this.showRuler === on) return
        this.showRuler = on
        this.emit("ruler", { on })
        this.canvas.requestRenderAll()
    }

    addGuide(axis: "x" | "y", pos: number, commit = true): number {
        const max = axis === "x" ? this.page.width : this.page.height
        if (!Number.isFinite(pos) || pos < 0 || pos > max) return -1
        const guides = this.page.guides ?? (this.page.guides = { x: [], y: [] })
        if (guides[axis].length >= MAX_GUIDES) return -1
        guides[axis].push(Math.round(pos * 10) / 10)
        const index = guides[axis].length - 1
        this.canvas.requestRenderAll()
        if (commit) this.commit()
        return index
    }

    moveGuide(axis: "x" | "y", index: number, pos: number): void {
        const guides = this.page.guides
        if (!guides || index < 0 || index >= guides[axis].length) return
        const max = axis === "x" ? this.page.width : this.page.height
        guides[axis][index] = Math.round(Math.max(0, Math.min(max, pos)) * 10) / 10
        this.canvas.requestRenderAll()
    }

    removeGuide(axis: "x" | "y", index: number, commit = true): void {
        const guides = this.page.guides
        if (!guides || index < 0 || index >= guides[axis].length) return
        guides[axis].splice(index, 1)
        if (!guides.x.length && !guides.y.length) delete this.page.guides
        this.canvas.requestRenderAll()
        if (commit) this.commit()
    }

    clearGuides(): void {
        if (!this.page.guides) return
        delete this.page.guides
        this.canvas.requestRenderAll()
        this.commit()
    }

    // The page as pixels, without handles, grid or anything outside it.
    render({ scale = 1, transparent = false, only = null }: { scale?: number; transparent?: boolean; only?: FabricObject[] | null } = {}): HTMLCanvasElement {
        this.flushAdjust()
        const c = this.canvas, view = c.viewportTransform, hidden: FabricObject[] = []
        if (only) for (const o of this.objects) if (!only.includes(o) && o.visible) { hidden.push(o); o.visible = false }
        c.exporting = { transparent }
        const { scale: s, capped } = safePictureScale(scale, this.page)
        try {
            c.viewportTransform = [1, 0, 0, 1, 0, 0]
            const el = c.toCanvasElement(s, { left: 0, top: 0, width: this.page.width, height: this.page.height })
            if (capped) this.emit("hint", { key: "exportCapped", values: [String(el.width), String(el.height)] })
            return el
        } finally {
            c.exporting = null
            hidden.forEach(o => { o.visible = true })
            c.setViewportTransform(view)
            c.requestRenderAll()
        }
    }

    // Renders any page to a canvas without disturbing what is on screen.
    fontFamilies(): Set<string> { return collectFontFamilies(this.allPages()) }

    // After a font came or went the letters have other widths.
    measureTexts(): void {
        const visit = (o: FabricObject): void => {
            if (o instanceof Group) o.getObjects().forEach(visit)
            else if (o instanceof IText) { o.initDimensions(); o.dirty = true; o.setCoords() }
        }
        this.objects.forEach(visit)
        this.canvas.requestRenderAll()
    }

    // All pages as they are now. A long download works from this, so it does not notice later changes.
    allPages(): State[] {
        const live = this.snapshot()
        return this.pages.map((p, i) => i === this.pageIndex ? live : p)
    }

    #stateOf(page: number | State): State {
        const state = typeof page === "number" ? this.pages[page] : page
        if (!state) throw new Error("page")
        return state
    }

    async renderPage(index: number | State, { scale = 1, transparent = false }: { scale?: number; transparent?: boolean } = {}): Promise<HTMLCanvasElement> {
        if (index === this.pageIndex) return this.render({ scale, transparent })
        const state = this.#stateOf(index)
        const { width, height } = state.page
        const objects = await this.unpack(state.objects)
        const off = new OffscreenPage(canvasOf(width, height), { width, height, renderOnAddRemove: false, enableRetinaScaling: false })
        off.page = state.page
        off.transparent = transparent
        const { scale: s, capped } = safePictureScale(scale, state.page)
        try {
            off.add(...objects)
            off.viewportTransform = [1, 0, 0, 1, 0, 0]
            const el = off.toCanvasElement(s, { left: 0, top: 0, width, height })
            if (capped) this.emit("hint", { key: "exportCapped", values: [String(el.width), String(el.height)] })
            return el
        } finally {
            await off.dispose()
        }
    }

    // A page taken apart for PowerPoint: plain texts stay texts, everything else becomes a picture of its own.
    async pageToSlide(index: number | State, editable: boolean): Promise<Slide> {
        this.flushAdjust()
        const state = this.#stateOf(index)
        const { width, height } = state.page, scale = pictureScale(Math.min(4, 2400 / Math.max(width, height)), state.page)
        const off = new OffscreenPage(canvasOf(width, height), { width, height, renderOnAddRemove: false, enableRetinaScaling: false })
        off.page = state.page
        off.viewportTransform = [1, 0, 0, 1, 0, 0]
        const items: Slide["items"] = []
        const plain = (o: FabricObject): boolean => safeBlend(o.globalCompositeOperation) === "source-over"
        const loose = (o: FabricObject): FabricObject[] => {
            if (!(o instanceof Group) || o.opacity !== 1 || o.shadow || o.clipPath || !plain(o) || o.visible === false) return [o]
            return o.removeAll().flatMap(loose)
        }
        const shoot = async (list: FabricObject[], name: string, all: boolean): Promise<void> => {
            off.transparent = !all
            off.getObjects().forEach(o => { o.visible = list.includes(o) })
            const el = off.toCanvasElement(scale, { left: 0, top: 0, width, height })
            const box = all ? { x: 0, y: 0, w: el.width, h: el.height } : trimBounds(el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data, el.width, el.height)
            if (!box) return
            const cut = canvasOf(box.w, box.h)
            cut.getContext("2d")!.drawImage(el, -box.x, -box.y)
            const png = new Uint8Array(await (await encode(cut, "image/png")).arrayBuffer())
            items.push({ kind: "picture", name, png, x: box.x / scale, y: box.y / scale, width: box.w / scale, height: box.h / scale })
        }
        try {
            const objects = (await this.unpack(state.objects)).flatMap(loose).filter(o => o.visible !== false)
            off.add(...objects)
            // PowerPoint cannot mix colours with what is below: up to the last such item the page becomes one picture.
            const mixed = editable ? objects.findLastIndex(o => !plain(o)) : objects.length - 1
            // Nor can it turn a gradient
            if (mixed >= 0 || bent(state.page.background)) await shoot(objects.slice(0, mixed + 1), "background", true)
            let waiting: FabricObject[] = []
            const rest = objects.slice(mixed + 1), many = rest.length > 60
            const flush = async (): Promise<void> => {
                if (waiting.length) await shoot(waiting, waiting.length === 1 ? waiting[0].name || waiting[0].kind || "picture" : "drawing", false)
                waiting = []
            }
            for (const o of rest) {
                const text = this.#slideText(o)
                if (!text) { waiting.push(o); if (!many) await flush(); continue }
                await flush()
                items.push(text)
            }
            await flush()
            return { background: typeof state.page.background === "string" ? toHex(state.page.background) : state.page.background, items }
        } finally {
            await off.dispose()
        }
    }

    // Null for texts that PowerPoint would show differently: curved, outlined, with a shadow, stretched or with several looks.
    #slideText(o: FabricObject): SlideText | null {
        if (!(o instanceof Textbox) || !o.text.trim() || o.curve || o.shadow || (o.stroke && o.strokeWidth) || o.flipX || o.flipY || Math.abs(o.skewX) > .1 || Math.abs(o.skewY) > .1) return null
        if (Math.abs(o.scaleX / o.scaleY - 1) > .01 || Object.values(o.styles ?? {}).some(line => Object.keys(line).length)) return null
        const blend = gradientOf(o.fill)
        if ((!blend && typeof o.fill !== "string") || bent(blend)) return null
        const color = blend ? "" : o.fill as string
        const paragraphs: string[][] = [[]]
        o.textLines.forEach((line, i) => {
            paragraphs.at(-1)!.push(line)
            if (i < o.textLines.length - 1 && o.isEndOfWrapping(i)) paragraphs.push([])
        })
        const { x, y } = o.getCenterPoint(), s = o.scaleY, weight = Number(o.fontWeight)
        return {
            kind: "text", name: o.text.replace(/\s+/g, " ").slice(0, 40), x, y, width: o.width * s, height: o.height * s, angle: o.angle, paragraphs,
            font: primaryFont(o.fontFamily), size: o.fontSize * s, bold: weight ? weight >= 600 : o.fontWeight === "bold", italic: o.fontStyle === "italic", underline: o.underline, strike: o.linethrough,
            align: o.textAlign, lineHeight: o.lineHeight, spacing: o.charSpacing, opacity: o.opacity,
            fill: blend ?? { rgb: toHex(color), alpha: rgba(color)[3] / 255 }
        }
    }

    async pageToSVG(index: number | State, transparent = false): Promise<string> {
        if (index === this.pageIndex) return this.toSVG(transparent)
        const state = this.#stateOf(index)
        const { width, height, background } = state.page
        const objects = await this.unpack(state.objects)
        const off = new OffscreenPage(canvasOf(width, height), { width, height, renderOnAddRemove: false, enableRetinaScaling: false })
        off.page = state.page
        off.transparent = transparent
        try {
            off.add(...objects)
            off.viewportTransform = [1, 0, 0, 1, 0, 0]
            const svg = off.toSVG({ width: width as unknown as string, height: height as unknown as string, viewBox: { x: 0, y: 0, width, height } })
            return background && !transparent ? svg.replace("</defs>", `</defs>\n${pageSVG(background, width, height)}`) : svg
        } finally {
            await off.dispose()
        }
    }

    toSVG(transparent = false): string {
        this.flushAdjust()
        const { width, height, background } = this.page, c = this.canvas, view = c.viewportTransform
        const selected = this.selected
        c.discardActiveObject()
        c.viewportTransform = [1, 0, 0, 1, 0, 0]
        try {
            const svg = c.toSVG({ width: width as unknown as string, height: height as unknown as string, viewBox: { x: 0, y: 0, width, height } })
            return background && !transparent ? svg.replace("</defs>", `</defs>\n${pageSVG(background, width, height)}`) : svg
        } finally {
            c.setViewportTransform(view)
            this.select(selected)
        }
    }
}
