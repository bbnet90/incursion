import type { Design, ShapeRow, TextRow } from "./types.ts"

// Page sizes and ready designs. A design is plain data: ui.js turns every row into its own object.
// Positions and sizes are in page pixels; x and y are the top left corner.
export const SIZES: [string, number, number][] = [
    ["Instagram post", 1080, 1080], ["Instagram story", 1080, 1920], ["Poster (A4)", 2480, 3508],
    ["Presentation", 1920, 1080], ["Logo", 1000, 1000], ["Business card", 1050, 600]
]

// Page shapes, width to height
export const RATIOS: string[] = ["1:1", "4:5", "3:4", "2:3", "9:16", "4:3", "3:2", "16:9"]

// "9:16" -> [1080, 1920]: the short side gets the given length. Also reads 9/16, 9x16 and 1,91:1.
export function ratioSize(words: string, short: number = 1080): [number, number] | null {
    const match = /^\s*(\d+(?:[.,]\d+)?)\s*[:/x×]\s*(\d+(?:[.,]\d+)?)\s*$/i.exec(words)
    if (!match) return null
    const [w, h] = match.slice(1).map(v => Number(v.replace(",", ".")))
    if (!(w > 0 && h > 0) || Math.max(w / h, h / w) > 20) return null
    const s = Math.min(short / Math.min(w, h), 8000 / Math.max(w, h))
    return [Math.max(16, Math.round(w * s)), Math.max(16, Math.round(h * s))]
}

const text = (content: string, x: number, y: number, width: number, size: number, fill: string, font: string, more: Pick<TextRow, "align" | "bold" | "line"> = {}): TextRow => ({ type: "text", content, x, y, width, size, fill, font, align: "left", ...more })
const shape = (id: string, x: number, y: number, w: number, h: number, fill: string | null, more: Pick<ShapeRow, "stroke" | "strokeWidth" | "angle"> = {}): ShapeRow => ({ type: "shape", id, x, y, w, h, fill, ...more })

