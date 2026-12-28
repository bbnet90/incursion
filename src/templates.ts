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
    ] },
    // ---- posts ----
    { name: "Birthday", width: 1080, height: 1080, background: "#ffd9e2", items: [
        shape("oval", 90, 110, 200, 240, "#ff5c8a"), shape("oval", 790, 70, 200, 240, "#5b6cff"), shape("oval", 660, 190, 170, 204, "#ffc53d"),
        shape("curve", 185, 350, 50, 160, null, { stroke: "#7a2743", strokeWidth: 5 }), shape("curve", 885, 310, 50, 190, null, { stroke: "#7a2743", strokeWidth: 5 }), shape("curve", 742, 394, 40, 120, null, { stroke: "#7a2743", strokeWidth: 5 }),
        text("Happy\nBirthday", 90, 510, 900, 146, "#7a2743", "Pacifico", { align: "center", line: 1.3 }),
        text("dear friend", 90, 965, 900, 60, "#ff5c8a", "Caveat", { align: "center", bold: true })
    ] },
    { name: "We are hiring", width: 1080, height: 1080, background: "#f2f0ff", items: [
        shape("callout-rect", 80, 80, 920, 560, "#4b32c3"),
        text("We are\nhiring", 150, 105, 780, 150, "#ffffff", "Space Grotesk", { bold: true, line: 1 }),
        text("Barista, part time", 84, 710, 900, 74, "#1c1440", "Space Grotesk", { bold: true }),
        text("Send your CV by 30 June", 84, 815, 900, 42, "#4f4775", "Space Grotesk"),
        shape("roundrect", 84, 915, 380, 96, "#ffb02e"),
        text("Apply now", 84, 938, 380, 42, "#1c1440", "Space Grotesk", { align: "center", bold: true })
    ] },
    { name: "Three tips", width: 1080, height: 1080, background: "#fff8ec", items: [
        text("3 tips for a better morning", 80, 80, 920, 100, "#15323a", "DM Serif Display", { line: 1.05 }),
        ...["Drink a glass of water", "Open the window", "Write down one goal"].flatMap((tip, i) => [
            shape("oval", 80, 400 + i * 205, 140, 140, ["#ef6f4c", "#2a9d8f", "#e9b949"][i]),
            text(String(i + 1), 80, 424 + i * 205, 140, 80, "#ffffff", "Poppins", { align: "center", bold: true }),
            text(tip, 270, 440 + i * 205, 730, 50, "#15323a", "Poppins")
        ])
    ] },
    { name: "New product", width: 1080, height: 1080, background: "#e7efe9", items: [
        shape("roundrect", 540, 0, 540, 1080, "#2f5d50"),
        shape("oval", 330, 300, 480, 480, "#f4b860"),
        text("your\nphoto", 400, 455, 340, 72, "#2f5d50", "Poppins", { align: "center", bold: true, line: 1.1 }),
        text("NEW", 60, 70, 460, 150, "#2f5d50", "Archivo Black"),
        text("Olive oil soap", 60, 850, 440, 62, "#2f5d50", "Lora", { bold: true, line: 1.1 }),
        text("150 TL", 600, 880, 420, 100, "#ffffff", "Archivo Black", { align: "right" })
    ] },
    // ---- stories ----
    { name: "Story: question", width: 1080, height: 1920, background: "#ff7a59", items: [
        shape("callout-oval", 90, 330, 900, 800, "#fff4e8"),
        text("Tea or coffee?", 200, 530, 680, 150, "#5a1f10", "DM Serif Display", { align: "center", line: 1 }),
        shape("roundrect", 110, 1290, 400, 170, "#5a1f10"), shape("roundrect", 570, 1290, 400, 170, "#ffd166"),
        text("Tea", 110, 1335, 400, 66, "#ffffff", "Poppins", { align: "center", bold: true }),
        text("Coffee", 570, 1335, 400, 66, "#5a1f10", "Poppins", { align: "center", bold: true }),
        text("Send me your answer", 110, 1560, 860, 72, "#fff4e8", "Caveat", { align: "center", bold: true })
    ] },
    { name: "Story: discount", width: 1080, height: 1920, background: "#101820", items: [
        shape("oval", -160, 420, 1400, 1080, "#fee715"),
        text("TODAY ONLY", 90, 190, 900, 150, "#fee715", "Bebas Neue", { align: "center" }),
        text("-30%", 40, 720, 1000, 340, "#101820", "Archivo Black", { align: "center" }),
        text("on everything", 90, 1140, 900, 84, "#101820", "Poppins", { align: "center", bold: true }),
        text("Show this story in the shop", 90, 1650, 900, 52, "#ffffff", "Poppins", { align: "center" })
    ] },
    { name: "Story: invitation", width: 1080, height: 1920, background: "#f6efe6", items: [
        shape("roundrect", 80, 120, 920, 1680, null, { stroke: "#9c6b4f", strokeWidth: 6 }),
        shape("heart", 460, 260, 160, 150, "#c4574a"),
        text("Ada & Can", 130, 520, 820, 136, "#4b3327", "Playfair Display", { align: "center", bold: true }),
        text("are getting married", 130, 730, 820, 84, "#9c6b4f", "Caveat", { align: "center" }),
        shape("rect", 440, 920, 200, 5, "#9c6b4f"),
        text("12 September\n18:30", 130, 1000, 820, 92, "#4b3327", "Lora", { align: "center", line: 1.35 }),
        text("Garden house\nWe hope to see you there", 130, 1390, 820, 50, "#4b3327", "Lora", { align: "center", line: 1.5 })
    ] },
    // ---- posters ----
    { name: "Concert poster", width: 2480, height: 3508, background: "#1a103c", items: [
        ...[["#ff3d81", 2000], ["#ff8a3d", 1500], ["#ffd93d", 1000], ["#1a103c", 500]].map(([colour, size]) => shape("oval", 1240 - Number(size) / 2, 1750 - Number(size) / 2, Number(size), Number(size), String(colour))),
        text("LIVE MUSIC", 140, 150, 2200, 560, "#ffffff", "Bebas Neue", { align: "center" }),
        text("Friday 21:00", 140, 2880, 2200, 200, "#ffd93d", "Oswald", { align: "center", bold: true }),
        text("Blue Room, tickets at the door", 140, 3180, 2200, 104, "#ffffff", "Oswald", { align: "center" })
    ] },
    { name: "Course poster", width: 2480, height: 3508, background: "#e8f1ff", items: [
        shape("rect", 0, 0, 900, 3508, "#1746a2"),
        shape("star4", 180, 260, 540, 540, "#ffd23f"), shape("hexagon", 180, 1060, 540, 540, "#ff7f51"), shape("triangle", 180, 1900, 540, 480, "#7ae7c7"), shape("oval", 180, 2660, 540, 540, "#e8f1ff"),
        text("Drawing course", 1060, 260, 1340, 290, "#0d2350", "Poppins", { bold: true, line: 1.05 }),
        text("For beginners", 1060, 1130, 1300, 140, "#1746a2", "Poppins"),
        text("8 weeks\nTuesdays 18:00\nPaper and pencils included", 1060, 1560, 1300, 100, "#0d2350", "Poppins", { line: 1.6 }),
        shape("roundrect", 1060, 2820, 1200, 320, "#ff7f51"),
        text("Sign up now", 1060, 2900, 1200, 128, "#0d2350", "Poppins", { align: "center", bold: true })
    ] },
    { name: "Lost pet", width: 2480, height: 3508, background: "#fff6d6", items: [
        shape("rect", 0, 0, 2480, 760, "#d7263d"),
        text("LOST CAT", 100, 160, 2280, 400, "#ffffff", "Archivo Black", { align: "center" }),
        shape("roundrect", 440, 900, 1600, 1240, "#e6d9a8"),
        text("your photo", 440, 1430, 1600, 140, "#8a7a3d", "Poppins", { align: "center" }),
        text("Answers to Pamuk", 100, 2240, 2280, 210, "#2b2118", "Poppins", { align: "center", bold: true }),
        text("White, green eyes, blue collar.\nLast seen near the park.", 200, 2540, 2080, 110, "#2b2118", "Poppins", { align: "center", line: 1.45 }),
        text("Call: 0000 000 00 00", 100, 3060, 2280, 190, "#d7263d", "Poppins", { align: "center", bold: true })
    ] },
    // ---- slides ----
    { name: "Slide: list", width: 1920, height: 1080, background: "#ffffff", items: [
        shape("rect", 0, 0, 1920, 270, "#0b7a5c"),
        text("What we will talk about", 120, 85, 1680, 84, "#ffffff", "Space Grotesk", { bold: true }),
        ...["The problem", "Our idea", "How it works", "Next steps"].flatMap((line, i) => [
            text(`0${i + 1}`, 120, 365 + i * 165, 180, 80, "#0b7a5c", "Space Grotesk", { bold: true }),
            text(line, 320, 378 + i * 165, 1400, 58, "#10231d", "Space Grotesk"),
            ...(i < 3 ? [shape("rect", 120, 492 + i * 165, 1680, 3, "#d5e3dd")] : [])
        ])
    ] },
    { name: "Slide: big number", width: 1920, height: 1080, background: "#14213d", items: [
        shape("oval", 1180, 150, 780, 780, "#fca311"),
        text("72%", 110, 230, 1060, 430, "#ffffff", "Archivo Black"),
        text("of our visitors come back within a month", 124, 750, 900, 62, "#e5e5e5", "Inter", { line: 1.3 }),
        text("Example number", 124, 970, 900, 30, "#fca311", "Inter", { bold: true }),
        shape("arrow-up", 1420, 320, 300, 440, "#14213d")
    ] },
    { name: "Slide: compare", width: 1920, height: 1080, background: "#f7f7fb", items: [
        text("Before and after", 120, 90, 1680, 96, "#22223b", "Poppins", { bold: true, align: "center" }),
        shape("roundrect", 120, 290, 760, 670, "#ffffff", { stroke: "#c9c9dc", strokeWidth: 4 }), shape("roundrect", 1040, 290, 760, 670, "#5a4fcf"),
        shape("arrow-right", 900, 580, 120, 90, "#22223b"),
        text("Before", 190, 350, 620, 64, "#22223b", "Poppins", { bold: true }), text("After", 1110, 350, 620, 64, "#ffffff", "Poppins", { bold: true }),
        text("Paper lists\nLong waiting\nMistakes", 190, 510, 620, 46, "#4a4e69", "Poppins", { line: 1.8 }), text("One simple app\nReady in minutes\nEverything checked", 1110, 510, 640, 46, "#ffffff", "Poppins", { line: 1.8 })
    ] },
    // ---- logos ----
    { name: "Hexagon logo", width: 1000, height: 1000, background: null, items: [
        shape("hexagon", 230, 90, 540, 500, "#ff6b35"), shape("lightning", 400, 180, 200, 320, "#ffffff"),
        text("VOLTA", 50, 640, 900, 180, "#1b1b1e", "Archivo Black", { align: "center" }),
        text("electric repairs", 50, 860, 900, 60, "#ff6b35", "Space Grotesk", { align: "center", bold: true })
    ] },
    { name: "Coffee logo", width: 1000, height: 1000, background: null, items: [
        shape("oval", 90, 90, 820, 820, "#f3e3d0"),
        shape("curve", 420, 200, 50, 110, null, { stroke: "#6b3e26", strokeWidth: 14 }), shape("curve", 520, 200, 50, 110, null, { stroke: "#6b3e26", strokeWidth: 14 }),
        shape("oval", 590, 360, 150, 140, null, { stroke: "#6b3e26", strokeWidth: 26 }),
        shape("roundrect", 330, 340, 330, 210, "#6b3e26"),
        text("Little Cup", 140, 590, 720, 130, "#6b3e26", "Pacifico", { align: "center" })
    ] },
    { name: "Letter logo", width: 1000, height: 1000, background: null, items: [
        shape("roundrect", 200, 90, 600, 600, "#0f766e"), shape("oval", 610, 500, 130, 130, "#fbbf24"),
        text("M", 200, 130, 600, 440, "#ffffff", "Playfair Display", { align: "center", bold: true }),
        text("Mira Studio", 50, 760, 900, 110, "#0f3d3a", "Playfair Display", { align: "center", bold: true })
    ] },
    // ---- cards ----
    { name: "Dark card", width: 1050, height: 600, background: "#16161d", items: [
        shape("oval", 690, -120, 520, 520, "#e0b25b"), shape("oval", 750, -60, 400, 400, "#16161d"),
        text("Your Name", 70, 300, 800, 88, "#ffffff", "Playfair Display", { bold: true }),
        text("What you do", 74, 415, 700, 36, "#e0b25b", "Lora"),
        text("phone  ·  email  ·  website", 74, 505, 900, 28, "#b8b8c4", "Lora")
    ] },
    { name: "Thank you card", width: 1050, height: 600, background: "#fde8e4", items: [
        shape("heart", 70, 60, 110, 102, "#e76f51"), shape("heart", 880, 440, 100, 92, "#2a9d8f"),
        text("Thank you", 75, 170, 900, 140, "#264653", "Pacifico", { align: "center" }),
        text("for your order", 75, 390, 900, 60, "#e76f51", "Caveat", { align: "center", bold: true }),
        text("Your business name", 75, 500, 900, 28, "#264653", "Poppins", { align: "center" })
    ] }
]
