// Buttons, panels and the bar of the selected object.
import { FabricImage, Group, IText, Path, Point, Shadow } from "fabric"
import { exportOwnFonts, FONTS, availableSystemFonts, addOwnFont, importOwnFonts, loadStoredFonts, ownFontNames, primaryFont, removeOwnFont } from "./fonts.ts"
import { language, setLanguage, t } from "./i18n.ts"
import { angleOf, cleanBlend, colourAt, DIRECTIONS, firstColor, gradientOf, GRADIENTS, MAX_STOPS, MAX_TURNS, reversed, stopsOf } from "./gradient.ts"
import { icon } from "./icons.ts"
import { isPSD, matchFont, readPSDFile } from "./psd.ts"
import { SHAPES, shapePath } from "./shapes.ts"
import { fitRect } from "./snap.ts"
import { deleteDesign, lastDesign, listDesigns, allSaved, setCurrent, loadDesign, loadMade, saveDesign, saveMade } from "./store.ts"
import { AI_MODELS, askDesign } from "./ai.ts"
import { isSimple, readSimple } from "./simple.ts"
import { DESIGNS, RATIOS, ratioSize, SIZES } from "./templates.ts"
import { AREA_LIMIT, BLENDS, FRAMES, isClosedShape, LOOKS, newId, safeBlend, rgba } from "./editor.ts"
import type { Adjustments, Editor, LookId } from "./editor.ts"
import { dataURL, encode, Photo } from "./pictures.ts"
import { BrushStroke } from "./vector.ts"
import { removeBackground } from "./remover.ts"
import type { RemoverState } from "./remover.ts"
import { colourPicker, parseColour } from "./colour.ts"
import { DEFAULT_CURVE, safeCurve, sampleCurvePath } from "./tone.ts"
import type { Curve } from "./tone.ts"
import { makePDF, pointsOf } from "./pdf.ts"
import type { PDFPage } from "./pdf.ts"
import { fitSlide, makePPTX } from "./pptx.ts"
import { makeZip } from "./zip.ts"
import { BRUSHES } from "./tools.ts"
import type { FabricObject, GroupProps, PathProps } from "fabric"
import type { Background, Blend, Card, Design, Direction, Made, ObjectData, Page, Project, Row, State, Step, Stop, Studio, TextRow, ToolName, Turn, XY } from "./types.ts"
import type { Tools } from "./tools.ts"

type Child = Node | string | number | boolean | null | undefined | Child[]
interface Props extends Record<string, unknown> {
    onclick?: (e: MouseEvent) => void
    oncontextmenu?: (e: MouseEvent) => void
    oninput?: (e: Event) => void
    onchange?: (e: Event) => void
    onsubmit?: (e: SubmitEvent) => void
    onkeydown?: (e: KeyboardEvent) => void
    onfocus?: (e: FocusEvent) => void
    onblur?: (e: FocusEvent) => void
    ondblclick?: (e: MouseEvent) => void
    ondragstart?: (e: DragEvent) => void
    ondragover?: (e: DragEvent) => void
    ondragleave?: (e: DragEvent) => void
    ondrop?: (e: DragEvent) => void
    onpointerdown?: (e: PointerEvent) => void
    onpointermove?: (e: PointerEvent) => void
    onpointerup?: (e: PointerEvent) => void
    onpointerleave?: (e: PointerEvent) => void
    onpointercancel?: (e: PointerEvent) => void
    ontoggle?: (e: Event) => void
}
interface PopupState { box: HTMLDivElement; anchor: HTMLElement; key: string }
interface ThumbCard extends HTMLButtonElement { firstChild: HTMLImageElement; lastChild: HTMLSpanElement }
interface SizeField extends HTMLLabelElement { lastChild: HTMLInputElement }
interface AIState { key: string; model: string; prompt: string; made: Made[]; busy: AbortController | null; pictures: Map<string, string> }
interface CanvasWithTransform { _currentTransform?: unknown }
interface NativeHandler { postMessage(message: string): void }
interface NativeWindow {
    webkit?: { messageHandlers?: { save?: NativeHandler; copy?: NativeHandler } }
    __TAURI__?: { core: { invoke<T>(command: string, values: Record<string, unknown>): Promise<T> } }
}
/** Parts of the screen that change without being drawn again, and what was drawn last. */
interface Live {
    undo?: HTMLButtonElement; redo?: HTMLButtonElement; zoom?: HTMLOutputElement; download?: HTMLButtonElement
    barFor?: string; barLanguage?: string; thumbsStarted?: boolean; warned?: boolean
    syncPos?: (force?: boolean) => void
}
interface EditorState { panel: string | null; type: string; scale: number; transparent: boolean; editableText: boolean; quality: number; drawShapes: boolean; pages: "this" | "all" | null }

const PALETTE = ["#000000", "#5f6368", "#b3261e", "#e4572e", "#f5a524", "#ffd21f", "#2e9e5b", "#0b7a5c", "#1677c9", "#1d2a44",
    "#ffffff", "#d5d9dc", "#f28f79", "#ffc9a9", "#fbe6a2", "#d9f24b", "#bfe8cf", "#9adbe8", "#c9b6ff", "#f5b5d0"]
const QUICK = ["#ff2a2a", "#2f5bea", "#12d612", "#ffe81a"] // the dots under the colour circle, until colours were used
const BRUSH_ICONS: Record<string, string> = { pencil: "pencil", brush: "brush", calligraphy: "pen-tool", marker: "highlighter", dotted: "ellipsis", crayon: "palette", charcoal: "pen-line", drybrush: "paintbrush", spray: "spray-can", airbrush: "wind", watercolor: "droplets", neon: "zap", sketch: "waypoints", confetti: "party-popper" }
const TOOLS: [ToolName, string][] = [["select", "mouse-pointer-2"], ["lasso", "lasso"], ["erase", "eraser"], ["fill", "paint-bucket"], ["gradient", "blend"], ["pick", "pipette"], ["text", "type"], ["pan", "hand"], ["zoom", "zoom-in"]]

const $ = (id: string) => document.getElementById(id)

// h("button", { class: "icon", onclick }, child, "text"): text is always inserted as text, never as HTML.
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag)
    for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null || value === false) continue
        if (key.startsWith("on")) el.addEventListener(key.slice(2), value as EventListener)
        else if (key === "value" || key === "checked") (el as unknown as Record<string, unknown>)[key] = value
        else el.setAttribute(key, value === true ? "" : value as string)
    }
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) el.append(child as Node | string)
    return el
}

function svg(name: string): ChildNode | null {
    const holder = document.createElement("template")
    holder.innerHTML = icon(name).trim()
    return holder.content.firstChild
}

const hexOf = (fill: unknown): string => {
    const color = firstColor(fill)
    if (typeof color !== "string" || color === "transparent") return "#000000"
    return "#" + rgba(color).slice(0, 3).map(v => v.toString(16).padStart(2, "0")).join("")
}

// The same with its opacity, when it is see-through
const hexaOf = (fill: unknown): string => {
    const color = firstColor(fill)
    if (typeof color !== "string" || color === "transparent") return "#000000"
    if (parseColour(color)) return color.toLowerCase()
    const alpha = rgba(color)[3]
    return hexOf(color) + (alpha < 255 ? alpha.toString(16).padStart(2, "0") : "")
}

