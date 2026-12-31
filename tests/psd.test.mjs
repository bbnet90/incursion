import { writePsd } from "ag-psd"
// Browser regression tests for points A-H.
import test, { after, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { crc32 } from "node:zlib"
import { firefox } from "playwright"

const file = "file://" + new URL("../dist/tasarim-atolyesi.html", import.meta.url).pathname
let browser, page, dir, errors

before(async () => { browser = await firefox.launch(); dir = await mkdtemp(join(tmpdir(), "atolye-")) })
after(async () => { await browser.close(); await rm(dir, { recursive: true, force: true }) })
beforeEach(async () => {
    await page?.context().close()
    page = await (await browser.newContext({ viewport: { width: 1300, height: 850 }, colorScheme: "light", acceptDownloads: true })).newPage()
    errors = []
    page.on("pageerror", e => errors.push(e.message))
    page.on("console", m => m.type() === "error" && errors.push(m.text()))
    page.on("request", r => /^https?:/.test(r.url()) && errors.push("network: " + r.url()))
    await page.goto(file)
    await page.waitForSelector("html[data-ready]")
})
const clean = () => assert.deepEqual(errors, [])

const run = (fn, arg) => page.evaluate(fn, arg)
const settle = () => run(async () => { await new Promise(r => setTimeout(r, 420)); await studio.editor.busy })
const at = (x, y) => run(([x, y]) => {
    const v = studio.editor.canvas.viewportTransform, r = document.getElementById("holder").getBoundingClientRect()
    return [r.left + x * v[0] + v[4], r.top + y * v[3] + v[5]]
}, [x, y])
async function drag(points, options = {}) {
    await page.mouse.move(...await at(...points[0]))
    await page.mouse.down(options)
    for (const p of points.slice(1)) await page.mouse.move(...await at(...p), { steps: 6 })
    await page.mouse.up(options)
    await page.waitForTimeout(120)
}
const use = (name, options = {}) => run(([n, o]) => { Object.assign(studio.tools.options, o); studio.tools.use(n) }, [name, options])
const panel = name => page.locator("#rail button", { hasText: name }).click()
async function rect(x, y, w, h, color = "#ff0000") {
    await use("shape", { shape: "rect", color1: color, fill: true, outline: false })
    await drag([[x, y], [x + w, y + h]])
}
const png = (w, h, draw) => run(([w, h, draw]) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h
    new Function("g", draw)(c.getContext("2d"))
    return c.toDataURL()
}, [w, h, draw])
async function addPhoto(w, h, draw, props = { left: 200, top: 200 }) {
    const src = await png(w, h, draw)
    await run(async ([src, props]) => {
        const photo = await studio.editor.image(src, props)
        studio.editor.add(photo)
    }, [src, props])
}
function unzip(buf) {
    const out = new Map()
    for (let i = 0; buf.readUInt32LE(i) === 0x04034B50;) {
        const size = buf.readUInt32LE(i + 18), n = buf.readUInt16LE(i + 26), start = i + 30 + n
        const name = buf.toString("utf8", i + 30, start), data = buf.subarray(start, start + size)
        assert.equal(crc32(data), buf.readUInt32LE(i + 14), name)
        out.set(name, data)
        i = start + size
    }
    return out
}

// ---- Point A: Exact size and place ----
const block = (width, height, rgba) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).map((_, i) => rgba[i % 4]) })
const photoshop = psd => ({ name: "poster.psd", mimeType: "image/vnd.adobe.photoshop", buffer: Buffer.from(writePsd(psd)) })
const layers = () => run(() => studio.editor.objects.map(o => ({ kind: o.kind, name: o.name, text: o.text, left: Math.round(o.left), top: Math.round(o.top), width: Math.round(o.width), opacity: o.opacity, visible: o.visible !== false, blend: o.globalCompositeOperation, fill: o.fill })))

test("a Photoshop file opens with its layers, places, looks and editable text", async () => {
    await page.locator("#project").setInputFiles(photoshop({ width: 400, height: 300, children: [
        { name: "Base", left: 0, top: 0, imageData: block(400, 300, [10, 20, 30, 255]) },
        { name: "Box", left: 50, top: 40, opacity: .5, blendMode: "multiply", imageData: block(100, 60, [255, 0, 0, 255]) },
        { name: "Group", hidden: true, children: [{ name: "Inside", left: 5, top: 6, imageData: block(20, 20, [0, 255, 0, 255]) }] },
        { name: "Words", left: 100, top: 200, imageData: block(80, 20, [0, 0, 255, 255]), text: { text: "Merhaba", transform: [1, 0, 0, 1, 100, 218], style: { font: { name: "Inter-Bold" }, fontSize: 24, fillColor: { r: 0, g: 0, b: 255 } } } }
    ] }))
    await page.waitForFunction(() => studio.editor.objects.length === 4)
    const [base, box, inside, words] = await layers()
    assert.deepEqual(await run(() => [studio.editor.page.width, studio.editor.page.height, studio.editor.title]), [400, 300, "poster"])
    assert.deepEqual([base.kind, base.left, base.top, base.name], ["image", 0, 0, "Base"])
    assert.deepEqual([box.left, box.top, box.blend], [50, 40, "multiply"])
    assert.ok(Math.abs(box.opacity - .5) < .01)
    assert.equal(inside.visible, false)
    assert.deepEqual([words.kind, words.text, words.fill], ["text", "Merhaba", "#0000ff"])
    clean()
})

test("a file that only has the name of a Photoshop file changes nothing", async () => {
    await rect(150, 150, 160, 120)
    await page.locator("#project").setInputFiles({ name: "bad.psd", mimeType: "image/vnd.adobe.photoshop", buffer: Buffer.from("not a photoshop file at all, sorry") })
    await page.waitForFunction(() => /could not be opened/.test(document.body.innerText))
    assert.equal(await run(() => studio.editor.objects.length), 1)
})
