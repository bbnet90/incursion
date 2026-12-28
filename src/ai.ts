// Small designs made by an AI model through OpenRouter. Used only after the user has pasted a key.
// The model answers with plain data. Everything in it is checked here before it becomes an object.
import { FONTS } from "./fonts.ts"
import { SHAPES } from "./shapes.ts"
import type { Design, Row } from "./types.ts"

interface RawRow {
    type?: unknown; content?: unknown; id?: unknown; x?: unknown; y?: unknown; w?: unknown; h?: unknown
    fill?: unknown; stroke?: unknown; strokeWidth?: unknown; angle?: unknown; font?: unknown; align?: unknown; bold?: unknown
}
interface RawDesign { name?: unknown; width?: unknown; height?: unknown; background?: unknown; items?: unknown }
interface ApiResponse { error?: { code?: unknown }; choices?: { message?: { content?: unknown } }[] }
interface AskOptions { key: string; model: string; prompt: string; signal?: AbortSignal }

export const AI_URL = "https://openrouter.ai/api/v1/chat/completions"
export const AI_MODELS: [string, string][] = [
    ["nvidia/nemotron-3.5-super-vl:free", "Nemotron 3.5 Super"],
    ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "Nemotron 3 Nano Omni"]
]
const MAX_ITEMS = 40

// One finished design shows the model more than rules do.
const EXAMPLE = { name: "Lemonade stand", width: 1000, height: 1000, background: "#fff3c4", items: [
    { type: "shape", id: "oval", x: 520, y: 90, w: 400, h: 400, fill: "#ffd21f" },
    { type: "shape", id: "oval", x: 560, y: 130, w: 320, h: 320, fill: "#fff8dc" },
    { type: "shape", id: "oval", x: 580, y: 150, w: 280, h: 280, fill: "#ffd21f" },
    { type: "shape", id: "rect", x: 715, y: 150, w: 10, h: 280, fill: "#fff8dc" },
    { type: "shape", id: "rect", x: 580, y: 285, w: 280, h: 10, fill: "#fff8dc" },
    { type: "shape", id: "star4", x: 420, y: 110, w: 70, h: 70, fill: "#e4572e" },
    { type: "shape", id: "star4", x: 470, y: 420, w: 40, h: 40, fill: "#e4572e" },
    { type: "text", content: "FRESH\nLEMONADE", x: 70, y: 500, w: 860, h: 270, fill: "#17452f", font: "Archivo Black", align: "left" },
    { type: "shape", id: "roundrect", x: 70, y: 810, w: 520, h: 110, fill: "#e4572e" },
    { type: "text", content: "Ice cold, all summer", x: 100, y: 830, w: 460, h: 70, fill: "#ffffff", font: "Poppins", align: "center", bold: true }
] }

export const systemPrompt = `You are a graphic designer. You make one small design from flat shapes and text and answer with JSON only: no explanation, no markdown.

{"name":"2-4 words","width":1000,"height":1000,"background":"#rrggbb or null","items":[
 {"type":"shape","id":"oval","x":0,"y":0,"w":100,"h":100,"fill":"#rrggbb or null","stroke":"#rrggbb or null","strokeWidth":0,"angle":0},
 {"type":"text","content":"words","x":0,"y":0,"w":500,"h":100,"fill":"#rrggbb","font":"Poppins","align":"left, center or right","bold":true}]}

Rules:
- width and height: 200 to 1200. Choose the shape of the page that suits the design. x and y are the top left corner of an item. Later items cover earlier ones.
- Use background null for a badge, sticker or logo, so it can be placed on other designs.
- Shape ids: ${SHAPES.join(", ")}. Nothing else exists: build pictures from these. "line" and "curve" need a stroke, not a fill.
- Fonts: ${FONTS.map(f => f[0]).join(", ")}. Use at most two.
- A text item is a box. The text is made as large as fits in w and h, so give important words a big box. Use \\n for line breaks. Text boxes must not overlap each other.
- Usually 8 to 20 items. Draw the subject itself from several shapes (for example a cup from a roundrect, an oval and a curve), make it big, and add a few small accents. Fill the page: no large empty areas. Keep everything important at least 5% away from the edges. Align items to each other.
- Use 2 to 4 colours that suit the subject, with strong contrast between text and what is behind it.
- One clear focal point. No filler text, no emoji. Never invent phone numbers, prices, dates or addresses.
- Write the texts in the language of the request, with correct spelling.

An example of a good answer to "poster for a lemonade stand" (do not copy its colours or layout):
${JSON.stringify(EXAMPLE)}`

