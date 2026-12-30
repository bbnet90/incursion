// Uses the built app like a person: real mouse and keyboard in Firefox.
import test, { after, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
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
// The mouse sits on whole screen pixels, so page positions can be about 2 off.
const near = (actual, expected, message) => {
    assert.equal(actual.length, expected.length)
    actual.forEach((v, i) => assert.ok(typeof expected[i] === "number" ? Math.abs(v - expected[i]) <= 3 : v === expected[i], `${message ?? ""} ${actual} / ${expected}`))
}
const clean = () => assert.deepEqual(errors, [])

const run = (fn, arg) => page.evaluate(fn, arg)
const objects = () => run(() => studio.editor.snapshot().objects.map(o => ({ ...o, src: undefined, path: undefined })))
const settle = () => run(async () => { await new Promise(r => setTimeout(r, 420)); await studio.editor.busy })
// Page coordinates -> screen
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
const click = async (x, y, options) => page.mouse.click(...await at(x, y), options)
const pixel = (x, y, options = {}) => run(([x, y, o]) => [...studio.editor.render(o).getContext("2d").getImageData(x, y, 1, 1).data], [x, y, options])
const use = (name, options = {}) => run(([n, o]) => { Object.assign(studio.tools.options, o); studio.tools.use(n) }, [name, options])
const panel = name => page.locator("#rail button", { hasText: name }).click()
// A rectangle from the real drawing tool
async function rect(x, y, w, h, color = "#ff0000") {
    await use("shape", { shape: "rect", color1: color, fill: true, outline: false })
    await drag([[x, y], [x + w, y + h]])
}
const png = (w, h, draw) => run(([w, h, draw]) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h
    new Function("g", draw)(c.getContext("2d"))
    return c.toDataURL()
}, [w, h, draw])

test("a shape is drawn where the mouse was and can be grabbed at once", async () => {
    await rect(200, 300, 240, 160)
    let [o] = await objects()
    near([o.left, o.top, o.width, o.height], [200, 300, 240, 160])
    assert.deepEqual(await pixel(320, 380), [255, 0, 0, 255])
    await use("select")
    await run(() => { studio.editor.snapping = false })
    await drag([[320, 380], [500, 600]])
    ;[o] = await objects()
    assert.ok(Math.abs(o.left - 380) < 5 && Math.abs(o.top - 520) < 5, `${o.left} ${o.top}`)
    await page.keyboard.press("Control+z")
    await settle()
    near([(await objects())[0].left], [200])
    await page.keyboard.press("Control+y")
    await settle()
    assert.ok((await objects())[0].left > 370)
    clean()
})

test("shapes drawn right to left and with Shift", async () => {
    await use("shape", { shape: "righttriangle" })
    await drag([[600, 600], [400, 500]])
    const [o] = await objects()
    near([o.left, o.top, o.flipX, o.flipY], [400, 500, true, true])
    await use("shape", { shape: "oval" })
    await page.keyboard.down("Shift")
    await drag([[100, 100], [300, 180]])
    await page.keyboard.up("Shift")
    const c = (await objects())[1]
    assert.ok(Math.abs(c.width - c.height) < 1)
    clean()
})

test("every brush leaves one object of the chosen colour under the line", async () => {
    let n = 0
    for (const brush of ["pencil", "brush", "calligraphy", "marker", "crayon", "spray", "watercolor"]) {
        await use("draw", { brush, size: 40, color1: "#0000ff" })
        const y = 100 + n * 130
        await drag([[200, y], [500, y], [800, y]])
        n++
        assert.equal((await objects()).length, n, brush)
        const o = (await objects())[n - 1], h = o.height * o.scaleY
        assert.ok(o.top > y - 45 && o.top + h < y + 65, `${brush} ${o.top} ${h}`)
        const blue = await run(y => {
            const d = studio.editor.render().getContext("2d").getImageData(300, y - 15, 300, 30).data
            let k = 0
            for (let i = 0; i < d.length; i += 4) if (d[i + 2] > d[i] + 20) k++
            return k / (d.length / 4)
        }, y)
        assert.ok(blue > .08, `${brush} ${blue}`)
    }
    clean()
})

test("calligraphy drawn back over itself in one stroke stays", async () => {
    const ink = (x, y, w, h) => run(([x, y, w, h]) => {
        const d = studio.editor.render().getContext("2d").getImageData(x, y, w, h).data
        let k = 0
        for (let i = 0; i < d.length; i += 4) if (d[i + 2] > d[i] + 60) k++
        return k / (d.length / 4)
    }, [x, y, w, h])
    await use("draw", { brush: "calligraphy", size: 40, color1: "#0000ff", opacity: 1 })
    await drag([[200, 200], [200, 600]])
    const once = await ink(180, 250, 40, 300)
    await drag([[500, 200], [500, 600], [500, 200]])
    const back = await ink(480, 250, 40, 300)
    await drag([[800, 200], [800, 600], [800, 200], [800, 600]])
    const thrice = await ink(780, 250, 40, 300)
    assert.ok(once > .6, `once ${once}`)
    assert.ok(Math.abs(back - once) < .05 && Math.abs(thrice - once) < .05, `${once} ${back} ${thrice}`)
    // Before the mouse is let go it has to be there too
    await page.mouse.move(...await at(300, 800))
    await page.mouse.down()
    for (const x of [700, 300]) await page.mouse.move(...await at(x, 800), { steps: 6 })
    const [px, py] = await at(500, 800)
    const seen = await run(([px, py]) => [...document.querySelectorAll("canvas")].some(c => {
        const b = c.getBoundingClientRect()
        if (!b.width || px < b.left || px > b.right || py < b.top || py > b.bottom) return false
        const d = c.getContext("2d")?.getImageData((px - b.left) * c.width / b.width, (py - b.top) * c.height / b.height, 1, 1).data
        return d && d[3] > 200 && d[2] > d[0] + 60
    }), [px, py])
    await page.mouse.up()
    assert.ok(seen, "the line is seen while it is drawn")
    clean()
})

test("the bucket fills a closed drawing, recolours shapes and colours the empty page", async () => {
    await use("fill", { color1: "#ffee00" })
    await click(500, 500)
    await settle()
    assert.deepEqual(await pixel(5, 5), [255, 238, 0, 255])
    assert.equal((await objects()).length, 0)
    await use("draw", { brush: "pencil", size: 14, color1: "#000000" })
    await drag([[200, 200], [600, 200], [600, 600], [200, 600], [200, 200]])
    await use("fill", { color1: "#00aa00" })
    await click(400, 400)
    await settle()
    assert.deepEqual(await pixel(400, 400), [0, 170, 0, 255])
    assert.deepEqual(await pixel(800, 800), [255, 238, 0, 255])
    assert.deepEqual((await objects()).map(o => o.kind), ["stroke", "fill"])
    await click(400, 400, { button: "right" })
    await settle()
    assert.deepEqual(await pixel(400, 400), [255, 255, 255, 255], "right button uses colour 2")
    await rect(700, 700, 100, 100)
    await use("fill", { color1: "#123456" })
    await click(750, 750)
    assert.equal((await objects()).at(-1).fill, "#123456")
    clean()
})

test("the eraser removes drawings but leaves shapes alone until told otherwise", async () => {
    await rect(300, 300, 400, 200)
    await use("draw", { brush: "brush", size: 30, color1: "#0000ff" })
    await drag([[100, 400], [900, 400]])
    await use("erase", { size: 60 })
    await drag([[500, 340], [500, 460]])
    await settle()
    assert.deepEqual(await pixel(500, 400), [255, 0, 0, 255], "stroke gone, shape still there")
    assert.deepEqual(await pixel(200, 400), [0, 0, 255, 255])
    assert.equal((await objects()).length, 2)
    await use("erase", { size: 60, eraseAll: true })
    await drag([[500, 340], [500, 460]])
    await settle()
    assert.deepEqual(await pixel(500, 400), [255, 255, 255, 255])
    assert.deepEqual(await pixel(350, 330), [255, 0, 0, 255])
    clean()
})

test("colour picker takes the colour and returns to drawing", async () => {
    await rect(300, 300, 200, 200, "#c86432")
    await panel("Draw")
    await page.keyboard.press("i")
    await click(400, 400)
    assert.equal(await run(() => studio.tools.options.color1), "#c86432")
    assert.equal(await run(() => studio.tools.name), "draw")
    clean()
})

test("layer mode: off by default, on it protects every other object", async () => {
    await rect(100, 100, 200, 200)
    await rect(500, 500, 200, 200, "#00ff00")
    assert.equal(await run(() => studio.editor.layerMode), false)
    await panel("Layers")
    await page.getByLabel("Layer mode").check()
    await page.locator(".layer .name").nth(1).click()
    await drag([[600, 600], [800, 800]])
    let list = await objects()
    near([list[1].left], [500], "the other layer does not move")
    await run(() => { studio.editor.snapping = false })
    await drag([[200, 200], [250, 230]])
    list = await objects()
    assert.ok(Math.abs(list[0].left - 150) < 5)
    await use("erase", { size: 80 })
    await drag([[520, 520], [680, 680]])
    await settle()
    assert.deepEqual(await pixel(600, 600), [0, 255, 0, 255], "eraser only touches the chosen layer")
    await use("select")
    await page.getByLabel("Layer mode").uncheck()
    await drag([[600, 600], [650, 640]])
    assert.ok(Math.abs((await objects())[1].left - 550) < 5)
    clean()
})

test("deleting the chosen layer in layer mode does not freeze the page", async () => {
    await rect(100, 100, 200, 200)
    await rect(500, 500, 200, 200, "#00ff00")
    await run(() => { studio.tools.use("select"); studio.editor.snapping = false; studio.editor.setLayerMode(true); studio.editor.chooseLayer(studio.editor.objects[1].uid) })
    await page.keyboard.press("Delete")
    await drag([[200, 200], [300, 300]])
    near([(await objects())[0].left], [200])
    clean()
})

test("shape drawing stops when another panel opens", async () => {
    await panel("Shapes")
    await page.getByLabel("Draw shapes by dragging").check()
    await drag([[100, 100], [300, 300]])
    assert.equal((await objects()).length, 1)
    await panel("Templates")
    assert.equal(await run(() => studio.tools.name), "select")
    await panel("Shapes")
    assert.equal(await run(() => studio.tools.name), "shape")
    clean()
})

test("photo adjustments are also in the SVG", async () => {
    const src = await png(100, 100, "g.fillStyle='#ff0000';g.fillRect(0,0,100,100)")
    const color = await run(async src => {
        const { editor } = studio
        editor.add(await editor.image(src, { left: 0, top: 0 }))
        editor.adjust({ grayscale: true })
        const i = new Image(); i.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(editor.toSVG()); await i.decode()
        const c = document.createElement("canvas"); c.width = c.height = 1080
        const g = c.getContext("2d"); g.drawImage(i, 0, 0)
        return [...g.getImageData(50, 50, 1, 1).data]
    }, src)
    assert.ok(color[0] === color[1] && color[1] === color[2] && color[0] < 200, String(color))
    clean()
})

test("hide, lock and reorder from the list", async () => {
    await rect(100, 100, 300, 300)
    await rect(200, 200, 300, 300, "#0000ff")
    await use("select")
    await panel("Layers")
    await page.locator(".layer").first().getByRole("button", { name: "Hide" }).click()
    assert.deepEqual(await pixel(300, 300), [255, 0, 0, 255])
    await page.waitForTimeout(120)
    await page.locator(".layer").first().getByRole("button", { name: "Show" }).click()
    await page.waitForTimeout(120)
    await page.locator(".layer").first().getByRole("button", { name: "One step down" }).click()
    assert.deepEqual(await pixel(300, 300), [255, 0, 0, 255])
    await page.waitForTimeout(120)
    await page.locator(".layer").first().getByRole("button", { name: "Lock", exact: true }).click()
    await drag([[150, 150], [400, 400]])
    near([(await objects())[1].left], [100])
    clean()
})

test("a see-through PNG stays see-through on the page and in the download", async () => {
    const src = await png(200, 200, "g.fillStyle='#ff00ff';g.beginPath();g.arc(100,100,60,0,7);g.fill()")
    const path = join(dir, "ring.png")
    await writeFile(path, Buffer.from(src.split(",")[1], "base64"))
    await panel("Photos")
    await page.setInputFiles("#photos", path)
    await page.waitForFunction(() => studio.editor.objects.length === 1)
    assert.deepEqual(await pixel(540, 540), [255, 0, 255, 255])
    assert.deepEqual(await pixel(450, 450), [255, 255, 255, 255])
    assert.equal((await pixel(450, 450, { transparent: true }))[3], 0)
    await page.locator("#top .main").click()
    await page.getByLabel("See-through background").check()
    const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
    const saved = "data:image/png;base64," + (await readFile(await d.path())).toString("base64")
    const info = await run(async src => {
        const i = new Image(); i.src = src; await i.decode()
        const c = document.createElement("canvas"); c.width = i.width; c.height = i.height
        const g = c.getContext("2d"); g.drawImage(i, 0, 0)
        return [i.width, i.height, g.getImageData(5, 5, 1, 1).data[3], g.getImageData(540, 540, 1, 1).data[0]]
    }, saved)
    assert.deepEqual(info, [1080, 1080, 0, 255])
    clean()
})

test("downloads do not depend on zoom, selection or grid", async () => {
    await rect(100, 100, 200, 200)
    await run(() => { studio.editor.setPage({ grid: true }); studio.editor.zoomTo(3) })
    const size = await run(() => { const c = studio.editor.render({ scale: 2 }); return [c.width, c.height, ...c.getContext("2d").getImageData(300, 300, 1, 1).data, ...c.getContext("2d").getImageData(195, 300, 1, 1).data] })
    assert.deepEqual(size, [2160, 2160, 255, 0, 0, 255, 255, 255, 255, 255])
    assert.ok(Math.abs(await run(() => studio.editor.zoom) - 3) < .01)
    for (const type of ["JPG", "SVG"]) {
        await page.locator("#top .main").click()
        await page.locator(".choice button", { hasText: type }).click()
        const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
        assert.ok((await readFile(await d.path())).length > 300, type)
    }
    // Firefox opens saved WebP files itself, so the test browser reports no download: check the bytes instead.
    const webp = await run(() => new Promise(r => studio.editor.render().toBlob(async b => r([b.type, new TextDecoder().decode(new Uint8Array(await b.arrayBuffer()).slice(8, 12))]), "image/webp")))
    assert.deepEqual(webp, ["image/webp", "WEBP"])
    clean()
})

test("crop, undo crop, and cropping a flipped photo keeps the same picture", async () => {
    const src = await png(400, 200, "g.fillStyle='#ff0000';g.fillRect(0,0,200,200);g.fillStyle='#0000ff';g.fillRect(200,0,200,200)")
    for (const flip of [false, true]) {
        await run(async ([src, flip]) => {
            const { editor } = studio
            editor.canvas.remove(...editor.objects)
            const o = await editor.image(src, { left: 300, top: 300, flipX: flip })
            editor.add(o)
            studio.tools.startCrop(o)
        }, [src, flip])
        await drag([[700, 400], [500, 400]])
        await page.keyboard.press("Enter")
        await page.waitForTimeout(100)
        const o = (await objects())[0]
        assert.ok(Math.abs(o.width - 200) < 5 && Math.abs(o.left - 300) < 2, `${o.width} ${o.left}`)
        assert.deepEqual(await pixel(400, 400), flip ? [0, 0, 255, 255] : [255, 0, 0, 255])
        assert.deepEqual(await pixel(600, 400), [255, 255, 255, 255])
    }
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal((await objects())[0].width, 400)
    clean()
})

test("cutting out by hand keeps only the inside", async () => {
    const src = await png(400, 400, "g.fillStyle='#008800';g.fillRect(0,0,400,400)")
    await run(async src => { const o = await studio.editor.image(src, { left: 300, top: 300 }); studio.editor.add(o); studio.tools.startCutOut(o) }, src)
    await drag([[400, 400], [600, 400], [600, 600], [400, 600], [400, 410]])
    await settle()
    assert.deepEqual(await pixel(500, 500), [0, 136, 0, 255])
    assert.deepEqual(await pixel(330, 330), [255, 255, 255, 255])
    clean()
})

test("cropping a rotated photo leaves the rest where it was", async () => {
    const src = await png(400, 200, "g.fillStyle='#ff0000';g.fillRect(0,0,200,200);g.fillStyle='#0000ff';g.fillRect(200,0,200,200)")
    await run(async src => {
        const o = await studio.editor.image(src, { left: 600, top: 300, angle: 90 })
        studio.editor.add(o); studio.tools.startCrop(o)
    }, src)
    // On the page the photo covers x 400-600, y 300-700: red above, blue below. Upright it is x 300-700, y 400-600.
    await drag([[700, 500], [500, 500]])
    await page.keyboard.press("Enter")
    await page.waitForTimeout(100)
    assert.deepEqual(await pixel(500, 400), [255, 0, 0, 255])
    assert.deepEqual(await pixel(500, 600), [255, 255, 255, 255])
    clean()
})

test("cut out: can be undone, and a cancelled one is forgotten", async () => {
    const src = await png(400, 400, "g.fillStyle='#008800';g.fillRect(0,0,400,400)")
    await run(async src => { const o = await studio.editor.image(src, { left: 300, top: 300 }); studio.editor.add(o); studio.tools.startCutOut(o) }, src)
    await page.keyboard.press("Escape")
    await use("lasso")
    await drag([[250, 250], [750, 250], [750, 750], [250, 750]])
    await settle()
    assert.equal(await run(() => studio.editor.selected.length), 1, "a normal selection again")
    await run(() => studio.tools.startCutOut(studio.editor.objects[0]))
    await drag([[400, 400], [600, 400], [600, 600], [400, 600], [400, 410]])
    await settle()
    assert.deepEqual(await pixel(330, 330), [255, 255, 255, 255])
    await page.keyboard.press("Control+z")
    await settle()
    assert.deepEqual(await pixel(330, 330), [0, 136, 0, 255])
    clean()
})

