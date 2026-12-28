import { FONTS } from "./fonts.ts"
import { SHAPES } from "./shapes.ts"
import type { Row } from "./types.ts"

// The simple design file: written by hand or by an AI, described in docs/design-files.md.
// Mistakes stop with a message that says where and what, so the writer can correct the file.
export interface PhotoRow { type: "photo"; src: string; x: number; y: number; w: number; h?: number }
export interface SimpleItem { row: Row | PhotoRow; opacity: number; angle: number }
export interface SimplePage { width: number; height: number; background: string | null; items: SimpleItem[] }
export interface SimpleDesign { title: string; pages: SimplePage[] }

type Raw = Record<string, unknown>
const isRaw = (v: unknown): v is Raw => Boolean(v) && typeof v === "object" && !Array.isArray(v)
export const isSimple = (v: unknown): v is Raw => isRaw(v) && v.app === undefined && (Array.isArray(v.items) || Array.isArray(v.pages))

const COMMON = ["type", "x", "y", "w", "h", "angle", "opacity"]
const KEYS: Record<string, string[]> = {
    text: [...COMMON, "text", "size", "font", "bold", "align", "line", "fill"],
    shape: [...COMMON, "shape", "fill", "stroke", "strokeWidth"],
    photo: [...COMMON, "src"]
}

export function readSimple(raw: unknown): SimpleDesign {
    if (!isSimple(raw)) throw new Error('the file needs "pages" or "items"')
    const stop = (where: string, what: string): never => { throw new Error(`${where}: ${what}`) }
    const keys = (o: Raw, allowed: string[], where: string) => {
        const odd = Object.keys(o).find(k => !allowed.includes(k))
        if (odd !== undefined) stop(where, `"${odd}" is not known here. Possible: ${allowed.join(", ")}`)
    }
    const number = (o: Raw, key: string, where: string, min: number, max: number, fallback?: number): number => {
        const v = o[key] ?? fallback
        return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : stop(where, `"${key}" must be a number from ${min} to ${max}`)
    }
    const colour = (o: Raw, key: string, where: string, fallback: string | null): string | null => {
        const v = o[key] === undefined ? fallback : o[key]
        return v === null || typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v : stop(where, `"${key}" must be a colour such as "#1b1830", or null`)
    }
    const readItem = (o: unknown, where: string): SimpleItem => {
        if (!isRaw(o)) return stop(where, "must be an object")
        const type = String(o.type)
        if (!Object.hasOwn(KEYS, type)) stop(where, `"type" must be text, shape or photo`)
        keys(o, KEYS[type], where)
        const x = number(o, "x", where, -40000, 40000), y = number(o, "y", where, -40000, 40000), w = number(o, "w", where, 1, 40000)
        const h = o.h === undefined ? undefined : number(o, "h", where, 1, 40000)
        const angle = number(o, "angle", where, -360, 360, 0), opacity = number(o, "opacity", where, 0, 1, 1)
        if (type === "text") {
            if (typeof o.text !== "string" || !o.text.trim()) stop(where, `"text" is missing`)
            if ((o.size === undefined) === (h === undefined)) stop(where, `give either "size" (letter size) or "h" (the text is made as large as fits in w and h)`)
            const font = o.font ?? "Inter", align = o.align ?? "left"
            if (!FONTS.some(f => f[0] === font)) stop(where, `no font "${font}". Possible: ${FONTS.map(f => f[0]).join(", ")}`)
            if (!["left", "center", "right"].includes(align as string)) stop(where, `"align" must be left, center or right`)
            if (o.bold !== undefined && typeof o.bold !== "boolean") stop(where, `"bold" must be true or false`)
            const size = o.size === undefined ? undefined : number(o, "size", where, 1, 5000)
            return { angle, opacity, row: { type, content: o.text as string, x, y, width: w, h, size, line: number(o, "line", where, .5, 4, 1.1), fill: colour(o, "fill", where, "#1b1830") ?? "#1b1830", font: font as string, align: align as string, bold: o.bold === true } }
        }
        if (type === "photo") {
            if (typeof o.src !== "string" || !o.src) stop(where, `"src" is missing`)
            if (!(o.src as string).startsWith("data:image/")) stop(where, `the photo "${String(o.src).slice(0, 80)}" can only be read by the incursion command`)
            return { angle, opacity, row: { type, src: o.src as string, x, y, w, h } }
        }
        if (!SHAPES.includes(o.shape as string)) stop(where, `no shape "${o.shape}". Possible: ${SHAPES.join(", ")}`)
        if (h === undefined) stop(where, `"h" is missing`)
        const open = o.shape === "line" || o.shape === "curve"
        const fill = open ? null : colour(o, "fill", where, null)
        const stroke = colour(o, "stroke", where, open ? colour(o, "fill", where, null) : null)
        if (!fill && !stroke) stop(where, open ? `a ${o.shape} needs "stroke"` : `needs "fill" or "stroke"`)
        return { angle, opacity, row: { type: "shape", id: o.shape as string, x, y, w, h: h!, fill, stroke, strokeWidth: stroke ? number(o, "strokeWidth", where, 0, 1000, 6) : 0 } }
    }
    const readPage = (o: unknown, where: string): SimplePage => {
        if (!isRaw(o)) return stop(where, "must be an object")
        keys(o, ["width", "height", "background", "items", ...(o === raw ? ["title"] : [])], where)
        if (!Array.isArray(o.items)) stop(where, `"items" must be a list`)
        return {
            width: number(o, "width", where, 16, 20000), height: number(o, "height", where, 16, 20000), background: colour(o, "background", where, "#ffffff"),
            items: (o.items as unknown[]).map((item, i) => readItem(item, `${o === raw ? "" : where + "."}items[${i}]`))
        }
    }
    if (raw.title !== undefined && typeof raw.title !== "string") stop("title", "must be text")
    if (Array.isArray(raw.pages)) {
        keys(raw, ["title", "pages"], "file")
        if (!raw.pages.length || raw.pages.length > 100) stop("pages", "1 to 100 pages")
    }
    return { title: (raw.title as string | undefined) ?? "", pages: Array.isArray(raw.pages) ? raw.pages.map((p, i) => readPage(p, `pages[${i}]`)) : [readPage(raw, "file")] }
}
