import test from "node:test"
import assert from "node:assert/strict"
import { SHAPES, shapePath, polygonPath } from "../src/shapes.ts"
import * as R from "../src/raster.ts"
import * as S from "../src/snap.ts"
import { readFile } from "node:fs/promises"
import { isSimple, readSimple } from "../src/simple.ts"
import { FONTS } from "../src/fonts.ts"
import { fitSlide } from "../src/pptx.ts"

// Points of a path: arcs contribute their end point only.
function points(d) {
    const out = []
    for (const [, cmd, args] of d.matchAll(/([MLCQAZ])([^MLCQAZ]*)/g)) {
        const n = (args.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
        if (cmd === "A") for (let i = 0; i < n.length; i += 7) out.push([n[i + 5], n[i + 6]])
        else for (let i = 0; i < n.length; i += 2) out.push([n[i], n[i + 1]])
    }
    return out
}

test("every shape fills its box and stays inside it", () => {
    assert.equal(SHAPES.length, 22)
    for (const [w, h] of [[200, 100], [80, 300], [1, 1]]) for (const id of SHAPES) {
        const d = shapePath(id, w, h)
        assert.doesNotMatch(d, /NaN|undefined|Infinity|\de/, id)
        assert.equal(d.trim().endsWith("Z"), !["line", "curve"].includes(id), id)
        const p = points(d), xs = p.map(q => q[0]), ys = p.map(q => q[1])
        const tx = Math.max(w * .011, .011), ty = Math.max(h * .011, .011)
        assert.ok(Math.min(...xs) >= -tx && Math.max(...xs) <= w + tx, id + " x")
        assert.ok(Math.min(...ys) >= -ty && Math.max(...ys) <= h + ty, id + " y")
        if (/A/.test(d)) continue
        assert.ok(Math.min(...xs) <= tx && Math.max(...xs) >= w - tx, id + " fills x " + d)
        assert.ok(Math.min(...ys) <= ty && Math.max(...ys) >= h - ty, id + " fills y " + d)
    }
    assert.throws(() => shapePath("nope", 1, 1), RangeError)
    assert.equal(polygonPath([{ x: 1, y: 2 }], true), "")
    assert.match(polygonPath([{ x: 1, y: 2 }, { x: 3, y: 4 }], true), /^M 1 2 L 3 4 Z$/)
})

const image = rows => {
    const c = { ".": [255, 255, 255, 255], "#": [0, 0, 0, 255], " ": [9, 9, 9, 0], g: [250, 250, 250, 255] }
    return new Uint8ClampedArray(rows.flatMap(r => [...r].flatMap(k => c[k])))
}
const show = (m, w) => m.reduce((s, v, i) => s + (i && i % w === 0 ? "/" : "") + v, "")

test("flood fill stays inside outlines and does not leak diagonally", () => {
    const d = image(["#.#", ".#.", "#.g"]), copy = d.slice()
    assert.equal(show(R.floodMask(d, 3, 3, 1, 0, 0), 3), "010/000/000")
    assert.equal(show(R.floodMask(d, 3, 3, 2.9, 2.2, 5), 3), "000/001/011")
    assert.equal(show(R.floodMask(d, 3, 3, -1, 0, 0), 3), "000/000/000")
    assert.deepEqual(d, copy)
})

test("transparent pixels match each other whatever their hidden colour", () => {
    const d = image(["  ", "  "]); d[0] = 200
    assert.equal(show(R.floodMask(d, 2, 2, 0, 0, 0), 2), "11/11")
})

test("flood fill agrees with a simple reference on random images and is fast", () => {
    let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
    for (let k = 0; k < 60; k++) {
        const w = 1 + rnd() * 12 | 0, h = 1 + rnd() * 12 | 0
        const d = new Uint8ClampedArray(w * h * 4).map((_, i) => i % 4 === 3 ? 255 : 0)
        for (let i = 0; i < w * h; i++) d[i * 4] = rnd() < .4 ? 255 : 0
        const x = rnd() * w | 0, y = rnd() * h | 0, ref = new Uint8Array(w * h), q = [[x, y]]
        while (q.length) {
            const [a, b] = q.pop()
            if (a < 0 || b < 0 || a >= w || b >= h || ref[b * w + a] || d[(b * w + a) * 4] !== d[(y * w + x) * 4]) continue
            ref[b * w + a] = 1; q.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1])
        }
        assert.deepEqual([...R.floodMask(d, w, h, x, y, 0)], [...ref])
    }
    const n = 3000, t = performance.now()
    const m = R.floodMask(new Uint8ClampedArray(n * n * 4).fill(255), n, n, 5, 5, 0)
    assert.equal(m.every(v => v === 1), true)
    assert.ok(performance.now() - t < 2500)
})

