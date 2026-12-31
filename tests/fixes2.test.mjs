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
test("A: position fields follow mouse drag without rebuilding, edit with one undo step, ignore bad input, and fit 360px", async () => {
    await rect(720, 720, 200, 140)
    await run(() => { studio.editor.snapping = false })
    await page.locator('#bar button[aria-label="Position"]').click()
    const pop = page.locator(".pop")
    const xIn = pop.getByLabel("X", { exact: true })
    const yIn = pop.getByLabel("Y", { exact: true })
    const wIn = pop.getByLabel("Width", { exact: true })
    const hIn = pop.getByLabel("Height", { exact: true })
    const aIn = pop.getByLabel("Angle", { exact: true })
    assert.ok(Math.abs(Number(await xIn.inputValue()) - 720) <= 3)
    assert.ok(Math.abs(Number(await yIn.inputValue()) - 720) <= 3)
    assert.ok(Math.abs(Number(await wIn.inputValue()) - 200) <= 3)
    assert.ok(Math.abs(Number(await hIn.inputValue()) - 140) <= 3)
    assert.equal(await aIn.inputValue(), "0")

    // Drag with the mouse while Position is open: values follow without rebuilding the popup DOM
    await run(() => { window.__xInput = document.querySelector('.pop input[aria-label="X"]') })
    await drag([[820, 790], [900, 840]])
    assert.equal(await run(() => window.__xInput === document.querySelector('.pop input[aria-label="X"]')), true)
    assert.ok(Math.abs(Number(await xIn.inputValue()) - 800) <= 6, await xIn.inputValue())
    assert.ok(Math.abs(Number(await yIn.inputValue()) - 770) <= 6, await yIn.inputValue())

    // Typing X makes one undo step; simple shape Width and Height change independently
    const beforeSteps = await run(() => studio.editor.cursor)
    await xIn.fill("120")
    await xIn.press("Enter")
    assert.equal(await run(() => studio.editor.cursor), beforeSteps + 1)
    assert.ok(Math.abs(await run(() => studio.editor.objects[0].getBoundingRect().left) - 120) <= 1)

    const hBefore = await run(() => studio.editor.objects[0].getBoundingRect().height)
    await wIn.fill("360")
    await wIn.press("Enter")
    const afterShape = await run(() => {
        const r = studio.editor.objects[0].getBoundingRect()
        return { w: r.width, h: r.height, cursor: studio.editor.cursor }
    })
    assert.ok(Math.abs(afterShape.w - 360) <= 1)
    assert.ok(Math.abs(afterShape.h - hBefore) <= 1)
    assert.equal(afterShape.cursor, beforeSteps + 2)

    // Angle change and bad input check
    await aIn.fill("45")
    await aIn.press("Enter")
    assert.equal(await run(() => Math.round(studio.editor.objects[0].angle)), 45)
    const beforeBad = await run(() => ({
        w: studio.editor.objects[0].getBoundingRect().width,
        cursor: studio.editor.cursor
    }))
    await wIn.fill("0")
    await wIn.blur()
    await wIn.fill("-50")
    await wIn.blur()
    const afterBad = await run(() => ({
        w: studio.editor.objects[0].getBoundingRect().width,
        cursor: studio.editor.cursor
    }))
    assert.deepEqual(afterBad, beforeBad)

    // Undo reverts angle in one step
    await page.keyboard.press("Escape")
    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => Math.round(studio.editor.objects[0].angle)), 0)

    // Fits inside a 360 px wide phone screen
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.setViewportSize({ width: 360, height: 700 })
    await page.waitForTimeout(100)
    await page.locator('#bar button[aria-label="Position"]').click()
    const fit = await run(() => {
        const p = document.querySelector(".pop").getBoundingClientRect()
        const inputs = [...document.querySelectorAll(".pop .box-fields input")].map(el => el.getBoundingClientRect())
        return {
            popFits: p.left >= 0 && p.right <= 360,
            inputsFit: inputs.length === 5 && inputs.every(r => r.left >= p.left && r.right <= p.right && r.width >= 60)
        }
    })
    assert.deepEqual(fit, { popFits: true, inputsFit: true })
    clean()
})