export const DESIGNS: Design[] = [
    { name: "Match day", width: 1080, height: 1080, background: "#123c2f", items: [
        shape("oval", 560, 420, 760, 760, "#d9f24b"),
        shape("curve", 640, 470, 420, 640, null, { stroke: "#123c2f", strokeWidth: 16 }),
        text("MATCH\nDAY", 70, 70, 900, 290, "#ffffff", "Bebas Neue", { line: .86 }),
        text("Saturday 14:00", 76, 640, 440, 54, "#d9f24b", "Poppins", { bold: true }),
        text("Court 3\nBring water and a friend", 76, 730, 420, 34, "#d5e6de", "Poppins", { line: 1.4 })
    ] },
    { name: "Coffee offer", width: 1080, height: 1080, background: "#f3e3d0", items: [
        shape("oval", 270, 300, 540, 540, "#8c3b1f"),
        shape("oval", 320, 350, 440, 440, "#5a2412"),
        shape("heart", 450, 480, 180, 170, "#f3e3d0"),
        text("Second cup is on us", 90, 90, 900, 104, "#3b1a0e", "DM Serif Display", { align: "center" }),
        text("Every weekday before 10:00", 140, 890, 800, 42, "#3b1a0e", "Lora", { align: "center" }),
        text("ask at the counter", 240, 955, 600, 48, "#8c3b1f", "Caveat", { align: "center", bold: true })
    ] },
    { name: "Big sale", width: 1080, height: 1080, background: "#ffd21f", items: [
        shape("star6", 610, 40, 430, 430, "#e4002b", { angle: 0 }),
        text("-50%", 640, 190, 370, 122, "#ffffff", "Archivo Black", { align: "center" }),
        text("BIG\nWEEKEND\nSALE", 70, 440, 960, 146, "#141414", "Archivo Black", { line: .95 }),
        shape("rect", 76, 990, 928, 8, "#141414"),
        text("Friday to Sunday, in store and online", 76, 925, 928, 36, "#141414", "Poppins")
    ] },
    { name: "Quote", width: 1080, height: 1080, background: "#1d2a44", items: [
        text("“", 80, 60, 300, 300, "#f28f79", "Playfair Display", { bold: true }),
        text("Small steps every day become a long way.", 110, 400, 860, 92, "#fdf6ee", "Playfair Display", { line: 1.2 }),
        shape("rect", 112, 860, 120, 6, "#f28f79"),
        text("your name", 112, 890, 700, 40, "#b9c4da", "Lora")
    ] },
    { name: "Story: new post", width: 1080, height: 1920, background: "#e9ddff", items: [
        shape("roundrect", 130, 420, 820, 980, "#ffffff"),
        shape("roundrect", 190, 480, 700, 620, "#5b2bd6"),
        shape("lightning", 430, 580, 220, 420, "#ffe14d"),
        text("NEW POST", 90, 150, 900, 190, "#24104f", "Bebas Neue", { align: "center" }),
        text("Tap to see what is new", 200, 1180, 680, 52, "#24104f", "Poppins", { align: "center", bold: true }),
        shape("arrow-up", 490, 1540, 100, 130, "#5b2bd6")
    ] },
    { name: "Story: countdown", width: 1080, height: 1920, background: "#0f1115", items: [
        text("3", 90, 200, 900, 940, "#ff5a36", "Bebas Neue", { align: "center" }),
        text("DAYS TO GO", 90, 1270, 900, 150, "#ffffff", "Bebas Neue", { align: "center" }),
        text("Something new is coming. Stay close.", 190, 1470, 700, 48, "#a8adb8", "Inter", { align: "center", line: 1.4 }),
        shape("rect", 90, 150, 900, 10, "#ff5a36")
    ] },
    { name: "Event poster", width: 2480, height: 3508, background: "#f7f3ea", items: [
        shape("oval", 1040, 620, 1720, 1720, "#ff6b3d"),
        shape("rect", 0, 2160, 2480, 1348, "#17324d"),
        text("SUMMER\nNIGHTS", 160, 180, 2160, 440, "#17324d", "Archivo Black", { line: .92 }),
        text("Open air music", 170, 1420, 1500, 200, "#17324d", "Pacifico"),
        text("21 June\n19:00", 170, 2360, 1100, 250, "#ffffff", "Oswald", { bold: true, line: 1.1 }),
        text("City park, main stage\nFree entry", 1330, 2400, 1000, 110, "#ffd9c9", "Oswald", { line: 1.4 })
    ] },
    { name: "Notice poster", width: 2480, height: 3508, background: "#ffffff", items: [
        shape("rect", 0, 0, 2480, 1180, "#0057b8"),
        text("Please\nnote", 180, 170, 2100, 440, "#ffffff", "Poppins", { bold: true, line: 1 }),
        text("We are closed on Monday", 180, 1480, 2100, 220, "#12233a", "Poppins", { bold: true, line: 1.15 }),
        text("We open again on Tuesday at 09:00. Thank you for understanding.", 180, 2120, 1960, 110, "#3d4d63", "Poppins", { line: 1.45 }),
        shape("rect", 180, 3150, 2120, 10, "#0057b8"),
        text("Your business name", 180, 3210, 2100, 90, "#0057b8", "Poppins", { bold: true })
    ] },
    { name: "Price list", width: 2480, height: 3508, background: "#fbf7ef", items: [
        text("Menu", 180, 160, 2120, 480, "#24432f", "Playfair Display", { align: "center", bold: true }),
        shape("rect", 1040, 780, 400, 10, "#c96f3b"),
        ...[["Tea", "30"], ["Turkish coffee", "70"], ["Filter coffee", "90"], ["Fresh orange juice", "110"], ["Toast", "120"], ["Cake of the day", "140"]].flatMap(([name, price], i) => [
            text(name, 260, 960 + i * 330, 1400, 130, "#24432f", "Lora"),
            text(price, 1720, 960 + i * 330, 500, 130, "#c96f3b", "Lora", { align: "right", bold: true }),
            shape("rect", 260, 1160 + i * 330, 1960, 4, "#d9cfba")
        ]),
        text("Prices are examples", 180, 3160, 2120, 80, "#7d8a7f", "Caveat", { align: "center" })
    ] },
    { name: "Title slide", width: 1920, height: 1080, background: "#f4f6f5", items: [
        shape("rect", 1240, 0, 680, 1080, "#0b7a5c"),
        shape("righttriangle", 1240, 400, 680, 680, "#0a5f49"),
        text("Presentation title", 120, 330, 1020, 128, "#10231d", "Space Grotesk", { bold: true, line: 1.05 }),
        text("One sentence that says what this is about", 124, 640, 900, 44, "#4c5f58", "Space Grotesk", { line: 1.35 }),
        text("Name, date", 124, 940, 800, 32, "#0b7a5c", "Space Grotesk", { bold: true })
    ] },
    { name: "Round logo", width: 1000, height: 1000, background: null, items: [
        shape("oval", 100, 100, 800, 800, "#12355b"),
        shape("oval", 140, 140, 720, 720, null, { stroke: "#f5d06f", strokeWidth: 10 }),
        shape("star5", 420, 220, 160, 154, "#f5d06f"),
        text("NORTH", 160, 400, 680, 190, "#ffffff", "Oswald", { align: "center", bold: true }),
        text("since 2026", 160, 650, 680, 74, "#f5d06f", "Caveat", { align: "center", bold: true })
    ] },
    { name: "Business card", width: 1050, height: 600, background: "#ffffff", items: [
        shape("rect", 0, 0, 34, 600, "#e4572e"),
        text("Your Name", 100, 90, 800, 84, "#1f2430", "Space Grotesk", { bold: true }),
        text("What you do", 102, 200, 800, 38, "#e4572e", "Space Grotesk"),
        text("phone\nemail\nwebsite", 102, 390, 700, 32, "#4a5162", "Space Grotesk", { line: 1.45 }),
        shape("diamond", 820, 370, 130, 130, "#1f2430")
    ] }
]