test("masks: bounds, growing, painting", () => {
    const m = Uint8Array.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0])
    assert.deepEqual({ ...R.maskBounds(m, 4, 3) }, { x: 1, y: 1, w: 1, h: 1 })
    assert.equal(R.maskBounds(new Uint8Array(4), 2, 2), null)
    assert.equal(show(R.growMask(m, 4, 3, 1), 4), "1110/1110/1110")
    assert.equal(show(R.growMask(m, 4, 3, 0), 4), "0000/0100/0000")
    assert.deepEqual([...R.maskToImage(m, 4, 3, { x: 0, y: 1, w: 2, h: 1 }, [1, 2, 3, 200])], [0, 0, 0, 0, 1, 2, 3, 200])
})

test("trimming finds the visible pixels", () => {
    assert.deepEqual({ ...R.trimBounds(image([" #", "  "]), 2, 2) }, { x: 1, y: 0, w: 1, h: 1 })
    assert.equal(R.trimBounds(image(["  "]), 2, 1), null)
})

const r = (left, top, width, height) => ({ left, top, width, height })
test("snapping prefers the page and gives matching guides", () => {
    const s = S.snapRect(r(447, 100, 100, 50), [], { width: 1000, height: 800 }, 5)
    assert.equal(s.dx, 3); assert.equal(s.dy, 0)
    assert.deepEqual(s.guides.map(g => ({ ...g })), [{ axis: "x", pos: 500, from: 0, to: 800 }])
    const o = S.snapRect(r(203, 300, 40, 40), [r(200, 100, 70, 60)], { width: 1000, height: 1000 }, 4)
    assert.equal(o.dx, -3)
    assert.deepEqual(o.guides.map(g => ({ ...g })), [{ axis: "x", pos: 200, from: 100, to: 340 }])
    assert.deepEqual(S.snapRect(r(33, 33, 10, 10), [], { width: 900, height: 900 }, 3).guides, [])
    assert.equal(S.snapRect(r(0, 0, 10, 10), [], { width: 900, height: 900 }, 3).guides.length, 2)
})

test("align, distribute, angle and fit", () => {
    const a = [r(0, 0, 10, 10), r(50, 20, 30, 10)], pos = x => x.map(p => [p.left, p.top])
    assert.deepEqual(pos(S.alignRects(a, "right")), [[70, 0], [50, 20]])
    assert.deepEqual(pos(S.alignRects([a[0]], "center", { width: 100, height: 100 })), [[45, 0]])
    assert.deepEqual(pos(S.alignRects([a[0]], "center")), [[0, 0]])
    assert.deepEqual(pos(S.alignRects(a, "middle")), [[0, 10], [50, 10]])
    assert.deepEqual(pos(S.distributeRects([r(100, 0, 10, 5), r(0, 0, 10, 5), r(20, 0, 30, 5)], "x")), [[100, 0], [0, 0], [40, 0]])
    assert.equal(S.snapAngle(358, 45, 4), 0); assert.equal(S.snapAngle(-20, 45, 4), 340); assert.equal(S.snapAngle(47, 45, 4), 45)
    assert.deepEqual({ ...S.fitRect(400, 200, 100, 100) }, { width: 100, height: 50, scale: .25 })
    assert.equal(S.fitRect(10, 10, 100, 100).scale, 1)
})

test("both languages have the same words", async () => {
    const { t, setLanguage, words } = await import("../src/i18n.ts")
    const own = Object.keys(words.en).filter(k => !(k in words.tr))
    assert.deepEqual(own, [])
    setLanguage("tr"); assert.equal(t("saved", "a.png"), "Kaydedildi: a.png")
    setLanguage("nope"); assert.equal(t("undo"), "Geri al")
})