test("A: position keeps proportions for photos, texts and groups, and disables fields when locked", async () => {
    // Photo (2:1)
    await addPhoto(200, 100, 'g.fillStyle="#2288cc";g.fillRect(0,0,200,100)', { left: 100, top: 100 })
    await page.locator('#bar button[aria-label="Position"]').click()
    await page.locator(".pop").getByLabel("Width", { exact: true }).fill("400")
    await page.locator(".pop").getByLabel("Width", { exact: true }).press("Enter")
    const photoBox = await run(() => studio.editor.objects[0].getBoundingRect())
    assert.ok(Math.abs(photoBox.width - 400) <= 1 && Math.abs(photoBox.height - 200) <= 1, JSON.stringify(photoBox))
    await page.keyboard.press("Escape")

    // Text keeps proportions
    const textBefore = await run(() => {
        const t = studio.editor.text("Hello world", { left: 100, top: 400, width: 300, fontSize: 40 })
        studio.editor.add(t)
        t.setCoords()
        const r = t.getBoundingRect()
        return { w: r.width, h: r.height, fontSize: t.fontSize }
    })
    await page.locator('#bar button[aria-label="Position"]').click()
    await page.locator(".pop").getByLabel("Width", { exact: true }).fill(String(Math.round(textBefore.w * 2)))
    await page.locator(".pop").getByLabel("Width", { exact: true }).press("Enter")
    const textAfter = await run(() => {
        const t = studio.editor.active
        const r = t.getBoundingRect()
        return { w: r.width, h: r.height, fontSize: t.fontSize }
    })
    assert.ok(Math.abs(textAfter.w / textAfter.h - textBefore.w / textBefore.h) < 0.15, JSON.stringify([textBefore, textAfter]))
    assert.ok(textAfter.fontSize > textBefore.fontSize * 1.8, String(textAfter.fontSize))
    await page.keyboard.press("Escape")

    // Group keeps proportions
    await rect(100, 100, 100, 100, "#ff0000")
    await rect(300, 100, 100, 100, "#00ff00")
    const groupBefore = await run(() => {
        const e = studio.editor
        e.select(e.objects.slice(-2))
        e.group()
        const r = e.active.getBoundingRect()
        return { w: r.width, h: r.height }
    })
    await page.locator('#bar button[aria-label="Position"]').click()
    await page.locator(".pop").getByLabel("Height", { exact: true }).fill(String(Math.round(groupBefore.h * 2)))
    await page.locator(".pop").getByLabel("Height", { exact: true }).press("Enter")
    const groupAfter = await run(() => studio.editor.active.getBoundingRect())
    assert.ok(Math.abs(groupAfter.width / groupAfter.height - groupBefore.w / groupBefore.h) < 0.05, JSON.stringify([groupBefore, groupAfter]))
    await page.keyboard.press("Escape")

    // Locked object shows disabled fields
    await run(() => { studio.editor.active.userLocked = true })
    await page.locator('#bar button[aria-label="Position"]').click()
    const disabled = await page.locator(".pop .box-fields input").evaluateAll(els => els.map(e => e.disabled))
    assert.deepEqual(disabled, [true, true, true, true, true])
    clean()
})

// ---- Point B: PDF size and hint, PPTX unchanged ----
test("B: PDF uses real paper sizes at 300 and 150 dpi, keeps 96 dpi for other sizes, and notes text is a picture", async () => {
    const sizes = [
        [2550, 3300, "612 792"],         // US Letter 300 dpi
        [1650, 1275, "792 612"],         // US Letter landscape 150 dpi
        [1748, 2480, "419.52 595.2"],    // A5 300 dpi
        [1754, 2480, "841.92 1190.4"],   // A3 150 dpi
        [525, 300, "252 144"],           // Business card 150 dpi
        [2540, 3310, "609.6 794.4"],     // US Letter within 1% at 300 dpi
        [1920, 1080, "1440 810"],        // Non-print keeps 96 dpi
    ]
    await run(async list => {
        const e = studio.editor
        for (let i = 0; i < list.length; i++) {
            if (i > 0) await e.addPage()
            e.resizePage(list[i][0], list[i][1])
            e.add(studio.tools.shapeObject("rect", 100, 100, { left: 20, top: 20, fill: "#ff0000" }), { select: false })
        }
        await e.goTo(0)
    }, sizes)
    await page.locator("#top button.main").click()
    const pdfBtn = page.locator(".pop .choice button", { hasText: "PDF" })
    assert.match(await pdfBtn.textContent(), /picture/i)
    await pdfBtn.click()
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".pop button.main").click()])
    const text = (await readFile(await dl.path())).toString("latin1")
    const boxes = [...text.matchAll(/\/MediaBox \[0 0 ([^\]]+)\]/g)].map(m => m[1])
    assert.deepEqual(boxes, sizes.map(s => s[2]))

    // Turkish PDF hint also says text is saved as a picture
    await page.locator('#top button[title="Türkçe"]').click()
    await page.locator("#top button.main").click()
    assert.match(await page.locator(".pop .choice button", { hasText: "PDF" }).textContent(), /resim/i)
    clean()
})