test("two quick eraser strokes both count", async () => {
    await use("draw", { brush: "brush", size: 60, color1: "#0000ff" })
    await drag([[100, 400], [900, 400]])
    await run(() => {
        studio.tools.options.size = 80
        const { tools } = studio
        return Promise.all([tools.erase([{ x: 300, y: 340 }, { x: 300, y: 460 }]), tools.erase([{ x: 700, y: 340 }, { x: 700, y: 460 }])])
    })
    assert.deepEqual([await pixel(300, 400), await pixel(700, 400)], [[255, 255, 255, 255], [255, 255, 255, 255]])
    assert.deepEqual(await pixel(500, 400), [0, 0, 255, 255])
    clean()
})

test("space bar while cropping does not let the photo slip away", async () => {
    const src = await png(400, 200, "g.fillStyle='#ff0000';g.fillRect(0,0,400,200)")
    await run(async src => { const o = await studio.editor.image(src, { left: 300, top: 300 }); studio.editor.add(o); studio.tools.startCrop(o) }, src)
    await page.keyboard.down("Space"); await page.keyboard.up("Space")
    await drag([[700, 400], [500, 400]])
    await drag([[400, 400], [450, 400]])
    await page.keyboard.press("Enter")
    await page.waitForTimeout(100)
    const [o] = await objects()
    near([o.left, o.width, o.cropX], [350, 200, 50])
    clean()
})

// A pretend OpenRouter: the tests never contact the real one.
const DESIGN = { name: "Ace badge", width: 1000, height: 500, background: "#123c2f", items: [
    { type: "shape", id: "oval", x: 50, y: 50, w: 400, h: 400, fill: "#d9f24b" },
    { type: "text", content: "ACE CLUB", x: 480, y: 150, w: 470, h: 200, fill: "#ffffff", font: "Bebas Neue", align: "center" }
] }
async function fakeAI(answer) {
    const asked = []
    await page.route("https://openrouter.ai/**", async route => {
        asked.push({ key: route.request().headers().authorization, body: route.request().postDataJSON() })
        await answer(route)
    })
    return asked
}
const answerWith = (design, status = 200) => route => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(status === 200 ? { choices: [{ message: { content: JSON.stringify(design) } }] } : { error: { code: status } }) })
const real = () => errors.filter(e => !e.startsWith("network: https://openrouter.ai") && !/status of 4|Cross-Origin|NetworkError/.test(e))
async function saveKey() {
    await page.locator("#rail button", { hasText: "AI" }).click()
    await page.getByLabel("OpenRouter key").fill("sk-or-test")
    await page.getByRole("button", { name: "Save key" }).click()
}

test("AI: make a design, keep it, place it, ungroup it", async () => {
    const asked = await fakeAI(answerWith(DESIGN))
    await saveKey()
    assert.equal(asked.length, 0, "nothing is sent before asking")
    await page.locator("#panel textarea").fill("a tennis badge")
    await page.locator("#panel textarea").press("Enter")
    await page.locator(".made img[src^=data]").waitFor()
    assert.equal(asked[0].key, "Bearer sk-or-test")
    assert.deepEqual(asked[0].body.messages.map(m => m.role), ["system", "user"])
    assert.equal(asked[0].body.messages[1].content, "a tennis badge")
    assert.equal((await objects()).length, 0, "the page is not touched yet")
    await page.locator(".made .photo").click()
    await page.waitForTimeout(200)
    let list = await objects()
    assert.deepEqual([list.length, list[0].kind, list[0].name], [1, "group", "Ace badge"])
    const box = await run(() => { const r = studio.editor.objects[0].getBoundingRect(); return [r.left, r.top, r.width, r.height] })
    near(box, [162, 351, 756, 378])
    await page.locator("#bar").getByRole("button", { name: "Ungroup" }).click()
    list = await objects()
    assert.deepEqual(list.map(o => o.kind), ["shape", "shape", "text"])
    const text = await run(() => { const o = studio.editor.objects[2]; return [o.text, o.getScaledWidth() <= 470 * .756 + 3, o.getScaledHeight() <= 200 * .756 + 3, o.getScaledHeight() > 100 * .756] })
    assert.deepEqual(text, ["ACE CLUB", true, true, true])
    assert.ok(!(await run(async () => JSON.stringify(await studio.editor.project()))).includes("sk-or-test"), "the key is not in the project")
    await page.waitForTimeout(300)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    await page.locator("#rail button", { hasText: "AI" }).click()
    await page.locator(".made img[src^=data]").waitFor()
    await page.locator(".made .photo").dragTo(page.locator("#holder"), { targetPosition: { x: 200, y: 200 } })
    await page.waitForTimeout(300)
    assert.equal((await objects()).filter(o => o.kind === "group").length, 1)
    await page.locator(".made .icon").click()
    assert.equal(await page.locator(".made").count(), 0)
    assert.deepEqual(real(), [])
})

test("AI: problems are explained, and it can be stopped and removed", async () => {
    let next = answerWith(null, 401)
    await fakeAI(route => next(route))
    await saveKey()
    const ask = async () => { await page.locator("#panel textarea").fill("x"); await page.getByRole("button", { name: "Make it" }).click() }
    for (const [reply, message] of [[answerWith(null, 401), /did not accept the key/], [answerWith(null, 402), /credit/], [answerWith(null, 429), /busy/], [answerWith({ items: [] }), /could not be used/], [r => r.abort(), /No connection/]]) {
        next = reply
        await ask()
        await page.locator("#toast", { hasText: message }).waitFor({ timeout: 5000 })
    }
    next = () => {}
    await ask()
    await page.getByRole("button", { name: /press to stop/ }).click()
    await page.getByRole("button", { name: "Make it" }).waitFor()
    await page.getByRole("button", { name: "Remove key" }).click()
    assert.equal(await run(() => localStorage.getItem("openrouter-key")), null)
    assert.equal(await page.getByLabel("OpenRouter key").inputValue(), "")
    assert.deepEqual(real(), [])
})

test("page shape: the design stays in the middle, and it can be undone", async () => {
    await rect(440, 440, 200, 200)
    await page.locator("#rail button", { hasText: "Page" }).click()
    await page.getByRole("button", { name: "9:16", exact: true }).click()
    const state = () => run(() => { const { page, objects } = studio.editor, c = objects[0].getCenterPoint(); return [page.width, page.height, c.x, c.y] })
    near(await state(), [1080, 1920, 540, 960])
    await page.getByLabel("Other shape").fill("2:1")
    await page.getByLabel("Other shape").press("Enter")
    near(await state(), [2160, 1080, 1080, 540])
    await page.getByLabel("Other shape").fill("wide")
    await page.getByLabel("Other shape").press("Enter")
    await page.locator("#toast", { hasText: "like 9:16" }).waitFor()
    await run(async () => { await studio.editor.step(-1); await studio.editor.step(-1) })
    near(await state(), [1080, 1080, 540, 540])
    await panel("Templates")
    await page.getByRole("button", { name: "3:4", exact: true }).click()
    await page.waitForFunction(() => studio.editor.page.height === 1440)
    assert.deepEqual(await run(() => [studio.editor.page.width, studio.editor.page.height, studio.editor.objects.length]), [1080, 1440, 0])
    clean()
})

test("phone: the menu folds away after choosing, and the page gets the room", async () => {
    await page.setViewportSize({ width: 400, height: 780 })
    await page.waitForTimeout(150)
    const before = await run(() => studio.editor.zoom)
    await page.locator(".card").first().click()
    await page.waitForTimeout(250)
    assert.equal(await page.locator("#panel").isVisible(), false)
    const after = await run(() => studio.editor.zoom * 1080)
    assert.ok(after > 370 && after > before * 1080 * 1.2, `${before * 1080} -> ${after}`)
    await panel("Text")
    await page.getByRole("button", { name: "Hide menu" }).click()
    assert.equal(await page.locator("#panel").isVisible(), false)
    clean()
})

test("text: add, type, style, resize, and the panel bar follows", async () => {
    await panel("Text")
    await page.getByRole("button", { name: "Add a heading" }).click()
    await page.waitForFunction(() => studio.editor.objects.length === 1)
    await run(() => { const o = studio.editor.objects[0]; o.enterEditing(); o.selectAll() })
    await page.keyboard.type("Merhaba ğüşiöç İI")
    await page.keyboard.press("Escape")
    await settle()
    let [o] = await objects()
    assert.equal(o.text, "Merhaba ğüşiöç İI")
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.locator("#bar").getByRole("button", { name: "Italic" }).click()
    await page.locator("#bar input[type=number]").fill("60")
    await page.locator("#bar select").selectOption("Pacifico")
    await settle()
    ;[o] = await objects()
    assert.deepEqual([o.fontStyle, o.fontSize, o.fontFamily], ["italic", 60, "Pacifico"])
    clean()
})

test("copy, paste, duplicate, group, ungroup and align keep positions right", async () => {
    await rect(100, 100, 100, 100)
    await rect(400, 300, 100, 100, "#00ff00")
    await use("select")
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Control+g")
    let list = await objects()
    assert.equal(list.length, 1)
    assert.deepEqual(await pixel(450, 350), [0, 255, 0, 255])
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal((await objects()).length, 2)
    near((await objects()).map(o => o.left), [100, 400])
    await page.keyboard.press("Control+a")
    await run(() => studio.editor.align("top"))
    near((await objects()).map(o => o.top), [100, 100])
    await page.keyboard.press("Control+d")
    await page.waitForFunction(() => studio.editor.objects.length === 4)
    list = await objects()
    assert.equal(new Set(list.map(o => o.uid)).size, 4)
    near(list.map(o => o.left), [100, 400, 122, 422])
    await page.keyboard.press("Delete")
    assert.equal((await objects()).length, 2)
    clean()
})

test("project file and autosave bring everything back; a bad file changes nothing", async () => {
    const src = await png(50, 50, "g.fillStyle='#ff0000';g.fillRect(0,0,50,50)")
    await run(async src => { studio.editor.add(await studio.editor.image(src, { left: 10, top: 10 })) }, src)
    await rect(300, 300, 100, 100, "#0000ff")
    const before = await objects()
    const [d] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")])
    const saved = join(dir, "design.json")
    await writeFile(saved, await readFile(await d.path()))
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual(await objects(), before, "autosave")
    await run(() => { studio.editor.select(studio.editor.objects); studio.editor.remove() })
    await page.setInputFiles("#project", saved)
    await page.waitForFunction(() => studio.editor.objects.length === 2)
    assert.deepEqual(await objects(), before, "file")
    const bad = join(dir, "bad.json")
    await writeFile(bad, '{"app":"other"}')
    await page.setInputFiles("#project", bad)
    await page.waitForTimeout(200)
    assert.match(await page.locator("#toast").textContent(), /not a design/)
    assert.equal((await objects()).length, 2)
    clean()
})

const mineCard = name => page.locator(".made .card", { hasText: name })
const kept = n => page.waitForFunction(n => document.querySelectorAll(".made").length === n, n)

test("My designs: a new page keeps the old one, and both can be opened, changed and deleted", async () => {
    await page.locator("#top .title").fill("First")
    await rect(100, 100, 200, 200)
    await page.locator(".card").nth(1).click() // only looked at: not kept
    await page.locator("#toast", { hasText: "My designs" }).waitFor()
    assert.equal(await run(() => studio.editor.canUndo), false, "undo stays inside one design")
    await page.getByRole("button", { name: "3:4", exact: true }).click()
    assert.equal((await objects()).length, 0)
    await page.locator("#top .title").fill("Second")
    await rect(300, 300, 100, 100, "#0000ff")
    await rect(500, 300, 100, 100, "#0000ff")
    await panel("My designs")
    await kept(2)
    await mineCard("First").click()
    await page.waitForFunction(() => studio.editor.objects.length === 1)
    assert.equal(await page.locator("#top .title").inputValue(), "First")
    await use("select")
    await rect(600, 600, 100, 100)
    // Straight on to the other one, before autosave had its turn
    await mineCard("Second").click()
    await page.waitForFunction(() => studio.editor.page.height === 1440 && studio.editor.objects.length === 2)
    await page.waitForTimeout(1000)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal(await page.locator("#top .title").inputValue(), "Second")
    assert.equal((await objects()).length, 2)
    await panel("My designs")
    await kept(2)
    await mineCard("First").click()
    await page.waitForFunction(() => studio.editor.page.height === 1080 && studio.editor.objects.length === 2)
    await page.waitForTimeout(1000)
    // Deleting asks once; deleting the open one leaves an empty page
    const remove = page.locator(".made", { hasText: "First" })
    await remove.hover()
    await remove.getByRole("button", { name: "Delete" }).click()
    await kept(2)
    await page.getByRole("button", { name: "Delete?" }).click()
    await kept(1)
    assert.equal((await objects()).length, 0)
    await page.waitForTimeout(1000)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    await panel("My designs")
    await kept(1)
    assert.equal(await mineCard("Second").count(), 1)
    clean()
})

test("the only design of an older version moves into My designs", async () => {
    await rect(100, 100, 200, 200)
    const project = await run(async () => ({ ...await studio.editor.project(), title: "Old one" }))
    await page.waitForTimeout(1000)
    const store = (action, value) => run(([action, value]) => new Promise((resolve, reject) => {
        const open = indexedDB.open("tasarim-atolyesi", 1)
        open.onsuccess = () => {
            const tx = open.result.transaction("designs", "readwrite"), s = tx.objectStore("designs")
            if (action === "old") { s.clear(); s.put(value, "last") }
            const keys = s.getAllKeys()
            tx.oncomplete = () => { open.result.close(); resolve(keys.result) }
            tx.onerror = reject
        }
    }), [action, value])
    await store("old", project)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal((await objects()).length, 1)
    await page.waitForTimeout(1100)
    const keys = await store("read")
    assert.equal(keys.includes("last"), false)
    assert.equal(keys.filter(k => k.startsWith("design:")).length, 1)
    await panel("My designs")
    await kept(1)
    assert.equal(await mineCard("Old one").count(), 1)
    clean()
})

test("colour blend on the page and on a shape: seen, saved, undone and in the SVG", async () => {
    await panel("Page")
    await page.locator("#panel .blend").first().click()
    await page.locator("#panel").getByRole("button", { name: "Horizontal", exact: true }).click()
    await settle()
    const close = (a, b) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 6), `${a} / ${b}`)
    const left = [255, 210, 31, 255], right = [228, 87, 46, 255]
    close(await pixel(3, 500), left)
    close(await pixel(1076, 500), right)
    await rect(200, 200, 400, 400)
    await use("select")
    await click(400, 400)
    await page.locator("#bar").getByRole("button", { name: "Gradient" }).click()
    await page.locator(".pop .blend").nth(2).click()
    await page.locator(".pop").getByRole("button", { name: "Diagonal", exact: true }).click()
    await settle()
    close(await pixel(204, 204), [154, 219, 232, 255])
    close(await pixel(595, 595), [22, 119, 201, 255])
    const before = await run(() => studio.editor.snapshot())
    // The SVG, drawn by the browser itself, looks the same
    const drawn = await run(async () => {
        const image = new Image()
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(studio.editor.toSVG())
        await image.decode()
        const c = document.createElement("canvas"); c.width = c.height = 1080
        const g = c.getContext("2d"); g.drawImage(image, 0, 0, 1080, 1080)
        return [[3, 500], [1076, 500], [204, 204], [595, 595]].map(p => [...g.getImageData(...p, 1, 1).data])
    })
    ;[left, right, [154, 219, 232, 255], [22, 119, 201, 255]].forEach((c, i) => close(drawn[i], c))
    await page.waitForTimeout(1000)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual(await run(() => studio.editor.snapshot()), before)
    close(await pixel(595, 595), [22, 119, 201, 255])
    await click(400, 400)
    await page.locator("#bar").getByRole("button", { name: "Gradient" }).click()
    await page.locator(".pop").getByRole("button", { name: "One colour" }).click()
    await settle()
    assert.deepEqual(await pixel(595, 595), [154, 219, 232, 255])
    await run(() => studio.editor.step(-1))
    close(await pixel(595, 595), [22, 119, 201, 255])
    // A file may not smuggle anything into the page colour
    const odd = await run(async () => { const p = await studio.editor.project(); p.page.background = { from: '"/><script>', to: "#000000", direction: "down" }; await studio.editor.open(p); return studio.editor.page.background })
    assert.equal(odd, null)
    clean()
})

test("two fingers zoom and move the view with any tool, and change nothing on the page", async () => {
    await page.context().close()
    page = await (await browser.newContext({ viewport: { width: 400, height: 780 }, hasTouch: true })).newPage()
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(file)
    await page.waitForSelector("html[data-ready]")
    await panel("Templates")
    await page.waitForTimeout(150)
    // One event per step, sent to where the finger came down, like a phone does
    const touch = (type, now, changed = now) => run(([type, now, changed]) => {
        const target = document.querySelector("#holder .upper-canvas"), r = target.getBoundingClientRect()
        const make = list => list.map(([id, x, y]) => new Touch({ identifier: id, target, clientX: r.left + x, clientY: r.top + y }))
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: make(now), targetTouches: make(now), changedTouches: make(changed) }))
    }, [type, now, changed])
    const pinch = async () => {
        await touch("touchstart", [[0, 150, 200]])
        await touch("touchmove", [[0, 156, 206]])
        await touch("touchstart", [[0, 156, 206], [1, 256, 206]], [[1, 256, 206]])
        await touch("touchmove", [[0, 106, 226], [1, 306, 226]])
        await touch("touchend", [[0, 106, 226]], [[1, 306, 226]])
        await touch("touchmove", [[0, 20, 20]])
        await touch("touchend", [], [[0, 20, 20]])
        await page.waitForTimeout(450)
    }
    const view = () => run(() => [...studio.editor.canvas.viewportTransform])
    await run(() => {
        const o = studio.editor.text("Hello", { left: 0, top: 0, width: 1080, fontSize: 300 })
        studio.editor.add(o)
        studio.editor.add(studio.tools.shapeObject("rect", 900, 700, { left: 90, top: 350 }))
    })
    await settle()
    for (const chosen of [0, 1]) for (const name of ["select", "draw", "erase", "fill", "text", "shape", "lasso", "polygon", "pan", "zoom", "pick"]) {
        await use(name)
        await run(i => { studio.editor.fit(); if (studio.tools.name === "select") studio.editor.select([studio.editor.objects[i]]) }, chosen)
        const before = await run(() => JSON.stringify([studio.editor.snapshot(), studio.editor.cursor])), [z, , , , x, y] = await view()
        await pinch()
        const [z2, , , , x2, y2] = await view()
        assert.ok(Math.abs(z2 / z - 2) < .01, `${name} zoom ${z2 / z}`)
        // The point between the fingers went from (206, 206) to (206, 226)
        if (name !== "pan") {
            assert.ok(Math.abs((206 - x) / z - (206 - x2) / z2) < 1, name)
            assert.ok(Math.abs((206 - y) / z - (226 - y2) / z2) < 1, name)
        }
        assert.equal(await run(() => JSON.stringify([studio.editor.snapshot(), studio.editor.cursor])), before, name)
        assert.equal(await run(() => Boolean(studio.editor.active?.isEditing || studio.tools.points || studio.editor.canvas._currentTransform || studio.editor.canvas.mainTouchId !== undefined)), false, name)
    }
    // The zoom stays when a menu opens; one finger still works afterwards
    await run(() => studio.editor.fit())
    await use("select")
    await pinch()
    const [zoomed] = await view()
    await panel("Text")
    await page.waitForTimeout(200)
    assert.equal((await view())[0], zoomed)
    await panel("Text")
    await run(() => { studio.editor.fit(); studio.editor.canvas.discardActiveObject() })
    await use("fill", { color1: "#00ff00" })
    const [x, y] = await run(() => { const v = studio.editor.canvas.viewportTransform; return [500 * v[0] + v[4], 700 * v[3] + v[5]] })
    await touch("touchstart", [[0, x, y]])
    await touch("touchend", [], [[0, x, y]])
    await settle()
    assert.deepEqual(await pixel(500, 700), [0, 255, 0, 255])
    await use("draw", { brush: "pencil", size: 20, color1: "#ff0000" })
    await touch("touchstart", [[0, x, y]])
    await touch("touchmove", [[0, x + 60, y]])
    await touch("touchend", [], [[0, x + 60, y]])
    await settle()
    assert.equal((await objects()).length, 3)
    clean()
})

