// Browser regression tests for confirmed bug fixes.
import test, { after, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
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
const click = async (x, y, options) => page.mouse.click(...await at(x, y), options)
const pixel = (x, y, options = {}) => run(([x, y, o]) => [...studio.editor.render(o).getContext("2d").getImageData(x, y, 1, 1).data], [x, y, options])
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

test("text style toggles style only highlighted letters instead of the whole text box", async () => {
    await run(() => {
        const t = studio.editor.text("Hello world", { left: 200, top: 200, fontWeight: 400, fontSize: 60 })
        studio.editor.add(t)
        t.enterEditing()
        t.selectionStart = 6
        t.selectionEnd = 11
        if (t.hiddenTextarea) {
            t.hiddenTextarea.selectionStart = 6
            t.hiddenTextarea.selectionEnd = 11
            t.hiddenTextarea.focus()
        }
    })
    await page.locator('#bar button[aria-label="Bold"]').click()
    await page.locator('#bar button[aria-label="Italic"]').click()
    const info = await run(() => {
        const t = studio.editor.objects[0]
        return {
            editing: t.isEditing,
            boxWeight: t.fontWeight,
            boxStyle: t.fontStyle,
            firstNormal: t.getSelectionStyles(0, 5, true).every(s => (s.fontWeight ?? t.fontWeight) === 400 && (s.fontStyle ?? t.fontStyle) === "normal"),
            secondStyled: t.getSelectionStyles(6, 11, true).every(s => (s.fontWeight ?? t.fontWeight) === 700 && (s.fontStyle ?? t.fontStyle) === "italic"),
        }
    })
    assert.deepEqual(info, { editing: true, boxWeight: 400, boxStyle: "normal", firstNormal: true, secondStyled: true })
    clean()
})

test("exported PPTX uses the active language instead of hardcoding tr-TR", async () => {
    await run(() => studio.editor.add(studio.editor.text("Hello slide", { left: 200, top: 200 })))
    const exportPptx = async () => {
        await page.locator("#top button.main").click()
        await page.locator(".pop .choice button", { hasText: "PPTX" }).click()
        const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(".pop button.main").click()])
        return (await readFile(await dl.path())).toString("utf8")
    }
    const enXml = await exportPptx()
    assert.ok(enXml.includes('lang="en-US"'))
    assert.ok(!enXml.includes('lang="tr-TR"'))

    await page.locator('#top button[title="Türkçe"]').click()
    const trXml = await exportPptx()
    assert.ok(trXml.includes('lang="tr-TR"'))
    assert.ok(!trXml.includes('lang="en-US"'))
    clean()
})

test("duplicating a group and ungrouping gives unique uids so layers act on each copy independently", async () => {
    await rect(100, 100, 150, 150, "#ff0000")
    await rect(300, 100, 150, 150, "#0000ff")
    const result = await run(async () => {
        const e = studio.editor
        e.select(e.objects)
        e.group()
        await e.duplicate()
        for (const g of [...e.objects]) {
            e.select([g])
            e.ungroup()
        }
        const uids = e.objects.map(o => o.uid)
        e.toggle(uids[2], "visible")
        return {
            count: uids.length,
            unique: new Set(uids).size,
            visible: e.objects.map(o => o.visible !== false),
        }
    })
    assert.deepEqual(result, { count: 4, unique: 4, visible: [true, true, false, true] })
    clean()
})

test("tone curve works in painted Areas", async () => {
    await addPhoto(200, 200, 'g.fillStyle="#808080";g.fillRect(0,0,200,200)')
    await page.locator('#bar button[aria-label="Areas"]').click()
    await drag([[250, 300], [350, 300]])
    await settle()
    await page.locator('#bar button[aria-label="Filters of this area"]').click()
    await page.locator(".pop details.more-adjust summary").click()
    const mid = page.locator(".pop .curve-pt").nth(1)
    await mid.focus()
    await page.keyboard.press("End")
    await settle()
    const curve = await run(() => studio.editor.areaValues(studio.editor.objects[0], studio.tools.areaId).curve)
    assert.equal(curve[1], 1)
    const p = await pixel(300, 300)
    assert.ok(p[0] > 200 && p[1] > 200 && p[2] > 200, String(p))
    clean()
})

test("spot healing on a filtered photo keeps active filters after background PNG settle", async () => {
    await addPhoto(200, 200, 'g.fillStyle="#ff0000";g.fillRect(0,0,100,200);g.fillStyle="#0000ff";g.fillRect(100,0,100,200)')
    await run(() => { studio.editor.select(studio.editor.objects); studio.editor.adjust({ grayscale: true }) })
    await settle()
    const before = await pixel(350, 300)
    assert.ok(Math.abs(before[0] - before[1]) <= 2 && Math.abs(before[1] - before[2]) <= 2, String(before))

    await run(() => studio.tools.startRetouch("heal", studio.editor.objects[0]))
    await drag([[240, 300], [260, 300]])
    await page.waitForFunction(() => {
        const o = studio.editor.objects[0]
        return o && studio.editor.encodings.size === 0 && !studio.editor.canvases.has(o.assetId)
    }, { timeout: 10000 })
    await page.waitForTimeout(80)

    const settled = await run(() => studio.editor.objects[0]._originalElement.tagName)
    assert.equal(settled, "IMG")
    const after = await pixel(350, 300)
    assert.ok(Math.abs(after[0] - after[1]) <= 2 && Math.abs(after[1] - after[2]) <= 2, String(after))
    clean()
})