test("B: PPTX slide size for non-print page sizes stays unchanged", async () => {
    await run(() => {
        studio.editor.resizePage(1920, 1080)
        studio.editor.add(studio.tools.shapeObject("rect", 200, 200, { left: 50, top: 50, fill: "#00aa55" }))
    })
    await page.locator("#top button.main").click()
    await page.locator(".pop .choice button", { hasText: "PPTX" }).click()
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".pop button.main").click()])
    const files = unzip(await readFile(await dl.path()))
    assert.match(files.get("ppt/presentation.xml").toString("utf8"), /<p:sldSz cx="18288000" cy="10287000"\/>/)
    clean()
})

// ---- Point C: Downloading progress, Cancel, design switch, Copy as picture scale ----
test("C: multi-page download shows progress, disables Download, and cancels cleanly", async () => {
    await run(async () => {
        const e = studio.editor
        for (let i = 0; i < 4; i++) {
            if (i > 0) await e.addPage()
            e.add(studio.tools.shapeObject("rect", 200, 200, { left: 100, top: 100, fill: "#ff0000" }), { select: false })
        }
        const orig = e.renderPage.bind(e)
        e.renderPage = async (...args) => {
            await new Promise(r => setTimeout(r, 200))
            return orig(...args)
        }
    })
    let downloaded = false
    page.on("download", () => { downloaded = true })
    await page.locator("#top button.main").click()
    await page.locator(".pop .choice button", { hasText: "PDF" }).click()
    await page.locator(".pop button.main").click()

    const prog = page.locator("#progress")
    await prog.waitFor({ state: "visible" })
    assert.match(await prog.textContent(), /Preparing….*page \d+ of 4/)
    assert.equal(await page.locator("#top button.main").isDisabled(), true)
    await prog.locator("button.cancel").click()
    await prog.waitFor({ state: "hidden" })
    await page.waitForFunction(() => !document.querySelector("#top button.main").disabled)
    await page.waitForTimeout(300)
    assert.equal(downloaded, false)
    assert.doesNotMatch(await page.locator("#toast").textContent(), /Try a smaller size/)
    clean()
})

test("C: switching design during download shows no error toast, and Copy as picture uses chosen scale", async () => {
    await run(async () => {
        const e = studio.editor
        e.add(studio.tools.shapeObject("rect", 200, 200, { left: 100, top: 100, fill: "#ff0000" }), { select: false })
        await e.addPage()
        e.add(studio.tools.shapeObject("rect", 200, 200, { left: 100, top: 100, fill: "#0000ff" }), { select: false })
        const orig = e.renderPage.bind(e)
        e.renderPage = async (...args) => {
            await new Promise(r => setTimeout(r, 220))
            return orig(...args)
        }
    })
    await page.locator("#top button.main").click()
    await page.locator(".pop .choice button", { hasText: "PDF" }).click()
    await page.locator(".pop button.main").click()
    await page.locator("#progress").waitFor({ state: "visible" })

    // Switch to another blank design while download is running
    await page.getByRole("button", { name: "3:4", exact: true }).click()
    await page.locator("#progress").waitFor({ state: "hidden" })
    await page.waitForFunction(() => !document.querySelector("#top button.main").disabled)
    await page.waitForTimeout(350)
    assert.doesNotMatch(await page.locator("#toast").textContent(), /Try a smaller size/)

    // Copy as picture uses the chosen scale
    await run(() => {
        studio.editor.resizePage(400, 300)
        window.__copiedBlob = null
        window.ClipboardItem = class { constructor(items) { this.items = items } }
        Object.defineProperty(navigator, "clipboard", {
            value: { write: async ([item]) => { window.__copiedBlob = await item.items["image/png"] } },
            configurable: true
        })
    })
    await page.locator("#top button.main").click()
    await page.locator(".pop .choice button", { hasText: "PNG" }).click()
    await page.locator('.pop input[type="range"]').first().fill("2")
    await page.locator(".pop").getByRole("button", { name: "Copy as picture" }).click()
    await page.waitForFunction(() => window.__copiedBlob !== null)
    const size = await run(() => new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
            const img = new Image()
            img.onload = () => resolve([img.naturalWidth, img.naturalHeight])
            img.onerror = reject
            img.src = reader.result
        }
        reader.onerror = reject
        reader.readAsDataURL(window.__copiedBlob)
    }))
    assert.deepEqual(size, [800, 600])
    clean()
})