export function startUI(editor: Editor, tools: Tools): Pick<Studio, "back" | "closing" | "openText" | "convert"> {
    const state: EditorState = { panel: "templates", type: "png", scale: 1, transparent: false, editableText: true, quality: 92, drawShapes: false, pages: null }
    const live: Live = {}
    let picker: PopupState | null = null // the colour circle; it may stand on an open menu
    let pipette: { sheet: HTMLElement; pick: HTMLElement } | null = null // choosing a colour from the page for it
    let popup: PopupState | null = null, toastTimer: ReturnType<typeof setTimeout> | null = null, thumbs: ThumbCard[] | null = null
    let generation = 0 // changes with every new design, so late photos do not land on it
    let designId = newId() // where this design is kept in My designs
    let untouchedTitle = ""
    let refused: Step | null = null // the state that could not be saved when another design was to be opened
    let replaced: { first: Step; old: { id: string; title: string }; now: { id: string; title: string } } | null = null // the last design could not be kept: Undo brings it back
    let untouched: Step | null = null // the first step of a ready design: only looking at it does not keep it
    let mine: Card[] = [], asked: string | null = null // the list, and the design whose Delete was pressed once
    let askedFont: string | null = null // the own font whose Delete was pressed once
    let guideDrag: { axis: "x" | "y"; index: number; moved: boolean; existed: boolean } | null = null
    const pageThumbs = new WeakMap<State, string>()
    let pageThumbTask: Promise<void> | null = null, pageThumbAgain = false, pagesShown = false
    let cutting: { uid: string; state: RemoverState; stop: AbortController } | null = null // the photo that is losing its background
    let cutNext = false // the next photo from the file picker loses its background at once
    let photoTarget: FabricObject | null = null // closed shape waiting for a photo from the file picker
    const HEX_COLOR = /^#[0-9a-f]{6}$/i
    function loadColours(key: string): string[] {
        try {
            const raw = JSON.parse(localStorage.getItem(key) ?? "[]")
            if (!Array.isArray(raw)) return []
            const out: string[] = []
            for (const item of raw) {
                if (typeof item !== "string" || !HEX_COLOR.test(item)) continue
                const lower = item.toLowerCase()
                if (!out.includes(lower)) out.push(lower)
                if (out.length >= 20) break
            }
            return out
        } catch {
            return []
        }
    }
    let myColours = loadColours("colours")
    let lastUsed = [...new Set([...loadColours("used"), ...QUICK])].slice(0, QUICK.length) // the newest first
    let chosen: string | null = null // in the open colour circle; it counts as used when that closes, so the dots do not jump about
    function used(color: string) {
        const c = color.slice(0, 7).toLowerCase()
        lastUsed = [c, ...lastUsed.filter(x => x !== c)].slice(0, QUICK.length)
        remember("used", JSON.stringify(lastUsed))
    }

    // ---- small parts ----
    function toast(message: string) {
        $("toast")!.textContent = message
        $("toast")!.classList.add("on")
        clearTimeout(toastTimer!)
        toastTimer = setTimeout(() => $("toast")!.classList.remove("on"), 3600)
    }

    const button = (name: string, label: string, onclick: (e: MouseEvent) => void, { text = false, ...props }: { text?: boolean | "word"; [key: string]: unknown } = {}) =>
        h("button", { class: "icon", type: "button", title: label, "aria-label": label, onclick, ...props }, svg(name), text && h("span", { class: text === "word" ? "word" : "" }, label))

    function slider(label: string, value: number, min: number, max: number, step: number, oninput: (v: number) => void, show: (v: number) => string | number = v => v) {
        const out = h("output", {}, String(show(value)))
        return h("label", { class: "slider" }, h("span", {}, label), out,
            h("input", { type: "range", "aria-label": label, min, max, step, value, oninput: e => { const v = Number((e.target as HTMLInputElement).value); out.textContent = show(v) as string; oninput(v) } }))
    }

    // A round button with the colour; it opens the colour circle. With `alpha` the colour can be see-through: #rrggbbaa.
    function colorInput(label: string, value: unknown, oninput: (c: string) => void, alpha = false) {
        let now = alpha ? hexaOf(value) : hexOf(value)
        const box: HTMLButtonElement = h("button", {
            class: "color" + (!value || value === "transparent" ? " empty" : ""), type: "button", title: label, "aria-label": label, "aria-haspopup": "dialog", "aria-expanded": "false", style: `--now:${now}`,
            onmousedown: (e: MouseEvent) => e.preventDefault(), // marked letters stay marked
            onclick: () => {
                if (picker?.anchor === box) return closePicker()
                closePicker()
                const { el, choose } = colourPicker({
                    value: now, alpha, words: { hue: t("hue"), saturation: t("saturation"), brightness: t("brightness"), opacity: t("opacity"), hex: t("hexColour") },
                    onInput: c => { now = chosen = c; box.classList.remove("empty"); box.style.setProperty("--now", c); oninput(c) }
                })
                const pick = button("pipette", t("pipette"), () => { if (pipette) stopPipette(); else startPipette(pick, choose) }, { "aria-pressed": "false" })
                el.insertBefore(h("div", { class: "quick" }, pick, lastUsed.map(c => h("button", { class: "dot", type: "button", style: `background:${c}`, title: c, "aria-label": c, onclick: () => choose(c) }))), el.querySelector(".cp-row"))
                const pop = h("div", { class: "pop picker", role: "dialog", "aria-label": label }, el)
                document.body.append(pop)
                place(pop, box)
                box.setAttribute("aria-expanded", "true")
                picker = { box: pop, anchor: box, key: "picker" }
            }
        })
        return box
    }

    // A sheet over the page takes the next click, so nothing on the page is moved or chosen by it.
    function startPipette(pick: HTMLElement, choose: (c: string) => void) {
        const area = editor.holder.getBoundingClientRect(), dot = h("div", { class: "pipette-colour", hidden: true })
        let picture: ImageData | null = null
        const look = () => { const el = editor.render(); picture = el.getContext("2d")!.getImageData(0, 0, el.width, el.height) }
        const under = (e: PointerEvent): string | null => {
            const v = editor.canvas.viewportTransform, box = editor.canvas.upperCanvasEl.getBoundingClientRect()
            const x = Math.floor((e.clientX - box.left - v[4]) / v[0]), y = Math.floor((e.clientY - box.top - v[5]) / v[3])
            if (!picture || x < 0 || y < 0 || x >= picture.width || y >= picture.height) return null
            const i = (y * picture.width + x) * 4, d = picture.data
            return d[i + 3] ? "#" + [d[i], d[i + 1], d[i + 2]].map(n => n.toString(16).padStart(2, "0")).join("") : "#ffffff"
        }
        const show = (e: PointerEvent) => {
            const c = under(e)
            dot.hidden = !c
            if (c) dot.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;background:${c}`
        }
        const sheet = h("div", {
            class: "pipette", style: `left:${area.left}px;top:${area.top}px;width:${area.width}px;height:${area.height}px`,
            onpointermove: (e: PointerEvent) => show(e), onpointerleave: () => { dot.hidden = true },
            onpointerdown: (e: PointerEvent) => { if (e.button === 0) { e.preventDefault(); look(); show(e) } },
            onpointerup: (e: PointerEvent) => {
                const c = e.button === 0 ? under(e) : null
                if (c) { stopPipette(); choose(c) }
            }
        }, dot)
        look()
        editor.holder.append(sheet)
        pick.setAttribute("aria-pressed", "true")
        picker?.box.classList.add("aside") // on a phone it covers the page
        pipette = { sheet, pick }
    }

    function stopPipette() {
        pipette?.sheet.remove()
        pipette?.pick.setAttribute("aria-pressed", "false")
        picker?.box.classList.remove("aside")
        pipette = null
    }

    function closePicker() {
        stopPipette()
        if (chosen) used(chosen)
        chosen = null
        picker?.box.remove()
        picker?.anchor.setAttribute("aria-expanded", "false")
        picker = null
    }

    function place(box: HTMLElement, anchor: HTMLElement) {
        const a = anchor.getBoundingClientRect(), b = box.getBoundingClientRect()
        box.style.left = Math.max(8, Math.min(a.left, innerWidth - b.width - 8)) + "px"
        box.style.top = Math.max(8, Math.min(a.bottom + 6, innerHeight - b.height - 8)) + "px"
    }

    const saveColours = () => remember("colours", JSON.stringify(myColours))
    function addColour(color: string) {
        const hex = hexOf(color).toLowerCase()
        if (!HEX_COLOR.test(hex)) return
        myColours = [hex, ...myColours.filter(c => c !== hex)].slice(0, 20)
        saveColours()
        drawPanel()
    }
    function removeColour(color: string) {
        myColours = myColours.filter(c => c !== color)
        saveColours()
        closePopup()
        drawPanel()
    }
    function askRemoveColour(anchor: HTMLElement, color: string) {
        openPopup(anchor, "colour:" + color,
            h("div", { class: "row", style: "justify-content:flex-start" }, h("span", { class: "colour-dot", style: `background:${color}` }), h("strong", {}, color)),
            h("button", { class: "plain wide", type: "button", style: "margin-top:10px", onclick: () => removeColour(color) }, svg("trash-2"), t("remove")))
    }
    const palette = (pick: (c: string, n: number) => void, current: () => string) => {
        const swatch = (c: string) => {
            let timer: ReturnType<typeof setTimeout> | null = null, held = false, sx = 0, sy = 0
            const cancel = () => { if (timer) { clearTimeout(timer); timer = null } }
            const btn: HTMLButtonElement = h("button", {
                type: "button", style: `background:${c}`, title: c, "aria-label": c,
                onclick: () => { if (held) { held = false; return } used(c); pick(c, 1) },
                oncontextmenu: e => { e.preventDefault(); askRemoveColour(btn, c) },
                onpointerdown: e => {
                    if (e.button !== 0) return
                    held = false; sx = e.clientX; sy = e.clientY
                    cancel()
                    timer = setTimeout(() => { timer = null; held = true; askRemoveColour(btn, c) }, 500)
                },
                onpointermove: e => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) cancel() },
                onpointerup: cancel, onpointerleave: cancel, onpointercancel: cancel
            })
            return h("span", { class: "swatch" }, btn,
                h("button", { class: "del", type: "button", title: t("remove"), "aria-label": `${t("remove")} ${c}`, onclick: e => { e.stopPropagation(); removeColour(c) } }, svg("x")))
        }
        return h("div", { class: "palette-wrap" },
            h("div", { class: "palette" }, PALETTE.map(c =>
                h("button", { type: "button", style: `background:${c}`, title: c, "aria-label": c, onclick: () => { used(c); pick(c, 1) }, oncontextmenu: e => { e.preventDefault(); used(c); pick(c, 2) } }))),
            h("div", { class: "my-colours" },
                h("h2", {}, t("myColours")),
                h("div", { class: "palette" },
                    h("button", { class: "add-colour", type: "button", title: t("addColour"), "aria-label": t("addColour"), onclick: () => addColour(current()) }, svg("plus")),
                    myColours.map(swatch))))
    }

    const check = (label: string, checked: boolean, onchange: (v: boolean) => void) => h("label", { class: "row" }, label, h("input", { type: "checkbox", checked, onchange: e => onchange((e.target as HTMLInputElement).checked) }))

    function closePopup() {
        closePicker()
        if (!popup) return
        live.syncPos = undefined
        popup.box.remove()
        popup.anchor.setAttribute("aria-expanded", "false")
        popup = null
    }

    function openPopup(anchor: HTMLElement, key: string, ...content: Child[]) {
        const same = popup?.key === key
        closePopup()
        if (same) return
        const box = h("div", { class: "pop", role: "dialog" }, content)
        document.body.append(box)
        place(box, anchor)
        anchor.setAttribute("aria-expanded", "true")
        popup = { box, anchor, key }
    }

    // Fonts must be ready before text is measured, or its box gets the wrong size.
    async function fontReady(family: string, sample = "Aığş") {
        const name = primaryFont(family)
        await Promise.all([400, 700].map(w => document.fonts.load(`${w} 40px "${name}"`, sample).catch(() => {})))
    }

    // ---- making objects ----
    function designObject(row: Row): FabricObject {
        if (row.type === "text") {
            return editor.text(row.content, {
                left: row.x, top: row.y, width: row.width, fontSize: row.size, fill: row.fill, fontFamily: row.font,
                textAlign: row.align, fontWeight: row.bold ? 700 : 400, lineHeight: row.line ?? 1.1
            })
        }
        return new Path(shapePath(row.id, row.w, row.h), {
            left: row.x, top: row.y, kind: "shape", shapeId: row.id, name: row.id, fill: row.fill ?? "transparent",
            stroke: row.stroke ?? null, strokeWidth: row.strokeWidth ?? 0, strokeLineJoin: "round", strokeLineCap: "round", angle: row.angle ?? 0
        } as Partial<PathProps>)
    }

    // The text as large as its box allows, in the middle of the box from top to bottom.
    function boxText(row: TextRow) {
        const make = (size: number) => designObject({ ...row, size })
        const fits = (o: FabricObject) => o.width <= row.width + 1 && o.height <= row.h!
        let low = 6, high = Math.max(7, row.h!)
        while (high - low > 1) {
            const size = (low + high) / 2
            if (fits(make(size))) low = size
            else high = size
        }
        const o = make(Math.floor(low))
        o.set({ top: row.y + Math.max(0, (row.h! - o.height) / 2) })
        return o
    }

    // ---- designs made with AI ----
    const ai: AIState = { key: "", model: AI_MODELS[0][0], prompt: "", made: [], busy: null, pictures: new Map() }

    const remember = (name: string, value: string) => { try { value ? localStorage.setItem(name, value) : localStorage.removeItem(name) } catch { /* private window */ } }

    async function madeObjects(design: Design) {
        await Promise.all([...new Set(design.items.map(i => (i as TextRow).font).filter(Boolean))].map(f => fontReady(f)))
        const items = design.items.map(row => row.type === "text" ? boxText(row) : designObject(row))
        if (design.background) items.unshift(designObject({ type: "shape", id: "rect", x: 0, y: 0, w: design.width, h: design.height, fill: design.background }))
        return items
    }

    async function madePicture(row: Made) {
        if (!ai.pictures.has(row.id)) {
            const { width, height } = row.design, s = 300 / Math.max(width, height), el = document.createElement("canvas")
            el.width = Math.max(1, width * s)
            el.height = Math.max(1, height * s)
            const g = el.getContext("2d")!
            g.scale(s, s)
            for (const o of await madeObjects(row.design)) o.render(g)
            ai.pictures.set(row.id, el.toDataURL())
        }
        return ai.pictures.get(row.id)!
    }

    // On the page it is one group: it moves as one, and Ungroup gives every part back.
    async function placeMade(row: Made, at: XY | null = null) {
        const mine = generation, { design } = row, items = await madeObjects(design)
        if (mine !== generation) return
        tools.use("select")
        const group = new Group(items, { kind: "group", name: design.name || t("ai") } as Partial<GroupProps>)
        const s = Math.min(editor.page.width / group.width, editor.page.height / group.height) * .7
        group.set({ scaleX: s, scaleY: s })
        editor.centre(group)
        if (at) group.set({ left: group.left + at.x - editor.page.width / 2, top: group.top + at.y - editor.page.height / 2 })
        group.setCoords()
        editor.add(group)
        toast(t("aiPlaced"))
        foldOnPhone()
    }

    async function makeDesign() {
        const prompt = ai.prompt.trim()
        if (!prompt || ai.busy) return
        const stop = ai.busy = new AbortController(), timer = setTimeout(() => stop.abort("slow"), 180000)
        refreshAI()
        try {
            const design = await askDesign({ key: ai.key, model: ai.model, prompt, signal: stop.signal })
            ai.made = [{ id: crypto.randomUUID?.() ?? String(Date.now()), prompt, design }, ...ai.made].slice(0, 60)
            await saveMade(ai.made).catch(() => toast(t("storageFailed")))
        } catch (error) {
            const code = stop.signal.aborted ? stop.signal.reason === "slow" ? "slow" : null : (error as Error).message
            if (code) toast(t(({ key: "aiKeyWrong", credit: "aiCredit", offline: "aiOffline", answer: "aiAnswer", slow: "aiSlow" } as Record<string, string>)[code] ?? "aiBusy"))
        } finally {
            clearTimeout(timer)
            ai.busy = null
            refreshAI()
        }
    }

    const refreshAI = () => { if (state.panel === "ai") drawPanel() }

    function madeCards() {
        return ai.made.map(row => {
            const image = h("img", { alt: "" })
            madePicture(row).then(src => { image.src = src }).catch(() => {})
            return h("div", { class: "made" },
                h("button", { class: "photo", type: "button", title: row.prompt, "aria-label": row.design.name || row.prompt, draggable: "true",
                    ondragstart: e => e.dataTransfer!.setData("text/x-made", row.id), onclick: () => placeMade(row) }, image),
                button("x", t("remove"), async () => {
                    ai.made = ai.made.filter(r => r !== row)
                    refreshAI()
                    await saveMade(ai.made).catch(() => {})
                }))
        })
    }

    async function useDesign(design: Design) {
        const mine = ++generation
        await Promise.all([...new Set(design.items.map(i => (i as TextRow).font).filter(Boolean))].map(f => fontReady(f)))
        if (mine === generation) startDesign(design, design.items)
    }

    const newPage = (width: number, height: number) => startDesign({ width, height, background: "#ffffff" })

    // The design that was open goes to My designs. Only if that fails can Undo bring it back here.
    async function startDesign({ width, height, background }: { width: number; height: number; background: Background }, items: Row[] = [], keep = true) {
        const turn = ++generation
        // Another design or page is just being put there: wait, or it would land on top of the new one.
        while (editor.restoring) { await editor.busy.catch(() => {}); if (turn !== generation) return }
        tools.use("select")
        // Undo reaches back to the earlier design only if it could not be kept.
        let saved: boolean | void = false, lost = false
        if (keep && (unsaved || editor.timer || editor.objects.length || editor.pages.length > 1)) {
            try { await flushShown(); saved = await keepDesign() } catch { lost = true }
            if (turn !== generation) return
        }
        const old = { id: designId, title: editor.title ?? "" }
        editor.canvas.discardActiveObject()
        editor.canvas.remove(...editor.objects)
        Object.assign(editor.page, { width, height, background })
        delete editor.page.guides
        editor.pages = []
        editor.pageIndex = 0
        for (const row of items) editor.add(designObject(row), { select: false, commit: false })
        designId = newId()
        editor.title = ""
        document.querySelector<HTMLInputElement>("#top .title")!.value = ""
        editor.commit()
        editor.emit("pages", { all: true })
        editor.fit()
        const first = untouched = editor.history[editor.cursor]
        untouchedTitle = ""
        replaced = lost ? { first, old, now: { id: designId, title: "" } } : null
        if (lost) toast(t("replaceDesign"))
        else {
            editor.forgetBefore(first)
            history()
            if (saved) toast(t("keptDesign"))
        }
        foldOnPhone()
    }

    async function addText(kind: string) {
        const p = editor.page.width
        const set = ({ heading: [.1, 700], subheading: [.058, 700], body: [.034, 400] } as Record<string, [number, number]>)[kind]
        await fontReady("Inter")
        tools.use("select")
        const o = editor.text(t(kind), { fontSize: Math.round(p * set[0]), fontWeight: set[1], fontFamily: "Inter", width: p * .7 })
        editor.add(editor.centre(o))
    }

    // In the Photos menu: works on the chosen photo, or asks for one.
    function backgroundPart(): Child[] {
        if (cutting) return [
            h("div", { class: "cutting", role: "status" }, h("span", { class: "spinner" }), h("span", {}, t(cutting.state === "loading" ? "removerLoading" : "removerWorking"))),
            h("button", { class: "plain wide", type: "button", onclick: () => cutting?.stop.abort() }, svg("x"), t("cancel"))
        ]
        const o = editor.active
        return [
            h("button", { class: "plain wide", type: "button", onclick: () => {
                if (o instanceof Photo && o.kind === "image") return void cutBackground(o)
                photoTarget = null
                cutNext = true
                $("photos")!.click()
            } }, svg("image-minus"), t("removeBackground")),
            h("p", { class: "hint" }, t("removeBackgroundHint"))
        ]
    }

    async function cutBackground(o: Photo) {
        if (cutting || !o.uid) return
        editor.flushAdjust()
        const uid = o.uid, asset = o.assetId, el = o._originalElement, mine = generation, stop = new AbortController()
        const show = () => { if (state.panel === "photos") drawPanel() }
        cutting = { uid, state: "loading", stop }
        show()
        try {
            const w = ("naturalWidth" in el && el.naturalWidth) || el.width, high = ("naturalHeight" in el && el.naturalHeight) || el.height
            const mask = await removeBackground(el, w, high, s => { if (cutting) { cutting.state = s; show() } }, stop.signal)
            await editor.busy.catch(() => {})
            if (mine !== generation) return
            if (!await editor.cutBackgroundById(uid, asset, mask, () => mine === generation)) return
            toast(t("removerDone"))
        } catch (error) {
            if ((error as Error).name !== "AbortError") { console.warn(error); toast(t((error as Error).message === "missing" ? "removerMissing" : "removerFailed")) }
        } finally {
            cutting = null
            show()
        }
    }

    async function addPhotos(files: File[] | FileList, at?: XY | null) {
        const cut = cutNext
        cutNext = false
        tools.use("select")
        let offset = 0
        const mine = generation
        for (const file of files) {
            try {
                const src = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader()
                    reader.onload = () => resolve(reader.result as string)
                    reader.onerror = reject
                    reader.readAsDataURL(file)
                })
                const image = await editor.image(src, { name: file.name?.replace(/\.[^.]+$/, "") || t("image") })
                if (mine !== generation) return
                placePhoto(image, at && { x: at.x + offset, y: at.y + offset })
                offset += editor.page.width * .03
                if (cut) await cutBackground(image as Photo)
            } catch {
                toast(t("photoFailed", file.name || t("image")))
            }
        }
        if (state.panel === "photos") drawPanel()
    }

    async function fillShape(shape: FabricObject, file: File) {
        const mine = generation
        try {
            const src = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader()
                reader.onload = () => resolve(reader.result as string)
                reader.onerror = reject
                reader.readAsDataURL(file)
            })
            if (mine !== generation || !editor.objects.includes(shape)) return
            tools.use("select")
            await editor.photoInShape(shape, src, file.name?.replace(/\.[^.]+$/, "") || t("image"))
        } catch {
            toast(t("photoFailed", file.name || t("image")))
        }
    }

    function placePhoto(image: FabricImage, at?: XY | null) {
        const { scale } = fitRect(image.width, image.height, editor.page.width * .7, editor.page.height * .7)
        image.scale(scale)
        editor.centre(image)
        if (at) image.set({ left: at.x - image.getScaledWidth() / 2, top: at.y - image.getScaledHeight() / 2 })
        editor.add(image)
    }

    function addShape(id: string, at?: XY | null) {
        const w = editor.page.width * .3, open = id === "line" || id === "curve"
        const long = id.startsWith("callout") || id === "arrow-left" || id === "arrow-right" ? .7 : 1
        const o = tools.shapeObject(id, w, open ? w * .5 : w * long)
        tools.use("select")
        editor.centre(o)
        if (at) o.set({ left: at.x - o.width / 2, top: at.y - o.height / 2 })
        editor.add(o)
    }

    // ---- top bar ----
    function drawTop() {
        const dark = document.documentElement.dataset.theme === "dark"
        const undo = button("undo-2", t("undo"), () => editor.step(-1)), redo = button("redo-2", t("redo"), () => editor.step(1))
        const title = h("input", { class: "title", type: "text", maxlength: 80, placeholder: t("untitled"), "aria-label": t("untitled"), value: editor.title ?? "", oninput: e => { editor.title = (e.target as HTMLInputElement).value; saveSoon() } })
        const help: HTMLButtonElement = button("circle-question-mark", t("help"), () => openPopup(help, "help", h("h2", {}, t("help")),
            h("dl", { class: "keys" }, t("keys").flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]))))
        const down: HTMLButtonElement = h("button", { class: "main", type: "button", disabled: downloading, "aria-expanded": "false", onclick: () => openPopup(down, "download", downloadBox()) }, svg("download"), t("download"))
        $("top")!.replaceChildren(
            h("span", { class: "brand" }, t("appName")),
            button("folder-open", t("openProject"), () => $("project")!.click(), { text: "word" }),
            button("save", t("saveProject"), saveProject, { text: "word" }),
            undo, redo, title, help,
            h("button", { class: "icon", type: "button", title: language() === "en" ? "Türkçe" : "English", "aria-label": language() === "en" ? "Türkçe" : "English", onclick: () => changeLanguage(language() === "en" ? "tr" : "en") }, svg("languages"), language() === "en" ? "TR" : "EN"),
            button(dark ? "sun" : "moon", t(dark ? "light" : "dark"), () => setTheme(dark ? "light" : "dark")), down)
        Object.assign(live, { undo, redo, download: down })
        history()
    }

    function history() {
        live.undo!.disabled = !editor.canUndo
        live.redo!.disabled = !editor.canRedo
    }

    function changeLanguage(code: string) {
        setLanguage(code)
        try { localStorage.setItem("language", code) } catch { /* private window */ }
        closePopup()
        thumbs?.forEach((card, i) => { card.lastChild.textContent = t(DESIGNS[i].name) })
        drawAll()
    }

    function drawAll() {
        document.documentElement.lang = language()
        document.title = t("appName")
        $("drop")!.textContent = t("dropHere")
        drawTop()
        drawRail()
        drawPanel()
        drawView()
        drawPages()
        drawBar()
    }

    function setTheme(theme: string) {
        document.documentElement.dataset.theme = theme
        try { localStorage.setItem("theme", theme) } catch { /* private window */ }
        editor.canvas.workspaceColor = theme === "dark" ? "#101413" : "#eef1f0"
        editor.canvas.requestRenderAll()
        drawTop()
        drawRulers()
    }

    // ---- download ----
    const whichPages = (): "this" | "all" => editor.pages.length > 1 ? (state.pages ?? (["pdf", "pptx"].includes(state.type) ? "all" : "this")) : "this"

    function downloadBox() {
        const box = h("div")
        const draw = () => {
            const multi = editor.pages.length > 1
            const scope = whichPages()
            box.replaceChildren(...[
                h("h2", {}, t("fileType")),
                h("div", { class: "choice" }, ["png", "jpg", "webp", "svg", "pdf", "pptx"].map(type => h("button", { type: "button", "aria-pressed": String(state.type === type), onclick: () => { state.type = type; state.pages = null; draw() } }, type.toUpperCase(), h("small", {}, t(type + "Hint"))))),
                multi && h("h2", {}, t("pages")),
                multi && h("div", { class: "choice" }, (["this", "all"] as const).map(mode => h("button", { type: "button", "aria-pressed": String(scope === mode), onclick: () => { state.pages = mode; draw() } }, t(mode === "this" ? "thisPage" : "allPages")))),
                !["svg", "pdf", "pptx"].includes(state.type) && slider(t("scale"), state.scale, .5, 3, .5, v => { state.scale = v }, v => `${Math.round(editor.page.width * v)} × ${Math.round(editor.page.height * v)}`),
                ["jpg", "webp"].includes(state.type) && slider(t("quality"), state.quality, 30, 100, 1, v => { state.quality = v }),
                !["jpg", "pdf", "pptx"].includes(state.type) && check(t("transparent"), state.transparent, v => { state.transparent = v }),
                state.type === "pptx" && check(t("pptxText"), state.editableText, v => { state.editableText = v }),
                state.type === "pptx" && h("p", { class: "hint" }, t("pptxNote")),
                h("button", { class: "main wide", type: "button", disabled: downloading, style: "margin-top:12px", onclick: download }, svg("download"), t("download")),
                h("button", { class: "plain wide", type: "button", style: "margin-top:8px", onclick: copyImage }, svg("clipboard"), t("copyImage"))].filter(Boolean) as HTMLElement[])
        }
        draw()
        return box
    }

    const fileName = () => (editor.title || t("untitled")).replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().slice(0, 80) || "design"

    async function saveBlob(blob: Blob, name: string) {
        // The Linux app saves through its own window; browsers use a normal download.
        // The Android app cannot download by itself: its small Rust part asks where to put the file.
        const shell = (window as NativeWindow).__TAURI__?.core
        if (shell) {
            const data = await dataURL(blob)
            if (await shell.invoke<boolean>("save_file", { name, data: data.slice(data.indexOf(",") + 1) })) toast(t("saved", name))
            return
        }
        const native = (window as NativeWindow).webkit?.messageHandlers?.save
        if (native) {
            const data = await dataURL(blob)
            native.postMessage(JSON.stringify({ name, data: data.slice(data.indexOf(",") + 1) }))
            return
        }
        const url = URL.createObjectURL(blob)
        const a = h("a", { href: url, download: name })
        document.body.append(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 60000)
        toast(t("saved", name))
    }

    function paintWhiteBehind(el: HTMLCanvasElement): void {
        // Put white behind transparent areas so JPG and PDF never turn them black.
        const g = el.getContext("2d")!
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.globalCompositeOperation = "destination-over"
        g.fillStyle = "#ffffff"
        g.fillRect(0, 0, el.width, el.height)
    }

    function picture(type: string, scale: number, transparent: boolean): Promise<Blob> {
        const el = editor.render({ scale, transparent })
        if (type === "image/jpeg") paintWhiteBehind(el)
        return encode(el, type, type === "image/png" ? undefined : state.quality / 100)
    }

    async function pictureOf(index: State, type: string, scale: number, transparent: boolean): Promise<Blob> {
        const el = await editor.renderPage(index, { scale, transparent })
        if (type === "image/jpeg") paintWhiteBehind(el)
        return encode(el, type, type === "image/png" ? undefined : state.quality / 100)
    }

    async function pdfOf(pages: State[], title: string, still: () => void, onPage?: (n: number, total: number) => Promise<void>): Promise<Blob> {
        const pdfPages: PDFPage[] = []
        for (let idx = 0; idx < pages.length; idx++) {
            const i = pages[idx]
            still()
            await onPage?.(idx + 1, pages.length)
            still()
            const p = i.page
            const longest = Math.max(p.width, p.height, 1)
            const scale = longest < 2400 ? 2400 / longest : longest > 5000 ? 5000 / longest : 1
            const el = await editor.renderPage(i, { scale })
            paintWhiteBehind(el)
            const blob = await encode(el, "image/jpeg", .92)
            const jpeg = new Uint8Array(await blob.arrayBuffer())
            const [width, height] = pointsOf(p.width, p.height)
            pdfPages.push({ jpeg, pixelWidth: el.width, pixelHeight: el.height, width, height })
        }
        still()
        return makePDF(pdfPages, title)
    }

    async function pptxOf(pages: State[], title: string, editableText: boolean, still: () => void, onPage?: (n: number, total: number) => Promise<void>): Promise<Blob> {
        const slides = [], first = pages[0].page
        for (let idx = 0; idx < pages.length; idx++) {
            still()
            await onPage?.(idx + 1, pages.length)
            still()
            slides.push(fitSlide(await editor.pageToSlide(pages[idx], editableText), pages[idx].page, first))
            still()
        }
        return makePPTX(slides, first.width, first.height, title, language() === "tr" ? "tr-TR" : "en-US")
    }

    class Cancelled extends Error {}
    let progressMsg: HTMLSpanElement | null = null
    function showProgress(text: string | null, onCancel?: () => void) {
        const box = $("progress")!
        if (!text) {
            box.hidden = true
            box.replaceChildren()
            progressMsg = null
            return
        }
        if (!box.hidden && progressMsg) {
            progressMsg.textContent = text
            return
        }
        progressMsg = h("span", { class: "msg" }, text)
        box.replaceChildren(
            h("span", { class: "spinner" }),
            progressMsg,
            ...(onCancel ? [h("button", { class: "cancel", type: "button", onclick: onCancel }, t("cancel"))] : [])
        )
        box.hidden = false
    }

    let downloading = false
    let lastCapped: [string, string] | null = null
    async function download() {
        if (downloading) return
        downloading = true
        lastCapped = null
        if (live.download) live.download.disabled = true
        const { type } = state
        ;(editor.active as IText | undefined)?.isEditing && (editor.active as IText).exitEditing()
        if (editor.timer) editor.commit()
        const scope = whichPages()
        if (tools.crop) tools.cancelCrop()
        const all = editor.allPages(), indices = scope === "all" ? all : [all[editor.pageIndex]], here = generation
        let cancelled = false
        // Its photos may be gone once another design is open: better no file than one with holes.
        const still = () => { if (cancelled || here !== generation) throw new Cancelled() }
        const base = fileName(), title = editor.title || t("untitled")
        const multi = indices.length > 1
        const tick = () => new Promise<void>(r => setTimeout(r, 0))
        const onCancel = multi ? () => { cancelled = true; showProgress(null) } : undefined
        const step = async (n: number, total: number) => {
            still()
            showProgress(total > 1 ? t("preparingPage", String(n), String(total)) : t("preparingNow"), onCancel)
            await tick()
            still()
        }
        closePopup()
        showProgress(multi ? t("preparingPage", "1", String(indices.length)) : t("preparingNow"), onCancel)
        try {
            await tick()
            still()
            if (type === "pdf") {
                const blob = await pdfOf(indices, title, still, step)
                still()
                return await saveBlob(blob, base + ".pdf")
            }
            if (type === "pptx") {
                const blob = await pptxOf(indices, title, state.editableText, still, step)
                still()
                return await saveBlob(blob, base + ".pptx")
            }
            if (type === "svg") {
                if (indices.length === 1) {
                    const svgText = await editor.pageToSVG(indices[0], state.transparent)
                    still()
                    return await saveBlob(new Blob([svgText], { type: "image/svg+xml" }), base + ".svg")
                }
                const enc = new TextEncoder()
                const files: { name: string; data: Uint8Array }[] = []
                for (let n = 0; n < indices.length; n++) {
                    await step(n + 1, indices.length)
                    files.push({ name: `${base} ${n + 1}.svg`, data: enc.encode(await editor.pageToSVG(indices[n], state.transparent)) })
                    still()
                }
                return await saveBlob(makeZip(files), base + ".zip")
            }
            const mime = type === "jpg" ? "image/jpeg" : "image/" + type
            if (indices.length === 1) {
                const blob = await pictureOf(indices[0], mime, state.scale, state.transparent && type !== "jpg")
                still()
                // A browser that cannot write WebP silently returns PNG.
                return await saveBlob(blob, `${base}.${type === "webp" && blob.type === "image/png" ? "png" : type}`)
            }
            const files: { name: string; data: Uint8Array }[] = []
            for (let n = 0; n < indices.length; n++) {
                await step(n + 1, indices.length)
                const blob = await pictureOf(indices[n], mime, state.scale, state.transparent && type !== "jpg")
                still()
                const ext = type === "webp" && blob.type === "image/png" ? "png" : type
                files.push({ name: `${base} ${n + 1}.${ext}`, data: new Uint8Array(await blob.arrayBuffer()) })
            }
            await saveBlob(makeZip(files), base + ".zip")
        } catch (error) {
            if (!(error instanceof Cancelled)) toast(t("exportFailed"))
        } finally {
            showProgress(null)
            downloading = false
            if (live.download) live.download.disabled = false
            const capped = lastCapped as [string, string] | null // set by an event meanwhile
            if (capped && !cancelled && here === generation) toast(t("exportCapped", ...capped))
            lastCapped = null
        }
    }

    async function copyImage() {
        closePopup()
        if (tools.crop) tools.cancelCrop()
        try {
            const native = (window as NativeWindow).webkit?.messageHandlers?.copy
            const blob = picture("image/png", state.scale, state.transparent)
            if (native) {
                const data = await dataURL(await blob)
                native.postMessage(data.slice(data.indexOf(",") + 1))
            } else await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
            lastCopy = null
            copyToken = null
            toast(t("copied"))
        } catch {
            toast(t("copyFailed"))
        }
    }

    async function saveProject() {
        const name = fileName() + ".json"
        try {
            await saveBlob(new Blob([JSON.stringify(await editor.project())], { type: "application/json" }), name)
        } catch {
            toast(t("exportFailed"))
        }
    }

    // The layers of a Photoshop file as photos and texts on a page of the same size
    async function readPSD(file: File): Promise<{ project: Project; notes: string[] }> {
        const psd = readPSDFile(await file.arrayBuffer()), assets: Record<string, string> = {}, objects: ObjectData[] = [], strange = new Set<string>()
        const families = [...ownFontNames(), ...FONTS.map(f => f[0]), ...availableSystemFonts()]
        for (const l of psd.layers) {
            const middle = new Point(l.left + l.canvas.width / 2, l.top + l.canvas.height / 2)
            let o: FabricObject
            if (l.text) {
                const x = l.text, family = matchFont(x.font, families) ?? "Inter"
                if (x.font && !matchFont(x.font, families)) strange.add(x.font)
                await fontReady(family)
                const made = editor.text(x.content, {
                    fontFamily: family, fontSize: x.size, fill: x.fill, textAlign: x.align, width: 20000, fontWeight: x.bold ? "bold" : "normal", fontStyle: x.italic ? "italic" : "normal",
                    underline: x.underline, linethrough: x.strike, charSpacing: x.spacing, ...(x.line ? { lineHeight: x.line / 1.13 } : {})
                })
                // As wide as its longest line: the line breaks of the file stay
                let longest = 0
                for (let n = 0; n < made._textLines.length; n++) longest = Math.max(longest, made.getLineWidth(n))
                made.set({ width: x.box?.width ?? Math.ceil(longest) + 2 })
                made.initDimensions()
                if (Math.abs(x.angle) > .05) made.rotate(x.angle)
                if (x.box) made.setPositionByOrigin(new Point(x.box.x, x.box.y), "left", "top")
                else made.setPositionByOrigin(middle, "center", "center")
                o = made
            } else {
                const src = l.canvas.toDataURL("image/png"), photo = await editor.image(src, { name: l.name || t("image"), left: l.left, top: l.top })
                assets[photo.assetId!] = src
                o = photo
            }
            o.set({ opacity: l.opacity, visible: !l.hidden, globalCompositeOperation: l.blend })
            if (l.name) o.name = l.name
            objects.push(editor.pack(o))
        }
        const notes: string[] = []
        if (psd.lost.length) notes.push(t("psdLost", String(psd.lost.length)))
        if (strange.size) notes.push(t("psdFonts", [...strange].slice(0, 4).join(", ")))
        const page = { width: psd.width, height: psd.height, background: null, grid: false } as State["page"]
        return { project: { app: "tasarim-atolyesi", format: 1, title: file.name.replace(/\.psd$/i, ""), page, objects, assets }, notes }
    }

    async function openPSD(file: File) {
        const turn = ++generation
        showProgress(t("psdOpening"))
        await new Promise(r => setTimeout(r, 30))
        try {
            const { project, notes } = await readPSD(file)
            if (turn !== generation) return
            await openData(project)
            if (notes.length) toast(notes.join(" "))
        } catch (error) {
            console.warn(error)
            if (turn === generation) toast(t("psdFailed"))
        } finally { showProgress(null) }
    }

    async function openProject(file: File) {
        if (isPSD(file.name)) return openPSD(file)
        try {
            const turn = ++generation, text = await file.text()
            if (turn === generation) await openData(await readProject(text))
        } catch (error) {
            toast(error instanceof Mistake ? error.message : t("openFailed"))
        }
    }

    // ---- simple design files and the incursion command ----
    class Mistake extends Error {}

    // A project file as it is, or a simple design file made into one.
    async function readProject(text: string, notes: string[] = []): Promise<Project> {
        const raw = JSON.parse(text)
        if (!isSimple(raw)) return raw
        let design
        try { design = readSimple(raw) } catch (error) { throw new Mistake((error as Error).message) }
        const used = new Set(design.pages.flatMap(p => p.items.map(i => i.row.type === "text" ? i.row.font : "")).filter(Boolean))
        await Promise.all([...used].map(f => fontReady(f)))
        const assets: Record<string, string> = {}, states: State[] = []
        for (const [n, { width, height, background, items }] of design.pages.entries()) {
            const objects: ObjectData[] = []
            for (const { row, angle, opacity } of items) {
                let o: FabricObject
                if (row.type === "photo") {
                    const photo = await editor.image(row.src, { name: t("image") }).catch(() => { throw new Mistake("a photo could not be read") })
                    // With both sides given the photo fills the box and what sticks out is cut off.
                    const h = row.h ?? row.w * photo.height / photo.width, s = Math.max(row.w / photo.width, h / photo.height)
                    const cut = { width: row.w / s, height: h / s }
                    photo.set({ cropX: (photo.width - cut.width) / 2, cropY: (photo.height - cut.height) / 2, ...cut, scaleX: s, scaleY: s, left: row.x, top: row.y })
                    assets[photo.assetId!] = row.src
                    o = photo
                } else o = row.type === "text" && row.size === undefined ? boxText(row) : designObject(row)
                if (row.type === "text") {
                    const words = JSON.stringify(row.content.slice(0, 30)), page = `page ${n + 1}: the text ${words}`
                    if (o.width > row.width + 1) notes.push(`${page} has a word wider than its box (${Math.ceil(o.width)} instead of ${row.width})`)
                    if (o.left < 0 || o.top < 0 || o.left + o.width > width + 1 || o.top + o.height > height + 1) notes.push(`${page} goes over the edge of the page (it is ${Math.ceil(o.width)} x ${Math.ceil(o.height)})`)
                }
                o.set({ opacity })
                if (angle) o.rotate(angle)
                objects.push(editor.pack(o))
            }
            states.push({ page: { width, height, background, grid: false } as State["page"], objects })
        }
        return { app: "tasarim-atolyesi", format: states.length > 1 ? 2 : 1, title: design.title, ...states[0], ...(states.length > 1 ? { more: states.slice(1) } : {}), assets }
    }

    // For the Linux window: opens the text of a design file. The answer is empty, or what is wrong with the file.
    async function openText(text: string): Promise<string> {
        try {
            const turn = ++generation, project = await readProject(text)
            if (turn === generation) await openData(project)
            return ""
        } catch (error) {
            const words = error instanceof Mistake ? error.message : t("openFailed")
            toast(words)
            return words
        }
    }

    // For the incursion command: a design file in, finished files out (base64). Pictures give one file for each page.
    async function convert(text: string, type: string, scale: number, transparent: boolean): Promise<string> {
        const notes: string[] = []
        try {
            await openData(await readProject(text, notes))
            const pages = editor.allPages(), title = editor.title || t("untitled"), still = () => {}, blobs: Blob[] = []
            if (type === "json") blobs.push(new Blob([JSON.stringify(await editor.project())]))
            else if (type === "pdf") blobs.push(await pdfOf(pages, title, still))
            else if (type === "pptx") blobs.push(await pptxOf(pages, title, true, still))
            else for (const page of pages) {
                blobs.push(type === "svg" ? new Blob([await editor.pageToSVG(page, transparent)]) : await pictureOf(page, type === "jpg" ? "image/jpeg" : "image/" + type, scale, transparent && type !== "jpg"))
            }
            if (type === "webp" && blobs[0].type !== "image/webp") throw new Mistake("WebP cannot be written here, use PNG or JPG")
            const files = []
            for (const blob of blobs) { const data = await dataURL(blob); files.push(data.slice(data.indexOf(",") + 1)) }
            return JSON.stringify({ files, notes })
        } catch (error) {
            return JSON.stringify({ problem: error instanceof Mistake ? error.message : error instanceof SyntaxError ? "not a JSON file: " + error.message : t("openFailed") })
        }
    }

    // `known`: it comes from My designs, so there is no need to write it again.
    async function openData(project: Project | undefined, id = newId(), known = false) {
        const mine = ++generation
        const families = new Set<string>()
        const walkStyles = (node: unknown) => {
            if (!node || typeof node !== "object") return
            const rec = node as Record<string, unknown>
            if (typeof rec.fontFamily === "string") families.add(rec.fontFamily)
            for (const v of Object.values(rec)) if (v && typeof v === "object") walkStyles(v)
        }
        const visit = (o: ObjectData) => {
            if (typeof o?.fontFamily === "string") families.add(o.fontFamily)
            if (o?.styles) walkStyles(o.styles)
            if (Array.isArray(o?.objects)) o.objects.forEach(visit)
        }
        project?.objects?.forEach?.(visit)
        if (Array.isArray(project?.more)) project.more.forEach(p => p?.objects?.forEach?.(visit))
        if (project?.app !== "tasarim-atolyesi") throw new Error("format")
        if (project.fonts) await importOwnFonts(project.fonts, families)
        await Promise.all([...families].map(f => fontReady(String(f))))
        if (mine !== generation) return
        if (tools.crop) tools.cancelCrop()
        // There is no Undo back to the design that was open. If it cannot be kept, say so and open the new one only when asked again.
        try { await flushShown() } catch {
            const now = editor.history[editor.cursor]
            if (refused !== now) { refused = now; return toast(t("openWouldLose")) }
        }
        if (mine !== generation || !await editor.open(project, () => mine === generation)) return
        designId = id
        untouched = known ? editor.history[editor.cursor] : null
        untouchedTitle = editor.title ?? ""
        replaced = null
        if (known) {
            clearTimeout(saving!)
            saving = null
            unsaved = false
            setCurrent(id).catch(() => {})
        }
        drawTop()
        if (state.panel === "text") drawPanel()
        drawRulers()
    }

    // ---- My designs: every design is kept on this device by itself ----
    let saving: ReturnType<typeof setTimeout> | null = null
    let unsaved = false // something changed that is not on the disk yet, or could not be written
    function saveSoon() {
        unsaved = true
        clearTimeout(saving!)
        saving = setTimeout(() => {
            // Not in the middle of a movement
            if ((editor.canvas as CanvasWithTransform)._currentTransform) return saveSoon()
            // With many large photos writing takes longer than a pause between two changes
            if (writing) return saveSoon()
            keepDesign().catch(() => { if (!live.warned) { live.warned = true; toast(t("storageFailed")) }; retry() })
        }, 800)
    }

    // The disk may have room again later
    const retry = () => setTimeout(() => { if (unsaved && !saving) saveSoon() }, 20000)

    // Reads the page at once, so it may change right after this call. An empty page is not worth a place in the list.
    let writing = 0
    let first: { page: State; picture: string } | null = null // the small picture of page 1 while another page is open
    async function keepDesign() {
        clearTimeout(saving!)
        saving = null
        const id = designId
        const changed = editor.history[editor.cursor] !== untouched || editor.timer || (editor.active as IText | undefined)?.isEditing || (editor.title ?? "") !== untouchedTitle
        const listed = mine.some(card => card.id === id)
        if (!changed && listed) return true
        const hasContent = editor.objects.length > 0 || editor.pages.length > 1 || editor.pages.some(p => p.objects.length > 0)
        if (!listed && (!hasContent || !changed)) return false
        const project = editor.project({ includeFonts: false })
        const { width, height } = editor.pages[0]?.page ?? editor.page
        const pageCount = editor.pages.length
        const thumbScale = 300 / Math.max(width, height)
        const firstText = editor.pageIndex === 0
            ? editor.objects.find(o => o instanceof IText)?.text
            : editor.pages[0]?.objects.map(o => o.text).find((v): v is string => typeof v === "string")
        const words = firstText?.replace(/\s+/g, " ").trim().slice(0, 40)
        const fonts = Object.keys(exportOwnFonts(editor.fontFamilies()))
        const keptTitle = editor.title ?? ""
        const baseCard = { id, ...(fonts.length ? { fonts } : {}), title: editor.title || words || "", width, height, time: Date.now(), pages: pageCount }
        const firstPage = editor.pages[0]
        const cardOrPromise: Card | Promise<Card> = editor.pageIndex === 0
            ? { ...baseCard, picture: editor.render({ scale: thumbScale }).toDataURL("image/webp", .85) }
            : first && first.page === editor.pages[0] ? { ...baseCard, picture: first.picture }
            : editor.renderPage(0, { scale: thumbScale }).then(el => { const picture = el.toDataURL("image/webp", .85); first = { page: firstPage, picture }; return { ...baseCard, picture } })
        unsaved = false
        const step = editor.history[editor.cursor]
        writing++
        try { await saveDesign(cardOrPromise, project) } catch (error) { unsaved = true; throw error } finally { writing-- }
        // What is on the disk needs no second writing
        if (!unsaved && id === designId) { untouched = step; untouchedTitle = keptTitle }
        const card = await cardOrPromise
        mine = [card, ...mine.filter(c => c.id !== id)]
        refreshMine()
        return true
    }

    // Before the window closes: finish what is being written and wait until it is on the disk.
    async function flush(): Promise<void> {
        const text = editor.active as IText | undefined
        if (text?.isEditing) text.exitEditing()
        await editor.busy.catch(() => {})
        if (editor.timer || editor.adjustTimer) editor.commit()
        if (unsaved) await keepDesign()
        await allSaved()
    }

    async function flushShown(): Promise<void> {
        const slow = setTimeout(() => toast(t("savingNow")), 400)
        try { await flush() } finally { clearTimeout(slow) }
    }

    // The Linux window asks this when it is closed, and stays open when the answer is a problem.
    async function closing(): Promise<string> {
        try {
            await flushShown()
            return ""
        } catch {
            return JSON.stringify({ title: t("notSavedTitle"), body: t("notSavedBody"), stay: t("stay"), leave: t("closeAnyway") })
        }
    }

    const refreshMine = () => { if (state.panel === "mine") drawPanel() }

    async function openMine(id: string) {
        if (id === designId) return foldOnPhone()
        try {
            const turn = ++generation, project = await loadDesign(id)
            if (turn !== generation) return // something else was chosen meanwhile
            await openData(project, id, true)
            foldOnPhone()
        } catch {
            toast(t("mineFailed"))
        }
    }

    async function removeMine(id: string) {
        if (asked !== id) { asked = id; return refreshMine() }
        asked = null
        if (id === designId) {
            clearTimeout(saving!)
            await startDesign({ ...editor.page, background: "#ffffff" }, [], false)
        }
        try {
            await deleteDesign(id)
            mine = mine.filter(card => card.id !== id)
        } catch {
            toast(t("storageFailed"))
        }
        refreshMine()
    }

    function mineCards() {
        const day = new Intl.DateTimeFormat(language(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
        return mine.map(card => h("div", { class: "made" },
            h("button", { class: "card", type: "button", "aria-current": card.id === designId ? "true" : null, onclick: () => openMine(card.id) },
                h("img", { src: card.picture, alt: "" }), h("span", {}, card.title || t("untitled"), h("small", {}, (card.id === designId ? t("openNow") : day.format(card.time)) + ((card.pages ?? 1) > 1 ? ` · ${t("pageCount", String(card.pages))}` : "")))),
            asked === card.id
                ? h("button", { class: "sure", type: "button", onclick: () => removeMine(card.id) }, t("sureDelete"))
                : button("x", t("remove"), () => removeMine(card.id))))
    }

    // Designs in the list keep only the name of an own font.
    const fontUse = (font: string): string => {
        const n = mine.filter(card => card.fonts?.includes(font)).length
        return n ? t("fontInUse", String(n)) : ""
    }

    // ---- left side ----
    const PANELS: [string, string][] = [["mine", "images"], ["templates", "layout-template"], ["text", "type"], ["photos", "image"], ["shapes", "shapes"], ["draw", "brush"], ["layers", "layers"], ["ai", "sparkles"], ["page", "file"]]

    function drawRail() {
        $("rail")!.replaceChildren(...PANELS.map(([id, name], i) => h("button", { type: "button", "aria-pressed": String(state.panel === id), title: `${t(id)} (Ctrl + ${i + 1})`, "aria-keyshortcuts": `Control+${i + 1}`, onclick: () => showPanel(state.panel === id ? null : id) }, svg(name), t(id))))
    }

    function showPanel(id: string | null) {
        const hidden = !state.panel !== !id
        // Leaving the Draw panel puts the pencil down, so objects can be grabbed again.
        if (["draw", "shapes"].includes(state.panel!) && id !== state.panel && tools.name !== "select") tools.use("select")
        if (id === "shapes" && state.drawShapes) tools.use("shape")
        state.panel = id
        asked = null
        askedFont = null
        if (id === "mine") keepDesign().catch(() => {})
        if (id === "draw" && tools.name === "select") tools.use("draw")
        drawRail()
        drawPanel()
        if (hidden) editor.resize()
    }

    // On a phone the menu covers half of the page: put it away once something is chosen.
    const foldOnPhone = () => { if (matchMedia("(max-width: 720px)").matches) showPanel(null) }

    const panels: Record<string, () => Child[]> = {
        mine: () => [
            h("button", { class: "main wide", type: "button", onclick: () => showPanel("templates") }, svg("plus"), t("newDesign")),
            h("h2", {}, t("mine")),
            mine.length ? h("div", { class: "grid" }, mineCards()) : h("p", { class: "hint" }, t("mineNone")),
            h("p", { class: "hint" }, t("mineStays"))
        ],
        templates: () => [
            h("h2", {}, t("designs")), ...designGroups(),
            h("h2", {}, t("startBlank")),
            h("div", { class: "sizes" }, SIZES.map(([name, w, ht]) => h("button", { type: "button", onclick: () => newPage(w, ht) }, t(name), h("small", {}, `${w} × ${ht}`)))),
            h("h2", {}, t("pageShape")), ...ratioPart((w, ht) => newPage(w, ht)),
            h("h2", {}, t("customSize")), sizeForm(t("create"), newPage)
        ],
        text: () => {
            const own = ownFontNames()
            return [
                ...([["heading", "addHeading", 26, 700], ["subheading", "addSubheading", 19, 700], ["body", "addBody", 14, 400]] as [string, string, number, number][]).map(([kind, label, size, weight]) =>
                    h("button", { class: "bigtext", type: "button", style: `font-size:${size}px;font-weight:${weight}`, onclick: () => addText(kind) }, t(label))),
                h("button", { class: "plain wide", type: "button", onclick: () => $("fonts")!.click() }, svg("upload"), t("addOwnFont")),
                h("p", { class: "hint" }, t("textHint")),
                own.length > 0 && h("h2", {}, t("myFonts")),
                ...own.map(f => h("div", { class: "font-row" },
                    h("button", { class: "bigtext", type: "button", style: `font-family:"${f}";font-size:20px`, onclick: async () => {
                        await fontReady(f)
                        tools.use("select")
                        editor.add(editor.centre(editor.text(f, { fontFamily: f, fontWeight: 400, fontSize: Math.round(editor.page.width * .09), width: editor.page.width * .8 })))
                    } }, f),
                    askedFont === f
                        ? h("button", { class: "sure", type: "button", title: fontUse(f), onclick: async () => { askedFont = null; await removeOwnFont(f); editor.measureTexts(); drawPanel(); drawBar() } }, t("sureDelete"))
                        : button("x", t("remove"), () => { askedFont = f; if (fontUse(f)) toast(fontUse(f)); drawPanel() }))),
                h("h2", {}, t("textStyles")),
                ...FONTS.map(([f, bold]) => h("button", { class: "bigtext", type: "button", style: `font-family:"${f}";font-size:22px;font-weight:${bold ? 700 : 400}`, onclick: async () => {
                    await fontReady(f)
                    tools.use("select")
                    editor.add(editor.centre(editor.text(f, { fontFamily: f, fontWeight: bold ? 700 : 400, fontSize: Math.round(editor.page.width * .09), width: editor.page.width * .8 })))
                } }, f))
            ]
        },
        photos: () => [
            h("button", { class: "main wide", type: "button", onclick: () => { photoTarget = null; cutNext = false; $("photos")!.click() } }, svg("plus"), t("choosePhoto")),
            h("p", { class: "hint" }, t("photoHint")),
            ...backgroundPart(),
            editor.assets.size > 0 && h("h2", {}, t("inDesign")),
            h("div", { class: "grid" }, usedPhotos().map(src => h("button", { class: "photo", type: "button", "aria-label": t("image"), onclick: async () => { tools.use("select"); placePhoto(await editor.image(src)) } }, h("img", { src, alt: "" }))))
        ],
        shapes: () => {
            const o = tools.options
            return [
                h("p", { class: "hint", style: "margin-top:0" }, t("shapeHint")),
                h("div", { class: "grid four" }, SHAPES.map(id => {
                    const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path")
                    const open = id === "line" || id === "curve"
                    drawing.setAttribute("viewBox", "0 0 40 40")
                    path.setAttribute("d", shapePath(id, 40, 40))
                    path.setAttribute("fill", open || !o.fill ? "none" : "currentColor")
                    if (open || !o.fill) { path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "3") }
                    drawing.append(path)
                    return h("button", {
                        class: "tile", type: "button", title: t(id), "aria-label": t(id), draggable: "true",
                        "aria-pressed": String(state.drawShapes && tools.name === "shape" && o.shape === id),
                        ondragstart: e => e.dataTransfer!.setData("text/x-shape", id),
                        onclick: () => { if (!state.drawShapes) return addShape(id); o.shape = id; tools.use("shape"); drawPanel() }
                    }, drawing)
                })),
                check(t("drawShapes"), state.drawShapes, v => { state.drawShapes = v; tools.keepShape = v; tools.use(v ? "shape" : "select"); drawPanel() }),
                h("button", { class: "plain wide", type: "button", onclick: () => { tools.use("polygon"); toast(t("polygonHint")) } }, svg("pentagon"), t("customShape")),
                h("div", { class: "row", style: "justify-content:flex-start;gap:18px" },
                    check(t("fillShape"), o.fill, v => { o.fill = v; if (!v) o.outline = true; drawPanel() }), check(t("outline"), o.outline || !o.fill, v => { o.outline = v; if (!v) o.fill = true; drawPanel() })),
                (o.outline || !o.fill) && slider(t("outlineSize"), o.size, 1, 80, 1, v => { o.size = v }),
                ...colorPart()
            ]
        },
        draw: () => {
            const o = tools.options
            return [
                h("h2", {}, t("brushes")),
                h("div", { class: "grid four" }, BRUSHES.map(b => h("button", { class: "tool", type: "button", "aria-pressed": String(tools.name === "draw" && o.brush === b), onclick: () => { o.brush = b; tools.use("draw"); drawPanel() } }, svg(BRUSH_ICONS[b]), t(b)))),
                slider(t("size"), o.size, 1, 200, 1, v => { o.size = v }), slider(t("opacity"), Math.round(o.opacity * 100), 5, 100, 5, v => { o.opacity = v / 100 }, v => v + "%"),
                h("h2", {}, t("tools")),
                h("div", { class: "grid four" }, TOOLS.map(([id, name]) => h("button", { class: "tool", type: "button", "aria-pressed": String(tools.name === id), onclick: () => tools.use(id) }, svg(name), t(id)))),
                tools.name === "erase" && check(t("eraseAll"), o.eraseAll, v => { o.eraseAll = v }),
                tools.name === "erase" && h("p", { class: "hint" }, t("eraseAllHint")),
                tools.name === "fill" && slider(t("tolerance"), o.tolerance, 0, 150, 5, v => { o.tolerance = v }),
                ...(tools.name === "gradient" ? [h("h2", {}, t("gradient")), h("p", { class: "hint" }, t("gradientHint")), gradientPart(() => o.blend, spec => { if (typeof spec !== "string") o.blend = spec }, "")]
                    : [...colorPart(), t("rightClick") && h("p", { class: "hint" }, t("rightClick"))])
            ]
        },
        ai: () => {
            if (!ai.key) {
                const field = h("input", { type: "password", autocomplete: "off", placeholder: "sk-or-…", "aria-label": t("aiKey"), required: true })
                return [
                    h("h2", {}, t("aiTitle")), h("p", { class: "hint" }, t("aiAbout")), h("p", { class: "hint" }, t("aiGetKey")),
                    h("form", { class: "stack", onsubmit: e => { e.preventDefault(); ai.key = field.value.trim(); remember("openrouter-key", ai.key); drawPanel() } }, field, h("button", { class: "main wide", type: "submit" }, t("aiSaveKey"))),
                    h("p", { class: "hint" }, t("aiKeyStays")),
                    ai.made.length > 0 && h("h2", {}, t("aiMade")), h("div", { class: "grid" }, madeCards())
                ]
            }
            const words = h("textarea", { rows: 3, maxlength: 1000, placeholder: t("aiExample"), "aria-label": t("aiTitle"), value: ai.prompt, oninput: e => { ai.prompt = (e.target as HTMLTextAreaElement).value },
                onkeydown: e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); makeDesign() } } })
            return [
                h("h2", {}, t("aiTitle")),
                h("form", { class: "stack", onsubmit: e => { e.preventDefault(); makeDesign() } }, words,
                    ai.busy ? h("button", { class: "plain wide", type: "button", onclick: () => ai.busy?.abort() }, h("span", { class: "spin" }), t("aiWorking")) : h("button", { class: "main wide", type: "submit" }, svg("sparkles"), t("aiMake"))),
                h("p", { class: "hint" }, t("aiPrivate")),
                h("h2", {}, t("aiMade")),
                ai.made.length ? h("div", { class: "grid" }, madeCards()) : h("p", { class: "hint" }, t("aiNone")),
                h("h2", {}, t("aiSettings")),
                h("select", { class: "wide", "aria-label": t("aiModel"), onchange: e => { ai.model = (e.target as HTMLSelectElement).value; remember("ai-model", ai.model) } }, AI_MODELS.map(([id, name]) => h("option", { value: id, selected: id === ai.model }, name))),
                h("button", { class: "plain wide", type: "button", style: "margin-top:8px", onclick: () => { ai.busy?.abort(); ai.key = ""; remember("openrouter-key", ""); drawPanel() } }, t("aiForget"))
            ]
        },
        layers: () => [
            check(t("layerMode"), editor.layerMode, v => editor.setLayerMode(v)),
            h("p", { class: "hint" }, t("layerModeHint")), h("div", { id: "list" }, layerRows())
        ],
        page: () => [
            h("h2", {}, t("pages")),
            h("div", { class: "page-grid" }, pageButtons()),
            h("button", { class: "plain wide", type: "button", onclick: pageAct(() => editor.addPage()) }, svg("file-plus"), t("addPage")),
            pageActions(),
            h("h2", {}, t("pageShape")), ...ratioPart((w, ht) => { editor.resizePage(w, ht); drawPanel() }, editor.page),
            h("h2", {}, t("pageSize")), sizeForm(t("done"), (width, height) => { editor.resizePage(width, height); drawPanel() }, editor.page),
            h("h2", {}, t("pageColor")),
            h("div", { class: "row" }, colorInput(t("pageColor"), editor.page.background, c => editor.setPage({ background: c })), h("button", { class: "plain", type: "button", onclick: () => { editor.setPage({ background: null }); drawPanel() } }, t("noBackground"))),
            palette(c => { editor.setPage({ background: c }); drawPanel() }, () => hexOf(editor.page.background)),
            h("h2", {}, t("gradient")), gradientPart(() => editor.page.background, spec => { editor.setPage({ background: spec }); drawPanel() }),
            h("h2", {}, t("helpers")),
            check(t("grid"), editor.page.grid, v => editor.setPage({ grid: v })),
            check(t("snap"), editor.snapping, v => { editor.snapping = v }),
            check(t("ruler"), editor.showRuler, v => editor.setRuler(v)),
            guideControls()
        ]
    }

    function drawPanel() {
        const panel = $("panel")!, top = panel.scrollTop, same = panel.dataset.name === state.panel
        panel.hidden = !state.panel
        if (!state.panel) return
        panel.dataset.name = state.panel
        panel.replaceChildren(h("button", { class: "fold", type: "button", "aria-label": t("hideMenu"), onclick: () => showPanel(null) }, svg("chevron-down"), t("hideMenu")), ...panels[state.panel]().filter(Boolean) as (Node | string)[])
        panel.scrollTop = same ? top : 0
        if (state.panel === "page") refreshPageThumbs()
    }

    // Ready page shapes, and a field for any other one. `now` is the page that changes, or nothing for a new page.
    function ratioPart(action: (w: number, h: number) => void, now: Page | null = null) {
        const short = now ? Math.min(now.width, now.height) : 1080
        const field = h("input", { type: "text", inputmode: "text", placeholder: "21:9", "aria-label": t("otherShape"), size: 6, maxlength: 12 })
        return [
            h("div", { class: "grid four" }, RATIOS.map(name => {
                const [w, ht] = ratioSize(name, short)!, s = 26 / Math.max(w, ht)
                return h("button", { class: "tool", type: "button", "aria-pressed": String(Boolean(now) && Math.abs(now!.width / now!.height - w / ht) < .005), onclick: () => action(w, ht) },
                    h("span", { class: "shape" }, h("i", { style: `width:${w * s}px;height:${ht * s}px` })), name)
            })),
            h("form", { class: "row", onsubmit: e => { e.preventDefault(); const size = ratioSize(field.value, short); size ? action(...size) : toast(t("shapeWrong")) } }, h("span", {}, t("otherShape")), field, h("button", { class: "plain", type: "submit" }, t("done")))
        ]
    }

    function sizeForm(label: string, action: (w: number, h: number) => void, now: { width: number; height: number } = { width: 1200, height: 800 }) {
        const field = (key: string, value: number) => h("label", { class: "row" }, t(key), h("input", { type: "number", min: 16, max: 8000, value: Math.round(value), required: true }))
        const w = field("width", now.width) as SizeField, ht = field("height", now.height) as SizeField
        return h("form", { onsubmit: e => { e.preventDefault(); action(...[w, ht].map(x => Math.min(8000, Math.max(16, Math.round(Number(x.lastChild.value) || 16)))) as [number, number]) } }, w, ht,
            h("button", { class: "plain wide", type: "submit", style: "margin-top:6px" }, label))
    }

    // Ready colours; for the ones in use also every colour with its place, the angle and the turns. `off` names the button that takes the gradient away.
    function gradientPart(read: () => unknown, apply: (spec: Blend | string) => void, off = t("oneColor")) {
        const box = h("div")
        const css: Record<Direction, string> = { down: "to bottom", right: "to right", "down-right": "to bottom right", "up-right": "to top right", out: "" }
        const icons: Record<Direction, string> = { down: "arrow-down", right: "arrow-right", "down-right": "arrow-down-right", "up-right": "arrow-up-right", out: "circle-dot" }
        const wrap = (deg: number) => ((deg % 360) + 360) % 360
        const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
        const samePreset = (b: Blend | null, colors: string[]) => {
            if (!b) return false
            const list = stopsOf(b)
            return list.length === colors.length && list.every((s, i) => s.color.toLowerCase() === colors[i].toLowerCase() && Math.abs(s.at - i / (colors.length - 1)) < 1e-6)
        }
        const draw = () => {
            const now = cleanBlend(gradientOf(read()))
            let direction: Direction = now?.direction ?? "down"
            let angle = now?.angle
            // Keep rows in DOM order while editing so sorting does not retarget a focused input.
            const stops: Stop[] = now ? stopsOf(now).map(s => ({ ...s })) : []
            const turns: Turn[] = now?.turns ? now.turns.map(turn => ({ ...turn })) : []
            const build = (): Blend | null => {
                if (!stops.length) return null
                const sorted = stops.map(s => ({ ...s })).sort((a, b) => a.at - b.at)
                const twoPlain = sorted.length === 2 && sorted[0].at === 0 && sorted[1].at === 1
                return cleanBlend({
                    from: sorted[0].color,
                    to: sorted[sorted.length - 1].color,
                    direction,
                    ...(twoPlain ? {} : { stops: sorted }),
                    ...(angle !== undefined ? { angle } : {}),
                    ...(turns.length ? { turns: turns.map(turn => ({ ...turn })) } : {})
                })
            }
            const commit = (again: boolean) => {
                const next = build()
                if (!next) return
                apply(next)
                if (again) draw()
            }
            const pickPreset = (colors: string[]) => {
                const base = cleanBlend(gradientOf(read())) ?? build()
                const next = cleanBlend({
                    from: colors[0],
                    to: colors[colors.length - 1],
                    direction: base?.direction ?? direction,
                    ...(colors.length > 2 ? { stops: colors.map((color, i) => ({ at: i / (colors.length - 1), color })) } : {}),
                    ...(base?.angle !== undefined ? { angle: base.angle } : {}),
                    ...(base?.turns?.length ? { turns: base.turns.map(turn => ({ ...turn })) } : {})
                })
                if (!next) return
                apply(next)
                draw()
            }
            const addStop = () => {
                const cur = build()
                if (!cur) return
                const list = stopsOf(cur)
                if (list.length >= MAX_STOPS) return
                let best = 0
                for (let i = 1; i < list.length - 1; i++) {
                    if (list[i + 1].at - list[i].at > list[best + 1].at - list[best].at) best = i
                }
                const at = (list[best].at + list[best + 1].at) / 2
                // colourAt samples by box position, so a horizontal copy reads the ramp at `at`.
                const color = colourAt({ from: cur.from, to: cur.to, direction: "right", stops: cur.stops }, at, 0)
                stops.push({ at, color })
                commit(true)
            }
            const swap = () => {
                const cur = build()
                if (!cur) return
                const next = cleanBlend(reversed(cur))
                if (!next) return
                apply(next)
                draw()
            }
            const addTurn = () => {
                const cur = build()
                if (!cur || turns.length >= MAX_TURNS) return
                const prev = cur.turns?.[cur.turns.length - 1]
                const at = clamp(Math.round(((prev?.at ?? 0) + 1) * 50), 1, 99) / 100
                turns.push({ at, angle: wrap((prev?.angle ?? angleOf(cur)) + 60) })
                commit(true)
            }
            const cssDir = angle !== undefined ? `${wrap(angle + 90)}deg` : css[direction]
            const presetBg = (colors: string[]) => direction === "out"
                ? `radial-gradient(closest-side,${colors.join(",")})`
                : `linear-gradient(${cssDir},${colors.join(",")})`
            const presets = h("div", { class: "grid four" }, GRADIENTS.map(colors => h("button", {
                class: "blend",
                type: "button",
                title: colors.join(" → "),
                "aria-label": `${t("gradient")} ${colors.join(" ")}`,
                "aria-pressed": String(samePreset(now, colors)),
                style: `background:${presetBg(colors)}`,
                onclick: () => pickPreset(colors)
            })))
            if (!now) {
                box.replaceChildren(presets)
                return
            }
            const stopLabel = (i: number) => i === 0 ? t("color1") : i === stops.length - 1 ? t("color2") : `${t("color1")} ${i + 1}`
            const stopRows = h("div", { class: "stack" }, stops.map((s, i) => h("div", { class: "row" },
                h("div", { class: "pair" },
                    colorInput(stopLabel(i), s.color, c => {
                        s.color = c
                        commit(false)
                    }, true),
                    h("input", {
                        class: "num",
                        type: "number",
                        min: 0,
                        max: 100,
                        step: 1,
                        value: String(Math.round(s.at * 100)),
                        "aria-label": `${t("place")} ${i + 1}`,
                        oninput: (e: Event) => {
                            const v = parseFloat((e.target as HTMLInputElement).value)
                            if (!Number.isFinite(v)) return
                            s.at = clamp(v, 0, 100) / 100
                            commit(false)
                        }
                    }),
                    h("span", { class: "hint", "aria-hidden": "true" }, "%")
                ),
                stops.length > 2 && button("x", `${t("removeColor")} ${i + 1}`, () => {
                    stops.splice(i, 1)
                    commit(true)
                })
            )))
            const actions = h("div", { class: "row" },
                h("div", { class: "pair" },
                    stops.length < MAX_STOPS && button("plus", t("addColor"), addStop, { text: true }),
                    button("arrow-left-right", t("swap"), swap)
                ),
                off && h("button", {
                    class: "plain",
                    type: "button",
                    onclick: () => {
                        const cur = build()
                        if (!cur) return
                        apply(cur.from)
                        draw()
                    }
                }, off)
            )
            const dirButtons = (Object.keys(DIRECTIONS) as Direction[]).map(d => button(
                icons[d],
                t("to-" + d),
                () => {
                    direction = d
                    angle = undefined
                    turns.length = 0
                    commit(true)
                },
                { text: true, "aria-pressed": String(d === direction && (d === "out" || (angle === undefined && !turns.length))) }
            ))
            const extras: HTMLElement[] = []
            if (direction !== "out") {
                const shownAngle = wrap(Math.round(angleOf(now)))
                let syncing = false
                let angleRange: HTMLInputElement | null = null
                const setAngle = (v: number) => {
                    angle = v
                    dirButtons.forEach(b => b.setAttribute("aria-pressed", "false"))
                    commit(false)
                }
                const angleNum = h("input", {
                    class: "num",
                    type: "number",
                    min: 0,
                    max: 359,
                    step: 1,
                    value: String(shownAngle),
                    "aria-label": t("angle"),
                    oninput: (e: Event) => {
                        const raw = parseFloat((e.target as HTMLInputElement).value)
                        if (!Number.isFinite(raw)) return
                        const v = wrap(raw)
                        if (angleRange) {
                            syncing = true
                            angleRange.value = String(wrap(Math.round(v)))
                            angleRange.dispatchEvent(new Event("input"))
                            syncing = false
                        }
                        setAngle(v)
                    }
                }) as HTMLInputElement
                const angleSlider = slider(t("angle"), shownAngle, 0, 359, 1, v => {
                    if (syncing) return
                    angleNum.value = String(v)
                    setAngle(v)
                }, v => `${v}°`)
                angleRange = angleSlider instanceof HTMLInputElement ? angleSlider : angleSlider.querySelector("input")
                extras.push(
                    h("div", { class: "row angle-row" },
                        angleSlider,
                        h("div", { class: "pair" }, angleNum, h("span", { class: "hint", "aria-hidden": "true" }, "°"))
                    ),
                    h("div", { class: "row" },
                        h("span", { class: "hint" }, t("turns")),
                        turns.length < MAX_TURNS && button("plus", t("addTurn"), addTurn, { text: true })
                    )
                )
                if (turns.length) {
                    extras.push(h("div", { class: "stack" }, turns.map((turn, i) => h("div", { class: "row" },
                        h("div", { class: "pair" },
                            h("input", {
                                class: "num",
                                type: "number",
                                min: 1,
                                max: 99,
                                step: 1,
                                value: String(clamp(Math.round(turn.at * 100), 1, 99)),
                                "aria-label": `${t("turns")} ${t("place")} ${i + 1}`,
                                oninput: (e: Event) => {
                                    const v = parseFloat((e.target as HTMLInputElement).value)
                                    if (!Number.isFinite(v)) return
                                    turn.at = clamp(v, 1, 99) / 100
                                    commit(false)
                                }
                            }),
                            h("span", { class: "hint", "aria-hidden": "true" }, "%"),
                            h("input", {
                                class: "num",
                                type: "number",
                                min: 0,
                                max: 359,
                                step: 1,
                                value: String(wrap(Math.round(turn.angle))),
                                "aria-label": `${t("turns")} ${t("angle")} ${i + 1}`,
                                oninput: (e: Event) => {
                                    const v = parseFloat((e.target as HTMLInputElement).value)
                                    if (!Number.isFinite(v)) return
                                    turn.angle = wrap(v)
                                    commit(false)
                                }
                            }),
                            h("span", { class: "hint", "aria-hidden": "true" }, "°")
                        ),
                        button("x", `${t("removeTurn")} ${i + 1}`, () => {
                            turns.splice(i, 1)
                            commit(true)
                        })
                    ))))
                }
            }
            box.replaceChildren(presets, stopRows, actions, h("div", { class: "directions" }, dirButtons), ...extras)
        }
        draw()
        return box
    }

    function colorPart() {
        const o = tools.options
        // The ring sets the opacity of the tool itself, which both colours share.
        const withOpacity = (c: string) => o.opacity < 1 ? c + Math.round(o.opacity * 255).toString(16).padStart(2, "0") : c
        const split = (c: string) => {
            o.opacity = Math.max(.05, c.length > 7 ? parseInt(c.slice(7), 16) / 255 : 1)
            return c.slice(0, 7)
        }
        return [
            h("h2", {}, t("colors")),
            h("div", { class: "pair" },
                h("span", {}, colorInput(t("color1"), withOpacity(o.color1), c => { o.color1 = split(c) }, true), "1"), button("arrow-left-right", t("swap"), () => { [o.color1, o.color2] = [o.color2, o.color1]; drawPanel() }),
                h("span", {}, colorInput(t("color2"), withOpacity(o.color2), c => { o.color2 = split(c) }, true), "2")),
            palette((c, n) => { (o as unknown as Record<string, string>)["color" + n] = c; drawPanel() }, () => o.color1)
        ]
    }

    function usedPhotos(): string[] {
        // Masks (maskId) are intentionally excluded so they do not appear as standalone photos.
        const found = new Set<string | undefined>()
        const visit = (o: FabricObject) => { if (o.kind === "image" && o.assetId) found.add(editor.assets.get(o.assetId)); (o as Group).getObjects?.().forEach(visit) }
        const visitData = (d: ObjectData) => { if (d.kind === "image" && d.assetId) found.add(editor.assets.get(d.assetId)); d.objects?.forEach(visitData) }
        editor.objects.forEach(visit)
        editor.pages.forEach((p, i) => { if (i !== editor.pageIndex) p.objects.forEach(visitData) })
        return [...found].filter(Boolean) as string[]
    }

    // The ready designs under the name of their page size
    function designGroups(): HTMLElement[] {
        const cards = thumbnails()
        return SIZES.flatMap(([name, w, height]) => {
            const mine = cards.filter((_, i) => DESIGNS[i].width === w && DESIGNS[i].height === height)
            return mine.length ? [h("h3", {}, t(name)), h("div", { class: "grid" }, mine)] : []
        })
    }

    // Small pictures of the ready designs, drawn once with the real shapes.
    function thumbnails() {
        thumbs ??= DESIGNS.map(design => {
            const image = h("img", { alt: "" })
            return h("button", { class: "card", type: "button", onclick: () => useDesign(design) }, image, h("span", {}, t(design.name))) as ThumbCard
        })
        if (!live.thumbsStarted) { live.thumbsStarted = true; paintThumbs() }
        return thumbs
    }

    async function paintThumbs() {
        await Promise.all(FONTS.map(([f]) => fontReady(f)))
        for (const [i, design] of DESIGNS.entries()) {
            const s = 240 / Math.max(design.width, design.height), el = document.createElement("canvas")
            el.width = design.width * s
            el.height = design.height * s
            const g = el.getContext("2d")!
            if (design.background) { g.fillStyle = design.background; g.fillRect(0, 0, el.width, el.height) }
            g.scale(s, s)
            for (const row of design.items) designObject(row).render(g)
            thumbs![i].firstChild.src = el.toDataURL()
            await new Promise(r => setTimeout(r))
        }
    }

    // ---- layers ----
    const nameOf = (o: FabricObject) => o.name && !SHAPES.includes(o.name) && !BRUSHES.includes(o.name) && o.name !== "polygon" && o.name !== "fill" ? o.name
        : o instanceof IText ? o.text.replace(/\s+/g, " ").slice(0, 40) || t("text") : t(o.name || o.kind || "shape")

    const layerThumbs = new WeakMap<FabricObject, { look: string; url: string }>()
    function layerThumb(o: FabricObject) {
        // With hundreds of layers, drawing them all again after every change takes seconds.
        const look = JSON.stringify({ ...editor.pack(o), left: 0, top: 0, name: "" }), old = layerThumbs.get(o)
        if (old?.look === look) return old.url
        const r = o.getBoundingRect(), scale = Math.min(68 / Math.max(r.width, r.height, 1), 2)
        try {
            const url = o.toCanvasElement({ multiplier: scale, enableRetinaScaling: false }).toDataURL()
            layerThumbs.set(o, { look, url })
            return url
        } catch { return "" }
    }

    function layerRows() {
        const list = [...editor.objects].reverse()
        if (!list.length) return [h("p", { class: "hint" }, t("noLayers"))]
        const chosen = new Set(editor.layerMode ? [editor.layerId] : editor.selected.map(o => o.uid))
        return list.map(o => {
            const hidden = o.visible === false
            const name: HTMLButtonElement = h("button", { class: "name", type: "button", title: t("rename"), onclick: () => { if (tools.name !== "select") tools.use("select"); editor.chooseLayer(o.uid!) }, ondblclick: () => {
                const input = h("input", { type: "text", maxlength: 60, value: nameOf(o), onkeydown: e => { e.stopPropagation(); if (e.key === "Enter") input.blur() }, onblur: () => { o.name = input.value.trim() || undefined; editor.commit() } })
                name.replaceWith(input)
                input.select()
            } }, nameOf(o))
            const row: HTMLDivElement = h("div", {
                class: `layer${chosen.has(o.uid) ? " chosen" : ""}${hidden ? " off" : ""}`, "data-uid": o.uid, draggable: "true",
                ondragstart: e => { e.dataTransfer!.setData("text/x-layer", o.uid!) },
                ondragover: e => { if (e.dataTransfer!.types.includes("text/x-layer")) { e.preventDefault(); row.classList.add("over") } },
                ondragleave: () => row.classList.remove("over"),
                ondrop: e => {
                    const uid = e.dataTransfer!.getData("text/x-layer")
                    if (!uid) return
                    e.preventDefault(); e.stopPropagation()
                    const from = editor.objects.findIndex(x => x.uid === uid), to = editor.objects.indexOf(o)
                    if (from >= 0 && from !== to) editor.moveTo(uid, from < to ? to : to + 1)
                }
            }, h("img", { src: hidden ? "" : layerThumb(o), alt: "" }), name,
            h("span", { class: "steps" }, button("chevron-up", t("up"), () => move(o, 1)), button("chevron-down", t("down"), () => move(o, -1))),
            button(hidden ? "eye-off" : "eye", t(hidden ? "show" : "hide"), () => editor.toggle(o.uid!, "visible")),
            button(o.userLocked ? "lock" : "lock-open", t(o.userLocked ? "unlock" : "lock"), () => editor.toggle(o.uid!, "userLocked")))
            return row
        })
    }

    function move(o: FabricObject, by: number) {
        const to = editor.objects.indexOf(o) + by
        if (to >= 0 && to < editor.objects.length) editor.moveTo(o.uid!, to)
    }

    let layerTimer: ReturnType<typeof setTimeout> | null = null
    function refreshLayers() {
        clearTimeout(layerTimer!)
        // Not while a name is being typed.
        layerTimer = setTimeout(() => {
            if (state.panel === "layers" && !document.activeElement?.matches?.(".layer input")) drawPanel()
        }, 60)
    }

    function highlightLayers() {
        if (state.panel !== "layers") return
        const list = $("list")
        if (!list) return
        const chosen = new Set(editor.layerMode ? [editor.layerId] : editor.selected.map(o => o.uid))
        for (const row of list.querySelectorAll<HTMLElement>(".layer")) {
            row.classList.toggle("chosen", chosen.has(row.dataset.uid))
        }
    }

    // ---- bar of the selected object ----
    function barSlider(label: string, value: number, min: number, max: number, step: number, oninput: (v: number) => void, show: (v: number) => string | number = v => v) {
        const out = h("output", {}, String(show(value)))
        return h("label", { class: "bar-slider" }, h("span", {}, label),
            h("input", { type: "range", "aria-label": label, min, max, step, value, oninput: e => { const v = Number((e.target as HTMLInputElement).value); out.textContent = String(show(v)); oninput(v) } }), out)
    }

    function drawBar() {
        const bar = $("bar")!, o = editor.active
        const retouching = tools.name === "clone" || tools.name === "heal" || tools.name === "mask" || tools.name === "area"
        if (picker && bar.contains(picker.anchor) && live.barFor === (o?.uid ?? "many")) return // its colour is being chosen
        const barKey = o?.uid ?? (retouching ? tools.name : "many")
        // Keep the control that is being used: a slider or colour window must not disappear.
        if (bar.contains(document.activeElement) && document.activeElement!.matches("input, select") && live.barLanguage === language() && live.barFor === barKey && (o || retouching)) return
        live.barFor = barKey
        live.barLanguage = language()
        const gap = () => h("span", { class: "gap" })
        if (tools.crop) {
            bar.replaceChildren(h("button", { class: "main", type: "button", onclick: () => tools.applyCrop() }, svg("check"), t("done")), h("button", { class: "icon", type: "button", onclick: () => tools.cancelCrop() }, t("cancel")), gap(),
                ...([[t("square"), 1], ["4:5", 4 / 5], ["9:16", 9 / 16], ["16:9", 16 / 9], ["3:2", 3 / 2]] as [string, number][]).map(([label, ratio]) => h("button", { class: "icon", type: "button", onclick: () => tools.cropRatio(ratio) }, label)))
            return
        }
        const pop = (key: string, name: string, label: string, content: () => Child) => {
            const b: HTMLButtonElement = button(name, label, () => {
                if (popup?.key === key) return closePopup()
                closePopup()
                openPopup(b, key, ...[content()].flat())
            }, { text: true, "aria-expanded": "false" })
            return b
        }
        if (retouching && tools.retouchTarget) {
            const target = tools.retouchTarget
            const items: Child[] = [h("button", { class: "main", type: "button", onclick: () => tools.finishRetouch() }, svg("check"), t("done")), gap()]
            if (tools.name === "mask") {
                items.push(
                    button("eye-off", t("maskHide"), () => { tools.options.maskMode = "hide"; drawBar() }, { text: true, "aria-pressed": String(tools.options.maskMode === "hide") }),
                    button("eye", t("maskShow"), () => { tools.options.maskMode = "show"; drawBar() }, { text: true, "aria-pressed": String(tools.options.maskMode === "show") }),
                    gap(),
                    barSlider(t("size"), tools.options.size, 4, 200, 1, v => { tools.options.size = v }),
                    barSlider(t("softness"), Math.round(tools.options.maskSoftness * 100), 0, 100, 1, v => { tools.options.maskSoftness = v / 100 }, v => v + "%"),
                )
                if (target.maskId) items.push(gap(), button("trash-2", t("removeMask"), () => { editor.removeMask(target); drawBar() }, { text: true }))
            } else if (tools.name === "area") {
                const id = tools.areaId!, mode = (m: "add" | "remove") => () => { tools.options.areaMode = m; drawBar() }
                items.push(
                    ...(target.areas ?? []).map((a, i) => h("button", { class: "icon area-chip", type: "button", title: `${t("area")} ${i + 1}`, "aria-label": `${t("area")} ${i + 1}`, "aria-pressed": String(a.id === id), onclick: () => { tools.startArea(target, a.id); drawBar() } }, String(i + 1))),
                    (target.areas?.length ?? 0) < AREA_LIMIT && button("plus", t("newArea"), () => newArea(target)),
                    gap(),
                    pop("adjust", "sliders-horizontal", t("areaFilters"), () => adjustPart(target, id)),
                    button("brush", t("areaAdd"), mode("add"), { text: true, "aria-pressed": String(tools.options.areaMode === "add") }),
                    button("eraser", t("areaRemove"), mode("remove"), { text: true, "aria-pressed": String(tools.options.areaMode === "remove") }),
                    barSlider(t("size"), tools.options.size, 4, 400, 1, v => { tools.options.size = v }),
                    barSlider(t("softness"), Math.round(tools.options.areaSoftness * 100), 0, 100, 1, v => { tools.options.areaSoftness = v / 100 }, v => v + "%"),
                    gap(), button("trash-2", t("removeArea"), () => { editor.removeArea(target, id); const next = target.areas?.at(-1); if (next) { tools.startArea(target, next.id); drawBar() } else tools.finishRetouch() }),
                )
            } else {
                items.push(
                    button("stamp", t("clone"), () => tools.startRetouch("clone", target), { text: true, "aria-pressed": String(tools.name === "clone") }),
                    button("bandage", t("heal"), () => tools.startRetouch("heal", target), { text: true, "aria-pressed": String(tools.name === "heal") }),
                )
                if (tools.name === "clone") {
                    items.push(gap(), button("crosshair", t("pickSource"), () => { tools.setClonePicking(!tools.clonePicking); if (tools.clonePicking) toast(t("cloneHint")) }, { text: true, "aria-pressed": String(tools.clonePicking) }))
                }
                items.push(gap(), barSlider(t("size"), tools.options.size, 4, 200, 1, v => { tools.options.size = v }))
            }
            bar.replaceChildren(...items as (Node | string)[])
            return
        }
        if (!o) {
            bar.replaceChildren(h("span", { class: "idle" }, tools.name === "select" ? t("textHint") : t(tools.name === "draw" ? tools.options.brush : tools.name === "shape" ? tools.options.shape : tools.name === "polygon" ? "polygonHint" : tools.name)))
            return
        }
        const parts: Child[] = [], many = editor.selected.length > 1
        const fillGradient = () => pop("gradient", "blend", t("gradient"), () => {
            const box = h("div"), picture = o instanceof FabricImage && o.kind === "image"
            const strength = () => box.replaceChildren(...(o?.tint ? [slider(t("strength"), Math.round(o.tint.strength * 100), 5, 100, 5, v => editor.setTintStrength(v / 100), v => v + "%")] : []))
            strength()
            return [gradientPart(() => editor.paintOf(o ?? editor.selected[0]), paint => { editor.paintSelected(paint); strength() }, picture ? t("noGradient") : undefined), box]
        })
        if (o instanceof IText) {
            const own = ownFontNames()
            const builtin = [...FONTS.map(f => f[0]), ...availableSystemFonts()]
            const now = primaryFont(o.fontFamily)
            const unknown = !own.includes(now) && !builtin.includes(now)
            const toggle = (name: string, label: string, prop: "fontWeight" | "fontStyle" | "underline" | "linethrough", on: string | number | boolean, off: string | number | boolean) => {
                // While some letters are marked, the button is about those letters.
                const isOn = () => o.isEditing && o.selectionStart !== o.selectionEnd ? o.getSelectionStyles(o.selectionStart, o.selectionEnd, true).every(s => (s[prop] ?? o[prop]) === on) : o[prop] === on
                return button(name, label, () => { editor.update({ [prop]: isOn() ? off : on }); drawBar() }, { "aria-pressed": String(isOn()), onmousedown: (e: MouseEvent) => e.preventDefault() })
            }
            const lines = o.text.split("\n").filter(l => l.trim().length > 0)
            const isList = lines.length > 0 && lines.every(l => l.startsWith("• "))
            parts.push(
                h("select", { "aria-label": t("font"), title: t("font"), onchange: async e => { const f = (e.target as HTMLSelectElement).value; await fontReady(f); editor.update({ fontFamily: f }) } },
                    unknown && h("option", { value: now, selected: true, style: `font-family:"${now}"` }, now),
                    own.length > 0 && h("optgroup", { label: t("myFonts") }, own.map(f => h("option", { value: f, selected: f === now, style: `font-family:"${f}"` }, f))),
                    builtin.map(f => h("option", { value: f, selected: f === now, style: `font-family:"${f}"` }, f))),
                h("input", { type: "number", min: 4, max: 2000, value: Math.round(o.fontSize), "aria-label": t("fontSize"), title: t("fontSize"), oninput: e => { const v = Number((e.target as HTMLInputElement).value); if (v >= 4) editor.update({ fontSize: Math.min(2000, v) }) } }),
                colorInput(t("color"), o.fill, c => editor.update({ fill: c }), true), fillGradient(),
                toggle("bold", t("bold"), "fontWeight", 700, 400), toggle("italic", t("italic"), "fontStyle", "italic", "normal"), toggle("underline", t("underline"), "underline", true, false), toggle("strikethrough", t("strikethrough"), "linethrough", true, false),
                button("list", t("list"), () => { editor.toggleList(); drawBar() }, { "aria-pressed": String(isList) }),
                ...[["left", "text-align-start", "alignLeft"], ["center", "text-align-center", "alignCenter"], ["right", "text-align-end", "alignRight"]].map(([v, name, label]) => button(name, t(label), () => { editor.update({ textAlign: v }); drawBar() }, { "aria-pressed": String(o.textAlign === v) })),
                pop("curve", "spline", t("textCurve"), () => {
                    const s = slider(t("textCurve"), o.curve ?? 0, -100, 100, 1, v => editor.setCurve(v))
                    const input = s.querySelector("input")!, out = s.querySelector("output")!
                    return [s, h("button", { class: "plain wide", type: "button", style: "margin-top:8px", onclick: () => { editor.setCurve(0); input.value = "0"; out.textContent = "0" } }, t("straight"))]
                }),
                pop("spacing", "sliders-horizontal", t("spacing"), () => [
                    slider(t("letterSpacing"), o.charSpacing, -100, 800, 10, v => editor.update({ charSpacing: v })), slider(t("lineSpacing"), o.lineHeight, .6, 2.5, .05, v => editor.update({ lineHeight: v })), ...outlinePart(o)]))
        } else if (o instanceof FabricImage || o instanceof BrushStroke) {
            const drawn = o.kind !== "image"
            if (!drawn && o instanceof FabricImage) parts.push(button("crop", t("crop"), () => tools.startCrop(o), { text: true }), pop("frame", "shapes", t("shape"), () => framePart(o)))
            parts.push(fillGradient(), button("scissors", t("cutOut"), () => { tools.startCutOut(o); toast(t("cutOutHint")) }, { text: true }))
            if (!drawn && o instanceof Photo) parts.push(
                pop("retouch", "wand-sparkles", t("retouch"), () => retouchPart(o)),
                pop("mask", "venetian-mask", t("mask"), () => maskPart(o)),
            )
            if (!drawn && o instanceof FabricImage) parts.push(pop("adjust", "sliders-horizontal", t("adjust"), () => adjustPart(o)))
            if (!drawn && o instanceof Photo) parts.push(button("contrast", t("areas"), () => { const last = o.areas?.at(-1); if (last) tools.startArea(o, last.id, "add"); else newArea(o) }, { text: true }))
        } else if (!(o instanceof Group) && !many) {
            const open = o.fill === null || o.shapeId === "line" || o.shapeId === "curve"
            if (!open) parts.push(colorInput(t("color"), o.fill, c => editor.update({ fill: c }), true), button("square", t("noBackground"), () => { editor.update({ fill: "transparent", ...(o.stroke ? {} : { stroke: hexOf(o.fill), strokeWidth: 8 }) }); drawBar() }))
            else parts.push(colorInput(t("color"), o.stroke, c => editor.update({ stroke: c }), true))
            parts.push(fillGradient())
            parts.push(pop("outline", "sliders-horizontal", t("outline"), () => outlinePart(o)))
            if (isClosedShape(o)) parts.push(button("image-plus", t("photoInside"), () => { photoTarget = o; cutNext = false; $("photos")!.click() }, { text: true }))
        }
        if (many || o instanceof Group) parts.push(fillGradient())
        if (parts.length) parts.push(gap())
        const box = pop("opacity", "droplets", t("opacity"), () => [slider(t("opacity"), Math.round(o.opacity * 100), 0, 100, 1, v => editor.update({ opacity: v / 100 }), v => v + "%"), blendPart(o), ...shadowPart(o)])
        parts.push(box, pop("position", "layers", t("position"), () => positionPart(many)), gap())
        if (many) parts.push(button("group", t("group"), () => editor.group(), { text: true }))
        if (o instanceof Group && !many) parts.push(button("ungroup", t("ungroup"), () => editor.ungroup(), { text: true }))
        parts.push(button("copy", t("duplicate"), () => editor.duplicate()), button("trash-2", t("remove"), () => editor.remove()))
        bar.replaceChildren(...parts as (Node | string)[])
    }

    // A new area starts empty, with a brush that fits the photo.
    function newArea(o: Photo) {
        const id = editor.addArea(o)
        tools.options.size = Math.max(40, Math.min(400, Math.round(Math.min(o.getScaledWidth(), o.getScaledHeight()) / 5)))
        tools.startArea(o, id, "add")
        drawBar()
        toast(t("areaHint"))
    }

    function retouchPart(o: Photo) {
        return [
            h("div", { class: "choice retouch-choice" },
                h("button", { type: "button", "aria-pressed": String(tools.name === "clone" && tools.retouchUid === o.uid), onclick: () => { tools.startRetouch("clone", o); if (!tools.cloneSource) toast(t("cloneHint")) } }, svg("stamp"), h("span", {}, t("clone"))),
                h("button", { type: "button", "aria-pressed": String(tools.name === "heal" && tools.retouchUid === o.uid), onclick: () => { tools.startRetouch("heal", o); toast(t("healHint")) } }, svg("bandage"), h("span", {}, t("heal"))),
            ),
            slider(t("size"), tools.options.size, 4, 200, 1, v => { tools.options.size = v }),
            h("button", { class: "plain wide", type: "button", onclick: () => { tools.startRetouch("clone", o); tools.setClonePicking(true); toast(t("cloneHint")) } }, svg("crosshair"), t("pickSource")),
            h("p", { class: "hint" }, t("cloneHint")),
        ]
    }

    function maskPart(o: Photo) {
        return [
            h("div", { class: "choice retouch-choice" },
                h("button", { type: "button", "aria-pressed": String(tools.name === "mask" && tools.options.maskMode === "hide" && tools.retouchUid === o.uid), onclick: () => tools.startMask(o, "hide") }, svg("eye-off"), h("span", {}, t("maskHide"))),
                h("button", { type: "button", "aria-pressed": String(tools.name === "mask" && tools.options.maskMode === "show" && tools.retouchUid === o.uid), onclick: () => tools.startMask(o, "show") }, svg("eye"), h("span", {}, t("maskShow"))),
            ),
            slider(t("size"), tools.options.size, 4, 200, 1, v => { tools.options.size = v }),
            slider(t("softness"), Math.round(tools.options.maskSoftness * 100), 0, 100, 1, v => { tools.options.maskSoftness = v / 100 }, v => v + "%"),
            o.maskId && h("button", { class: "plain wide", type: "button", style: "margin-top:8px", onclick: () => { editor.removeMask(o); closePopup() } }, svg("trash-2"), t("removeMask")),
        ]
    }

    function curvePart(initial: Curve, onchange: (curve: Curve) => void) {
        let curve = safeCurve(initial)
        const ns = "http://www.w3.org/2000/svg"
        const board = document.createElementNS(ns, "svg")
        board.setAttribute("viewBox", "0 0 100 100")
        board.setAttribute("aria-hidden", "true")
        for (const p of [25, 50, 75]) {
            const vl = document.createElementNS(ns, "line")
            vl.setAttribute("x1", String(p)); vl.setAttribute("y1", "0"); vl.setAttribute("x2", String(p)); vl.setAttribute("y2", "100")
            vl.setAttribute("class", "grid-line")
            const hl = document.createElementNS(ns, "line")
            hl.setAttribute("x1", "0"); hl.setAttribute("y1", String(p)); hl.setAttribute("x2", "100"); hl.setAttribute("y2", String(p))
            hl.setAttribute("class", "grid-line")
            board.append(vl, hl)
        }
        const diag = document.createElementNS(ns, "line")
        diag.setAttribute("x1", "0"); diag.setAttribute("y1", "100"); diag.setAttribute("x2", "100"); diag.setAttribute("y2", "0")
        diag.setAttribute("class", "diag-line")
        const path = document.createElementNS(ns, "path")
        path.setAttribute("class", "curve-line")
        path.setAttribute("d", sampleCurvePath(curve))
        for (const [cx, cy] of [[0, 100], [100, 0]]) {
            const dot = document.createElementNS(ns, "circle")
            dot.setAttribute("cx", String(cx)); dot.setAttribute("cy", String(cy)); dot.setAttribute("r", "2.4")
            dot.setAttribute("class", "curve-end")
            board.append(dot)
        }
        board.append(diag, path)

        const box = h("div", { class: "curve-box" }, board)
        const handles: HTMLButtonElement[] = []
        const update = (i: number, v: number) => {
            const clamped = Math.max(0, Math.min(1, Math.round(v * 100) / 100))
            curve = [...curve] as Curve
            curve[i] = clamped
            path.setAttribute("d", sampleCurvePath(curve))
            const btn = handles[i]
            btn.style.top = ((1 - clamped) * 100) + "%"
            btn.setAttribute("aria-valuenow", String(Math.round(clamped * 100)))
            onchange([...curve] as Curve)
        }
        for (let i = 0; i < 3; i++) {
            let dragging = false
            const btn: HTMLButtonElement = h("button", {
                type: "button", class: "curve-pt", role: "slider",
                "aria-label": t("curvePoint", String(i + 1)),
                "aria-valuemin": "0", "aria-valuemax": "100",
                "aria-valuenow": String(Math.round(curve[i] * 100)),
                style: `left:${(i + 1) * 25}%;top:${(1 - curve[i]) * 100}%`,
                onpointerdown: e => {
                    dragging = true
                    btn.setPointerCapture(e.pointerId)
                    e.preventDefault()
                },
                onpointermove: e => {
                    if (!dragging) return
                    const r = box.getBoundingClientRect()
                    update(i, 1 - (e.clientY - r.top) / r.height)
                },
                onpointerup: e => {
                    if (!dragging) return
                    dragging = false
                    btn.releasePointerCapture(e.pointerId)
                },
                onpointercancel: () => { dragging = false },
                onkeydown: e => {
                    const step = e.shiftKey ? 0.1 : 0.05
                    if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); update(i, curve[i] + step) }
                    else if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); update(i, curve[i] - step) }
                    else if (e.key === "Home") { e.preventDefault(); e.stopPropagation(); update(i, 0) }
                    else if (e.key === "End") { e.preventDefault(); e.stopPropagation(); update(i, 1) }
                }
            })
            handles.push(btn)
            box.append(btn)
        }
        return h("div", { class: "curve-wrap" }, h("span", { class: "curve-title" }, t("toneCurve")), box)
    }

    // The sliders work on the whole photo, or only on one painted area of it.
    function adjustPart(o: FabricImage, area?: string) {
        const get = () => area && o instanceof Photo ? editor.areaValues(o, area) : editor.adjustments(o)
        const set = (values: Partial<Adjustments>) => { if (area && o instanceof Photo) editor.adjustArea(o, area, values); else editor.adjust(values) }
        const wrap = h("div")
        let moreOpen = false
        const keepInView = () => {
            if (!popup) return
            const b = popup.box.getBoundingClientRect()
            const top = Math.max(8, Math.min(parseFloat(popup.box.style.top) || b.top, innerHeight - b.height - 8))
            popup.box.style.top = top + "px"
        }
        const draw = () => {
            const a = get()
            const more = h("details", { class: "more-adjust", open: moreOpen, ontoggle: e => { moreOpen = (e.target as HTMLDetailsElement).open; keepInView() } },
                h("summary", {}, t("more")),
                slider(t("temperature"), Math.round(a.temperature * 100), -100, 100, 1, v => set({ temperature: v / 100 })),
                slider(t("hue"), Math.round(a.hue * 180), -180, 180, 1, v => set({ hue: v / 180 }), v => v + "°"),
                slider(t("shadows"), Math.round(a.shadows * 100), -100, 100, 1, v => set({ shadows: v / 100 })),
                slider(t("highlights"), Math.round(a.highlights * 100), -100, 100, 1, v => set({ highlights: v / 100 })),
                slider(t("blacks"), Math.round(a.blacks * 100), -100, 100, 1, v => set({ blacks: v / 100 })),
                slider(t("whites"), Math.round(a.whites * 100), -100, 100, 1, v => set({ whites: v / 100 })),
                slider(t("midtones"), Math.round(a.midtones * 100), -100, 100, 1, v => set({ midtones: v / 100 })),
                slider(t("sharpness"), Math.round(a.sharpness * 100), 0, 100, 1, v => set({ sharpness: v / 100 })),
                curvePart(a.curve, curve => set({ curve })),
            )
            wrap.replaceChildren(
                looksPart(o, get().look, set),
                ...(["brightness", "contrast", "saturation"] as const).map(k => slider(t(k), Math.round(a[k] * 100), -100, 100, 1, v => set({ [k]: v / 100 }))),
                slider(t("blur"), Math.round(a.blur * 100), 0, 100, 1, v => set({ blur: v / 100 })),
                check(t("grayscale"), a.grayscale, v => set({ grayscale: v })),
                area ? "" : slider(t("corners"), Math.round((o.radius || 0) * 200), 0, 100, 1, v => editor.round(v / 200), v => v + "%"),
                more,
                h("button", { class: "plain wide", type: "button", style: "margin-top:10px", onclick: () => {
                    set({
                        brightness: 0, contrast: 0, saturation: 0, blur: 0, grayscale: false,
                        temperature: 0, hue: 0, shadows: 0, highlights: 0,
                        blacks: 0, whites: 0, midtones: 0, sharpness: 0,
                        curve: [...DEFAULT_CURVE],
                    })
                    if (!area) editor.round(0)
                    draw()
                } }, svg("rotate-ccw"), t("reset")),
            )
        }
        draw()
        return wrap
    }

    function framePart(o: FabricImage) {
        return [
            h("button", { class: "plain wide", type: "button", style: "margin-bottom:8px", "aria-pressed": String(!o.frame), onclick: () => { editor.setFrame(null); closePopup() } }, t("none")),
            h("div", { class: "grid four" }, FRAMES.map(id => {
                const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path")
                drawing.setAttribute("viewBox", "0 0 40 40")
                path.setAttribute("d", shapePath(id, 40, 40))
                path.setAttribute("fill", "currentColor")
                drawing.append(path)
                return h("button", {
                    class: "tile", type: "button", title: t(id), "aria-label": t(id), "aria-pressed": String(o.frame === id),
                    onclick: () => { editor.setFrame(id); closePopup() }
                }, drawing)
            }))
        ]
    }

    function looksPart(o: FabricImage, now: LookId, set: (values: Partial<Adjustments>) => void) {
        const size = 64, base = document.createElement("canvas")
        base.width = base.height = size
        const bg = base.getContext("2d")!
        const sw = o.width, sh = o.height, scale = Math.max(size / sw, size / sh), cw = size / scale, ch = size / scale
        // Read the unfiltered element so each tile previews its own look on the photo.
        bg.drawImage(o._originalElement, o.cropX + (sw - cw) / 2, o.cropY + (sh - ch) / 2, cw, ch, 0, 0, size, size)
        const pixels = bg.getImageData(0, 0, size, size)
        const preview = (m: number[] | null): string => {
            if (!m) return base.toDataURL()
            const copy = new ImageData(new Uint8ClampedArray(pixels.data), size, size), d = copy.data
            for (let i = 0; i < d.length; i += 4) {
                const r = d[i], g = d[i + 1], b = d[i + 2]
                d[i] = r * m[0] + g * m[1] + b * m[2] + m[4] * 255
                d[i + 1] = r * m[5] + g * m[6] + b * m[7] + m[9] * 255
                d[i + 2] = r * m[10] + g * m[11] + b * m[12] + m[14] * 255
            }
            const c = document.createElement("canvas")
            c.width = c.height = size
            c.getContext("2d")!.putImageData(copy, 0, 0)
            return c.toDataURL()
        }
        const buttons: HTMLButtonElement[] = []
        for (const id of Object.keys(LOOKS) as LookId[]) {
            const btn: HTMLButtonElement = h("button", {
                type: "button", class: "look", "aria-pressed": String(now === id), title: t("look-" + id),
                onclick: () => {
                    set({ look: id })
                    buttons.forEach(b => b.setAttribute("aria-pressed", String(b === btn)))
                }
            }, h("img", { src: preview(LOOKS[id]), alt: "" }), h("span", {}, t("look-" + id)))
            buttons.push(btn)
        }
        return h("div", { class: "looks" }, buttons)
    }

    function blendPart(o: FabricObject) {
        return h("label", { class: "blend-row" }, h("span", {}, t("blendMode")),
            h("select", { "aria-label": t("blendMode"), onchange: e => editor.update({ globalCompositeOperation: safeBlend((e.target as HTMLSelectElement).value) }) },
                BLENDS.map(mode => h("option", { value: mode, selected: safeBlend(o.globalCompositeOperation) === mode }, t("blend-" + mode)))))
    }

    function outlinePart(o: FabricObject) {
        return [h("div", { class: "row" }, t("outlineColor"), colorInput(t("outlineColor"), o.stroke, c => editor.update({ stroke: c, strokeWidth: o.strokeWidth || Math.max(2, Math.round(editor.page.width * .004)) }), true)),
            slider(t("outlineSize"), o.stroke ? o.strokeWidth : 0, 0, 80, 1, v => editor.update((!o.fill || o.fill === "transparent") && !v ? { strokeWidth: 1 } : { strokeWidth: v, stroke: v ? o.stroke || "#16211d" : o.stroke, paintFirst: o instanceof IText ? "stroke" : "fill" }))]
    }

    function shadowPart(o: FabricObject) {
        const size = o.shadow ? o.shadow.blur / editor.page.width * 1000 : 0
        return [slider(t("shadow"), Math.round(size), 0, 60, 1, v => {
            const px = v * editor.page.width / 1000
            editor.update({ shadow: v ? new Shadow({ color: "rgba(0,0,0,.45)", blur: px, offsetX: 0, offsetY: px / 3, nonScaling: true }) : null })
        })]
    }

    function positionPart(many: boolean) {
        const act = (name: string, label: string, run: (e: MouseEvent) => void) => button(name, label, run)
        // The exact place in the pile, for one item
        const input = h("input", { type: "number", min: 1, "aria-label": t("level"), onchange: () => { editor.order(Number(input.value) || 1); place() } })
        const total = h("span")
        const place = () => { input.max = String(editor.objects.length); input.value = String(editor.objects.indexOf(editor.active!) + 1); total.textContent = "/ " + editor.objects.length }
        const level = !many && editor.objects.length > 1 && h("div", { class: "row" }, t("level"), h("span", { class: "pair" }, input, total))
        place()

        type BoxKey = "x" | "y" | "w" | "h" | "angle"
        const fields: Partial<Record<BoxKey, HTMLInputElement>> = {}
        let base: { target: FabricObject; left: number; top: number; scaleX: number; scaleY: number; width: number; fontSize?: number; boxWidth?: number } | null = null
        const snapBase = (o: FabricObject) => ({
            target: o, left: o.left, top: o.top, scaleX: o.scaleX, scaleY: o.scaleY, width: o.width,
            fontSize: o instanceof IText ? o.fontSize : undefined, boxWidth: o.boxWidth
        })
        const restoreBase = (o: FabricObject) => {
            if (!base || base.target !== o) return
            o.set({ left: base.left, top: base.top, scaleX: base.scaleX, scaleY: base.scaleY })
            if (o instanceof IText && base.fontSize !== undefined) {
                o.set({ fontSize: base.fontSize, width: base.width, boxWidth: base.boxWidth })
                o.initDimensions()
            }
            o.setCoords()
        }
        const isLocked = (o: FabricObject) => Boolean(o.userLocked || (o.lockMovementX && o.lockMovementY) || editor.selected.some(s => s.userLocked))
        const fill = (force = false) => {
            const o = editor.active
            if (!o) return
            const b = editor.readBox(o)
            const locked = isLocked(o)
            const vals: Record<BoxKey, string> = {
                x: String(Math.round(b.x)), y: String(Math.round(b.y)),
                w: String(Math.round(b.w)), h: String(Math.round(b.h)),
                angle: String(((Math.round(b.angle) % 360) + 360) % 360)
            }
            for (const k of ["x", "y", "w", "h", "angle"] as const) {
                const el = fields[k]!
                el.disabled = locked
                if (force || document.activeElement !== el) el.value = vals[k]
            }
            if (!many && editor.objects.length > 1) place()
        }
        const field = (key: BoxKey, label: string) => {
            const el: HTMLInputElement = h("input", {
                type: "number",
                step: "1",
                "aria-label": label,
                onfocus: () => {
                    const o = editor.active
                    if (o && !isLocked(o)) base = snapBase(o)
                },
                oninput: () => {
                    const o = editor.active
                    if (!o || isLocked(o)) return
                    const raw = el.value.trim()
                    if (!raw) return
                    const v = Number(raw)
                    if (!Number.isFinite(v) || Math.abs(v) > 50000) return
                    if ((key === "w" || key === "h") && v < 1) return
                    if (!base || base.target !== o) base = snapBase(o)
                    if (key === "w" || key === "h") restoreBase(o)
                    if (editor.setBox(o, key, v, false)) fill(false)
                },
                onkeydown: (e: KeyboardEvent) => {
                    if (e.key !== "Enter") return
                    e.preventDefault()
                    const o = editor.active
                    if (editor.timer) editor.commit()
                    if (o && !isLocked(o)) base = snapBase(o)
                    fill(true)
                },
                onblur: () => {
                    base = null
                    if (editor.timer) editor.commit()
                    fill(true)
                }
            })
            fields[key] = el
            return h("label", {}, label, el)
        }
        const boxWrap = h("div", { class: "box-fields" },
            field("x", t("posX")), field("y", t("posY")),
            field("w", t("width")), field("h", t("height")),
            field("angle", t("angle")))
        fill(true)
        live.syncPos = (force = true) => {
            if (!boxWrap.isConnected) { live.syncPos = undefined; return }
            fill(force)
        }

        return [
            h("h2", {}, t("boxSize")), boxWrap,
            h("h2", {}, t("arrange")), h("div", { class: "row" }, [["bring-to-front", "forward", "front"], ["chevron-up", "up", "up"], ["chevron-down", "down", "down"], ["send-to-back", "backward", "back"]].map(([n, l, w]) => act(n, t(l), () => { editor.order(w); place() }))), level,
            h("h2", {}, t("alignTo")), h("div", { class: "row tight" }, [["align-start-vertical", "left"], ["align-center-vertical", "center"], ["align-end-vertical", "right"], ["align-start-horizontal", "top"], ["align-center-horizontal", "middle"], ["align-end-horizontal", "bottom"]].map(([n, m]) => act(n, t(m), () => editor.align(m)))),
            editor.selected.length > 2 && h("div", { class: "row", style: "justify-content:flex-start" }, act("align-horizontal-distribute-center", t("spaceX"), () => editor.distribute("x")), act("align-vertical-distribute-center", t("spaceY"), () => editor.distribute("y"))),
            h("h2", {}, t("rotate")), h("div", { class: "row", style: "justify-content:flex-start" }, act("rotate-cw", t("rotate"), () => editor.rotateBy(90)), act("flip-horizontal-2", t("flipX"), () => editor.flip("x")), act("flip-vertical-2", t("flipY"), () => editor.flip("y")))
        ]
    }

    // ---- zoom buttons and pages strip ----
    function drawView() {
        const out = h("output", {}, Math.round(editor.zoom * 100) + "%")
        const mode = (id: ToolName, name: string) => button(name, t(id), () => tools.use(id), { "aria-pressed": String(tools.name === id) })
        const add = button("file-plus", t("addPage"), () => { if (tools.crop) tools.cancelCrop(); editor.addPage() })
        $("view")!.replaceChildren(mode("select", "mouse-pointer-2"), mode("pan", "hand"), h("span", { class: "gap" }), button("zoom-out", t("zoomOut"), () => editor.zoomTo(editor.zoom / 1.25)), out, button("zoom-in", t("zoomIn"), () => editor.zoomTo(editor.zoom * 1.25)), button("maximize", t("fit"), () => editor.fit()), h("span", { class: "gap" }), add)
        live.zoom = out
    }

    const pageAct = (fn: () => unknown) => () => { if (tools.crop) tools.cancelCrop(); fn() }

    const pageButtons = () => editor.pages.map((st, i) => {
        const label = t("pageNumber", String(i + 1))
        return h("button", { class: "page-thumb", type: "button", title: label, "aria-label": label, "aria-current": i === editor.pageIndex ? "page" : null, "data-page": i, onclick: pageAct(() => editor.goTo(i)) },
            h("img", { src: pageThumbs.get(st) ?? "", alt: "" }), h("span", { class: "num" }, String(i + 1)))
    })

    const pageActions = () => h("div", { class: "page-actions" },
        button("chevron-left", t("movePageLeft"), pageAct(() => editor.movePage(-1)), { disabled: editor.pageIndex === 0 }),
        button("chevron-right", t("movePageRight"), pageAct(() => editor.movePage(1)), { disabled: editor.pageIndex >= editor.pages.length - 1 }),
        button("copy", t("duplicatePage"), pageAct(() => editor.copyPage())),
        button("trash-2", t("deletePage"), pageAct(() => editor.removePage()), { disabled: editor.pages.length <= 1 }))

    function drawPages() {
        const strip = $("pages")!
        const show = editor.pages.length > 1
        const toggled = show !== pagesShown
        pagesShown = show
        strip.hidden = !show
        if (!show) {
            strip.replaceChildren()
            if (toggled) editor.resize()
            return
        }
        const list = h("div", { class: "page-list" }, pageButtons())
        strip.replaceChildren(list, pageActions())
        list.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
        if (toggled) editor.resize()
        refreshPageThumbs()
    }

    const pagesSeen = () => editor.pages.length > 1 || state.panel === "page"

    function refreshPageThumbs() {
        if (!pagesSeen()) return
        if (pageThumbTask) { pageThumbAgain = true; return }
        const work = async () => {
            const gen = generation
            do {
                pageThumbAgain = false
                for (let i = 0; i < editor.pages.length; i++) {
                    if (gen !== generation || !pagesSeen()) return
                    const st = editor.pages[i]
                    if (!st || pageThumbs.has(st)) continue
                    if (i === editor.pageIndex && (editor.active as IText | undefined)?.isEditing) continue
                    const { width, height } = st.page
                    const scale = 120 / Math.max(width, height, 1)
                    let url = ""
                    try {
                        const el = i === editor.pageIndex ? editor.render({ scale }) : await editor.renderPage(i, { scale })
                        url = el.toDataURL("image/webp", .8)
                    } catch { /* skip broken thumbnail */ }
                    if (gen !== generation) return
                    if (url) {
                        pageThumbs.set(st, url)
                        // In the strip and in the Page menu
                        if (editor.pages[i] === st) document.querySelectorAll<HTMLImageElement>(`[data-page="${i}"] img`).forEach(img => { img.src = url })
                    }
                    await new Promise(r => setTimeout(r))
                }
            } while (pageThumbAgain)
        }
        pageThumbTask = work().finally(() => { pageThumbTask = null })
    }

    // The back button of the Android app: closes one open thing and answers true. False means nothing was open.
    function back(): boolean {
        if (pipette) { stopPipette(); return true }
        if (picker) { closePicker(); return true }
        if (popup) { closePopup(); return true }
        if ((editor.active as IText | undefined)?.isEditing) { (editor.active as IText).exitEditing(); return true }
        if (tools.crop || tools.points || tools.name !== "select" || editor.active) { tools.cancel(); return true }
        if (state.panel && matchMedia("(max-width: 720px)").matches) { showPanel(null); return true }
        return false
    }

    // ---- keyboard, drop, paste ----
    // A slider or a tick box that was used last keeps only the keys it needs itself.
    const OWN_KEYS = /^( |Enter|Tab|Home|End|Page.*|Arrow.*)$/
    const typing = (e: Event) => (editor.active as IText | undefined)?.isEditing || ((e.target as Element).matches?.("input[type=range], input[type=checkbox], input[type=color]")
        ? OWN_KEYS.test((e as KeyboardEvent).key ?? "") : (e.target as Element).matches?.("input, select, textarea"))
    addEventListener("keydown", e => {
        if (e.key === "Escape") {
            if (pipette) return stopPipette()
            if (picker) return closePicker()
            if (popup) return closePopup()
            if (!typing(e)) tools.cancel()
            return
        }
        const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase()
        if (mod && key === "s") { e.preventDefault(); return void saveProject() }
        // Ctrl + 1 to 9: the menus from top to bottom, also while writing. The same one again puts it away.
        const digit = mod && !e.altKey && !e.shiftKey ? /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1] : undefined, numbers = e.code.startsWith("Digit") || e.key === digit
        if (digit && numbers && PANELS[Number(digit) - 1]) {
            e.preventDefault()
            if (e.repeat) return
            const id = PANELS[Number(digit) - 1][0]
            closePopup()
            return showPanel(state.panel === id ? null : id)
        }
        // Holding the keys down pastes once, not without end.
        if (mod && e.repeat && (key === "v" || key === "d") && !typing(e)) return e.preventDefault()
        // Space with the pointer on the page moves the view, also when a button or slider was used just before.
        const used = e.target as HTMLElement
        if (e.key === " " && !mod && !popup && !picker && !(editor.active as IText | undefined)?.isEditing && editor.holder.matches(":hover") && used.matches?.("button, summary, input[type=range], input[type=checkbox], input[type=color]")) {
            e.preventDefault()
            used.blur()
            tools.panning = true
            return
        }
        if (typing(e)) {
            if (mod && (key === "c" || key === "x")) { lastCopy = "text"; copyToken = null }
            return
        }
        // An open menu has the keyboard: Delete must not hit the item behind it. Undo still works, to try things out in the menu.
        if ((popup || picker) && !(mod && (key === "z" || key === "y"))) return
        if (mod && key === "z" && tools.crop) { e.preventDefault(); return tools.cancelCrop() }
        if (mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault()
            const up = e.key === "ArrowUp"
            return editor.active && !tools.crop ? editor.order(e.shiftKey ? up ? "front" : "back" : up ? "up" : "down") : undefined
        }
        if (mod) {
            if (key === "c" || key === "x") {
                if (!editor.selected.length) return
                if (tools.crop && key === "x") tools.cancelCrop()
                lastCopy = "object"
                copyToken = newId()
                away = false
                lastObjectCopyAt = performance.now()
                if (key === "c") editor.copy()
                else editor.copy().then(() => editor.remove())
                return
            }
            const run: (() => unknown) | undefined = ({ z: () => editor.step(e.shiftKey ? 1 : -1), y: () => editor.step(1), d: () => editor.duplicate(),
                a: () => editor.select(editor.objects.filter(o => o.selectable)), g: () => e.shiftKey ? editor.ungroup() : editor.group(), 0: () => editor.fit(), "+": () => editor.zoomTo(editor.zoom * 1.25), "=": () => editor.zoomTo(editor.zoom * 1.25), "-": () => editor.zoomTo(editor.zoom / 1.25) } as Record<string, () => unknown>)[key]
            if (run) { e.preventDefault(); if (tools.crop && "aydg".includes(key)) tools.cancelCrop(); run() }
            return
        }
        if (key === "s" && !e.altKey) return showPanel(state.panel === "shapes" ? null : "shapes")
        if (e.key === " " && !(e.target as Element).matches?.("button")) { e.preventDefault(); if (!e.repeat) tools.panning = true; return }
        if (e.key === "Enter" && (e.target as Element).matches?.("button, summary")) return
        if (e.key === "Enter" && tools.crop) return tools.applyCrop()
        if (e.key === "Enter" && tools.name === "polygon") return tools.finish()
        if (e.key === "PageUp") { e.preventDefault(); if (tools.crop) tools.cancelCrop(); return void editor.goTo(editor.pageIndex - 1) }
        if (e.key === "PageDown") { e.preventDefault(); if (tools.crop) tools.cancelCrop(); return void editor.goTo(editor.pageIndex + 1) }
        if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); return editor.remove() }
        const step = (e.shiftKey ? 10 : 1) * Math.max(1, Math.round(editor.page.width / 1000))
        const arrows = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key]
        if (arrows && editor.active) { e.preventDefault(); return editor.nudge(...arrows) }
        const tool = ({ v: "select", p: "draw", e: "erase", b: "fill", g: "gradient", i: "pick", t: "text", l: "lasso", z: "zoom", q: "select", d: "draw", c: "pick", a: "lasso", h: "pan" } as Record<string, ToolName>)[key]
        if (tool && !e.altKey) { tools.use(tool); if (["draw", "erase", "fill", "gradient", "pick"].includes(tool) && state.panel !== "draw") { state.panel = "draw"; drawRail(); drawPanel() } }
    })
    addEventListener("keyup", e => { if (e.key === " ") tools.panning = false })
    addEventListener("blur", () => { tools.panning = false; away = true })

    let lastCopy: "object" | "text" | null = null
    let copyToken: string | null = null
    let away = false // the window was left since the last copy: only then can something newer be in the clipboard
    let lastObjectCopyAt = 0
    for (const kind of ["copy", "cut"] as const) {
        addEventListener(kind, e => {
            const activeInput = document.activeElement?.matches?.("input:not([type=range]):not([type=checkbox]):not([type=color]), textarea")
            if (typing(e) || activeInput) { lastCopy = "text"; copyToken = null; return }
            if (popup || picker) return
            if (performance.now() - lastObjectCopyAt > 50) {
                if (!editor.selected.length) return
                if (kind === "cut" && tools.crop) tools.cancelCrop()
                lastCopy = "object"
                copyToken = newId()
                away = false
                editor.copy().then(() => { if (kind === "cut") editor.remove() })
            }
            if (lastCopy === "object" && copyToken) {
                e.preventDefault()
                e.clipboardData?.setData("application/x-incursion-object", copyToken)
                e.clipboardData?.setData("text/plain", "")
            }
        })
    }
    addEventListener("paste", async e => {
        // Linux pastes with the middle button too. On the page that button moves the view.
        if (performance.now() - (tools.middleAt ?? -1000) < 400) return e.preventDefault()
        if (typing(e)) return
        if (tools.crop) tools.cancelCrop()
        const files = [...e.clipboardData!.files].filter(f => f.type.startsWith("image/"))
        const words = e.clipboardData!.getData("text/plain")
        const marker = e.clipboardData!.getData("application/x-incursion-object")
        const hasExternal = (away || lastCopy !== "object") && (!copyToken || marker !== copyToken) && (files.length > 0 || Boolean(words.trim()))
        if (lastCopy === "object" && editor.clipboard && !hasExternal) { e.preventDefault(); return editor.paste() }
        if (hasExternal) { lastCopy = null; copyToken = null }
        if (files.length) { e.preventDefault(); return addPhotos(files) }
        if (words.trim()) { e.preventDefault(); await fontReady("Inter"); editor.add(editor.centre(editor.text(words.slice(0, 5000), { fontFamily: "Inter" }))) }
    })

    let depth = 0
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files")
    addEventListener("dragenter", e => { if (hasFiles(e)) { depth++; $("drop")!.hidden = false } })
    addEventListener("dragleave", e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $("drop")!.hidden = true } })
    addEventListener("dragover", e => { if (hasFiles(e) || ["text/x-shape", "text/x-made"].some(type => e.dataTransfer?.types.includes(type))) e.preventDefault() })
    addEventListener("drop", e => {
        depth = 0
        $("drop")!.hidden = true
        const id = e.dataTransfer!.getData("text/x-shape"), files = [...e.dataTransfer!.files]
        const made = ai.made.find(row => row.id === e.dataTransfer!.getData("text/x-made"))
        if (!id && !made && !files.length) return
        e.preventDefault()
        const at = $("holder")!.contains(e.target as Node) ? editor.canvas.getScenePoint(e) : null
        if (id) return at && addShape(id, at)
        if (made) return at && placeMade(made, at)
        const project = files.find(f => f.name.endsWith(".json") || isPSD(f.name))
        if (project) openProject(project)
        else {
            const hit = at && files.length === 1 ? editor.objectAt(at) : undefined
            if (isClosedShape(hit)) fillShape(hit, files[0])
            else addPhotos(files, at)
        }
    })
    function guideControls() {
        const hasGuides = Boolean(editor.page.guides && (editor.page.guides.x.length || editor.page.guides.y.length))
        const row = (axis: "x" | "y", labelKey: string, addKey: string) => {
            const max = axis === "x" ? editor.page.width : editor.page.height
            const input = h("input", { type: "number", min: 0, max, value: Math.round(max / 2), "aria-label": t(labelKey) })
            const add = () => {
                const value = Number(input.value)
                if (!Number.isFinite(value) || value < 0 || value > max) return
                editor.addGuide(axis, value)
                drawPanel()
            }
            return h("div", { class: "guide-row" },
                h("span", {}, t(labelKey)),
                input,
                button("plus", t(addKey), add))
        }
        return h("div", {},
            row("x", "verticalGuide", "addVerticalGuide"),
            row("y", "horizontalGuide", "addHorizontalGuide"),
            h("button", { class: "plain wide", type: "button", style: "margin-top:6px", disabled: !hasGuides, onclick: () => { editor.clearGuides(); drawPanel() } }, t("removeGuides")))
    }

    // ---- rulers and dragging guides ----
    const rulerStep = (zoom: number): number => {
        const raw = 50 / Math.max(zoom, 0.001)
        const pow = 10 ** Math.floor(Math.log10(raw))
        const norm = raw / pow
        if (norm <= 1) return pow
        if (norm <= 2) return 2 * pow
        if (norm <= 5) return 5 * pow
        return 10 * pow
    }

    function drawRulers() {
        if (!editor.showRuler) return
        const topEl = $("ruler-top") as HTMLCanvasElement | null
        const leftEl = $("ruler-left") as HTMLCanvasElement | null
        if (!topEl || !leftEl) return
        const dpr = window.devicePixelRatio || 1
        const styles = getComputedStyle(document.documentElement)
        const bg = styles.getPropertyValue("--paper").trim() || "#ffffff"
        const line = styles.getPropertyValue("--line").trim() || "#d8dfdc"
        const ink = styles.getPropertyValue("--soft").trim() || "#5b6a64"
        const v = editor.canvas.viewportTransform
        const step = rulerStep(v[0])
        const minor = step / 2

        const tw = Math.max(1, topEl.clientWidth), th = 20
        if (topEl.width !== Math.round(tw * dpr) || topEl.height !== Math.round(th * dpr)) {
            topEl.width = Math.round(tw * dpr)
            topEl.height = Math.round(th * dpr)
        }
        const tg = topEl.getContext("2d")!
        tg.setTransform(dpr, 0, 0, dpr, 0, 0)
        tg.fillStyle = bg; tg.fillRect(0, 0, tw, th)
        tg.font = "10px Inter, system-ui, sans-serif"
        tg.textBaseline = "top"
        const xStart = Math.floor(((0 - v[4]) / v[0]) / minor) * minor
        const xEnd = ((tw - v[4]) / v[0]) + minor
        tg.strokeStyle = line; tg.fillStyle = ink; tg.lineWidth = 1
        tg.beginPath()
        for (let p = xStart; p <= xEnd; p += minor) {
            const sx = Math.round(p * v[0] + v[4]) + 0.5
            if (sx < 0 || sx > tw) continue
            const major = Math.abs(p / step - Math.round(p / step)) < 1e-4
            tg.moveTo(sx, major ? 10 : 15); tg.lineTo(sx, th)
            if (major) tg.fillText(String(Math.round(p)), sx + 3, 2)
        }
        tg.stroke()

        const lw = 20, lh = Math.max(1, leftEl.clientHeight)
        if (leftEl.width !== Math.round(lw * dpr) || leftEl.height !== Math.round(lh * dpr)) {
            leftEl.width = Math.round(lw * dpr)
            leftEl.height = Math.round(lh * dpr)
        }
        const lg = leftEl.getContext("2d")!
        lg.setTransform(dpr, 0, 0, dpr, 0, 0)
        lg.fillStyle = bg; lg.fillRect(0, 0, lw, lh)
        lg.font = "10px Inter, system-ui, sans-serif"
        lg.textBaseline = "top"
        const yStart = Math.floor(((0 - v[5]) / v[3]) / minor) * minor
        const yEnd = ((lh - v[5]) / v[3]) + minor
        lg.strokeStyle = line; lg.fillStyle = ink; lg.lineWidth = 1
        lg.beginPath()
        for (let p = yStart; p <= yEnd; p += minor) {
            const sy = Math.round(p * v[3] + v[5]) + 0.5
            if (sy < 0 || sy > lh) continue
            const major = Math.abs(p / step - Math.round(p / step)) < 1e-4
            lg.moveTo(major ? 10 : 15, sy); lg.lineTo(lw, sy)
            if (major) {
                lg.save()
                lg.translate(2, sy - 3)
                lg.rotate(-Math.PI / 2)
                lg.fillText(String(Math.round(p)), 0, 0)
                lg.restore()
            }
        }
        lg.stroke()
    }

    function syncRulerVisibility() {
        const on = editor.showRuler
        $("canvas-area")!.classList.toggle("has-ruler", on)
        $("ruler-corner")!.hidden = !on
        $("ruler-top")!.hidden = !on
        $("ruler-left")!.hidden = !on
        editor.resize()
        drawRulers()
    }

    function nearSelectedHandle(e: PointerEvent | MouseEvent, sx: number, sy: number): boolean {
        const active = editor.active
        if (!active || !active.hasControls) return false
        const touch = e instanceof PointerEvent && e.pointerType === "touch"
        const reach = (touch ? active.touchCornerSize : active.cornerSize) / 2 + 4
        const coords = active.oCoords
        if (!coords) return false
        for (const [key, pt] of Object.entries(coords)) {
            if (!active.isControlVisible(key)) continue
            if (Math.hypot(pt.x - sx, pt.y - sy) <= reach) return true
        }
        return false
    }

    function guideHit(e: PointerEvent | MouseEvent): { axis: "x" | "y"; index: number } | null {
        const guides = editor.page.guides
        if (!guides || !editor.showRuler || tools.name !== "select" || tools.crop || tools.handPan) return null
        const rect = $("holder")!.getBoundingClientRect()
        const sx = e.clientX - rect.left, sy = e.clientY - rect.top
        if (sx < 0 || sy < 0 || sx > rect.width || sy > rect.height) return null
        if (nearSelectedHandle(e, sx, sy)) return null
        const v = editor.canvas.viewportTransform
        let best: { axis: "x" | "y"; index: number; dist: number } | null = null
        for (let index = 0; index < guides.x.length; index++) {
            const dist = Math.abs(sx - (guides.x[index] * v[0] + v[4]))
            if (dist <= 5 && (!best || dist < best.dist)) best = { axis: "x", index, dist }
        }
        for (let index = 0; index < guides.y.length; index++) {
            const dist = Math.abs(sy - (guides.y[index] * v[3] + v[5]))
            if (dist <= 5 && (!best || dist < best.dist)) best = { axis: "y", index, dist }
        }
        return best ? { axis: best.axis, index: best.index } : null
    }

    function startRulerDrag(axis: "x" | "y", e: PointerEvent) {
        if (e.button !== 0 || !editor.showRuler) return
        e.preventDefault()
        guideDrag = { axis, index: -1, moved: false, existed: false }
    }

    $("ruler-top")!.addEventListener("pointerdown", e => startRulerDrag("y", e))
    $("ruler-left")!.addEventListener("pointerdown", e => startRulerDrag("x", e))
    $("holder")!.addEventListener("pointerdown", e => {
        if (e.button !== 0 || tools.pinched) return
        const hit = guideHit(e)
        if (!hit) return
        e.preventDefault()
        e.stopPropagation()
        guideDrag = { ...hit, moved: false, existed: true }
    }, { capture: true })
    $("holder")!.addEventListener("dblclick", e => {
        const hit = guideHit(e)
        if (!hit) return
        e.preventDefault()
        e.stopPropagation()
        editor.removeGuide(hit.axis, hit.index)
        if (state.panel === "page") drawPanel()
    }, { capture: true })
    $("holder")!.addEventListener("pointermove", e => {
        if (guideDrag || !editor.showRuler || tools.name !== "select" || tools.crop || tools.handPan) return
        const hit = guideHit(e)
        if (hit) editor.canvas.setCursor(hit.axis === "x" ? "col-resize" : "row-resize")
    })
    addEventListener("pointermove", e => {
        if (!guideDrag) return
        const rect = $("holder")!.getBoundingClientRect()
        const v = editor.canvas.viewportTransform
        const inside = guideDrag.axis === "x" ? e.clientX >= rect.left : e.clientY >= rect.top
        if (!inside) {
            if (guideDrag.index >= 0) {
                editor.removeGuide(guideDrag.axis, guideDrag.index, false)
                guideDrag.index = -1
                guideDrag.moved = true
            }
            return
        }
        const pos = guideDrag.axis === "x" ? (e.clientX - rect.left - v[4]) / v[0] : (e.clientY - rect.top - v[5]) / v[3]
        const max = guideDrag.axis === "x" ? editor.page.width : editor.page.height
        if (guideDrag.index < 0) {
            if (pos >= 0 && pos <= max) {
                guideDrag.index = editor.addGuide(guideDrag.axis, pos, false)
                guideDrag.moved = true
            }
        } else {
            editor.moveGuide(guideDrag.axis, guideDrag.index, pos)
            guideDrag.moved = true
        }
    })
    const finishGuideDrag = () => {
        if (!guideDrag) return
        const { moved, existed, index } = guideDrag
        guideDrag = null
        if (moved || (!existed && index >= 0)) {
            editor.commit()
            if (state.panel === "page") drawPanel()
        }
    }
    addEventListener("pointerup", finishGuideDrag)
    addEventListener("pointercancel", finishGuideDrag)

    $("fonts")!.addEventListener("change", async e => {
        const file = (e.target as HTMLInputElement).files?.[0]
        ;(e.target as HTMLInputElement).value = ""
        if (!file) return
        const result = await addOwnFont(file)
        if ("error" in result) {
            const keys = { type: "fontWrongType", size: "fontTooBig", limit: "fontLimit", load: "fontFailed" } as const
            toast(t(keys[result.error]))
            return
        }
        if (state.panel === "text") drawPanel()
        drawBar()
    })

    $("photos")!.addEventListener("change", e => {
        const files = [...(e.target as HTMLInputElement).files!]
        ;(e.target as HTMLInputElement).value = ""
        const target = photoTarget
        photoTarget = null
        if (target && files[0]) fillShape(target, files[0])
        else if (files.length) addPhotos(files)
    })
    $("photos")!.addEventListener("cancel", () => { photoTarget = null; cutNext = false })
    $("project")!.addEventListener("change", e => { if ((e.target as HTMLInputElement).files![0]) openProject((e.target as HTMLInputElement).files![0]); (e.target as HTMLInputElement).value = "" })
    addEventListener("pointerdown", e => {
        const on = e.target as Node
        if (picker?.box.contains(on) || pipette?.sheet.contains(on)) return
        if (picker && !picker.anchor.contains(on)) closePicker()
        if (popup && !popup.box.contains(on) && !popup.anchor.contains(on)) {
            if (!(popup.key === "position" && $("holder")!.contains(on))) closePopup()
        }
    }, true)
    $("holder")!.addEventListener("contextmenu", e => e.preventDefault())
    new ResizeObserver(() => { editor.resize(); drawRulers() }).observe($("holder")!)

    // ---- reacting to the editor ----
    editor.addEventListener("selection", () => {
        if (popup?.key === "position" && !editor.active) closePopup()
        drawBar()
        highlightLayers()
        live.syncPos?.(true)
    })
    editor.addEventListener("transform", e => live.syncPos?.(!(e as CustomEvent<{ fromInput?: boolean }>).detail?.fromInput))
    editor.addEventListener("layers", refreshLayers)
    editor.addEventListener("change", e => {
        history()
        live.syncPos?.(false)
        if (editor.history[editor.cursor] !== untouched) untouched = null
        if (replaced) {
            const first = editor.history.indexOf(replaced.first), side = first > editor.cursor ? replaced.old : replaced.now
            if (side.id !== designId) {
                (side === replaced.old ? replaced.now : replaced.old).title = editor.title ?? ""
                designId = side.id
                editor.title = side.title
                drawTop()
            }
        }
        saveSoon()
        if ((e as CustomEvent<{ restored?: boolean }>).detail?.restored) {
            if (["clone", "heal", "mask", "area"].includes(tools.name) && !tools.retouchTarget) tools.use("select")
            else if (tools.name === "area" && tools.retouchTarget && !tools.retouchTarget.areas?.some(a => a.id === tools.areaId)) {
                const next = tools.retouchTarget.areas?.at(-1)
                if (next) tools.startArea(tools.retouchTarget, next.id)
                else tools.finishRetouch()
            }
            closePopup(); drawBar(); drawRulers(); if (state.panel === "page") drawPanel()
        }
        else refreshPageThumbs()
    })
    editor.addEventListener("pages", () => { drawPages(); drawRulers(); if (state.panel === "page") drawPanel() })
    editor.addEventListener("view", () => { if (live.zoom) live.zoom.textContent = Math.round(editor.zoom * 100) + "%"; drawRulers() })
    editor.addEventListener("ruler", syncRulerVisibility)
    editor.addEventListener("tool", () => { closePopup(); drawBar(); drawView(); if (["draw", "shapes"].includes(state.panel!)) drawPanel() })
    editor.addEventListener("options", () => {
        if (["draw", "shapes"].includes(state.panel!)) drawPanel()
        if (["clone", "heal", "mask", "area"].includes(tools.name)) drawBar()
    })
    editor.addEventListener("crop", () => { closePopup(); drawBar() })
    editor.addEventListener("hint", e => {
        const { key, values = [] } = (e as CustomEvent<{ key: string; values?: string[] }>).detail
        if (key === "exportCapped" && values.length >= 2) lastCapped = [values[0], values[1]]
        toast(t(key, ...values))
    })

    // ---- start ----
    // After a crash the Linux window opens the page again: #recovered brings the last design back,
    // #fresh does not, because that design may be what crashed it.
    const hash = location.hash, fresh = hash === "#fresh"
    if (hash) location.hash = ""
    try {
        ai.key = localStorage.getItem("openrouter-key") ?? ""
        ai.model = AI_MODELS.find(m => m[0] === localStorage.getItem("ai-model"))?.[0] ?? ai.model
    } catch { /* private window */ }
    loadMade().then(list => { if (Array.isArray(list)) { ai.made = [...ai.made, ...list]; refreshAI() } }).catch(() => {})
    let theme = null
    try { theme = localStorage.getItem("theme") } catch { /* private window */ }
    try { setLanguage(localStorage.getItem("language")) } catch { /* private window */ }
    drawAll()
    setTheme(theme === "dark" ? "dark" : "light")
    drawBar()
    // On a phone the keyboard takes half the screen: fold the menu away so the page stays readable while writing.
    // Only once the keyboard is there (the window got lower): folding during the tap itself takes the focus and stops it from opening.
    let height = innerHeight
    addEventListener("resize", () => {
        const lower = innerHeight < height - 120
        height = innerHeight
        if (lower && state.panel && (editor.active as IText | undefined)?.isEditing) foldOnPhone()
    })
    // A phone may end a hidden app at any moment, so text that is still being written is kept too.
    addEventListener("visibilitychange", () => {
        if (!document.hidden) return
        flush().catch(() => {})
    })
    loadStoredFonts().catch(() => {})
        .then(() => { if (state.panel === "text") drawPanel(); return listDesigns() }).then(list => { mine = [...mine, ...list.filter(card => !mine.some(m => m.id === card.id))]; refreshMine() }).catch(() => {})
        .then(lastDesign).then(async ({ id, project }) => {
            if ((project?.objects?.length || (Array.isArray(project?.more) && project.more.length > 0)) && !fresh && !generation && editor.history.length < 2 && !editor.objects.length && !editor.title) { await openData(project, id ?? newId(), Boolean(id)); toast(t(hash === "#recovered" ? "recovered" : "restored")) }
            else if (fresh) toast(t("recoveredFresh"))
        }).catch(() => {}).finally(() => { document.documentElement.dataset.ready = "true" })
    return { back, closing, openText, convert }
}