test("paint bucket uses opacity, and outline size 0 keeps lines visible", async () => {
    await use("draw", { brush: "pencil", size: 14, color1: "#000000", opacity: 1 })
    await drag([[200, 200], [600, 200], [600, 600], [200, 600], [200, 200]])
    await use("fill", { color1: "#ff0000", opacity: 0.3 })
    await click(400, 400)
    await settle()
    const fillOpacity = await run(() => studio.editor.objects.at(-1)?.opacity)
    assert.ok(Math.abs(fillOpacity - 0.3) < 0.01, String(fillOpacity))
    const fillAlpha = (await pixel(400, 400, { transparent: true }))[3]
    assert.ok(fillAlpha > 50 && fillAlpha < 110, String(fillAlpha))

    await run(() => {
        studio.tools.use("select")
        const line = studio.tools.shapeObject("line", 300, 150, { left: 200, top: 200 })
        studio.editor.add(line)
    })
    await page.locator('#bar button[aria-label="Outline"]').click()
    await page.locator('.pop input[type="range"]').fill("0")
    assert.equal(await run(() => studio.editor.objects.at(-1)?.strokeWidth), 1)
    clean()
})

test("switching pages while Remove background runs still masks the photo on its page", async () => {
    const emptyGz = gzipSync(Buffer.from([0])).toString("base64")
    await addPhoto(200, 200, 'g.fillStyle="#ff0000";g.fillRect(0,0,200,200)')
    await run(async () => {
        await studio.editor.addPage()
        await studio.editor.goTo(0)
        studio.editor.select(studio.editor.objects)
    })
    await run(gz => {
        const orig = document.head.appendChild.bind(document.head)
        document.head.appendChild = node => {
            if (node instanceof HTMLScriptElement && node.src.endsWith("/remover.js")) {
                document.head.appendChild = orig
                window.INCURSION_REMOVER = {
                    worker: `onmessage=({data})=>{if(data.type==="run")setTimeout(()=>{const a=new Uint8Array(1024*1024);for(let y=256;y<768;y++)a.fill(255,y*1024+256,y*1024+768);postMessage({type:"done",id:data.id,alpha:a.buffer},[a.buffer])},250)}`,
                    wasm: gz,
                    model: gz,
                }
                queueMicrotask(() => node.onload?.(new Event("load")))
                return node
            }
            return orig(node)
        }
    }, emptyGz)

    await panel("Photos")
    await page.locator("#panel button", { hasText: "Remove background" }).click()
    await page.locator(".cutting").waitFor({ state: "visible" })
    await run(() => studio.editor.goTo(1))
    await page.locator(".cutting").waitFor({ state: "detached" })
    await run(() => studio.editor.goTo(0))

    assert.ok(await run(() => studio.editor.objects[0]?.maskId))
    const corner = await pixel(205, 205, { transparent: true })
    const center = await pixel(300, 300, { transparent: true })
    assert.ok(corner[3] < 20, String(corner))
    assert.ok(center[3] > 235, String(center))
    clean()
})

test("undoing a new Area exits/switches cleanly and resizing a page shifts and clamps guides", async () => {
    await addPhoto(200, 200, 'g.fillStyle="#808080";g.fillRect(0,0,200,200)')
    await page.locator('#bar button[aria-label="Areas"]').click()
    await drag([[250, 300], [320, 300]])
    await settle()
    await page.keyboard.press("Control+z")
    await settle()
    assert.deepEqual(await run(() => ({ tool: studio.tools.name, areaId: studio.tools.areaId })), { tool: "select", areaId: null })
    assert.equal(await page.locator('#bar button[aria-label="Filters of this area"]').count(), 0)

    await page.locator('#bar button[aria-label="Areas"]').click()
    await drag([[250, 300], [290, 300]])
    await settle()
    const id1 = await run(() => studio.tools.areaId)
    await page.locator('#bar button[aria-label="New area"]').click()
    await drag([[320, 300], [360, 300]])
    await settle()
    await page.keyboard.press("Control+z")
    await settle()
    assert.deepEqual(await run(() => ({ tool: studio.tools.name, areaId: studio.tools.areaId })), { tool: "area", areaId: id1 })

    const guides = await run(async () => {
        const e = studio.editor
        e.addGuide("x", 100)
        e.addGuide("x", 540)
        e.addGuide("x", 1000)
        e.addGuide("y", 540)
        e.resizePage(400, 400)
        const shrunk = { x: [...e.page.guides.x], y: [...e.page.guides.y] }
        e.resizePage(600, 800)
        const grown = { x: [...e.page.guides.x], y: [...e.page.guides.y] }
        await e.open(await e.project("t"))
        return { shrunk, grown, reopened: e.page.guides }
    })
    assert.deepEqual(guides, {
        shrunk: { x: [0, 200, 400], y: [200] },
        grown: { x: [100, 300, 500], y: [400] },
        reopened: { x: [100, 300, 500], y: [400] },
    })
    clean()
})