// ---- Point D: Very large pictures ----
test("D: render caps side at 16000 and total pixels at 100M, showing the real size in a toast", async () => {
    // Side > 16000 cap (8000 x 100 at 3x -> 24000 x 300 -> capped to 16000 x 200)
    const sideResult = await run(() => {
        studio.editor.resizePage(8000, 100)
        const c = studio.editor.render({ scale: 3 })
        const out = [c.width, c.height]
        c.width = c.height = 1
        return out
    })
    assert.deepEqual(sideResult, [16000, 200])
    const sideToast = await page.locator("#toast").textContent()
    assert.ok(sideToast.includes("16000") && sideToast.includes("200"), sideToast)

    // Total pixels > 100M cap (6000 x 6000 at 3x -> 18000 x 18000 -> capped to 10000 x 10000)
    const areaResult = await run(() => {
        studio.editor.resizePage(6000, 6000)
        const c = studio.editor.render({ scale: 3 })
        const out = [c.width, c.height]
        c.width = c.height = 1
        return out
    })
    assert.ok(areaResult[0] <= 16000 && areaResult[1] <= 16000, String(areaResult))
    assert.ok(areaResult[0] * areaResult[1] <= 100_000_000, String(areaResult))
    assert.ok(areaResult[0] >= 9999 && areaResult[1] >= 9999, String(areaResult))
    const areaToast = await page.locator("#toast").textContent()
    assert.ok(areaToast.includes(String(areaResult[0])), areaToast)
    clean()
})

// ---- Point E: Paste ----
test("E: blur keeps copied object unless new clipboard content arrived from another app", async () => {
    await rect(150, 150, 160, 120)
    await use("select")
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.keyboard.press("Control+c")
    await run(() => window.dispatchEvent(new Event("blur")))
    await page.keyboard.press("Control+v")
    await page.waitForFunction(() => studio.editor.objects.length === 2)
    assert.equal(await run(() => studio.editor.objects[1].kind), "shape")

    // Leaving window and receiving external clipboard text pastes that text instead of the old shape
    await run(() => {
        window.dispatchEvent(new Event("blur"))
        const e = new Event("paste", { bubbles: true, cancelable: true })
        Object.defineProperty(e, "clipboardData", { value: { files: [], getData: type => type === "text/plain" ? "From another app" : "" } })
        window.dispatchEvent(e)
    })
    await page.waitForFunction(() => studio.editor.objects.length === 3)
    assert.equal(await run(() => studio.editor.objects[2].text), "From another app")
    clean()
})

test("E: copying text in an input or text box stops pasting the earlier copied object", async () => {
    await rect(150, 150, 160, 120)
    await use("select")
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.keyboard.press("Control+c")

    // Copy text inside the title input
    const title = page.locator("#top .title")
    await title.fill("Newest text")
    await title.selectText()
    await page.keyboard.press("Control+c")
    await title.blur()
    await run(() => {
        window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }))
    })
    await page.waitForTimeout(150)
    assert.equal(await run(() => studio.editor.objects.length), 1)

    // Copy object again, then copy inside an IText box
    await run(() => studio.editor.select([studio.editor.objects[0]]))
    await page.keyboard.press("Control+c")
    await run(() => {
        const t = studio.editor.text("Inside box", { left: 400, top: 400, width: 300, fontSize: 48 })
        studio.editor.add(t)
        t.enterEditing()
        t.selectAll()
        if (t.hiddenTextarea) t.hiddenTextarea.focus()
    })
    await page.keyboard.press("Control+c")
    await run(() => {
        studio.editor.active?.exitEditing?.()
        window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }))
    })
    await page.waitForTimeout(150)
    assert.equal(await run(() => studio.editor.objects.length), 2)
    clean()
})

// ---- Point F: Draw shapes by dragging stays on ----
test("F: Draw shapes by dragging stays active for multiple shapes while its switch is on", async () => {
    await panel("Shapes")
    const toggle = page.getByLabel("Draw shapes by dragging")
    await toggle.check()
    await drag([[150, 150], [320, 300]])
    assert.equal(await run(() => studio.editor.objects.length), 1)
    assert.equal(await run(() => studio.tools.name), "shape")

    await drag([[450, 450], [650, 620]])
    assert.equal(await run(() => studio.editor.objects.length), 2)
    assert.equal(await run(() => studio.tools.name), "shape")

    await toggle.uncheck()
    assert.equal(await run(() => studio.tools.name), "select")
    clean()
})

