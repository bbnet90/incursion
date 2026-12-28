// Filters on a painted area and the background remover
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { after, before, beforeEach, test } from "node:test"
import { firefox } from "playwright"

const file = "file://" + new URL("../dist/tasarim-atolyesi.html", import.meta.url).pathname
let browser, page, errors
const run = (f, a) => page.evaluate(f, a)
const wait = () => page.waitForTimeout(350)
before(async () => { browser = await firefox.launch() })
after(() => browser.close())
beforeEach(async () => {
    await page?.close()
    errors = []
    page = await browser.newPage({ viewport: { width: 1300, height: 850 } })
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(file)
    await page.waitForFunction(() => document.documentElement.dataset.ready)
})
const at = (x, y) => run(([x, y]) => { const c = studio.editor.canvas, v = c.viewportTransform, r = c.upperCanvasEl.getBoundingClientRect(); return [r.left + x * v[0] + v[4], r.top + y * v[3] + v[5]] }, [x, y])
const pixel = (x, y, transparent = false) => run(([x, y, transparent]) => { const el = studio.editor.render({ transparent }); return [...el.getContext("2d").getImageData(x, y, 1, 1).data] }, [x, y, transparent])
// A grey photo of any size, 800 wide on the page at 100, 100
const photo = (w = 800, h = 800, paint = "g.fillStyle='#808080';g.fillRect(0,0,w,h)") => run(async ([w, h, paint]) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h
    new Function("g", "w", "h", paint)(c.getContext("2d"), w, h)
    const e = studio.editor, o = await e.image(c.toDataURL())
    o.set({ left: 100, top: 100, originX: "left", originY: "top", scaleX: 800 / w, scaleY: 800 / w }); o.setCoords()
    e.add(o); e.select([o]); await new Promise(r => setTimeout(r, 100))
}, [w, h, paint])
const drag = async (...points) => { const p = await Promise.all(points.map(q => at(...q))); await page.mouse.move(...p[0]); await page.mouse.down(); for (const q of p.slice(1)) await page.mouse.move(...q, { steps: 6 }); await page.mouse.up(); await wait() }
const slide = (label, value) => page.locator(`.pop input[aria-label="${label}"]`).evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })) }, value)

for (const size of [800, 2400]) test(`a painted area gets its own filters, the rest stays (${size} pixels)`, async () => {
    await photo(size, size)
    await page.getByRole("button", { name: "Areas", exact: true }).click()
    await drag([300, 300], [340, 300])
    assert.deepEqual((await pixel(320, 300)).slice(0, 3), [128, 128, 128], "nothing changes before a filter is set")
    await page.getByRole("button", { name: "Filters of this area" }).click()
    await slide("Brightness", 50)
    await wait()
    const [inside, outside] = [await pixel(320, 300), await pixel(700, 700)]
    assert.ok(inside[0] > 180, String(inside)); assert.deepEqual(outside.slice(0, 3), [128, 128, 128])
    // A second area, warmer
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "New area" }).click()
    await drag([650, 700], [690, 700])
    await page.getByRole("button", { name: "Filters of this area" }).click()
    await page.locator(".pop summary").click()
    await slide("Temperature", 100)
    await wait()
    const warm = await pixel(670, 700)
    assert.ok(warm[0] > warm[2] + 30, String(warm)); assert.ok((await pixel(320, 300))[0] > 180)
    if (process.env.SHOT && size === 800) await page.screenshot({ path: process.env.SHOT })
    // Undo, redo, save and open again
    const picture = [await pixel(320, 300), warm]
    await run(() => studio.editor.step(-1)); await wait()
    assert.ok(Math.abs((await pixel(670, 700))[0] - (await pixel(670, 700))[2]) < 3)
    await run(() => studio.editor.step(1)); await wait()
    assert.deepEqual([await pixel(320, 300), await pixel(670, 700)], picture)
    await run(async () => studio.editor.open(await studio.editor.project())); await wait()
    assert.deepEqual([await pixel(320, 300), await pixel(670, 700)], picture)
    assert.equal(await run(() => studio.editor.objects[0].areas.length), 2)
    assert.deepEqual(errors, [])
})

test("taking away from an area, removing it, and keeping it on a copy", async () => {
    await photo()
    await page.getByRole("button", { name: "Areas", exact: true }).click()
    await drag([300, 300], [600, 300])
    await page.getByRole("button", { name: "Filters of this area" }).click()
    await slide("Brightness", 50); await wait()
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "Take away" }).click()
    await drag([600, 300], [640, 300])
    assert.deepEqual((await pixel(610, 300)).slice(0, 3), [128, 128, 128])
    assert.ok((await pixel(300, 300))[0] > 180)
    await page.locator("#bar").getByRole("button", { name: "Done" }).click()
    await run(() => studio.editor.duplicate()); await wait()
    assert.deepEqual(await run(() => studio.editor.objects.map(o => o.areas.length)), [1, 1])
    await run(() => studio.editor.step(-1)); await wait()
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.getByRole("button", { name: "Areas", exact: true }).click()
    await page.getByRole("button", { name: "Remove this area" }).click(); await wait()
    assert.equal(await run(() => studio.editor.objects[0].areas), undefined)
    assert.deepEqual((await pixel(300, 300)).slice(0, 3), [128, 128, 128])
    assert.deepEqual(errors, [])
})

test("damaged areas in a file are left out", async () => {
    await photo()
    await page.getByRole("button", { name: "Areas", exact: true }).click()
    await drag([300, 300], [340, 300])
    const left = await run(async () => {
        const p = JSON.parse(JSON.stringify(await studio.editor.project())), o = p.objects[0]
        o.areas = [{ ...o.areas[0], values: { brightness: "x", contrast: 1e9, look: "__proto__", curve: [1] } }, { id: 5 }, null, { id: "a", maskId: "none", values: {} }]
        await studio.editor.open(p)
        return studio.editor.objects[0].areas.map(a => a.values)
    })
    assert.equal(left.length, 1)
    assert.deepEqual((await pixel(320, 300)).slice(0, 3), [128, 128, 128])
    assert.deepEqual(errors, [])
})

test("the background remover keeps the thing and clears the rest; undo brings it back", { skip: !existsSync(new URL("../dist/remover.js", import.meta.url)) }, async () => {
    // A lit ball on a plain floor
    await photo(800, 800, `const b=g.createLinearGradient(0,0,0,h);b.addColorStop(0,'#9db8c9');b.addColorStop(1,'#c9bfae');g.fillStyle=b;g.fillRect(0,0,w,h);g.fillStyle='rgba(0,0,0,.35)';g.beginPath();g.ellipse(420,610,190,40,0,0,7);g.fill();const r=g.createRadialGradient(340,320,20,400,400,220);r.addColorStop(0,'#ff9a7a');r.addColorStop(1,'#a01810');g.fillStyle=r;g.beginPath();g.arc(400,400,200,0,7);g.fill()`)
    await page.getByRole("button", { name: "Photos", exact: true }).click()
    const start = Date.now()
    await page.getByRole("button", { name: "Remove background" }).click()
    await page.locator(".cutting").waitFor()
    await page.waitForFunction(() => studio.editor.objects[0].maskId, null, { timeout: 60000 })
    console.log("remover: " + (Date.now() - start) + " ms")
    if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 })
    assert.ok((await pixel(500, 500, true))[3] > 240); assert.ok((await pixel(140, 140, true))[3] < 15)
    await run(() => studio.editor.step(-1)); await wait()
    assert.equal((await pixel(140, 140, true))[3], 255)
    assert.deepEqual(errors, [])
})
