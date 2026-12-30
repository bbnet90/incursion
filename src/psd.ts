// Opens Photoshop files (.psd): every layer becomes a photo or an editable text of its own.
import { readPsd } from "ag-psd"
import type { Layer, Psd } from "ag-psd"
import { safeBlend } from "./editor.ts"
import type { BlendMode } from "./editor.ts"

export interface LayerText { content: string; font: string; bold: boolean; italic: boolean; underline: boolean; strike: boolean; size: number; line: number | null; spacing: number; fill: string; align: string; angle: number; /** a paragraph: the corner and width of its box */ box: { x: number; y: number; width: number } | null }
export interface FlatLayer { name: string; canvas: HTMLCanvasElement; left: number; top: number; opacity: number; hidden: boolean; blend: BlendMode; text: LayerText | null }
/** `lost`: names of layers whose look cannot be shown here (adjustments, effects, unknown blend modes) */
export interface PSDFile { width: number; height: number; layers: FlatLayer[]; lost: string[] }

const MOST = 300
const MAX_PIXELS = 100_000_000
const hasEffects = (layer: Layer): boolean => Boolean(layer.effects && !layer.effects.disabled && Object.values(layer.effects).some(e => Array.isArray(e) ? e.some(k => k.enabled) : typeof e === "object" && (e as { enabled?: boolean }).enabled))
export const isPSD = (name: string): boolean => /\.psd$/i.test(name)

const paper = (width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement("canvas")
    c.width = Math.max(1, Math.round(width))
    c.height = Math.max(1, Math.round(height))
    return [c, c.getContext("2d")!]
}

// White in a Photoshop mask shows, black hides. A canvas masks with its alpha.
function masked(layer: Layer, canvas: HTMLCanvasElement, left: number, top: number): HTMLCanvasElement {
    const m = layer.mask
    if (!m || m.disabled || !m.canvas && m.defaultColor !== 0) return canvas
    const [sheet, s] = paper(canvas.width, canvas.height), outside = m.defaultColor ?? 255
    s.fillStyle = `rgb(${outside},${outside},${outside})`
    s.fillRect(0, 0, sheet.width, sheet.height)
    // A mask that moves with its layer is saved relative to it.
    const dx = m.positionRelativeToLayer ? 0 : left, dy = m.positionRelativeToLayer ? 0 : top
    if (m.canvas) s.drawImage(m.canvas, (m.left ?? 0) - dx, (m.top ?? 0) - dy)
    const d = s.getImageData(0, 0, sheet.width, sheet.height)
    for (let i = 0; i < d.data.length; i += 4) d.data[i + 3] = d.data[i]
    s.putImageData(d, 0, 0)
    const [out, o] = paper(canvas.width, canvas.height)
    o.drawImage(canvas, 0, 0)
    o.globalCompositeOperation = "destination-in"
    o.drawImage(sheet, 0, 0)
    return out
}

function clipped(canvas: HTMLCanvasElement, left: number, top: number, base: FlatLayer): HTMLCanvasElement {
    const [out, o] = paper(canvas.width, canvas.height)
    o.drawImage(canvas, 0, 0)
    o.globalCompositeOperation = "destination-in"
    o.drawImage(base.canvas, base.left - left, base.top - top)
    return out
}