// ---- Point G: Fonts ----
test("G: font list hides missing system fonts, caches detection, and keeps missing font for text using it", async () => {
    await run(() => studio.editor.add(studio.editor.text("Hello", { left: 200, top: 200, fontFamily: "Inter" })))
    const check = await run(() => {
        const sys = ["Arial", "Georgia", "Times New Roman", "Courier New", "Comic Sans MS", "Impact"]
        const ctx = document.createElement("canvas").getContext("2d")
        const sample = "mmmmmmmmmmlliWWQ@0123456789"
        const bases = ["monospace", "serif"].map(fb => { ctx.font = `72px ${fb}`; return [fb, ctx.measureText(sample).width] })
        const missing = sys.filter(n => !bases.some(([fb, w]) => { ctx.font = `72px "${n}", ${fb}`; return Math.abs(ctx.measureText(sample).width - w) > 0.01 }))
        const present = sys.filter(n => !missing.includes(n))
        const opts = [...document.querySelectorAll('#bar select[aria-label="Font"] option')].map(o => o.value)
        return { missing, present, opts }
    })
    assert.ok(check.missing.length > 0, "expected at least one missing Windows font on Linux")
    for (const f of check.missing) assert.ok(!check.opts.includes(f), `${f} should be hidden`)
    for (const f of check.present) assert.ok(check.opts.includes(f), `${f} should be shown`)

    // A text already using a missing font still shows it in its own list, and detection stays cached
    const missingFont = check.missing[0]
    const second = await run(mf => {
        let probes = 0
        const orig = CanvasRenderingContext2D.prototype.measureText
        CanvasRenderingContext2D.prototype.measureText = function (...args) {
            if (this.font.includes("72px")) probes++
            return orig.apply(this, args)
        }
        try {
            const t2 = studio.editor.text("Old design", { left: 200, top: 400, fontSize: 40, fontFamily: mf })
            studio.editor.add(t2)
            const sel = document.querySelector('#bar select[aria-label="Font"]')
            const withMissing = { value: sel.value, opts: [...sel.options].map(o => o.value) }
            studio.editor.select([studio.editor.objects[0]])
            const backToInter = [...document.querySelectorAll('#bar select[aria-label="Font"] option')].map(o => o.value)
            return { withMissing, backToInter, probes }
        } finally {
            CanvasRenderingContext2D.prototype.measureText = orig
        }
    }, missingFont)
    assert.equal(second.withMissing.value, missingFont)
    assert.ok(second.withMissing.opts.includes(missingFont))
    assert.ok(!second.backToInter.includes(missingFont))
    assert.equal(second.probes, 0)
    clean()
})

// ---- Point H: Layers panel ----
test("H: pure selection event only moves highlight in Layers panel without rebuilding rows or stringifying objects", async () => {
    await rect(100, 100, 120, 120, "#ff0000")
    await rect(300, 100, 120, 120, "#00ff00")
    await rect(500, 100, 120, 120, "#0000ff")
    await use("select")
    await panel("Layers")
    await page.waitForTimeout(150)

    const result = await run(async () => {
        const rowsBefore = [...document.querySelectorAll("#list .layer")]
        let stringifies = 0
        const origStringify = JSON.stringify
        JSON.stringify = function (...args) { stringifies++; return origStringify.apply(this, args) }
        try {
            const chosenUids = () => [...document.querySelectorAll("#list .layer.chosen")].map(el => el.dataset.uid)
            const e = studio.editor
            e.select([e.objects[0]])
            await new Promise(r => setTimeout(r, 120))
            const step1 = chosenUids()
            e.select([e.objects[1]])
            await new Promise(r => setTimeout(r, 120))
            const step2 = chosenUids()
            e.select([])
            await new Promise(r => setTimeout(r, 120))
            const step3 = chosenUids()
            const rowsAfter = [...document.querySelectorAll("#list .layer")]
            return {
                count: rowsBefore.length,
                sameNodes: rowsBefore.length === rowsAfter.length && rowsBefore.every((el, i) => el === rowsAfter[i]),
                stringifies,
                step1,
                step2,
                step3,
                expected1: [e.objects[0].uid],
                expected2: [e.objects[1].uid],
            }
        } finally {
            JSON.stringify = origStringify
        }
    })
    assert.equal(result.count, 3)
    assert.equal(result.sameNodes, true)
    assert.equal(result.stringifies, 0)
    assert.deepEqual(result.step1, result.expected1)
    assert.deepEqual(result.step2, result.expected2)
    assert.deepEqual(result.step3, [])
    clean()
})