test("AI answers are checked before they are used", async () => {
    const { parseDesign } = await import("../src/ai.ts")
    const d = parseDesign('<think>{no}</think>Sure!\n```json\n' + JSON.stringify({
        name: "Badge", width: 99999, height: 600, background: "url(http://x)", items: [
            { type: "shape", id: "oval", x: 0, y: 0, w: 100, h: 100, fill: "#ff0000" },
            { type: "shape", id: "dragon", x: 0, y: 0, w: 100, h: 100, fill: "#ff0000" },
            { type: "shape", id: "line", x: 0, y: 0, w: 100, h: 0, fill: "#00ff00" },
            { type: "shape", id: "rect", x: 0, y: 0, w: 100, h: 100, fill: "javascript:1" },
            { type: "text", content: "Hi\\nyou", x: "20", y: 5, w: 200, h: 80, fill: "#fff", font: "Wingdings", align: "middle" },
            { type: "text", content: " ", x: 0, y: 0, w: 200, h: 80 }, null, 7
        ]
    }) + "\n```")
    assert.deepEqual([d.width, d.height, d.background, d.items.length], [1200, 600, null, 3])
    assert.deepEqual([d.items[1].stroke, d.items[1].fill, d.items[1].strokeWidth], ["#00ff00", null, 6])
    assert.deepEqual([d.items[2].content, d.items[2].x, d.items[2].font, d.items[2].align], ["Hi\nyou", 20, "Poppins", "left"])
    for (const bad of ["", "no", "{}", '{"items":[]}', '{"items":[{"type":"image","src":"http://x"}]}', null]) assert.throws(() => parseDesign(bad), /answer/)
})

test("page shapes in any form", async () => {
    const { ratioSize, RATIOS } = await import("../src/templates.ts")
    assert.deepEqual(["9:16", "3:4", "16/9", " 1,5 x 1 ", "1:1"].map(r => ratioSize(r)), [[1080, 1920], [1080, 1440], [1920, 1080], [1620, 1080], [1080, 1080]])
    assert.deepEqual(ratioSize("3:4", 600), [600, 800])
    for (const bad of ["", "9", "0:4", "a:b", "1:500", "-3:4"]) assert.equal(ratioSize(bad), null, bad)
    assert.ok(RATIOS.every(r => ratioSize(r)))
})

test("PowerPoint: a page with another shape fits in the middle of the slide", () => {
    const text = { kind: "text", x: 500, y: 1000, width: 400, height: 100, size: 80 }
    const slide = { background: null, items: [text] }
    assert.equal(fitSlide(slide, { width: 1000, height: 1000 }, { width: 1000, height: 1000 }), slide)
    const [o] = fitSlide(slide, { width: 1000, height: 2000 }, { width: 1000, height: 1000 }).items
    assert.deepEqual([o.x, o.y, o.width, o.height, o.size], [500, 500, 200, 50, 40])
})

test("simple design files: the example in the guide is right, and mistakes say where they are", async () => {
    const guide = await readFile(new URL("../docs/design-files.md", import.meta.url), "utf8")
    const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(guide)[1])
    assert.equal(readSimple(example).pages[0].items.length, 3)
    assert.ok(guide.includes("Fonts: " + FONTS.map(f => f[0]).join(", ") + "."))
    assert.ok(guide.includes("Shapes: " + SHAPES.join(", ") + "."))
    assert.equal(isSimple({ app: "tasarim-atolyesi", items: [] }), false)
    const wrong = (item, words) => assert.throws(() => readSimple({ width: 100, height: 100, items: [item] }), { message: words })
    wrong({ type: "text", text: "a", x: 0, y: 0, w: 5 }, /^items\[0\]: give either "size"/)
    wrong({ type: "text", text: "a", x: 0, y: 0, w: 5, size: 9, font: "Arial" }, /no font "Arial"/)
    wrong({ type: "text", text: "a", x: 0, y: 0, w: 5, size: 9, colour: "#fff" }, /"colour" is not known here/)
    wrong({ type: "shape", shape: "rect", x: 0, y: 0, w: 5, h: 5 }, /needs "fill" or "stroke"/)
    wrong({ type: "shape", shape: "rect", x: 0, y: 0, w: 5, h: 5, fill: "url(http://x)" }, /must be a colour/)
    wrong({ type: "photo", src: "https://example.com/a.png", x: 0, y: 0, w: 5 }, /can only be read by the incursion command/)
    wrong({ type: "__proto__", x: 0, y: 0, w: 5 }, /"type" must be/)
    assert.throws(() => readSimple({ pages: [{ width: 0, height: 5, items: [] }] }), { message: /^pages\[0\]: "width"/ })
})