test("polygon and free select", async () => {
    await use("polygon", { color1: "#ff0000", fill: true })
    for (const p of [[200, 200], [600, 200], [400, 600]]) { await click(...p); await page.waitForTimeout(350) }
    await click(202, 201)
    assert.equal((await objects()).length, 1)
    assert.deepEqual(await pixel(400, 300), [255, 0, 0, 255])
    await rect(700, 700, 100, 100)
    await use("lasso")
    await drag([[150, 150], [650, 150], [650, 650], [150, 650]])
    assert.equal(await run(() => studio.editor.selected.length), 1)
    clean()
})

test("Turkish: every word is translated, and the choice is remembered", async () => {
    await page.getByRole("button", { name: "Türkçe" }).click()
    assert.equal(await page.title(), "Incursion")
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual((await page.locator("#rail button").allTextContents()).map(s => s.trim()), ["Tasarımlarım", "Şablonlar", "Yazı", "Fotoğraf", "Şekiller", "Çizim", "Katmanlar", "Yapay zekâ", "Sayfa"])
    assert.equal(await page.locator(".card span").first().textContent(), "Maç günü")
    await page.locator("#top .main").click()
    assert.doesNotMatch(await page.locator(".pop").textContent(), /false|undefined|null/)
    clean()
})

test("ready designs fit on their page", async () => {
    const n = await page.locator(".card").count()
    assert.equal(n, 30)
    for (let i = 0; i < n; i++) {
        await page.locator(".card").nth(i).click()
        await page.waitForTimeout(150)
        const bad = await run(() => {
            const { editor } = studio, texts = editor.objects.filter(o => o.text), out = []
            for (const o of texts) {
                const wide = Math.max(...o.__lineWidths), r = o.getBoundingRect()
                if (wide > o.width + 2 || r.left < 0 || r.top < 0 || r.left + r.width > editor.page.width + 2 || r.top + r.height > editor.page.height + 2) out.push(o.text)
                for (const q of texts) if (q !== o) {
                    const s = q.getBoundingRect()
                    if (r.left < s.left + s.width && s.left < r.left + r.width && r.top < s.top + s.height * .9 && s.top < r.top + r.height * .9) out.push("overlap: " + o.text + " / " + q.text)
                }
            }
            return out
        })
        assert.deepEqual(bad, [], await page.locator(".card span").nth(i).textContent())
    }
    clean()
})

test("erasing a 4000x3000 photo returns before encoding finishes, supports immediate undo/redo, reload and project save", async () => {
    const info = await run(async () => {
        const { editor, tools } = studio
        const c = document.createElement("canvas"); c.width = 4000; c.height = 3000
        const g = c.getContext("2d")
        const img = g.createImageData(4000, 3000), d = new Uint32Array(img.data.buffer)
        // Varied pixels so PNG encoding takes real time while staying clearly non-white (low blue).
        for (let y = 0; y < 3000; y++) for (let x = 0; x < 4000; x++) {
            d[y * 4000 + x] = (255 << 24) | (((x * 7 ^ y * 13) & 63) << 16) | (((x * 3 + y * 5) & 127) << 8) | (200 + ((x ^ y) & 55))
        }
        g.putImageData(img, 0, 0)
        const photo = editor.imageFromCanvas(c, { left: 0, top: 0, scaleX: 1080 / 4000, scaleY: 1080 / 4000 })
        editor.add(photo)
        const oldId = photo.assetId
        tools.options.size = 120
        tools.options.eraseAll = true
        await tools.erase([{ x: 540, y: 100 }, { x: 540, y: 700 }])
        const newId = editor.objects[0].assetId
        const pendingBeforeDone = editor.encodings.has(newId) && !editor.assets.has(newId)
        const px = () => [...editor.render().getContext("2d").getImageData(540, 400, 1, 1).data]
        const erasedPixel = px()
        await editor.step(-1)
        const undonePixel = px()
        await editor.step(1)
        const redonePixel = px()
        const saved = await editor.project()
        return {
            changedId: newId !== oldId,
            pendingBeforeDone,
            erasedPixel,
            undonePixel,
            redonePixel,
            savedHasPng: saved.objects.filter(o => o.type === "Image").every(o => typeof saved.assets[o.assetId] === "string" && saved.assets[o.assetId].startsWith("data:image/png"))
        }
    })
    assert.equal(info.changedId, true)
    assert.equal(info.pendingBeforeDone, true)
    assert.deepEqual(info.erasedPixel, [255, 255, 255, 255])
    assert.ok(info.undonePixel[2] < 100, String(info.undonePixel))
    assert.deepEqual(info.redonePixel, [255, 255, 255, 255])
    assert.equal(info.savedHasPng, true)
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual(await pixel(540, 400), [255, 255, 255, 255])
    assert.ok((await pixel(100, 100))[2] < 100)
    clean()
})

test("after 12 eraser strokes on a big photo, live canvases stay within the pixel limit", async () => {
    const stats = await run(async () => {
        const { editor, tools } = studio
        const c = document.createElement("canvas"); c.width = 4000; c.height = 3000
        const g = c.getContext("2d")
        g.fillStyle = "#cc3344"; g.fillRect(0, 0, 4000, 3000)
        editor.add(editor.imageFromCanvas(c, { left: 0, top: 0, scaleX: 1080 / 4000, scaleY: 1080 / 4000 }))
        tools.options.size = 40
        tools.options.eraseAll = true
        for (let i = 0; i < 12; i++) {
            const x = 100 + i * 70
            await tools.erase([{ x, y: 100 }, { x, y: 200 }])
        }
        while (editor.encodings.size) await Promise.all([...editor.encodings.values()].map(p => p.catch(() => {})))
        const idsInHistory = new Set(editor.history.flatMap(s => s.pages.flatMap(p => p.objects.map(o => o.assetId).filter(Boolean))))
        const totalPixels = [...editor.canvases.values()].reduce((sum, el) => sum + el.width * el.height, 0)
        const currentId = editor.objects[0].assetId
        return { count: editor.canvases.size, totalPixels, idsInHistory: idsInHistory.size, page: editor.objects.length === 1 && Boolean(currentId) }
    })
    assert.ok(stats.idsInHistory >= 12, String(stats.idsInHistory))
    assert.equal(stats.page, true)
    assert.ok(stats.totalPixels <= 40_000_000, `${stats.count} / ${stats.totalPixels}`)
    // In the end only finished pictures are left, and the one on the page still looks the same
    await page.waitForFunction(() => !studio.editor.canvases.size && studio.editor.objects[0].getElement() instanceof HTMLImageElement)
    assert.deepEqual([await pixel(870, 150), await pixel(500, 600)], [[255, 255, 255, 255], [204, 51, 68, 255]])
    clean()
})

test("brightness preview equals full applyFilters after wait and on immediate export", async () => {
    const src = await png(1600, 1200, "const gr=g.createLinearGradient(0,0,1600,1200);gr.addColorStop(0,'#cc2244');gr.addColorStop(0.5,'#22aa66');gr.addColorStop(1,'#3355dd');g.fillStyle=gr;g.fillRect(0,0,1600,1200)")
    const result = await run(async src => {
        const { editor } = studio
        const photo = await editor.image(src, { left: 0, top: 0, scaleX: 0.5, scaleY: 0.5 })
        editor.add(photo)
        editor.select([photo])
        const same = async (brightness) => {
            const a = editor.render().getContext("2d").getImageData(0, 0, 800, 600).data
            const fresh = await editor.image(src, { left: 0, top: 0, scaleX: 0.5, scaleY: 0.5 })
            fresh.filters = [new photo.filters[0].constructor({ brightness })]
            fresh.applyFilters()
            editor.canvas.remove(photo)
            editor.canvas.add(fresh)
            const b = editor.render().getContext("2d").getImageData(0, 0, 800, 600).data
            editor.canvas.remove(fresh)
            editor.canvas.add(photo)
            editor.select([photo])
            for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return [i, a[i], b[i]]
            return true
        }
        // Immediate export right after adjust (no wait)
        editor.adjust({ brightness: 0.35 })
        const immediatePreviewSize = Math.max(photo._element.width, photo._element.height)
        const immediate = await same(0.35)
        // Wait for the 250 ms full-size filter timer
        editor.adjust({ brightness: -0.25 })
        const previewSizeBeforeWait = Math.max(photo._element.width, photo._element.height)
        await new Promise(r => setTimeout(r, 380))
        const afterWaitSize = Math.max(photo._element.width, photo._element.height)
        const afterWait = await same(-0.25)
        return { immediatePreviewSize, immediate, previewSizeBeforeWait, afterWaitSize, afterWait }
    }, src)
    assert.ok(result.immediatePreviewSize <= 1000, String(result.immediatePreviewSize))
    assert.equal(result.immediate, true)
    assert.ok(result.previewSizeBeforeWait <= 1000, String(result.previewSizeBeforeWait))
    assert.equal(result.afterWaitSize, 1600)
    assert.equal(result.afterWait, true)
    clean()
})

test("a save that waits for a picture never lands on top of a newer one", async () => {
    await run(async () => {
        const { editor, tools } = studio, c = document.createElement("canvas"); c.width = 4000; c.height = 3000
        const g = c.getContext("2d"); g.fillStyle = "#cc3344"; g.fillRect(0, 0, 4000, 3000)
        editor.add(editor.imageFromCanvas(c, { left: 0, top: 0, scaleX: .27, scaleY: .27 }))
        await editor.project()
        Object.defineProperty(document, "hidden", { value: true, configurable: true })
        Object.assign(tools.options, { size: 200, eraseAll: true })
        await tools.erase([{ x: 500, y: 300 }, { x: 510, y: 310 }])
        dispatchEvent(new Event("visibilitychange")) // saved with a picture that is not ready
        await editor.step(-1)
        dispatchEvent(new Event("visibilitychange")) // saved again, nothing to wait for
    })
    await page.waitForTimeout(1500)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual(await pixel(500, 300), [204, 51, 68, 255])
    clean()
})

test("inside the Android app files go through its own save window", async () => {
    await rect(100, 100, 200, 200)
    await run(() => { window.calls = []; window.__TAURI__ = { core: { invoke: async (command, values) => { calls.push([command, values.name, values.data.slice(0, 8)]); return calls.length === 1 } } } })
    await page.locator("#top .title").fill("Poster")
    await page.locator("#top .main").click()
    await page.locator(".pop .main").click()
    await page.locator("#toast", { hasText: "Saved: Poster.png" }).waitFor()
    await page.locator("#top .title").press("Control+s")
    await page.waitForFunction(() => calls.length === 2)
    assert.deepEqual(await run(() => calls), [["save_file", "Poster.png", "iVBORw0K"], ["save_file", "Poster.json", "eyJhcHAi"]])
    clean()
})

// ---- multiple pages, PDF and ZIP ----
function parseZip(buf) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    const decoder = new TextDecoder()
    let eocd = -1
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (view.getUint32(i, true) === 0x06054B50) { eocd = i; break }
    }
    assert.ok(eocd >= 0, "EOCD found")
    const count = view.getUint16(eocd + 10, true)
    let cd = view.getUint32(eocd + 16, true)
    const entries = []
    for (let i = 0; i < count; i++) {
        assert.equal(view.getUint32(cd, true), 0x02014B50)
        const flags = view.getUint16(cd + 8, true)
        const method = view.getUint16(cd + 10, true)
        const crc = view.getUint32(cd + 16, true)
        const compSize = view.getUint32(cd + 20, true)
        const uncompSize = view.getUint32(cd + 24, true)
        const nameLen = view.getUint16(cd + 28, true)
        const extraLen = view.getUint16(cd + 30, true)
        const commentLen = view.getUint16(cd + 32, true)
        const localOff = view.getUint32(cd + 42, true)
        const name = decoder.decode(buf.subarray(cd + 46, cd + 46 + nameLen))
        cd += 46 + nameLen + extraLen + commentLen
        assert.equal(view.getUint32(localOff, true), 0x04034B50)
        const localNameLen = view.getUint16(localOff + 26, true)
        const localExtraLen = view.getUint16(localOff + 28, true)
        const dataStart = localOff + 30 + localNameLen + localExtraLen
        const data = buf.subarray(dataStart, dataStart + compSize)
        entries.push({ name, flags, method, crc, compSize, uncompSize, data })
    }
    return entries
}

function jpegSize(bytes) {
    assert.equal(bytes[0], 0xFF)
    assert.equal(bytes[1], 0xD8)
    assert.equal(bytes[bytes.length - 2], 0xFF)
    assert.equal(bytes[bytes.length - 1], 0xD9)
    let i = 2
    while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xFF) { i++; continue }
        const marker = bytes[i + 1]
        if (marker === 0xFF) { i++; continue }
        const len = (bytes[i + 2] << 8) | bytes[i + 3]
        if (marker >= 0xC0 && marker <= 0xC3) {
            return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] }
        }
        i += 2 + len
    }
    throw new Error("no SOF marker")
}

test("pages: add, duplicate, move, delete with undo/redo, PageUp/PageDown and isolated content", async () => {
    await rect(100, 100, 200, 200, "#ff0000")
    assert.equal(await page.locator("#pages").isVisible(), false)
    await page.locator("#view").getByRole("button", { name: "Add page" }).click()
    await page.waitForFunction(() => studio.editor.pages.length === 2 && studio.editor.pageIndex === 1)
    assert.equal(await page.locator("#pages").isVisible(), true)
    assert.equal((await objects()).length, 0)
    await rect(400, 400, 200, 200, "#0000ff")
    await page.locator("#pages .page-thumb").nth(0).click()
    await page.waitForFunction(() => studio.editor.pageIndex === 0)
    assert.equal(await page.locator("#pages .page-thumb[aria-current]").getAttribute("aria-label"), "Page 1")
    assert.deepEqual(await pixel(200, 200), [255, 0, 0, 255])
    assert.deepEqual(await pixel(500, 500), [255, 255, 255, 255])
    // goTo is not an undo step
    await page.keyboard.press("PageDown")
    await page.waitForFunction(() => studio.editor.pageIndex === 1)
    assert.deepEqual(await pixel(500, 500), [0, 0, 255, 255])
    // Duplicate page gives new object uids
    const uidBefore = (await objects())[0].uid
    await page.locator("#pages").getByRole("button", { name: "Duplicate page" }).click()
    await page.waitForFunction(() => studio.editor.pages.length === 3 && studio.editor.pageIndex === 2)
    assert.notEqual((await objects())[0].uid, uidBefore)
    // Move page left -> index 1
    await page.locator("#pages").getByRole("button", { name: "Move page left" }).click()
    assert.equal(await run(() => studio.editor.pageIndex), 1)
    // Delete page -> 2 pages remain
    await page.locator("#pages").getByRole("button", { name: "Delete page" }).click()
    await page.waitForFunction(() => studio.editor.pages.length === 2)
    // Undo brings back deleted, moved, duplicated, drawn blue rect and added page
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => studio.editor.pages.length), 3)
    assert.equal(await run(() => studio.editor.pageIndex), 1)
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => studio.editor.pageIndex), 2)
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => studio.editor.pages.length), 2)
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal((await objects()).length, 0)
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => studio.editor.pages.length), 1)
    assert.equal(await page.locator("#pages").isVisible(), false)
    // Cannot delete the last page
    await run(() => studio.editor.removePage())
    assert.equal(await run(() => studio.editor.pages.length), 1)
    // Redo brings page 2 and its blue rect back
    await page.keyboard.press("Control+y")
    await page.keyboard.press("Control+y")
    await settle()
    assert.equal(await run(() => studio.editor.pages.length), 2)
    assert.deepEqual(await pixel(500, 500), [0, 0, 255, 255])
    clean()
})