function textOf(layer: Layer): LayerText | null {
    const x = layer.text
    if (!x?.text.trim() || x.orientation === "vertical" || x.warp?.style && x.warp.style !== "none") return null
    if ((x.textPath?.data as { type?: number } | undefined)?.type === 2) return null // words along a line stay a picture
    const first = x.styleRuns?.find(r => r.length > 0)?.style ?? {}
    // Words with different looks stay a picture, so that nothing changes.
    const looks = new Set((x.styleRuns ?? []).filter(r => r.length > 0).map(r => JSON.stringify([r.style.font?.name, r.style.fontSize, r.style.fillColor, r.style.fauxBold])))
    if (looks.size > 1) return null
    const style = { ...x.style, ...first }, [a, b, c, d] = x.transform ?? [1, 0, 0, 1]
    const scale = Math.hypot(c, d), font = style.font?.name ?? "", colour = style.fillColor as { r?: number; g?: number; b?: number } | undefined
    if (!(scale > 0) || Math.abs(Math.hypot(a, b) / scale - 1) > .05 || a * d - b * c < 0) return null
    const size = (style.fontSize ?? 12) * scale
    if (!Number.isFinite(size) || size < 1) return null
    const byte = (v = 0): number => Math.max(0, Math.min(255, Math.round(v)))
    const [e = 0, f = 0] = (x.transform ?? []).slice(4), [bx, by, bx2] = x.boxBounds ?? []
    const box = x.shapeType === "box" && bx2 - bx > 0 ? { x: a * bx + c * by + e, y: b * bx + d * by + f, width: (bx2 - bx) * scale } : null
    const align = String(x.paragraphStyle?.justification ?? x.paragraphStyleRuns?.[0]?.style.justification ?? "left")
    return {
        content: x.text.replace(/\r\n?|\u0003/g, "\n").replace(/\n+$/, ""), font, size,
        bold: Boolean(style.fauxBold) || /bold|black|heavy/i.test(font), italic: Boolean(style.fauxItalic) || /italic|oblique/i.test(font),
        underline: Boolean(style.underline), strike: Boolean(style.strikethrough),
        line: style.autoLeading === false && style.leading ? style.leading / (style.fontSize ?? 12) : null, spacing: style.tracking ?? 0,
        fill: colour && colour.r !== undefined ? `#${[colour.r, colour.g, colour.b].map(v => byte(v).toString(16).padStart(2, "0")).join("")}` : "#000000",
        align: align.startsWith("justify") ? "justify" : ["center", "right"].includes(align) ? align : "left",
        angle: Math.atan2(b, a) * 180 / Math.PI, box
    }
}

export function readPSDFile(data: ArrayBuffer): PSDFile {
    const head = new DataView(data)
    // Checked before any memory is taken: "8BPS", then height and width
    if (data.byteLength < 26 || head.getUint32(0) !== 0x38425053 || head.getUint32(14) * head.getUint32(18) > MAX_PIXELS) throw new Error("not a psd, or too large")
    const psd: Psd = readPsd(data, { skipThumbnail: true, skipLinkedFilesData: true, logMissingFeatures: false })
    const layers: FlatLayer[] = [], lost: string[] = []
    const visit = (list: Layer[], opacity: number, hidden: boolean): void => {
        let base: FlatLayer | null = null
        for (const layer of list) {
            const name = (layer.name ?? "").slice(0, 80), see = opacity * (layer.opacity ?? 1), off = hidden || Boolean(layer.hidden)
            if (layer.children) {
                if (layer.mask?.canvas && !layer.mask.disabled || hasEffects(layer)) lost.push(name)
                visit(layer.children, see, off)
                base = null
                continue
            }
            if (!layer.canvas || !layer.canvas.width || !layer.canvas.height) { if (layer.adjustment) lost.push(name); if (!layer.clipping) base = null; continue }
            if (layers.length >= MOST) { lost.push(name); continue }
            const left = layer.left ?? 0, top = layer.top ?? 0, mode = (layer.blendMode ?? "normal").replace(" ", "-")
            const blend = safeBlend(mode)
            if (!["normal", "pass-through"].includes(mode) && blend === "source-over" || hasEffects(layer)) lost.push(name)
            let canvas = masked(layer, layer.canvas, left, top)
            const plain = canvas === layer.canvas && !(layer.clipping && base)
            if (layer.clipping && base) canvas = clipped(canvas, left, top, base)
            const flat: FlatLayer = { name, canvas, left, top, opacity: Math.max(0, Math.min(1, see)), hidden: off, blend, text: plain ? textOf(layer) : null }
            layers.push(flat)
            if (!layer.clipping) base = flat
        }
    }
    visit(psd.children ?? [], 1, false)
    // Only one flat picture, or nothing that could be read
    if (!layers.length && psd.canvas) layers.push({ name: "", canvas: psd.canvas, left: 0, top: 0, opacity: 1, hidden: false, blend: "source-over", text: null })
    if (!layers.length) throw new Error("no layers")
    return { width: psd.width, height: psd.height, layers, lost }
}

/** "OpenSans-BoldItalic" and "Open Sans" are the same family. */
export function matchFont(name: string, families: string[]): string | null {
    const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
    const wanted = bare(name.replace(/[-_ ]*(MT|PS)?-?(Thin|ExtraLight|Light|Regular|Roman|Book|Medium|SemiBold|DemiBold|Bold|ExtraBold|Black|Heavy|Italic|Oblique|MT|PSMT)+$/i, "").replace(/(PS)?MT$/, ""))
    return families.find(f => bare(f) === wanted) ?? families.find(f => bare(f) === bare(name)) ?? null
}