const number = (v: unknown, min: number, max: number, fallback: number): number => Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.min(max, Math.max(min, Number(v))) : fallback
const color = (v: unknown): string | null => typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim() : null

export function parseDesign(answer: unknown): Design {
    const text = String(answer ?? "").replace(/<think>[\s\S]*?<\/think>/g, "")
    let raw: RawDesign | null
    try { raw = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) } catch { throw new Error("answer") }
    if (!raw || !Array.isArray(raw.items)) throw new Error("answer")
    const width = Math.round(number(raw.width, 200, 1200, 1000)), height = Math.round(number(raw.height, 200, 1200, 1000))
    const items: Row[] = []
    for (const row of raw.items.slice(0, MAX_ITEMS) as (RawRow | null)[]) {
        if (!row || typeof row !== "object") continue
        const box = { x: number(row.x, -width, width * 2, 0), y: number(row.y, -height, height * 2, 0), w: number(row.w, 0, width * 2, 0), h: number(row.h, 0, height * 2, 0) }
        if (row.type === "text" && typeof row.content === "string" && row.content.trim()) {
            if (box.w < 10 || box.h < 6) continue
            items.push({
                type: "text", content: row.content.replaceAll("\\n", "\n").trim().slice(0, 400), x: box.x, y: box.y, width: box.w, h: box.h,
                fill: color(row.fill) ?? "#1b1830", font: FONTS.find(f => f[0] === row.font)?.[0] ?? "Poppins",
                align: ["left", "center", "right"].includes(row.align as string) ? row.align as string : "left", bold: row.bold === true
            })
        } else if (row.type === "shape" && SHAPES.includes(row.id as string)) {
            const open = row.id === "line" || row.id === "curve"
            if (Math.max(box.w, box.h) < 1) continue
            let fill = open ? null : color(row.fill), stroke = color(row.stroke), strokeWidth = number(row.strokeWidth, 0, 200, 0)
            if (open) { stroke ??= color(row.fill) ?? "#1b1830"; strokeWidth ||= 6 }
            if (!strokeWidth) stroke = null
            if (!fill && !stroke) continue
            items.push({ type: "shape", id: row.id as string, x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h), fill, stroke, strokeWidth, angle: number(row.angle, -360, 360, 0) })
        }
    }
    if (!items.length) throw new Error("answer")
    return { name: typeof raw.name === "string" ? raw.name.trim().slice(0, 60) : "", width, height, background: color(raw.background), items }
}

// Errors carry a short code as their message: key, credit, busy, offline, answer.
export async function askDesign({ key, model, prompt, signal }: AskOptions): Promise<Design> {
    let response: Response
    try {
        response = await fetch(AI_URL, {
            method: "POST", signal, referrerPolicy: "no-referrer",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model, max_tokens: 12000, messages: [{ role: "system", content: systemPrompt }, { role: "user", content: prompt }] })
        })
    } catch (error) {
        if (signal?.aborted) throw error
        throw new Error("offline")
    }
    const data = await response.json().catch(() => null) as ApiResponse | null
    const status = response.ok ? data?.error?.code : response.status
    if (status === 401 || status === 403) throw new Error("key")
    if (status === 402) throw new Error("credit")
    if (status || !data) throw new Error("busy")
    return parseDesign(data.choices?.[0]?.message?.content)
}