test("three pages survive reload, My designs, format 2 project file, and old format 1 opens", async () => {
    const src = await png(60, 60, "g.fillStyle='#00aa55';g.fillRect(0,0,60,60)")
    await page.locator("#top .title").fill("Deck")
    await rect(100, 100, 180, 180, "#ff0000")
    await run(() => studio.editor.addPage())
    await run(() => studio.editor.resizePage(1920, 1080))
    await run(async src => { studio.editor.add(await studio.editor.image(src, { left: 200, top: 200 })) }, src)
    await run(() => studio.editor.addPage())
    await rect(50, 50, 150, 150, "#0000ff")
    await run(() => studio.editor.goTo(0))
    const exported = await run(() => studio.editor.project())
    assert.equal(exported.format, 2)
    assert.equal(exported.more.length, 2)
    assert.equal(Object.keys(exported.assets).length, 1, "includes photo from non-live page")
    const [d] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Control+s")])
    const saved = join(dir, "three.json")
    await writeFile(saved, await readFile(await d.path()))
    // Reload brings all 3 pages back from autosave
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal(await run(() => studio.editor.pages.length), 3)
    assert.equal(await page.locator("#pages").isVisible(), true)
    await panel("My designs")
    assert.match(await mineCard("Deck").textContent(), /3 pages/)
    // Format 2 file opens cleanly
    await run(() => { studio.editor.select(studio.editor.objects); studio.editor.remove() })
    await page.setInputFiles("#project", saved)
    await page.waitForFunction(() => studio.editor.pages.length === 3 && studio.editor.objects.length === 1)
    await run(() => studio.editor.goTo(1))
    assert.deepEqual(await run(() => [studio.editor.page.width, studio.editor.page.height, studio.editor.objects.length]), [1920, 1080, 1])
    // Old format 1 file still opens as 1 page
    const v1 = join(dir, "v1.json")
    await writeFile(v1, JSON.stringify({ app: "tasarim-atolyesi", format: 1, title: "Single", page: exported.page, objects: exported.objects, assets: {} }))
    await page.setInputFiles("#project", v1)
    await page.waitForFunction(() => studio.editor.pages.length === 1 && studio.editor.title === "Single")
    // Invalid format 2 files are rejected without changing the open design
    const bad = join(dir, "bad2.json")
    await writeFile(bad, JSON.stringify({ app: "tasarim-atolyesi", format: 2, title: "Bad", page: exported.page, objects: [], more: [{ page: { width: 0, height: 100, background: "#fff", grid: false }, objects: [] }], assets: {} }))
    await page.setInputFiles("#project", bad)
    await page.waitForTimeout(200)
    assert.match(await page.locator("#toast").textContent(), /not a design/)
    assert.equal(await run(() => studio.editor.title), "Single")
    clean()
})

test("renderPage equals render when live with text, photo and blend background", async () => {
    const src = await png(200, 200, "g.fillStyle='#ee3366';g.fillRect(0,0,100,200);g.fillStyle='#3399ee';g.fillRect(100,0,100,200)")
    const diff = await run(async src => {
        const { editor } = studio
        editor.setPage({ background: { from: "#ffd21f", to: "#e4572e", direction: "down-right" } })
        editor.add(await editor.image(src, { left: 100, top: 150 }))
        editor.add(editor.text("Hello ğüşiöç", { left: 120, top: 500, width: 700, fontSize: 80, fill: "#123456" }))
        editor.commit()
        const liveOpaque = editor.render({ scale: .5 }).getContext("2d").getImageData(0, 0, 540, 540).data
        const liveClear = editor.render({ scale: .5, transparent: true }).getContext("2d").getImageData(0, 0, 540, 540).data
        await editor.addPage()
        editor.add(editor.text("Other page", { left: 80, top: 80, width: 500, fontSize: 60 }))
        const cursorBefore = editor.cursor
        const selBefore = editor.selected.map(o => o.uid)
        const offOpaque = (await editor.renderPage(0, { scale: .5 })).getContext("2d").getImageData(0, 0, 540, 540).data
        const offClear = (await editor.renderPage(0, { scale: .5, transparent: true })).getContext("2d").getImageData(0, 0, 540, 540).data
        const sameBytes = (a, b) => {
            if (a.length !== b.length) return `len ${a.length}/${b.length}`
            for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return `idx ${i}: ${a[i]} vs ${b[i]}`
            return true
        }
        return {
            opaque: sameBytes(liveOpaque, offOpaque),
            clear: sameBytes(liveClear, offClear),
            untouched: editor.pageIndex === 1 && editor.cursor === cursorBefore && JSON.stringify(editor.selected.map(o => o.uid)) === JSON.stringify(selBefore)
        }
    }, src)
    assert.equal(diff.opaque, true)
    assert.equal(diff.clear, true)
    assert.equal(diff.untouched, true)
    clean()
})

test("PDF export: header, A4 MediaBox, UTF-16BE title, exact xref offsets and embedded JPEGs", async () => {
    await run(() => {
        studio.editor.title = "Afiş İstanbul"
        studio.editor.resizePage(2480, 3508)
    })
    await rect(200, 200, 800, 800, "#ff0000")
    await run(async () => {
        await studio.editor.addPage()
        studio.editor.resizePage(1080, 1080)
    })
    await rect(100, 100, 400, 400, "#0000ff")
    await page.locator("#top .main").click()
    await page.locator(".choice button", { hasText: "PDF" }).click()
    assert.equal(await page.locator(".pop input[type=range]").count(), 0)
    assert.equal(await page.locator(".pop input[type=checkbox]").count(), 0)
    assert.equal(await page.locator(".pop .choice").nth(1).getByRole("button", { name: "All pages" }).getAttribute("aria-pressed"), "true")
    const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
    const buf = await readFile(await d.path())
    const text = buf.toString("latin1")
    assert.ok(text.startsWith("%PDF-1.7\n"))
    assert.match(text, /\/Count 2\b/)
    assert.match(text, /\/MediaBox \[0 0 595\.2 841\.92\]/)
    assert.match(text, /\/MediaBox \[0 0 810 810\]/)
    const titleHex = text.match(/\/Title <FEFF([0-9A-F]+)>/)[1]
    const decoded = Buffer.from(titleHex, "hex").swap16().toString("utf16le")
    assert.equal(decoded, "Afiş İstanbul")
    // Verify every xref offset points to `${id} 0 obj`
    const startXref = Number(text.match(/startxref\s+(\d+)/)[1])
    assert.equal(text.slice(startXref, startXref + 5), "xref\n")
    const xrefLines = text.slice(startXref).split("\n")
    const count = Number(xrefLines[1].split(" ")[1])
    for (let id = 1; id < count; id++) {
        const off = Number(xrefLines[2 + id].split(" ")[0])
        assert.ok(text.slice(off).startsWith(`${id} 0 obj\n`), `obj ${id} at ${off}`)
    }
    // Verify each DCTDecode stream is a valid JPEG matching its dictionary dimensions
    const imgHeader = /\/Subtype \/Image \/Width (\d+) \/Height (\d+) \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode \/Length (\d+) >>\nstream\n/g
    let found = 0, match
    while ((match = imgHeader.exec(text)) !== null) {
        const w = Number(match[1]), h = Number(match[2]), len = Number(match[3])
        const start = match.index + match[0].length
        const jpeg = buf.subarray(start, start + len)
        assert.deepEqual(jpegSize(jpeg), { width: w, height: h })
        const longest = Math.max(w, h)
        assert.ok(longest >= 2400 && longest <= 5000, String(longest))
        found++
    }
    assert.equal(found, 2)
    clean()
})

test("ZIP export for all pages as PNG and SVG has valid names, UTF-8 flag, sizes and CRC-32", async () => {
    await page.locator("#top .title").fill("My Post")
    await rect(100, 100, 200, 200, "#ff0000")
    await run(() => studio.editor.addPage())
    await rect(200, 200, 200, 200, "#0000ff")
    for (const [type, ext, check] of [
        ["PNG", "png", data => assert.deepEqual([...data.subarray(0, 4)], [0x89, 0x50, 0x4E, 0x47])],
        ["SVG", "svg", data => assert.match(Buffer.from(data).toString("utf8"), /<svg\b/)]
    ]) {
        await page.locator("#top .main").click()
        await page.locator(".choice button", { hasText: type }).click()
        await page.locator(".pop .choice").nth(1).getByRole("button", { name: "All pages" }).click()
        const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
        assert.equal(d.suggestedFilename(), "My Post.zip")
        const entries = parseZip(await readFile(await d.path()))
        assert.deepEqual(entries.map(e => e.name), [`My Post 1.${ext}`, `My Post 2.${ext}`])
        for (const e of entries) {
            assert.equal(e.flags & 0x0800, 0x0800)
            assert.equal(e.method, 0)
            assert.equal(e.compSize, e.data.length)
            assert.equal(e.uncompSize, e.data.length)
            assert.equal(e.crc, crc32(e.data) >>> 0)
            check(e.data)
        }
    }
    clean()
})

test("phone layout: page strip scrolls sideways, stays compact and does not cover the #view toolbar", async () => {
    await page.setViewportSize({ width: 400, height: 780 })
    await page.locator(".card").first().click()
    await run(() => { for (let i = 0; i < 6; i++) studio.editor.addPage() })
    await page.waitForFunction(() => studio.editor.pages.length === 7)
    await page.waitForTimeout(200)
    const layout = await run(() => {
        const view = document.getElementById("view").getBoundingClientRect()
        const pages = document.getElementById("pages").getBoundingClientRect()
        const list = document.querySelector("#pages .page-list")
        const actions = document.querySelector("#pages .page-actions").getBoundingClientRect()
        return {
            view: { left: view.left, right: view.right, top: view.top, bottom: view.bottom },
            pages: { top: pages.top, bottom: pages.bottom, height: pages.height },
            actionsRight: actions.right,
            scrolls: list.scrollWidth > list.clientWidth
        }
    })
    assert.ok(layout.view.bottom <= layout.pages.top, `view bottom ${layout.view.bottom} <= pages top ${layout.pages.top}`)
    assert.ok(layout.view.left >= 0 && layout.view.right <= 400, JSON.stringify(layout.view))
    assert.ok(layout.pages.height <= 70, String(layout.pages.height))
    assert.ok(layout.actionsRight <= 400, String(layout.actionsRight))
    assert.equal(layout.scrolls, true)
    clean()
})

test("saving, adding and moving while a page is still opening mixes nothing up", async () => {
    await rect(100, 100, 200, 200, "#ff0000")
    await run(() => studio.editor.addPage())
    await rect(400, 400, 200, 200, "#0000ff")
    const fills = await run(async () => {
        const e = studio.editor, all = p => [p.objects, ...(p.more ?? []).map(m => m.objects)].map(list => list.map(o => o.fill).join())
        const going = e.goTo(0), during = e.project()
        e.addPage()
        e.movePage(1)
        await going
        await e.busy
        return [all(await during), all(await e.project()), e.pageIndex]
    })
    assert.deepEqual(fills, [["#ff0000", "#0000ff"], ["#ff0000", "#0000ff", ""], 2])
    clean()
})

test("undo and redo open the page where something changes", async () => {
    await rect(100, 100, 200, 200, "#ff0000")
    await run(() => studio.editor.addPage())
    await rect(400, 400, 200, 200, "#0000ff")
    await run(() => studio.editor.goTo(0))
    await rect(500, 500, 100, 100, "#00ff00")
    const where = () => run(() => [studio.editor.pageIndex, studio.editor.objects.length])
    await page.keyboard.press("Control+z"); await settle()
    assert.deepEqual(await where(), [0, 1])
    await page.keyboard.press("Control+z"); await settle()
    assert.deepEqual(await where(), [1, 0])
    await page.keyboard.press("Control+y"); await settle()
    assert.deepEqual(await where(), [1, 1])
    await page.keyboard.press("Control+y"); await settle()
    assert.deepEqual(await where(), [0, 2])
    clean()
})

test("photo frame: clips outside, keeps centre, and survives undo, reload, flip, rotation and crop", async () => {
    const src = await png(400, 200, "g.fillStyle='#ff0000';g.fillRect(0,0,400,200)")
    await run(async src => {
        const o = await studio.editor.image(src, { left: 300, top: 400 })
        studio.editor.add(o)
    }, src)
    await page.locator("#bar").getByRole("button", { name: "Shape" }).click()
    await page.locator(".pop").getByRole("button", { name: "Oval" }).click()
    await settle()
    const check = () => run(() => {
        const o = studio.editor.objects[0], c = o.getCenterPoint()
        return { frame: o.frame, w: o.width, h: o.height, cx: c.x, cy: c.y, hasClip: Boolean(o.clipPath) }
    })
    let info = await check()
    assert.deepEqual([info.frame, info.w, info.h, info.hasClip], ["oval", 200, 200, true])
    near([info.cx, info.cy], [500, 500])
    assert.deepEqual(await pixel(500, 500), [255, 0, 0, 255])
    assert.deepEqual(await pixel(405, 405), [255, 255, 255, 255])
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal((await check()).frame, undefined)
    assert.deepEqual(await pixel(405, 405), [255, 0, 0, 255])
    await page.keyboard.press("Control+y")
    await settle()
    assert.equal((await check()).frame, "oval")
    assert.deepEqual(await pixel(405, 405), [255, 255, 255, 255])
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal((await check()).frame, "oval")
    assert.deepEqual(await pixel(500, 500), [255, 0, 0, 255])
    assert.deepEqual(await pixel(405, 405), [255, 255, 255, 255])
    await run(() => studio.tools.startCrop(studio.editor.objects[0]))
    await drag([[600, 500], [560, 500]])
    await page.keyboard.press("Enter")
    await settle()
    info = await check()
    assert.equal(info.frame, "oval")
    assert.equal(info.hasClip, true)
    assert.deepEqual(await pixel(405, 405), [255, 255, 255, 255])
    await run(() => { studio.editor.select([studio.editor.objects[0]]); studio.editor.rotateBy(90); studio.editor.flip("x") })
    info = await check()
    assert.deepEqual([info.frame, info.hasClip], ["oval", true])
    const bad = await run(async () => {
        const p = await studio.editor.project()
        p.objects[0].frame = "line"
        await studio.editor.open(p)
        const o = studio.editor.objects[0]
        return [o.frame, Boolean(o.clipPath)]
    })
    assert.deepEqual(bad, [undefined, false])
    clean()
})

test("photo inside a closed shape keeps order, uid, position, size, angle, flip and opacity", async () => {
    const src = await png(600, 200, "g.fillStyle='#0000ff';g.fillRect(0,0,600,200);g.fillStyle='#00aa00';g.fillRect(150,0,300,200)")
    const path = join(dir, "inside.png")
    await writeFile(path, Buffer.from(src.split(",")[1], "base64"))
    // Free polygon must not show "Photo inside"
    await use("polygon", { color1: "#ff0000", fill: true })
    for (const p of [[100, 100], [200, 100], [150, 200]]) { await click(...p); await page.waitForTimeout(350) }
    await click(102, 101)
    assert.equal(await page.locator("#bar").getByRole("button", { name: "Photo inside" }).count(), 0)
    await run(() => { studio.editor.canvas.remove(...studio.editor.objects) })
    const before = await run(() => {
        const { editor, tools } = studio
        const back = tools.shapeObject("rect", 100, 100, { left: 20, top: 20, fill: "#111111" })
        const mid = tools.shapeObject("oval", 300, 200, { left: 200, top: 250, angle: 15, flipX: true, opacity: 0.6, fill: "#ff0000", strokeWidth: 0 })
        const front = tools.shapeObject("rect", 100, 100, { left: 800, top: 800, fill: "#222222" })
        editor.add(back, { select: false })
        editor.add(mid, { select: true })
        editor.add(front, { select: false })
        const c = mid.getCenterPoint()
        return { uid: mid.uid, cx: c.x, cy: c.y, sw: mid.width * mid.scaleX, sh: mid.height * mid.scaleY }
    })
    const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.locator("#bar").getByRole("button", { name: "Photo inside" }).click()
    ])
    await chooser.setFiles(path)
    await page.waitForFunction(() => studio.editor.objects[1]?.kind === "image")
    const after = await run(() => {
        const o = studio.editor.objects[1], c = o.getCenterPoint()
        return {
            uid: o.uid, kind: o.kind, frame: o.frame, cx: c.x, cy: c.y,
            sw: o.width * o.scaleX, sh: o.height * o.scaleY,
            angle: o.angle, flipX: o.flipX, opacity: o.opacity, ratio: o.width / o.height
        }
    })
    assert.deepEqual([after.uid, after.kind, after.frame, after.angle, after.flipX, after.opacity], [before.uid, "image", "oval", 15, true, 0.6])
    near([after.cx, after.cy, after.sw, after.sh], [before.cx, before.cy, before.sw, before.sh])
    assert.ok(Math.abs(after.ratio - 1.5) < 0.05, String(after.ratio))
    // Dropping a photo directly onto a closed shape replaces it too
    await run(async src => {
        const { editor, tools } = studio
        const target = tools.shapeObject("rect", 240, 180, { left: 500, top: 500, fill: "#ff8800", strokeWidth: 0 })
        editor.add(target)
        const v = editor.canvas.viewportTransform, r = document.getElementById("holder").getBoundingClientRect()
        const blob = await (await fetch(src)).blob()
        const dt = new DataTransfer()
        dt.items.add(new File([blob], "drop.png", { type: "image/png" }))
        const ev = new DragEvent("drop", { bubbles: true, cancelable: true, clientX: r.left + 620 * v[0] + v[4], clientY: r.top + 590 * v[3] + v[5], dataTransfer: dt })
        document.getElementById("holder").dispatchEvent(ev)
    }, src)
    await page.waitForFunction(() => studio.editor.objects[3]?.kind === "image")
    assert.equal(await run(() => studio.editor.objects[3].frame), "rect")
    clean()
})

test("photo looks change pixels, work with sliders, and survive reload", async () => {
    const src = await png(200, 200, "g.fillStyle='#cc4422';g.fillRect(0,0,100,200);g.fillStyle='#2288cc';g.fillRect(100,0,100,200)")
    await run(async src => { studio.editor.add(await studio.editor.image(src, { left: 100, top: 100 })) }, src)
    const base = await pixel(150, 200)
    await page.locator("#bar").getByRole("button", { name: "Adjust" }).click()
    assert.equal(await page.locator(".pop .look").count(), 7)
    for (const img of await page.locator(".pop .look img").all()) {
        assert.match(await img.getAttribute("src"), /^data:image\//)
    }
    await page.locator(".pop .look", { hasText: "Noir" }).click()
    await settle()
    const noir = await pixel(150, 200)
    assert.ok(noir[0] === noir[1] && noir[1] === noir[2], String(noir))
    assert.notDeepEqual(noir, base)
    await page.locator(".pop .look", { hasText: "Old photo" }).click()
    await page.locator(".pop").getByRole("slider", { name: "Brightness" }).fill("20")
    await settle()
    const oldPx = await pixel(150, 200)
    assert.ok(oldPx[0] > oldPx[1] && oldPx[1] > oldPx[2], String(oldPx))
    const adj = await run(() => studio.editor.adjustments(studio.editor.objects[0]))
    assert.equal(adj.look, "old")
    assert.ok(Math.abs(adj.brightness - 0.2) < 0.01, String(adj.brightness))
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    const afterReload = await run(() => studio.editor.adjustments(studio.editor.objects[0]))
    assert.equal(afterReload.look, "old")
    assert.ok(Math.abs(afterReload.brightness - 0.2) < 0.01)
    assert.deepEqual(await pixel(150, 200), oldPx)
    const fallback = await run(async () => {
        const p = await studio.editor.project()
        p.objects[0].look = "mystery"
        await studio.editor.open(p)
        const o = studio.editor.objects[0]
        return { look: studio.editor.adjustments(o).look, hasMatrix: o.filters.some(f => f.type === "ColorMatrix") }
    })
    assert.deepEqual(fallback, { look: "none", hasMatrix: false })
    clean()
})

test("text strikethrough and list toggle preserve per-letter styles", async () => {
    await run(() => {
        const o = studio.editor.text("One\n\nTwo\nThree", {
            left: 100, top: 100, width: 600, fontSize: 40, textAlign: "left",
            styles: { 0: { 1: { fontWeight: 700 } }, 2: { 0: { fill: "#ff0000" } }, 3: { 4: { fontStyle: "italic" } } }
        })
        studio.editor.add(o)
    })
    await page.locator("#bar").getByRole("button", { name: "Strikethrough" }).click()
    assert.equal(await run(() => studio.editor.objects[0].linethrough), true)
    await page.locator("#bar").getByRole("button", { name: "List" }).click()
    const on = await run(() => ({ text: studio.editor.objects[0].text, styles: studio.editor.objects[0].styles }))
    assert.equal(on.text, "• One\n\n• Two\n• Three")
    assert.equal(on.styles[0][3].fontWeight, 700)
    assert.equal(on.styles[1], undefined)
    assert.equal(on.styles[2][2].fill, "#ff0000")
    assert.equal(on.styles[3][6].fontStyle, "italic")
    await page.locator("#bar").getByRole("button", { name: "List" }).click()
    const off = await run(() => ({ text: studio.editor.objects[0].text, styles: studio.editor.objects[0].styles }))
    assert.equal(off.text, "One\n\nTwo\nThree")
    assert.equal(off.styles[0][1].fontWeight, 700)
    assert.equal(off.styles[2][0].fill, "#ff0000")
    assert.equal(off.styles[3][4].fontStyle, "italic")
    clean()
})

test("blend mode multiply works on page, in PNG and SVG, and unknown mode falls back to normal", async () => {
    await rect(100, 100, 400, 400, "#ff0000")
    await rect(200, 200, 400, 400, "#80ff80")
    await use("select")
    await click(400, 400)
    await page.locator("#bar").getByRole("button", { name: "Opacity" }).click()
    await page.locator(".pop").getByLabel("Blend with what is below").selectOption("multiply")
    await settle()
    const close = (a, b) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 2), `${a} / ${b}`)
    close(await pixel(300, 300), [128, 0, 0, 255])
    assert.match(await run(() => studio.editor.toSVG()), /mix-blend-mode:\s*multiply/)
    await page.locator("#top .main").click()
    const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
    const saved = "data:image/png;base64," + (await readFile(await d.path())).toString("base64")
    const pngPx = await run(async src => {
        const i = new Image(); i.src = src; await i.decode()
        const c = document.createElement("canvas"); c.width = i.width; c.height = i.height
        const g = c.getContext("2d"); g.drawImage(i, 0, 0)
        return [...g.getImageData(300, 300, 1, 1).data]
    }, saved)
    close(pngPx, [128, 0, 0, 255])
    const mode = await run(async () => {
        const p = await studio.editor.project()
        p.objects[1].globalCompositeOperation = "xor"
        await studio.editor.open(p)
        return studio.editor.objects[1].globalCompositeOperation
    })
    assert.equal(mode, "source-over")
    clean()
})

test("my colours: add, use, remove, survive reload, and ignore broken storage", async () => {
    await panel("Draw")
    await run(() => { studio.tools.options.color1 = "#12ab34" })
    await page.locator(".my-colours").getByRole("button", { name: "Add colour" }).click()
    await run(() => { studio.tools.options.color1 = "#fe5678" })
    await page.locator(".my-colours").getByRole("button", { name: "Add colour" }).click()
    await run(() => { studio.tools.options.color1 = "#12ab34" })
    await page.locator(".my-colours").getByRole("button", { name: "Add colour" }).click()
    const labels = () => page.locator(".my-colours .swatch > button:first-child").evaluateAll(els => els.map(e => e.getAttribute("aria-label")))
    assert.deepEqual(await labels(), ["#12ab34", "#fe5678"])
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    await panel("Page")
    assert.deepEqual(await labels(), ["#12ab34", "#fe5678"])
    await page.locator(".my-colours .swatch > button:first-child").nth(1).click()
    assert.equal(await run(() => studio.editor.page.background), "#fe5678")
    await page.locator(".my-colours .swatch").first().hover()
    await page.locator(".my-colours .swatch .del").first().click()
    assert.deepEqual(await labels(), ["#fe5678"])
    await page.locator(".my-colours .swatch > button:first-child").first().click({ button: "right" })
    await page.locator(".pop").getByRole("button", { name: "Delete" }).click()
    assert.deepEqual(await labels(), [])
    // Broken storage and invalid values do no harm
    await run(() => localStorage.setItem("colours", "{bad json"))
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    await panel("Page")
    assert.deepEqual(await labels(), [])
    await run(() => {
        const list = ["red", "#fff", "url(x)", "#AABBCC", "#aabbcc"]
        for (let i = 0; i < 25; i++) list.push("#" + i.toString(16).padStart(6, "0"))
        localStorage.setItem("colours", JSON.stringify(list))
    })
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    await panel("Page")
    const filtered = await labels()
    assert.equal(filtered.length, 20)
    assert.equal(filtered[0], "#aabbcc")
    assert.equal(new Set(filtered).size, 20)
    clean()
})

test("curved text: bends pixels, keeps lines/width/centre, survives undo/reload/editing, rejects bad curve in file", async () => {
    const start = await run(() => {
        const o = studio.editor.text("MMMMM\nMMMMM", { left: 240, top: 440, width: 600, fontSize: 60, fill: "#000000", fontFamily: "Inter" })
        studio.editor.add(o)
        const c = o.getCenterPoint()
        return { text: o.text, width: o.width, cx: c.x, cy: c.y, lines: o.textLines.length }
    })
    assert.equal(start.lines, 2)
    await page.locator("#bar").getByRole("button", { name: "Curve" }).click()
    await page.locator(".pop").getByRole("slider", { name: "Curve" }).fill("50")
    await page.locator(".pop").getByRole("slider", { name: "Curve" }).dispatchEvent("input")
    await settle()
    const curvedInfo = await run(() => {
        const o = studio.editor.objects[0], c = o.getCenterPoint()
        const canvas = studio.editor.render()
        const { width, height } = canvas
        const data = canvas.getContext("2d").getImageData(0, 0, width, height).data
        const avgY = (x0, x1) => {
            let sum = 0, count = 0
            for (let y = 0; y < height; y++) {
                for (let x = x0; x < x1; x++) {
                    const i = (y * width + x) * 4
                    if (data[i] < 128) { sum += y; count++ }
                }
            }
            return count ? sum / count : null
        }
        const b = o.getBoundingRect()
        const midX0 = Math.floor(b.left + b.width * 0.42), midX1 = Math.floor(b.left + b.width * 0.58)
        const leftX0 = Math.floor(b.left), leftX1 = Math.floor(b.left + b.width * 0.2)
        const rightX0 = Math.floor(b.left + b.width * 0.8), rightX1 = Math.floor(b.left + b.width)
        return {
            curve: o.curve, text: o.text, lines: o.textLines.length,
            cx: c.x, cy: c.y,
            midY: avgY(midX0, midX1), leftY: avgY(leftX0, leftX1), rightY: avgY(rightX0, rightX1),
            svg: studio.editor.toSVG()
        }
    })
    assert.equal(curvedInfo.curve, 50)
    assert.equal(curvedInfo.text, "MMMMM\nMMMMM")
    assert.equal(curvedInfo.lines, 1)
    near([curvedInfo.cx, curvedInfo.cy], [start.cx, start.cy])
    assert.ok(curvedInfo.midY !== null && curvedInfo.leftY !== null && curvedInfo.rightY !== null)
    assert.ok(curvedInfo.midY < curvedInfo.leftY - 15 && curvedInfo.midY < curvedInfo.rightY - 15, JSON.stringify(curvedInfo))
    assert.match(curvedInfo.svg, /<tspan[^>]*rotate=/)
    // Double-click edits straight, exiting bends again
    const editState = await run(() => {
        const o = studio.editor.objects[0]
        o.enterEditing()
        const whileEditing = { isCurved: o.isCurved(), hasPath: Boolean(o.path), width: o.width, lines: o.textLines.length }
        o.exitEditing()
        return { whileEditing, after: { isCurved: o.isCurved(), hasPath: Boolean(o.path), curve: o.curve } }
    })
    assert.deepEqual(editState.whileEditing, { isCurved: false, hasPath: false, width: start.width, lines: 2 })
    assert.deepEqual(editState.after, { isCurved: true, hasPath: true, curve: 50 })
    // Survives reload
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal(await run(() => studio.editor.objects[0].curve), 50)
    // Back to straight restores lines, width and centre
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.locator("#bar").getByRole("button", { name: "Curve" }).click()
    await page.locator(".pop").getByRole("button", { name: "Straight" }).click()
    await settle()
    const straight = await run(() => {
        const o = studio.editor.objects[0], c = o.getCenterPoint()
        return { curve: o.curve, text: o.text, width: o.width, lines: o.textLines.length, cx: c.x, cy: c.y }
    })
    assert.equal(straight.curve, 0)
    assert.equal(straight.text, start.text)
    assert.equal(straight.lines, 2)
    near([straight.width, straight.cx, straight.cy], [start.width, start.cx, start.cy])
    // Undo brings curve back
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => studio.editor.objects[0].curve), 50)
    // Invalid curve values in a file become 0
    const badCurves = await run(async () => {
        const out = []
        for (const bad of [200, -101, 12.5, "50", null]) {
            const p = await studio.editor.project()
            p.objects[0].curve = bad
            await studio.editor.open(p)
            out.push(studio.editor.objects[0].curve)
        }
        return out
    })
    assert.deepEqual(badCurves, [0, 0, 0, 0, 0])
    clean()
})

test("own fonts: add, use, reload, project file in fresh context, and broken file shows message", async () => {
    const fontSrc = new URL("../node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2", import.meta.url).pathname
    const fontPath = join(dir, "My Custom Font.woff2")
    await writeFile(fontPath, await readFile(fontSrc))
    const brokenPath = join(dir, "BrokenFont.ttf")
    await writeFile(brokenPath, "not a real font file")
    await panel("Text")
    // Broken file shows friendly message
    await page.setInputFiles("#fonts", brokenPath)
    await page.waitForTimeout(200)
    assert.match(await page.locator("#toast").textContent(), /could not be loaded/)
    // Add valid own font
    await page.setInputFiles("#fonts", fontPath)
    await page.waitForFunction(() => [...document.fonts].some(f => f.family === "My Custom Font" && f.status === "loaded"))
    await page.locator("#panel h2", { hasText: "My fonts" }).waitFor()
    await page.locator("#panel .font-row .bigtext", { hasText: "My Custom Font" }).click()
    await page.waitForFunction(() => studio.editor.objects.length === 1)
    assert.equal(await run(() => studio.editor.objects[0].fontFamily), "My Custom Font")
    // Own font stands first in bar dropdown
    const firstOpt = await page.locator("#bar select[aria-label='Font'] optgroup option").first().textContent()
    assert.equal(firstOpt, "My Custom Font")
    // Save project file includes the used own font; My designs record does not
    const saved = await run(async () => {
        const p = await studio.editor.project()
        return { hasFont: Boolean(p.fonts?.["My Custom Font"]), url: p.fonts?.["My Custom Font"]?.slice(0, 20), json: JSON.stringify(p) }
    })
    assert.equal(saved.hasFont, true)
    assert.match(saved.url, /^data:font\/woff2/)
    await page.waitForTimeout(1100)
    // Reload keeps font loaded before last design opens
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal(await run(() => [...document.fonts].some(f => f.family === "My Custom Font" && f.status === "loaded")), true)
    assert.equal(await run(() => studio.editor.objects[0].fontFamily), "My Custom Font")
    // Stored design in IndexedDB must not embed the font bytes again
    const idbHasFonts = await run(async () => {
        const db = await new Promise((res, rej) => { const r = indexedDB.open("tasarim-atolyesi", 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        const id = await new Promise(res => { const t = db.transaction("designs", "readonly").objectStore("designs").get("current"); t.onsuccess = () => res(t.result) })
        const d = await new Promise(res => { const t = db.transaction("designs", "readonly").objectStore("designs").get("design:" + id); t.onsuccess = () => res(t.result) })
        db.close()
        return Boolean(d?.fonts)
    })
    assert.equal(idbHasFonts, false)
    // Opening project file in a fresh browser context imports the font
    const projectPath = join(dir, "with-font.json")
    await writeFile(projectPath, saved.json)
    const freshCtx = await browser.newContext({ viewport: { width: 1300, height: 850 }, colorScheme: "light" })
    const freshPage = await freshCtx.newPage()
    const freshErrors = []
    freshPage.on("pageerror", e => freshErrors.push(e.message))
    freshPage.on("console", m => m.type() === "error" && freshErrors.push(m.text()))
    await freshPage.goto(file)
    await freshPage.waitForSelector("html[data-ready]")
    await freshPage.setInputFiles("#project", projectPath)
    await freshPage.waitForFunction(() => [...document.fonts].some(f => f.family === "My Custom Font" && f.status === "loaded"))
    await freshPage.waitForFunction(() => studio.editor.objects.length > 0)
    assert.equal(await freshPage.evaluate(() => studio.editor.objects[0]?.fontFamily), "My Custom Font")
    assert.deepEqual(freshErrors, [])
    await freshCtx.close()
    // Firefox itself reports the broken font file
    errors = errors.filter(e => !e.includes("BrokenFont"))
    clean()
})

test("rulers and guides: drag from ruler, snap, undo, reload, not in PNG, drop bad guides, ruler zoom", async () => {
    await panel("Page")
    await page.getByLabel("Ruler").check()
    await page.waitForSelector("#canvas-area.has-ruler")
    const rulerTopBox = await page.locator("#ruler-top").boundingBox()
    const rulerLeftBox = await page.locator("#ruler-left").boundingBox()
    assert.ok(rulerTopBox.height === 20 && rulerLeftBox.width === 20)
    // Capture ruler canvas pixels at default zoom vs zoomed in
    const snapRuler = () => run(() => document.getElementById("ruler-top").toDataURL())
    const rulerBefore = await snapRuler()
    await run(() => studio.editor.zoomTo(studio.editor.zoom * 2.5))
    await page.waitForTimeout(80)
    const rulerAfter = await snapRuler()
    assert.notEqual(rulerBefore, rulerAfter, "ruler redraws with fitting numbers after zoom")
    await run(() => studio.editor.fit())
    await page.waitForTimeout(80)
    // Drag a vertical guide from the left ruler to x = 400
    const targetScreen = await at(400, 400)
    const leftStart = [rulerLeftBox.x + 10, rulerLeftBox.y + 120]
    await page.mouse.move(...leftStart)
    await page.mouse.down()
    await page.mouse.move(targetScreen[0], targetScreen[1], { steps: 6 })
    await page.mouse.up()
    await settle()
    const guidesX = await run(() => studio.editor.page.guides?.x ?? [])
    assert.equal(guidesX.length, 1)
    near([guidesX[0]], [400])
    // Add a guide with number field + button
    await page.getByLabel("Horizontal guide (px)").fill("300")
    await page.getByRole("button", { name: "Add horizontal guide" }).click()
    await settle()
    assert.deepEqual(await run(() => studio.editor.page.guides?.y), [300])
    // Guide is NOT in PNG export
    const pngBluePixels = await run(() => {
        const d = studio.editor.render().getContext("2d").getImageData(0, 0, 1080, 1080).data
        let n = 0
        for (let i = 0; i < d.length; i += 4) if (d[i] === 0 && d[i + 1] === 148 && d[i + 2] === 198) n++
        return n
    })
    assert.equal(pngBluePixels, 0)
    // Object snaps to the guide
    await rect(100, 100, 100, 100, "#ff0000")
    await use("select")
    await run(() => { studio.editor.snapping = true })
    await drag([[150, 150], [452, 352]])
    const snapped = await objects()
    assert.ok(Math.abs(snapped[0].left - 400) <= 1 && Math.abs(snapped[0].top - 300) <= 1, `${snapped[0].left} ${snapped[0].top}`)
    // Survives reload
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    const reloadedGuides = await run(() => studio.editor.page.guides)
    assert.equal(reloadedGuides.x.length, 1)
    assert.deepEqual(reloadedGuides.y, [300])
    // Undo removes the last guide action cleanly
    await run(async () => {
        studio.editor.addGuide("y", 500)
        await studio.editor.step(-1)
    })
    assert.deepEqual(await run(() => studio.editor.page.guides.y), [300])
    // Wrong guides in a file are dropped and capped at 50
    const cleaned = await run(async () => {
        const p = await studio.editor.project()
        const many = Array.from({ length: 60 }, (_, i) => i * 10)
        p.page.guides = { x: [-5, 99999, NaN, Infinity, "bad", ...many], y: [-1, 2500] }
        await studio.editor.open(p)
        return studio.editor.page.guides
    })
    assert.equal(cleaned.x.length, 50)
    assert.equal(cleaned.x[0], 0)
    assert.deepEqual(cleaned.y, [])
    clean()
})

// ---- retouching: clone stamp, spot healing, layer mask, detailed colours ----
test("clone stamp: needs source, copies pixels including turned/scaled photo, keeps transparency and gives one undo step", async () => {
    const src = await png(200, 200, "g.fillStyle='#ff0000';g.fillRect(0,0,100,200);g.fillStyle='#0000ff';g.fillRect(100,0,100,140)")
    await run(async src => {
        const o = await studio.editor.image(src, { left: 300, top: 300 })
        studio.editor.add(o)
    }, src)
    // Start clone from Retouch popup
    await page.locator("#bar").getByRole("button", { name: "Retouch" }).click()
    await page.locator(".pop").getByRole("button", { name: "Clone stamp" }).click()
    // Painting without a source shows a hint and changes nothing
    const beforeSteps = await run(() => studio.editor.cursor)
    await drag([[450, 350], [460, 360]])
    await page.locator("#toast", { hasText: "Pick source" }).waitFor()
    assert.equal(await run(() => studio.editor.cursor), beforeSteps)
    assert.deepEqual(await pixel(450, 350), [0, 0, 255, 255])
    // Set source with Alt+click on the red half, then paint on the blue half
    await page.keyboard.down("Alt")
    await click(350, 350)
    await page.keyboard.up("Alt")
    await run(() => { studio.tools.options.size = 40 })
    await drag([[450, 350], [460, 350]])
    await settle()
    const cloned = await pixel(450, 350)
    assert.ok(cloned[0] > 240 && cloned[2] < 15, String(cloned))
    assert.equal(await run(() => studio.editor.cursor), beforeSteps + 1, "one undo step per stroke")
    // Transparent bottom-right stays transparent
    assert.equal((await pixel(450, 470, { transparent: true }))[3], 0)
    await drag([[450, 470], [460, 470]])
    await settle()
    assert.equal((await pixel(450, 470, { transparent: true }))[3], 0)
    // Undo brings blue back
    await page.keyboard.press("Control+z")
    await settle()
    await page.keyboard.press("Control+z")
    await settle()
    assert.deepEqual(await pixel(450, 350), [0, 0, 255, 255])
    // Esc exits clone tool
    await page.keyboard.press("Escape")
    assert.equal(await run(() => studio.tools.name), "select")
    // Turned (90°) and scaled (2×) photo using Pick source button
    await run(async src => {
        const { editor, tools } = studio
        editor.canvas.remove(...editor.objects)
        const o = await editor.image(src, { left: 700, top: 200, angle: 90, scaleX: 2, scaleY: 2 })
        editor.add(o)
        tools.startRetouch("clone", o)
        tools.options.size = 50
    }, src)
    // At angle 90°, scale 2, left 700, top 200: photo covers x 300..700, y 200..600; top half red (y<400), bottom half blue (y>400)
    assert.deepEqual(await pixel(500, 300), [255, 0, 0, 255])
    assert.deepEqual(await pixel(500, 500), [0, 0, 255, 255])
    await page.locator("#bar").getByRole("button", { name: "Pick source" }).click()
    await click(500, 300)
    await drag([[500, 500], [500, 510]])
    await settle()
    const turned = await pixel(500, 500)
    assert.ok(turned[0] > 240 && turned[2] < 15, String(turned))
    clean()
})

test("spot healing removes a dark dot on a smooth gradient within 12 levels and is deterministic", async () => {
    const cleanSrc = await png(240, 240, "const gr=g.createLinearGradient(0,0,240,240);gr.addColorStop(0,'#4060a0');gr.addColorStop(1,'#c0d090');g.fillStyle=gr;g.fillRect(0,0,240,240)")
    const dotSrc = await png(240, 240, "const gr=g.createLinearGradient(0,0,240,240);gr.addColorStop(0,'#4060a0');gr.addColorStop(1,'#c0d090');g.fillStyle=gr;g.fillRect(0,0,240,240);g.fillStyle='#101010';g.beginPath();g.arc(120,120,10,0,Math.PI*2);g.fill()")
    const healOnce = async () => {
        await run(async src => {
            const { editor, tools } = studio
            editor.canvas.remove(...editor.objects)
            const o = await editor.image(src, { left: 200, top: 200 })
            editor.add(o)
            tools.startRetouch("heal", o)
            tools.options.size = 34
        }, dotSrc)
        await click(320, 320)
        await settle()
        return run(() => [...studio.editor.render().getContext("2d").getImageData(280, 280, 80, 80).data])
    }
    const first = await healOnce()
    const second = await healOnce()
    assert.deepEqual(first, second, "deterministic output")
    const reference = await run(async src => {
        const { editor } = studio
        editor.canvas.remove(...editor.objects)
        editor.add(await editor.image(src, { left: 200, top: 200 }))
        return [...editor.render().getContext("2d").getImageData(280, 280, 80, 80).data]
    }, cleanSrc)
    let maxDiff = 0
    for (let i = 0; i < first.length; i += 4) {
        for (let c = 0; c < 3; c++) {
            const d = Math.abs(first[i + c] - reference[i + c])
            if (d > maxDiff) maxDiff = d
        }
    }
    assert.ok(maxDiff <= 12, `max channel diff ${maxDiff}`)
    clean()
})

test("layer mask: hide, show again exact pixels, undo, reload, crop, second page, project file, PNG, SVG, retouch preserves mask, unknown maskId dropped", async () => {
    const src = await png(300, 200, "g.fillStyle='#cc3355';g.fillRect(0,0,150,200);g.fillStyle='#2288aa';g.fillRect(150,0,150,200)")
    await run(async src => {
        studio.editor.add(await studio.editor.image(src, { left: 200, top: 200 }))
    }, src)
    const origRed = await pixel(270, 300)
    // Open Mask popup and hide part of the red half
    await page.locator("#bar").getByRole("button", { name: "Mask" }).click()
    await page.locator(".pop").getByRole("button", { name: "Hide" }).click()
    await run(() => { studio.tools.options.size = 60; studio.tools.options.maskSoftness = 0 })
    await drag([[270, 300], [280, 300]])
    await settle()
    // Hidden part shows the white page background
    assert.deepEqual(await pixel(270, 300), [255, 255, 255, 255])
    assert.deepEqual(await pixel(420, 300), [34, 136, 170, 255])
    const maskId = await run(() => studio.editor.objects[0].maskId)
    assert.ok(typeof maskId === "string" && maskId.length > 0)
    // Undo brings back the photo whole
    await page.keyboard.press("Control+z")
    await settle()
    assert.deepEqual(await pixel(270, 300), origRed)
    await page.keyboard.press("Control+y")
    await settle()
    assert.deepEqual(await pixel(270, 300), [255, 255, 255, 255])
    // SVG includes masked image with transparent hidden area
    const svgHidden = await run(async () => {
        const i = new Image()
        i.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(studio.editor.toSVG(true))
        await i.decode()
        const c = document.createElement("canvas"); c.width = c.height = 1080
        const g = c.getContext("2d"); g.drawImage(i, 0, 0)
        return [...g.getImageData(270, 300, 1, 1).data]
    })
    assert.equal(svgHidden[3], 0, "hidden area transparent in SVG")
    // Survives reload and project file
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual(await pixel(270, 300), [255, 255, 255, 255])
    const saved = await run(() => studio.editor.project())
    assert.ok(saved.assets[saved.objects[0].maskId], "mask asset saved in project")
    // Second page export (renderPage) keeps mask
    await run(() => studio.editor.addPage())
    const page0Px = await run(async () => {
        const el = await studio.editor.renderPage(0)
        return [...el.getContext("2d").getImageData(270, 300, 1, 1).data]
    })
    assert.deepEqual(page0Px, [255, 255, 255, 255])
    await run(() => studio.editor.goTo(0))
    // PNG download has transparent hidden pixel when transparent bg is checked
    await page.locator("#top .main").click()
    await page.getByLabel("See-through background").check()
    const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
    const pngData = "data:image/png;base64," + (await readFile(await d.path())).toString("base64")
    const pngAlpha = await run(async src => {
        const i = new Image(); i.src = src; await i.decode()
        const c = document.createElement("canvas"); c.width = i.width; c.height = i.height
        const g = c.getContext("2d"); g.drawImage(i, 0, 0)
        return g.getImageData(270, 300, 1, 1).data[3]
    }, pngData)
    assert.equal(pngAlpha, 0)
    // Crop keeps mask aligned to the original picture
    await run(() => studio.tools.startCrop(studio.editor.objects[0]))
    await drag([[500, 300], [450, 300]])
    await page.keyboard.press("Enter")
    await settle()
    assert.deepEqual(await pixel(270, 300), [255, 255, 255, 255])
    assert.deepEqual(await pixel(420, 300), [34, 136, 170, 255])
    // Clone/retouch keeps the mask
    await run(() => {
        const o = studio.editor.objects[0]
        studio.tools.startRetouch("clone", o)
        studio.tools.options.size = 20
    })
    await page.keyboard.down("Alt"); await click(420, 300); await page.keyboard.up("Alt")
    await drag([[360, 300], [365, 300]])
    await settle()
    assert.ok(Boolean(await run(() => studio.editor.objects[0].maskId)), "mask kept after clone")
    assert.deepEqual(await pixel(270, 300), [255, 255, 255, 255])
    // Eraser on masked photo keeps the mask
    await use("erase", { size: 30, eraseAll: true })
    await drag([[400, 220], [400, 250]])
    await settle()
    assert.ok(Boolean(await run(() => studio.editor.objects[0].maskId)), "mask kept after erase")
    // Show again brings back exact original pixels
    await run(saved => studio.editor.open(saved), saved)
    await page.waitForFunction(() => studio.editor.objects.length === 1)
    await run(() => {
        const o = studio.editor.objects[0]
        studio.tools.startMask(o, "show")
        studio.tools.options.size = 80
        studio.tools.options.maskSoftness = 0
    })
    await drag([[270, 300], [280, 300]])
    await settle()
    assert.deepEqual(await pixel(270, 300), origRed)
    // Unknown maskId in a project file is dropped and photo is shown whole
    const dropped = await run(async saved => {
        const copy = structuredClone(saved)
        copy.objects[0].maskId = "does-not-exist"
        await studio.editor.open(copy)
        return { maskId: studio.editor.objects[0].maskId, px: [...studio.editor.render().getContext("2d").getImageData(270, 300, 1, 1).data] }
    }, saved)
    assert.equal(dropped.maskId, undefined)
    assert.deepEqual(dropped.px, origRed)
    clean()
})

test("detailed colours: black point, curve and temperature shift pixels right, survive reload, bad values become 0, reset keeps look", async () => {
    const src = await png(120, 120, "g.fillStyle='#808080';g.fillRect(0,0,120,120)")
    await run(async src => { studio.editor.add(await studio.editor.image(src, { left: 100, top: 100 })) }, src)
    const base = await pixel(160, 160)
    await page.locator("#bar").getByRole("button", { name: "Adjust" }).click()
    // "More" starts closed
    assert.equal(await page.locator(".pop details.more-adjust").getAttribute("open"), null)
    await page.locator(".pop details.more-adjust summary").click()
    // Positive black point darkens mid-grey
    await page.locator(".pop").getByRole("slider", { name: "Black point" }).fill("50")
    await settle()
    const darkPx = await pixel(160, 160)
    assert.ok(darkPx[0] < base[0], `${darkPx} < ${base}`)
    // Positive temperature warms (R > B)
    await page.locator(".pop").getByRole("slider", { name: "Temperature" }).fill("60")
    await settle()
    const warmPx = await pixel(160, 160)
    assert.ok(warmPx[0] > warmPx[2], String(warmPx))
    // Curve middle point adjusted via keyboard ArrowUp brightens pixels
    const beforeCurve = await pixel(160, 160)
    const midPt = page.locator(".pop .curve-pt").nth(1)
    await midPt.focus()
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp")
    await settle()
    const afterCurve = await pixel(160, 160)
    assert.ok(afterCurve[0] > beforeCurve[0], `${afterCurve} > ${beforeCurve}`)
    // Select a look, then verify reload preserves everything
    await page.locator(".pop .look", { hasText: "Cool" }).click()
    await settle()
    const expected = await run(() => studio.editor.adjustments(studio.editor.objects[0]))
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    const reloaded = await run(() => studio.editor.adjustments(studio.editor.objects[0]))
    assert.equal(reloaded.look, "cool")
    assert.ok(Math.abs(reloaded.blacks - expected.blacks) < 0.01)
    assert.ok(Math.abs(reloaded.temperature - expected.temperature) < 0.01)
    assert.ok(Math.abs(reloaded.curve[1] - expected.curve[1]) < 0.01)
    // Every filter at once looks the same after the file is opened again
    const same = await run(async () => {
        const e = studio.editor, look = () => [...e.render().getContext("2d").getImageData(160, 160, 1, 1).data].join()
        e.select([e.objects[0]])
        e.adjust({ hue: .3, sharpness: .5, blur: .1, contrast: .2 }); e.flushAdjust(); e.commit()
        const before = look()
        await e.open(await e.project())
        const after = look()
        e.select([e.objects[0]])
        return [before, after]
    })
    assert.equal(same[0], same[1])
    // Reset clears sliders and curve while keeping the look
    await page.locator("#bar").getByRole("button", { name: "Adjust" }).click()
    await page.locator(".pop").getByRole("button", { name: "Reset" }).click()
    await settle()
    const afterReset = await run(() => studio.editor.adjustments(studio.editor.objects[0]))
    assert.equal(afterReset.look, "cool")
    assert.equal(afterReset.blacks, 0)
    assert.equal(afterReset.temperature, 0)
    assert.deepEqual(afterReset.curve, [0.25, 0.5, 0.75])
    // Invalid values in a project file become 0 / default curve
    const sanitized = await run(async () => {
        const p = await studio.editor.project()
        p.objects[0].temperature = 99
        p.objects[0].sharpness = -2
        p.objects[0].filters = [
            { type: "HueRotation", rotation: 5 },
            { type: "Tone", blacks: 3, whites: NaN, midtones: "bad", shadows: -9, highlights: Infinity, curve: [2, -1, "x"] },
        ]
        await studio.editor.open(p)
        return studio.editor.adjustments(studio.editor.objects[0])
    })
    assert.equal(sanitized.temperature, 0)
    assert.equal(sanitized.sharpness, 0)
    assert.equal(sanitized.hue, 0)
    assert.equal(sanitized.blacks, 0)
    assert.equal(sanitized.whites, 0)
    assert.equal(sanitized.midtones, 0)
    assert.equal(sanitized.shadows, 0)
    assert.equal(sanitized.highlights, 0)
    assert.deepEqual(sanitized.curve, [0.25, 0.5, 0.75])
    clean()
})

test("a 4000x3000 photo: one clone stroke with 20 moves finishes under 1500 ms", async () => {
    await run(() => {
        const { editor, tools } = studio
        const c = document.createElement("canvas"); c.width = 4000; c.height = 3000
        const g = c.getContext("2d")
        g.fillStyle = "#ff0000"; g.fillRect(0, 0, 2000, 3000)
        g.fillStyle = "#0000ff"; g.fillRect(2000, 0, 2000, 3000)
        const photo = editor.imageFromCanvas(c, { left: 0, top: 0, scaleX: 1080 / 4000, scaleY: 1080 / 4000 })
        editor.add(photo)
        tools.startRetouch("clone", photo)
        tools.options.size = 40
    })
    await page.keyboard.down("Alt"); await click(200, 300); await page.keyboard.up("Alt")
    const start = Date.now()
    await page.mouse.move(...await at(700, 300))
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) {
        await page.mouse.move(...await at(700 + i * 8, 300 + Math.sin(i) * 10))
    }
    await page.mouse.up()
    const elapsed = Date.now() - start
    assert.ok(elapsed < 1500, `clone stroke took ${elapsed} ms`)
    const px = await pixel(700, 300)
    assert.ok(px[0] > 230 && px[2] < 25, String(px))
    clean()
})

test("spot healing keeps the texture of the surroundings", async () => {
    const grain = await run(() => new Promise(done => {
        const c = document.createElement("canvas"); c.width = c.height = 500
        const g = c.getContext("2d"), im = g.createImageData(500, 500); let s = 7
        for (let i = 0; i < im.data.length; i += 4) { s = s * 16807 % 2147483647; const v = 110 + s % 40; im.data.set([v, v, v, 255], i) }
        g.putImageData(im, 0, 0); g.fillStyle = "#000"; g.beginPath(); g.arc(250, 250, 35, 0, 7); g.fill()
        done(c.toDataURL())
    }))
    await run(async src => { const e = studio.editor, o = await e.image(src, { left: 100, top: 100 }); o.set({ scaleX: 1, scaleY: 1, left: 100, top: 100 }); e.add(o) }, grain)
    const spread = () => run(() => {
        const o = studio.editor.objects[0], c = o.getCenterPoint(), d = studio.editor.render().getContext("2d").getImageData(Math.round(c.x) - 20, Math.round(c.y) - 20, 40, 40).data
        let sum = 0, square = 0; for (let i = 0; i < d.length; i += 4) { sum += d[i]; square += d[i] ** 2 }
        const n = d.length / 4; return [sum / n, Math.sqrt(square / n - (sum / n) ** 2)]
    })
    await run(() => { studio.tools.options.size = 90; studio.tools.startRetouch("heal", studio.editor.objects[0]) })
    const c = await run(() => { const p = studio.editor.objects[0].getCenterPoint(); return [p.x, p.y] })
    await page.mouse.click(...await at(...c))
    await settle()
    const [mean, texture] = await spread()
    assert.ok(Math.abs(mean - 130) < 6, String(mean))
    assert.ok(texture > 8, String(texture)) // the grain itself has about 11.5, a flat patch 0
    clean()
})

test("the back button of the Android app closes one thing at a time", async () => {
    await page.setViewportSize({ width: 400, height: 780 })
    const back = () => run(() => studio.back())
    await run(() => { studio.editor.add(studio.editor.text("Hi", { left: 100, top: 100, width: 300 })) })
    await page.locator("#top .main").click()
    assert.equal(await back(), true)
    assert.equal(await page.locator(".pop").count(), 0)
    await run(() => studio.editor.active.enterEditing())
    assert.equal(await back(), true)
    assert.equal(await run(() => studio.editor.active.isEditing), false)
    assert.equal(await back(), true)
    assert.equal(await run(() => studio.editor.active ?? null), null)
    for (let i = 0; i < 3 && await back(); i++);
    assert.equal(await page.locator("#panel").isVisible(), false)
    assert.equal(await back(), false)
    clean()
})

test("on a phone, writing folds the menu and hiding the app keeps the words", async () => {
    await page.setViewportSize({ width: 400, height: 780 })
    await run(() => { studio.editor.add(studio.editor.text("Hi", { left: 100, top: 100, width: 300 })) })
    if (!await page.locator("#panel").isVisible()) await page.locator("#rail button").nth(2).click()
    assert.equal(await page.locator("#panel").isVisible(), true)
    await run(() => { studio.editor.active.enterEditing(); studio.editor.active.selectAll() })
    assert.equal(await page.locator("#panel").isVisible(), true) // folding now would keep the keyboard shut
    await page.setViewportSize({ width: 400, height: 460 })
    await page.waitForFunction(() => !document.getElementById("panel").checkVisibility())
    assert.equal(await run(() => studio.editor.active.isEditing), true)
    await page.keyboard.type("Merhaba")
    await run(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange", { bubbles: true })) })
    await page.waitForTimeout(500)
    await page.reload()
    await page.waitForFunction(() => document.documentElement.dataset.ready === "true")
    assert.equal(await run(() => studio.editor.objects.at(-1)?.text), "Merhaba")
    clean()
})

test("gradient on text and from the middle: straight, two lines, curved, kept and in the SVG", async () => {
    const near = (a, b, d = 40) => assert.ok(a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) < d), `${a} / ${b}`)
    // A page that goes from the middle to the edges
    await run(() => studio.editor.setPage({ background: { from: "#ffffff", to: "#d5d9dc", direction: "out" } }))
    await settle()
    near(await pixel(540, 540), [255, 255, 255], 4)
    near(await pixel(3, 3), [213, 217, 220], 4)
    // Average colour of the letters (everything darker or stronger than the page) in a strip
    const strip = (x, y, w, h, svg = false) => run(async ([x, y, w, h, svg]) => {
        const c = document.createElement("canvas"); c.width = c.height = 1080
        const g = c.getContext("2d"), image = new Image()
        image.src = svg ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(studio.editor.toSVG()) : studio.editor.canvas.lowerCanvasEl.toDataURL()
        await image.decode()
        const v = studio.editor.canvas.viewportTransform, r = studio.editor.canvas.getRetinaScaling()
        svg ? g.drawImage(image, 0, 0, 1080, 1080) : (g.setTransform(1 / v[0] / r, 0, 0, 1 / v[3] / r, -v[4] / v[0], -v[5] / v[3]), g.drawImage(image, 0, 0))
        const d = g.getImageData(x, y, w, h).data, sum = [0, 0, 0]; let n = 0
        for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 120) { n++; for (let k = 0; k < 3; k++) sum[k] += d[i + k] }
        return n ? sum.map(s => s / n) : null
    }, [x, y, w, h, svg])
    await run(() => { studio.editor.add(studio.editor.text("MMMMM\nMMMMM", { left: 540, top: 540, width: 900, fontSize: 200, fontWeight: 700, fontFamily: "Inter", textAlign: "center", fill: "#ff0000" })) })
    await settle()
    await page.locator("#bar").getByRole("button", { name: "Gradient" }).click()
    await page.locator(".pop .blend").first().click()
    await page.locator(".pop").getByRole("button", { name: "Horizontal", exact: true }).click()
    await settle()
    const box = await run(() => { const b = studio.editor.active.getBoundingRect(); return [b.left, b.top, b.width, b.height].map(Math.round) })
    const [l, tp, w, ht] = box, half = Math.round(ht / 2)
    for (const svg of [false, true]) for (const y of [tp, tp + half]) {
        const a = await strip(Math.max(0, l), y, 160, half, svg), b = await strip(Math.min(1079, l + w) - 160, y, 160, half, svg)
        assert.ok(a && b, "letters are there")
        assert.ok(a[1] - b[1] > 30, `yellow to orange, svg ${svg}: ${a} / ${b}`)
    }
    // Curved: the first and the last letter differ too
    await run(() => { studio.editor.active.set({ text: "MMMMMMMMM", fontSize: 100 }); studio.editor.setCurve(30) })
    await settle()
    const ends = await run(() => { const o = studio.editor.active; return [o.getCompleteStyleDeclaration(0, 0).fill, o.getCompleteStyleDeclaration(0, 8).fill, studio.editor.toSVG()] })
    const green = c => parseInt(c.slice(3, 5), 16)
    assert.ok(green(ends[0]) - green(ends[1]) > 60, `${ends[0]} / ${ends[1]}`)
    assert.ok(ends[2].includes(`fill="${ends[0]}"`) && ends[2].includes(`fill="${ends[1]}"`), "the SVG has both colours")
    // A space in curved text once made a broken SVG file
    assert.equal(await run(() => { studio.editor.update({ text: "one two  three" }); return new DOMParser().parseFromString(studio.editor.toSVG(), "image/svg+xml").querySelector("parsererror")?.textContent ?? "" }), "")
    // From the middle, then kept in a file
    await page.locator(".pop").getByRole("button", { name: "Round" }).click()
    assert.equal(await run(() => studio.editor.active.fill.type), "radial")
    const again = await run(async () => { await studio.editor.open(await studio.editor.project()); return [studio.editor.objects[0].fill.type, studio.editor.page.background.direction] })
    assert.deepEqual(again, ["radial", "out"])
    clean()
})

test("moving, turning and sizing several chosen things at once: saved in the right place, and let go afterwards", async () => {
    await rect(200, 200, 150, 150)
    await rect(500, 500, 150, 150)
    await use("select")
    const canvasPoint = (x, y) => run(([x, y]) => { const e = studio.editor, v = e.canvas.viewportTransform, r = e.canvas.upperCanvasEl.getBoundingClientRect(); return [r.left + x * v[0] + v[4], r.top + y * v[3] + v[5]] }, [x, y])
    const pull = async (a, b) => { await page.mouse.move(...await canvasPoint(...a)); await page.mouse.down(); await page.mouse.move(...await canvasPoint(...b), { steps: 5 }); await page.mouse.up() }
    await run(() => { studio.editor.snapping = false; studio.editor.select([]) })
    await pull([100, 100], [800, 800])
    assert.equal(await run(() => studio.editor.selected.length), 2)
    const before = await run(() => studio.editor.cursor)
    await pull([275, 275], [375, 325])
    const state = () => run(() => { const e = studio.editor; return { chosen: e.selected.length, busy: Boolean(e.canvas._currentTransform), steps: e.cursor } })
    assert.deepEqual(await state(), { chosen: 2, busy: false, steps: before + 1 })
    // What was saved is where things really are, also after turning and sizing
    const same = () => run(() => {
        const e = studio.editor, saved = e.snapshot().objects, chosen = e.selected.length
        const real = e.objects.map(o => o.getCenterPoint && o.calcTransformMatrix())
        e.canvas.discardActiveObject()
        const free = e.objects.map(o => e.pack(o))
        e.select(e.objects.slice())
        const keys = ["left", "top", "angle", "scaleX", "scaleY"]
        return { chosen, real: real.length, off: Math.max(...saved.flatMap((o, i) => keys.map(k => Math.abs((o[k] ?? 0) - (free[i][k] ?? 0))))) }
    })
    let result = await same()
    assert.ok(result.chosen === 2 && result.off < .02, JSON.stringify(result))
    await run(() => { const o = studio.editor.active; o.rotate(30); o.scale(1.4); o.setCoords(); studio.editor.canvas.fire("object:modified", { target: o }) })
    result = await same()
    assert.ok(result.off < .02, JSON.stringify(result))
    await run(() => { studio.editor.step(-1) })
    await settle()
    await pull([1000, 60], [1002, 62])
    assert.equal((await state()).chosen, 0)
    await click(375, 325)
    assert.equal((await state()).chosen, 1)
    clean()
})

test("gradient tool: shape, text, photo, drawing, line, group and empty area, kept, undone and in the SVG", async () => {
    await run(async () => {
        const e = studio.editor, c = document.createElement("canvas"); c.width = c.height = 200
        const g = c.getContext("2d"); g.fillStyle = "#808080"; g.fillRect(0, 0, 200, 200)
        e.snapping = false
        const photo = await e.image(c.toDataURL(), { left: 60, top: 60 }); photo.set({ left: 60, top: 60, scaleX: 1, scaleY: 1 }); photo.setCoords(); e.add(photo, { select: false })
        studio.tools.options.color1 = "#ff0000"
    })
    await rect(340, 60, 200, 200)
    await run(() => { studio.tools.options.brush = "crayon"; studio.tools.options.size = 60; studio.tools.use("draw") })
    const spot = (x, y) => run(([x, y]) => { const e = studio.editor, v = e.canvas.viewportTransform, r = e.canvas.upperCanvasEl.getBoundingClientRect(); return [r.left + x * v[0] + v[4], r.top + y * v[3] + v[5]] }, [x, y])
    const pull = async (a, b) => { await page.mouse.move(...await spot(...a)); await page.mouse.down(); await page.mouse.move(...await spot(...b), { steps: 8 }); await page.mouse.up(); await settle() }
    await pull([640, 160], [940, 160])
    await run(() => { studio.tools.options.brush = "pencil"; studio.tools.options.size = 40; studio.tools.use("draw") })
    await pull([100, 400], [500, 400])
    await page.waitForFunction(() => studio.editor.objects.length === 4)
    const count = await run(() => studio.editor.cursor)
    await panel("Draw")
    await page.locator("#panel").getByRole("button", { name: "Gradient", exact: true }).click()
    await page.locator("#panel .blend").nth(2).click() // light blue to blue
    await page.locator("#panel").getByRole("button", { name: "Horizontal", exact: true }).click()
    for (const [x, y] of [[160, 160], [440, 160], [300, 400]]) { await click(x, y); await settle() }
    // The crayon has holes: touch it where there is paint
    const paint = await run(() => { const e = studio.editor, d = e.render().getContext("2d").getImageData(0, 0, 1080, 1080).data; const g = x => d[(160 * 1080 + x) * 4 + 1]; let best = 700; for (let x = 700; x < 900; x++) if (g(x) + g(x + 1) < g(best) + g(best + 1)) best = x; return g(best) < 200 ? best : 0 })
    assert.ok(paint, "paint found")
    await click(paint, 160)
    await settle()
    assert.equal(await run(() => studio.editor.cursor), count + 4)
    const looks = () => run(async () => {
        const e = studio.editor, image = new Image()
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(e.toSVG()); await image.decode()
        const c = document.createElement("canvas"); c.width = c.height = 1080; c.getContext("2d").drawImage(image, 0, 0, 1080, 1080)
        const at = g => [[65, 160], [255, 160], [345, 160], [535, 160], [90, 400], [510, 400]].map(p => [...g.getImageData(...p, 1, 1).data].slice(0, 3))
        const sum = g => { const d = g.getImageData(600, 120, 380, 80).data; let left = [0, 0], right = [0, 0]; for (let i = 0; i < d.length; i += 4) { const s = (i / 4) % 380 < 120 ? left : (i / 4) % 380 > 260 ? right : null; if (s) { s[0] += 255 - d[i]; s[1] += 255 - d[i + 1] } } return [left[0] / left[1], right[0] / right[1]] }
        const page = e.render().getContext("2d"), svg = c.getContext("2d")
        return [[at(page), sum(page)], [at(svg), sum(svg)]]
    })
    const right = all => { for (const [dots, spray] of all) {
        const near = (i, want, d) => assert.ok(dots[i].every((v, k) => Math.abs(v - want[k]) < d), `${i}: ${dots[i]} / ${want}`)
        near(0, [144, 183, 190], 8); near(1, [64, 123, 172], 8) // the photo stays visible under it
        near(2, [154, 219, 232], 10); near(3, [22, 119, 201], 10)
        near(4, [154, 219, 232], 14); near(5, [22, 119, 201], 14)
        // red against green, the same however see-through the paint is
        assert.ok(spray[0] - spray[1] > .4, `spray ${spray}`)
    } }
    right(await looks())
    await run(async () => studio.editor.open(await studio.editor.project()))
    await settle()
    right(await looks())
    // Up and down on a flat line, changed in the bar
    await use("select")
    await click(300, 400)
    await page.locator("#bar").getByRole("button", { name: "Gradient" }).click()
    await page.locator(".pop").getByRole("button", { name: "Vertical", exact: true }).click()
    await settle()
    const top = await pixel(300, 384), bottom = await pixel(300, 416)
    assert.ok(top[0] - bottom[0] > 80, `${top} / ${bottom}`)
    // The photo: weaker, then away
    await run(() => studio.back())
    await click(160, 160)
    await page.locator("#bar").getByRole("button", { name: "Gradient" }).click()
    await page.locator(".pop").getByRole("slider", { name: "Strength" }).fill("100")
    await settle()
    assert.ok((await pixel(65, 160))[1] > 210)
    await page.locator(".pop").getByRole("button", { name: "No gradient" }).click()
    await settle()
    assert.deepEqual((await pixel(65, 160)).slice(0, 3), [128, 128, 128])
    await run(() => { studio.back(); studio.editor.step(-1) })
    await settle()
    assert.ok((await pixel(65, 160))[1] > 160)
    // A group, and the empty part of the page
    await run(() => { const e = studio.editor; e.select(e.objects.slice(0, 2)); e.group(); e.select([]); studio.tools.options.blend = { from: "#ff0000", to: "#00ff00", direction: "down" }; studio.tools.use("gradient") })
    await click(440, 160)
    await settle()
    assert.ok((await pixel(440, 65))[0] > 230 && (await pixel(440, 255))[1] > 230)
    await click(800, 800)
    await page.waitForFunction(() => studio.editor.objects.some(o => o.kind === "fill"))
    await settle()
    assert.ok((await pixel(800, 5))[0] > 230 && (await pixel(800, 1075))[1] > 230)
    // A file with a wrong tint
    const odd = await run(async () => { const e = studio.editor, p = await e.project(); const walk = o => { if (o.tint) o.tint = { from: "url(x)", to: "#000000", direction: "down", strength: 5 }; o.objects?.forEach(walk) }; p.objects.forEach(walk); await e.open(p); return e.objects.filter(o => o.tint).length })
    assert.equal(odd, 0)
    clean()
})

test("new brushes: one named object near the stroke, undo removes it, reload brings it back", async () => {
    const added = ["dotted", "charcoal", "drybrush", "airbrush", "neon", "sketch", "confetti"]
    await panel("Draw")
    const labels = await page.locator("#panel .grid.four").first().locator("button").allTextContents()
    assert.deepEqual(labels.map(s => s.trim()), [
        "Pencil", "Brush", "Calligraphy", "Marker", "Dotted", "Crayon", "Charcoal",
        "Dry brush", "Spray", "Airbrush", "Watercolour", "Neon", "Sketchy", "Confetti"
    ])
    let n = 0
    for (const brush of added) {
        await use("draw", { brush, size: 40, color1: "#0000ff", color2: "#ffaa00", opacity: 1 })
        const y = 100 + n * 140
        await drag([[200, y], [500, y], [800, y]])
        await settle()
        n++
        const list = await objects()
        assert.equal(list.length, n, brush)
        const o = list[n - 1], h = o.height * o.scaleY
        assert.equal(o.kind, "stroke", brush)
        assert.equal(o.name, brush, brush)
        assert.ok(o.top > y - 65 && o.top + h < y + 65, `${brush} ${o.top} ${h}`)
        const blue = await run(y => {
            const d = studio.editor.render().getContext("2d").getImageData(300, y - 15, 300, 30).data
            let k = 0
            for (let i = 0; i < d.length; i += 4) if (d[i + 2] > d[i] + 20) k++
            return k / (d.length / 4)
        }, y)
        assert.ok(blue > .05, `${brush} ${blue}`)
    }
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal((await objects()).length, added.length - 1)
    await page.keyboard.press("Control+y")
    await settle()
    assert.equal((await objects()).length, added.length)
    await page.waitForTimeout(1100)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.deepEqual((await objects()).map(o => o.name), added)
    clean()
})

test("dotted is a Path with gaps between the dots, exports to SVG and reloads cleanly", async () => {
    await use("draw", { brush: "dotted", size: 40, color1: "#0000ff" })
    await drag([[200, 400], [800, 400]])
    await settle()
    let [o] = await objects()
    assert.equal(o.type, "Path")
    assert.deepEqual(o.strokeDashArray, [0, 72])
    assert.equal(o.strokeLineCap, "round")
    const scan = await run(() => {
        const d = studio.editor.render().getContext("2d").getImageData(200, 400, 560, 1).data
        let dots = 0, gaps = 0
        for (let i = 0; i < d.length; i += 4) {
            if (d[i + 2] > 200 && d[i] < 50) dots++
            if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) gaps++
        }
        return { dots, gaps, svg: studio.editor.toSVG() }
    })
    assert.ok(scan.dots > 100 && scan.gaps > 100, JSON.stringify({ dots: scan.dots, gaps: scan.gaps }))
    assert.match(scan.svg, /stroke-dasharray:\s*0 72/)
    assert.match(scan.svg, /stroke-linecap[=:]\s*"?round/)
    // A single tap leaves one dot.
    await click(500, 600)
    await settle()
    const tapBlue = await pixel(500, 600)
    assert.ok(tapBlue[2] > tapBlue[0] + 100, String(tapBlue))
    assert.deepEqual(await pixel(535, 600), [255, 255, 255, 255])
    const reopened = await run(async () => {
        await studio.editor.open(await studio.editor.project())
        return studio.editor.objects[0].strokeDashArray
    })
    assert.deepEqual(reopened, [0, 72])
    clean()
})

test("neon is lighter in the middle than at the edge of its colour", async () => {
    await use("draw", { brush: "neon", size: 40, color1: "#0000ff" })
    await drag([[200, 500], [800, 500]])
    await settle()
    const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
    const mid = await pixel(500, 500)
    const edge = await pixel(500, 510)
    assert.ok(mid[2] > 200 && edge[2] > 200, `${mid} / ${edge}`)
    assert.ok(luma(mid) > luma(edge) + 80, `${mid} / ${edge}`)
    clean()
})

test("charcoal over the same line twice keeps empty grains empty and darkens the rest", async () => {
    await use("draw", { brush: "charcoal", size: 40, color1: "#000000" })
    const sample = () => run(() => [...studio.editor.render().getContext("2d").getImageData(300, 385, 400, 30).data])
    await drag([[250, 400], [750, 400]])
    await settle()
    const first = await sample()
    const empty = []
    let filled = 0, sum1 = 0
    for (let i = 0; i < first.length; i += 4) {
        if (first[i] === 255 && first[i + 1] === 255 && first[i + 2] === 255) empty.push(i)
        else if (first[i] < 220) { filled++; sum1 += first[i] }
    }
    assert.ok(empty.length > 500 && filled > 500, `${empty.length} / ${filled}`)
    await drag([[250, 400], [750, 400]])
    await settle()
    const second = await sample()
    const stayed = empty.filter(i => second[i] === 255 && second[i + 1] === 255 && second[i + 2] === 255).length
    assert.equal(stayed, empty.length, "empty grains must stay empty")
    let sum2 = 0
    for (let i = 0; i < first.length; i += 4) if (first[i] < 220) sum2 += second[i]
    assert.ok(sum2 / filled < sum1 / filled, `${sum2 / filled} < ${sum1 / filled}`)
    clean()
})

test("changing the tool in the middle of a stroke adds nothing", async () => {
    for (const brush of ["dotted", "neon", "charcoal"]) {
        await use("draw", { brush, size: 40, color1: "#0000ff" })
        await page.mouse.move(...await at(200, 400))
        await page.mouse.down()
        await page.mouse.move(...await at(500, 400), { steps: 6 })
        await page.keyboard.press("v")
        await page.mouse.move(...await at(700, 400), { steps: 4 })
        await page.mouse.up()
        await settle()
        assert.equal((await objects()).length, 0, brush)
    }
    clean()
})

// Reads a stored ZIP: name -> bytes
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

test("Page menu: add, open, copy and delete pages, with small pictures", async () => {
    await rect(200, 200, 400, 400)
    await panel("Page")
    const menu = page.locator("#panel"), thumbs = menu.locator(".page-thumb")
    assert.equal(await thumbs.count(), 1)
    await menu.getByRole("button", { name: "Add page" }).click()
    await settle()
    assert.equal(await thumbs.count(), 2)
    assert.equal(await run(() => studio.editor.pageIndex), 1)
    await page.waitForFunction(() => [...document.querySelectorAll("#panel .page-thumb img")].every(i => i.src.startsWith("data:image/")))
    await thumbs.first().click()
    await page.waitForFunction(() => studio.editor.pageIndex === 0 && studio.editor.objects.length === 1)
    await menu.getByRole("button", { name: "Duplicate page" }).click()
    await settle()
    assert.equal(await thumbs.count(), 3)
    assert.equal((await objects()).length, 1)
    await menu.getByRole("button", { name: "Delete page" }).click()
    await settle()
    assert.equal(await thumbs.count(), 2)
    clean()
})

test("PowerPoint: every page is a slide, texts stay texts, and nothing on the page changes", async () => {
    await run(async () => {
        const e = studio.editor
        e.add(studio.tools.shapeObject("rect", 300, 200, { left: 100, top: 500 }), { select: false })
        e.add(e.text("Ben & <sen>\niki", { left: 100, top: 100, width: 600, fontSize: 60, fontFamily: "Inter", fill: "#ff0000", fontWeight: 700 }), { select: false })
        e.commit()
        await e.addPage()
        e.add(e.text("Son sayfa", { left: 100, top: 100, width: 600, fontSize: 60 }), { select: false })
        e.commit()
    })
    await settle()
    const before = JSON.stringify(await objects())
    const save = async editable => {
        await page.locator("#top .main").click()
        await page.locator(".pop").getByRole("button", { name: /^PPTX/ }).click()
        await page.locator(".pop input[type=checkbox]").setChecked(editable)
        const [d] = await Promise.all([page.waitForEvent("download"), page.locator(".pop .main").click()])
        assert.match(d.suggestedFilename(), /\.pptx$/)
        const target = join(dir, `deck-${editable}.pptx`)
        await d.saveAs(target)
        return unzip(await readFile(target))
    }
    const files = await save(true), xml = name => files.get(name).toString("utf8")
    assert.equal([...files.keys()][0], "[Content_Types].xml")
    // Every link inside the file leads to a file, and all XML can be read
    for (const [name, data] of files) {
        if (!/\.(xml|rels)$/.test(name)) continue
        assert.ok(await run(x => !new DOMParser().parseFromString(x, "text/xml").querySelector("parsererror"), data.toString("utf8")), name)
        if (!name.endsWith(".rels")) continue
        const base = "file:///" + name.replace("_rels/", "").replace(/\.rels$/, "")
        for (const [, to] of data.toString("utf8").matchAll(/Target="([^"]+)"/g)) assert.ok(files.has(new URL(to, base).pathname.slice(1)), `${name}: ${to}`)
    }
    assert.match(xml("ppt/presentation.xml"), /<p:sldSz cx="10287000" cy="10287000"\/>/)
    const first = xml("ppt/slides/slide1.xml")
    assert.match(first, /<a:t>Ben &amp; &lt;sen&gt;<\/a:t>/)
    assert.match(first, /sz="4500" b="1"/)
    assert.match(first, /FF0000/)
    assert.match(first, /typeface="Inter"/)
    assert.equal(first.match(/<a:p>/g).length, 2)
    // The shape is a picture where it was on the page (9525 units for one pixel)
    const [, x, y, w, h] = first.match(/<p:pic>.*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/).map(Number)
    near([x, y, w, h].map(v => v / 9525), [100, 500, 300, 200])
    assert.ok(first.indexOf("<p:pic>") < first.indexOf("<p:sp>"), "order of the layers")
    assert.match(xml("ppt/slides/slide2.xml"), /<a:t>Son sayfa<\/a:t>/)

    const flat = await save(false)
    for (const i of [1, 2]) {
        const slide = flat.get(`ppt/slides/slide${i}.xml`).toString("utf8")
        assert.doesNotMatch(slide, /<a:t>/)
        assert.equal(slide.match(/<p:pic>/g).length, 1)
    }
    assert.equal(JSON.stringify(await objects()), before)
    clean()
})

// ---- found by testing against the app, not with it (28 December 2026) ----
async function photo(w, h) {
    const url = await png(w, h, `g.fillStyle = "#3080c0"; g.fillRect(0, 0, ${w}, ${h}); g.fillStyle = "#c03030"; g.fillRect(0, 0, ${w / 2}, ${h / 2})`)
    await page.locator("#photos").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") })
    await page.waitForFunction(() => studio.editor.active?.kind === "image")
    await settle()
}
const project = (objects, more, extra = {}) => ({ app: "tasarim-atolyesi", format: more ? 2 : 1, title: "File", page: { width: 800, height: 600, background: "#ffffff", grid: false }, objects, ...(more ? { more } : {}), assets: {}, ...extra })
const openFile = data => page.locator("#project").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) })
// The disk is full from now on
const fullDisk = () => run(() => { IDBObjectStore.prototype.put = () => { throw new DOMException("full", "QuotaExceededError") } })

test("a photo larger than 4096 pixels stays whole when it is adjusted", async () => {
    await photo(6000, 4000)
    await run(() => { const o = studio.editor.active; o.set({ left: 0, top: 0, scaleX: .18, scaleY: .18 }); studio.editor.adjust({ brightness: .02 }) })
    await page.waitForTimeout(900)
    for (const [x, y] of [[1000, 60], [1000, 680], [60, 680]]) near(await pixel(x, y), [53, 133, 197, 255])
    clean()
})

test("crop: saving keeps the photo as it was, undo ends the crop, Enter on Cancel cancels", async () => {
    await photo(800, 600)
    await run(() => { studio.editor.active.rotate(45); studio.editor.commit() })
    const saved = () => run(async () => (await studio.editor.project()).objects[0])
    const before = await saved()
    await run(() => studio.tools.startCrop(studio.editor.active))
    assert.deepEqual(await saved(), before)
    await page.keyboard.press("Control+z")
    assert.equal(await run(() => studio.tools.crop), null)
    assert.deepEqual(await saved(), before)
    await run(() => studio.tools.startCrop(studio.editor.active))
    await page.locator("#top").getByRole("button", { name: "Undo" }).click()
    await settle()
    assert.deepEqual(await run(() => [studio.tools.crop, studio.editor.canvas.skipTargetFind]), [null, false])
    await run(() => { studio.editor.select([studio.editor.objects[0]]); studio.tools.startCrop(studio.editor.active); studio.tools.cropRatio(1) })
    const steps = await run(() => studio.editor.history.length)
    await page.locator("#bar").getByRole("button", { name: "Cancel" }).focus()
    await page.keyboard.press("Enter")
    assert.deepEqual(await run(() => [studio.tools.crop, studio.editor.history.length]), [null, steps])
    clean()
})

test("text: emptying it and clicking another item works; one change is one undo step, a look is none", async () => {
    await rect(700, 700, 200, 200)
    await run(() => { studio.tools.use("select"); const e = studio.editor; e.add(e.text("bir", { left: 100, top: 100, width: 300, fontSize: 80 })) })
    const steps = () => run(() => studio.editor.history.length), start = await steps()
    const enter = async () => { await page.mouse.dblclick(...await at(250, 140)); await page.waitForFunction(() => studio.editor.active?.isEditing) }
    await enter()
    await click(800, 800)
    await settle()
    assert.equal(await steps(), start)
    await enter()
    await page.keyboard.press("End")
    await page.keyboard.type("x")
    await click(800, 800)
    await settle()
    assert.equal(await steps(), start + 1)
    await enter()
    await page.keyboard.press("Control+a")
    await page.keyboard.press("Delete")
    await click(800, 800)
    await settle()
    assert.equal(await run(() => studio.editor.objects.length), 1)
    clean()
})

test("Bold on a marked word can be taken back", async () => {
    await run(() => { const e = studio.editor, t = e.text("bir iki", { left: 100, top: 100, width: 600, fontSize: 80, fontWeight: 400 }); e.add(t); t.enterEditing(); t.setSelectionStart(0); t.setSelectionEnd(3); e.emit("selection") })
    const weight = () => run(() => studio.editor.active.getSelectionStyles(0, 3, true).map(s => s.fontWeight))
    const bold = page.locator("#bar").getByRole("button", { name: "Bold" })
    await bold.click()
    assert.deepEqual(await weight(), [700, 700, 700])
    await bold.click()
    assert.deepEqual(await weight(), [400, 400, 400])
    clean()
})

test("keys do not reach the item behind an open menu", async () => {
    await rect(300, 300, 200, 200)
    await run(() => { studio.tools.use("select"); studio.editor.select([studio.editor.objects[0]]) })
    await page.locator("#bar").getByRole("button", { name: "Opacity" }).click()
    await page.keyboard.press("Delete")
    assert.equal((await objects()).length, 1)
    await page.keyboard.press("Escape")
    await page.keyboard.press("Delete")
    assert.equal((await objects()).length, 0)
    clean()
})

test("damaged files: deep styles, unknown items on any page and giant pages do no harm", async () => {
    let styles = {}
    for (let i = 0; i < 40; i++) styles = { style: styles }
    await openFile(project([{ type: "Rect", width: 10, height: 10, styles }]))
    await page.waitForFunction(() => studio.editor.page.width === 800)
    await settle()
    await openFile(project([{}], [{ page: { width: 800, height: 600 }, objects: [{}, { type: "Nonsense" }, { type: "Rect", width: 5, height: 5 }] }]))
    await page.waitForFunction(() => studio.editor.pages.length === 2)
    await run(() => studio.editor.goTo(1))
    assert.deepEqual(await run(() => [studio.editor.pageIndex, studio.editor.objects.length]), [1, 1])
    await settle()
    await openFile(project([], undefined, { page: { width: 60000, height: 60000 } }))
    await page.locator("#toast", { hasText: "not a design" }).waitFor()
    assert.deepEqual(await run(() => [studio.editor.title, studio.editor.pages.length]), ["File", 2])
    clean()
})

test("a very flat page has a small picture in My designs", async () => {
    await run(() => { const e = studio.editor; e.setPage({ width: 8000, height: 16 }); e.add(studio.tools.shapeObject("rect", 500, 10, { left: 5, top: 2 })) })
    await page.waitForTimeout(1300)
    await panel("My designs")
    assert.match(await page.locator(".made img").first().getAttribute("src"), /^data:image\/webp;base64,.{20}/)
    clean()
})

test("redo of a new page shows it, and undo during copying keeps history and page the same", async () => {
    await photo(2000, 1500)
    await run(async () => { const e = studio.editor; await e.addPage(); await e.step(-1); await e.step(1) })
    assert.deepEqual(await run(() => [studio.editor.pages.length, studio.editor.pageIndex]), [2, 1])
    const [live, stored] = await run(async () => {
        const e = studio.editor
        await e.goTo(0)
        e.copyPage(); e.step(-1)
        await e.busy
        return [e.allPages(), e.history[e.cursor].pages].map(p => JSON.stringify(p))
    })
    assert.equal(live, stored)
    clean()
})

test("full disk: opening another design warns first, and a new page can be undone with its title", async () => {
    await rect(100, 100, 200, 200)
    await page.locator("#top .title").fill("Afiş")
    await fullDisk()
    await openFile(project([]))
    await page.locator("#toast", { hasText: "could not be saved" }).waitFor()
    assert.deepEqual(await run(() => [studio.editor.objects.length, studio.editor.page.width]), [1, 1080])
    await page.getByRole("button", { name: "3:4", exact: true }).click()
    await page.waitForFunction(() => studio.editor.page.height === 1440)
    await run(() => studio.editor.step(-1))
    assert.deepEqual(await run(() => [studio.editor.objects.length, studio.editor.title]), [1, "Afiş"])
    assert.match(await run(() => studio.closing()), /not saved/)
    // Warned once about exactly this design; another change would warn again
    await openFile(project([]))
    await page.waitForFunction(() => studio.editor.page.width === 800)
})

test("closing waits until everything is on the disk, also a text that is still being written", async () => {
    await run(() => { const e = studio.editor, t = e.text("eski", { left: 100, top: 100, width: 600, fontSize: 60 }); e.add(t); t.enterEditing(); t.selectAll() })
    await page.keyboard.type("yarım kalan")
    assert.equal(await run(() => studio.closing()), "")
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal(await run(() => studio.editor.objects[0].text), "yarım kalan")
    clean()
})

test("looking at a saved design does not write it again, and it is the open one after a restart", async () => {
    const times = () => run(() => new Promise(done => { const r = indexedDB.open("tasarim-atolyesi", 1); r.onsuccess = () => { const q = r.result.transaction("designs").objectStore("designs").getAll(IDBKeyRange.bound("card:", "card:~")); q.onsuccess = () => { r.result.close(); done(q.result.map(c => [c.id, c.time])) } } }))
    await rect(100, 100, 200, 200)
    await page.waitForTimeout(1300)
    await page.getByRole("button", { name: "3:4", exact: true }).click()
    await page.waitForFunction(() => studio.editor.page.height === 1440)
    await rect(50, 50, 80, 80)
    await page.waitForTimeout(1300)
    const before = await times()
    assert.equal(before.length, 2)
    await panel("My designs")
    await page.locator(".made .card:not([aria-current])").click()
    await page.waitForFunction(() => studio.editor.page.height === 1080)
    await page.waitForTimeout(1300)
    assert.deepEqual(await times(), before)
    await page.reload()
    await page.waitForSelector("html[data-ready]")
    assert.equal(await run(() => studio.editor.page.height), 1080)
    clean()
})

test("choosing another design while one is still opening: the last choice wins", async () => {
    await photo(5000, 4000)
    await page.waitForTimeout(2500)
    await page.getByRole("button", { name: "3:4", exact: true }).click()
    await page.waitForFunction(() => studio.editor.page.height === 1440)
    await panel("My designs")
    await run(async () => {
        const card = document.querySelector(".made .card")
        document.querySelectorAll("#rail button")[1].click()
        const blank = [...document.querySelectorAll("#panel button")].find(b => b.textContent.trim() === "16:9")
        card.click()
        await new Promise(r => setTimeout(r, 5))
        blank.click()
        await new Promise(r => setTimeout(r, 2500))
    })
    assert.deepEqual(await run(() => [studio.editor.page.width > studio.editor.page.height, studio.editor.objects.length]), [true, 0])
    clean()
})

test("erasing part of an item with a shadow leaves it in place and keeps the shadow", async () => {
    await rect(300, 300, 400, 400)
    await run(() => { const e = studio.editor; studio.tools.use("select"); e.select([e.objects[0]]) })
    await page.locator("#bar").getByRole("button", { name: "Opacity" }).click()
    await page.locator(".pop input[type=range]").nth(1).fill("40")
    await page.keyboard.press("Escape")
    await settle()
    await use("erase", { eraseAll: true, size: 60 })
    await drag([[500, 500], [500, 560]])
    await settle()
    assert.deepEqual(await run(() => { const o = studio.editor.objects[0], b = o.getBoundingRect(); return [Math.round(b.left / 5) * 5, Math.round(b.top / 5) * 5, Boolean(o.shadow)] }), [300, 300, true])
    assert.deepEqual(await pixel(310, 310), [255, 0, 0, 255])
    assert.notDeepEqual(await pixel(500, 530), [255, 0, 0, 255])
    clean()
})

test("retouching ends with the page: other page, colour picker, tiny photo", async () => {
    await photo(2000, 1500)
    await run(() => { const e = studio.editor; e.active.scale(.01); e.commit(); studio.tools.options.size = 200; studio.tools.startMask(e.active) })
    const c = await run(() => { const p = studio.editor.objects[0].getCenterPoint(); return [p.x, p.y] })
    await click(...c)
    assert.ok(await run(() => !studio.tools.softBrush || studio.tools.softBrush.el.width < 4200))
    await page.keyboard.press("i")
    await click(20, 20)
    assert.equal(await run(() => studio.tools.name), "select")
    await run(() => studio.tools.startCutOut(studio.editor.objects[0]))
    await run(() => studio.editor.addPage())
    assert.deepEqual(await run(() => [studio.tools.name, studio.tools.cutTarget, studio.editor.objects.length]), ["select", null, 0])
    clean()
})

test("all 30 ready designs are in the menu, with a picture and a Turkish name", async () => {
    await panel("Templates")
    const cards = page.locator("#panel .card")
    assert.equal(await cards.count(), 30)
    await page.waitForFunction(() => [...document.querySelectorAll("#panel .card img")].every(i => i.src.startsWith("data:image/png")))
    const english = await cards.locator("span").allTextContents()
    assert.equal(new Set(english).size, 30)
    await page.locator("#top").getByRole("button", { name: "Türkçe" }).click()
    const turkish = await cards.locator("span").allTextContents()
    assert.deepEqual(turkish.filter((name, i) => name === english[i]), [])
    clean()
})
