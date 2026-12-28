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

test("middle button drag pans without altering objects or allowing paste right after", async () => {
    await rect(200, 200, 200, 200)
    await run(async () => {
        studio.editor.select(studio.editor.objects)
        await studio.editor.copy()
    })
    const before = await objects()
    for (const [tool, opts, dx, dy] of [
        ["draw", { brush: "pencil", size: 20, color1: "#0000ff" }, 80, 60],
        ["select", {}, -80, -60],
    ]) {
        await use(tool, opts)
        const [sx, sy] = await at(300, 300)
        const [vx0, vy0] = await run(() => studio.editor.canvas.viewportTransform.slice(4, 6))
        await page.mouse.move(sx, sy)
        await page.mouse.down({ button: "middle" })
        await page.mouse.move(sx + dx, sy + dy, { steps: 6 })
        await page.mouse.up({ button: "middle" })
        await run(() => {
            const dt = new DataTransfer()
            dt.setData("text/plain", "hello")
            window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }))
        })
        await settle()
        const [vx1, vy1] = await run(() => studio.editor.canvas.viewportTransform.slice(4, 6))
        near([vx1 - vx0, vy1 - vy0], [dx, dy], tool)
        assert.deepEqual(await objects(), before, tool)
    }
    clean()
})

test("repeated Control+v and Control+d keydowns are prevented and add nothing", async () => {
    await rect(200, 200, 150, 150)
    await run(async () => {
        studio.editor.select(studio.editor.objects)
        await studio.editor.copy()
    })
    for (const key of ["v", "d"]) {
        const prevented = await run(key => {
            const e = new KeyboardEvent("keydown", {
                key,
                code: "Key" + key.toUpperCase(),
                ctrlKey: true,
                repeat: true,
                cancelable: true,
                bubbles: true,
            })
            window.dispatchEvent(e)
            return e.defaultPrevented
        }, key)
        assert.equal(prevented, true, key)
        await settle()
        assert.equal((await objects()).length, 1, key)
    }
    clean()
})

test("Control+1 through Control+9 toggle the nine rail panels in order", async () => {
    const active = page.locator('#rail button[aria-pressed="true"]')
    if (await active.count()) await active.first().click()
    const panels = ["mine", "templates", "text", "photos", "shapes", "draw", "layers", "ai", "page"]
    const buttons = page.locator("#rail button")
    for (let i = 0; i < panels.length; i++) {
        const key = `Control+${i + 1}`
        await page.keyboard.press(key)
        assert.equal(await buttons.nth(i).getAttribute("aria-pressed"), "true", panels[i])
        assert.equal(await active.count(), 1, panels[i])
        await page.keyboard.press(key)
        assert.notEqual(await buttons.nth(i).getAttribute("aria-pressed"), "true", panels[i])
        assert.equal(await active.count(), 0, panels[i])
    }
    clean()
})

test("order moves across overlapping items, to a numbered slot, and preserves pair order on front", async () => {
    await rect(100, 100, 200, 200, "#ff0000")
    await rect(450, 100, 150, 150, "#00ff00")
    await rect(450, 350, 150, 150, "#0000ff")
    await rect(150, 150, 200, 200, "#ffff00")
    const uids = () => run(() => studio.editor.objects.map(o => o.uid))
    const order = (ids, where) => run(([ids, where]) => {
        studio.editor.select(ids.map(id => studio.editor.objects.find(o => o.uid === id)))
        studio.editor.order(where)
    }, [ids, where])
    const [a, , , d] = await uids()
    await order([a], "up")
    const up = await uids()
    assert.equal(up.indexOf(a), up.indexOf(d) + 1)
    await order([a], "down")
    const down = await uids()
    assert.ok(down.indexOf(a) < down.indexOf(d))
    await order([a], 2)
    const at2 = await uids()
    assert.equal(at2.indexOf(a), 1)
    const pair = at2.slice(0, 2)
    await order(pair, "front")
    assert.deepEqual((await uids()).slice(-2), pair)
    clean()
})

test("Alt+click over two overlapping rects selects the lower one", async () => {
    await rect(200, 200, 200, 200, "#ff0000")
    await rect(250, 250, 200, 200, "#0000ff")
    const [lower, upper] = await run(() => studio.editor.objects.map(o => o.uid))
    await use("select")
    await click(325, 325)
    assert.equal(await run(() => studio.editor.active?.uid), upper)
    await page.keyboard.down("Alt")
    await click(325, 325)
    await page.keyboard.up("Alt")
    assert.equal(await run(() => studio.editor.active?.uid), lower)
    clean()
})

test("gradients render stops, angles, and turns, export stops to SVG, and survive serialise + open", async () => {
    await rect(200, 200, 300, 300)
    const box = await run(() => {
        const o = studio.editor.objects[0]
        return { x: Math.round(o.left), y: Math.round(o.top), w: Math.round(o.getScaledWidth()), h: Math.round(o.getScaledHeight()) }
    })
    const cx = box.x + Math.round(box.w / 2), cy = box.y + Math.round(box.h / 2)
    const paint = p => run(p => {
        studio.editor.select([studio.editor.objects[0]])
        studio.editor.paintSelected(p)
    }, p)
    const isRed = p => p[0] > 180 && p[1] < 80 && p[2] < 80
    const isGreen = p => p[1] > 180 && p[0] < 80 && p[2] < 80
    const isBlue = p => p[2] > 180 && p[0] < 80 && p[1] < 80

    await paint({
        from: "#ff0000",
        to: "#0000ff",
        direction: "right",
        stops: [{ at: 0, color: "#ff0000" }, { at: .5, color: "#00ff00" }, { at: 1, color: "#0000ff" }],
    })
    assert.ok(isRed(await pixel(box.x + 8, cy)))
    assert.ok(isGreen(await pixel(cx, cy)))
    assert.ok(isBlue(await pixel(box.x + box.w - 8, cy)))
    assert.equal((await run(() => studio.editor.toSVG())).split("<stop").length - 1, 3)

    await paint({ from: "#ff0000", to: "#0000ff", direction: "right", angle: 90 })
    assert.ok(isRed(await pixel(cx, box.y + 8)))
    assert.ok(isBlue(await pixel(cx, box.y + box.h - 8)))

    await paint({ from: "#ff0000", to: "#0000ff", direction: "right", angle: 0, turns: [{ at: .5, angle: 90 }] })
    assert.ok(isRed(await pixel(box.x + 8, box.y + 8)))
    assert.ok(isBlue(await pixel(box.x + box.w - 8, box.y + box.h - 8)))

    const [beforePaint, afterPaint] = await run(async () => {
        const before = studio.editor.paintOf(studio.editor.objects[0])
        const project = await studio.editor.project("t")
        await studio.editor.open(project)
        return [before, studio.editor.paintOf(studio.editor.objects[0])]
    })
    assert.ok(beforePaint)
    assert.deepEqual(afterPaint, beforePaint)
    clean()
})

test("neon and crayon brushes make vector BrushStroke objects that survive undo, redo, and serialise", async () => {
    const inspect = () => run(() => {
        const o = studio.editor.objects.at(-1)
        return { count: studio.editor.objects.length, type: o?.type, assetId: o?.toObject().assetId }
    })
    const paintedAtScale4 = y => run(y => {
        const d = studio.editor.render({ scale: 4 }).getContext("2d").getImageData(1200, y * 4 - 40, 800, 80).data
        let k = 0
        for (let i = 0; i < d.length; i += 4) if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) k++
        return k
    }, y)

    for (const [i, brush] of ["neon", "crayon"].entries()) {
        const y = 250 + i * 200
        await use("draw", { brush, size: 30, color1: "#ff00aa" })
        await drag([[200, y], [600, y]])
        await settle()
        assert.deepEqual(await inspect(), { count: i + 1, type: "brushstroke", assetId: undefined }, brush)
        assert.ok(await paintedAtScale4(y) > 100, brush)

        await page.keyboard.press("Control+z")
        await settle()
        assert.equal((await objects()).length, i, brush)

        await page.keyboard.press("Control+y")
        await settle()
        assert.deepEqual(await inspect(), { count: i + 1, type: "brushstroke", assetId: undefined }, brush)

        await run(async () => {
            const project = await studio.editor.project("t")
            await studio.editor.open(project)
        })
        assert.deepEqual(await inspect(), { count: i + 1, type: "brushstroke", assetId: undefined }, brush)
        assert.ok(await paintedAtScale4(y) > 100, brush)
    }
    clean()
})

test("eraser with eraseAll cuts a Path, exports a mask, moves with the object, and undoes cleanly", async () => {
    const pageColor = await pixel(5, 5)
    await rect(300, 300, 400, 200, "#ff0000")
    const before = await run(() => {
        const o = studio.editor.objects[0]
        return { uid: o.uid, type: o.type }
    })
    assert.equal(before.type, "path")

    await use("erase", { size: 60, eraseAll: true })
    await drag([[500, 250], [500, 550]])
    await settle()

    const after = await run(() => {
        const o = studio.editor.objects[0]
        return { count: studio.editor.objects.length, uid: o.uid, type: o.type, cuts: o.cuts?.length ?? 0 }
    })
    assert.deepEqual(after, { count: 1, uid: before.uid, type: "path", cuts: 1 })
    assert.deepEqual(await pixel(500, 400), pageColor)
    assert.deepEqual(await pixel(350, 400), [255, 0, 0, 255])
    assert.ok((await run(() => studio.editor.toSVG())).includes("<mask"))

    await page.keyboard.press("Control+z")
    await settle()
    assert.equal(await run(() => studio.editor.objects[0].cuts?.length ?? 0), 0)
    assert.deepEqual(await pixel(500, 400), [255, 0, 0, 255])

    await page.keyboard.press("Control+y")
    await settle()
    assert.equal(await run(() => studio.editor.objects[0].cuts?.length ?? 0), 1)

    await run(() => {
        studio.editor.select([studio.editor.objects[0]])
        studio.editor.nudge(100, 0)
    })
    assert.deepEqual(await pixel(600, 400), pageColor)
    assert.deepEqual(await pixel(500, 400), [255, 0, 0, 255])
    clean()
})

test("bucket inside a closed pencil outline creates a Path of kind fill with the chosen colour", async () => {
    await use("draw", { brush: "pencil", size: 14, color1: "#000000" })
    await drag([[200, 200], [600, 200], [600, 600], [200, 600], [200, 200]])
    await use("fill", { color1: "#00aa00" })
    await click(400, 400)
    await settle()
    assert.deepEqual(
        await run(() => {
            const o = studio.editor.objects.at(-1)
            return { type: o.type, kind: o.kind }
        }),
        { type: "path", kind: "fill" },
    )
    assert.deepEqual(await pixel(400, 400), [0, 170, 0, 255])
    clean()
})

test("zooming a 900x900 shadowed rect to 16 caps cache pixels and matches zoomX to canvas zoom times scale", async () => {
    await rect(50, 50, 900, 900)
    await run(async () => {
        const [o] = studio.editor.objects
        const data = studio.editor.pack(o)
        data.shadow = { color: "rgba(0,0,0,0.4)", blur: 20, offsetX: 10, offsetY: 10 }
        const [next] = await studio.editor.unpack([data])
        studio.editor.replace(o, next)
        const c = next.getCenterPoint(), v = studio.editor.canvas.viewportTransform
        studio.editor.zoomTo(16, { x: c.x * v[0] + v[4], y: c.y * v[3] + v[5] })
    })
    await settle()
    const info = await run(() => {
        const [o] = studio.editor.objects
        const c = o._cacheCanvas
        return {
            zoom: studio.editor.zoom,
            pixels: c ? c.width * c.height : 0,
            zoomX: o.zoomX,
            expected: studio.editor.zoom * o.scaleX,
        }
    })
    assert.ok(info.zoom >= 15.9, `${info.zoom}`)
    assert.ok(info.pixels > 0 && info.pixels <= 16_000_000, `${info.pixels}`)
    assert.ok(Math.abs(info.zoomX - info.expected) <= info.expected * 0.01, `${info.zoomX} / ${info.expected}`)
    clean()
})

test("the gradient menu adds colours, turns the direction and adds turns", async () => {
    await rect(200, 200, 300, 300)
    await use("select")
    await run(() => studio.editor.select(studio.editor.objects))
    await page.locator("#bar button", { hasText: "Gradient" }).click()
    const pop = page.locator(".pop")
    const now = () => run(() => studio.editor.paintOf(studio.editor.objects[0]))
    await pop.locator(".blend").first().click()
    await pop.getByRole("button", { name: "Add colour" }).click()
    assert.equal((await now()).stops.length, 3)
    await pop.getByRole("spinbutton", { name: "Place 2", exact: true }).fill("30")
    assert.equal((await now()).stops[1].at, .3)
    await pop.getByRole("spinbutton", { name: "Angle", exact: true }).fill("120")
    assert.equal((await now()).angle, 120)
    await pop.getByRole("button", { name: "Add turn" }).click()
    await pop.getByRole("button", { name: "Add turn" }).click()
    assert.deepEqual((await now()).turns.map(t => t.angle), [180, 240])
    await pop.getByRole("spinbutton", { name: "Turns Angle 2" }).fill("90")
    assert.deepEqual((await now()).turns.map(t => t.angle), [180, 90])
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    await pop.getByRole("button", { name: "Remove colour 2" }).click()
    assert.equal((await now()).stops, undefined)
    await pop.getByRole("button", { name: "Vertical", exact: true }).click()
    assert.deepEqual(Object.keys(await now()).sort(), ["direction", "from", "to"])
    clean()
})

test("a drawn stroke in a group stays sharp, and changes after zooming show at once", async () => {
    await use("draw", { brush: "neon", size: 30, color1: "#ff00aa" })
    await drag([[200, 300], [600, 300]])
    await rect(200, 400, 300, 200)
    await run(() => { studio.editor.select(studio.editor.objects); studio.editor.group(); const e = studio.editor; for (let i = 0; i < 12; i++) { const v = e.canvas.viewportTransform; e.zoomTo(e.zoom * 1.25, { x: 400 * v[0] + v[4], y: 300 * v[3] + v[5] }); e.canvas.renderAll() } })
    await page.waitForTimeout(500)
    const info = await run(() => { const g = studio.editor.objects[0], s = g.getObjects().find(o => o.spec); return { zoom: studio.editor.zoom, stroke: s.zoomX } })
    assert.ok(info.stroke >= info.zoom * .99, `${info.stroke} ${info.zoom}`)
    clean()
})

test("space and drag moves the view, also after a button or a slider was used", async () => {
    const view = () => run(() => studio.editor.canvas.viewportTransform.slice(4).map(Math.round))
    for (const focus of ["body", "#rail button", "#panel input[type=range]"]) {
        if (focus.startsWith("#panel")) await panel("Draw")
        await use("select")
        await run(f => { document.activeElement?.blur(); if (f !== "body") document.querySelector(f).focus() }, focus)
        const [x, y] = await at(500, 500), before = await view()
        await page.mouse.move(x, y)
        await page.keyboard.down("Space")
        await page.mouse.down(); await page.mouse.move(x + 60, y + 30, { steps: 4 }); await page.mouse.up()
        await page.keyboard.up("Space")
        const after = await view()
        assert.deepEqual([after[0] - before[0], after[1] - before[1]], [60, 30], focus)
        assert.equal(await run(() => studio.tools.handPan), false)
    }
    clean()
})

// What the screen really shows, without asking for a new painting
const shown = (x, y) => run(([x, y]) => { const c = studio.editor.canvas.lowerCanvasEl, k = c.width / studio.editor.canvas.width, r = c.getBoundingClientRect(); return [...c.getContext("2d").getImageData((x - r.left) * k, (y - r.top) * k, 1, 1).data] }, [x, y])

test("the page is painted while it is pulled along, not only afterwards", async () => {
    await rect(300, 300, 300, 300, "#ff0000")
    await run(() => { studio.tools.use("select"); studio.editor.canvas.discardActiveObject() })
    const [x, y] = await at(310, 450)
    await page.waitForTimeout(100)
    assert.deepEqual(await shown(x, y), [255, 0, 0, 255])
    await page.mouse.move(x, y)
    await page.mouse.down({ button: "middle" })
    await page.mouse.move(x + 100, y, { steps: 5 })
    await page.waitForTimeout(80)
    assert.deepEqual(await shown(x + 10, y), [255, 255, 255, 255])
    assert.deepEqual(await shown(x + 100, y), [255, 0, 0, 255])
    await page.mouse.up({ button: "middle" })
    assert.equal(await page.locator(".glide").count(), 0)
    clean()
})

test("a click with the middle button glides until the next click, which does nothing else", async () => {
    await rect(300, 300, 300, 300)
    await run(() => { studio.tools.use("select"); studio.editor.canvas.discardActiveObject() })
    const view = () => run(() => studio.editor.canvas.viewportTransform.slice(4)), [x, y] = await at(450, 450), first = await view()
    await page.mouse.click(x, y, { button: "middle" })
    await page.waitForTimeout(150)
    assert.equal(await page.locator(".glide").count(), 1)
    assert.deepEqual(await view(), first)
    await page.mouse.move(x, y + 120)
    await page.waitForTimeout(250)
    const moved = await view()
    assert.ok(moved[1] < first[1] - 20 && moved[0] === first[0], `${first} ${moved}`)
    await page.mouse.click(x, y + 60)
    const rest = await view()
    await page.waitForTimeout(150)
    assert.deepEqual(await view(), rest)
    assert.equal(await page.locator(".glide").count(), 0)
    assert.equal(await run(() => studio.editor.active), undefined)
    assert.equal((await objects()).length, 1)
    await page.mouse.click(x, y, { button: "middle" })
    await page.keyboard.press("Escape")
    assert.equal(await page.locator(".glide").count(), 0)
    clean()
})

test("the colour circle sets colour, brightness and opacity, and one undo step takes a drag back", async () => {
    await rect(300, 300, 300, 300, "#ff0000")
    await use("select")
    await run(() => studio.editor.select(studio.editor.objects))
    await page.locator("#bar .color").first().click()
    const pick = page.locator(".picker"), fill = () => run(() => studio.editor.objects[0].fill)
    const disc = await pick.locator(".cp-disc").boundingBox(), cx = disc.x + disc.width / 2, cy = disc.y + disc.height / 2
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx - 60, cy, { steps: 3 }); await page.mouse.move(cx - 300, cy, { steps: 3 }); await page.mouse.up()
    assert.equal(await fill(), "#00ffff")
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    const bar = await pick.locator(".cp-bar").boundingBox()
    await page.mouse.click(bar.x + bar.width / 2, bar.y + 8)
    assert.match(await fill(), /^#00(7f|80|81)(7f|80|81)$/)
    const ring = await pick.locator(".cp-ring").boundingBox()
    await page.mouse.click(ring.x + ring.width / 2, ring.y + ring.height - 7)
    assert.match(await fill(), /^#00....(7f|80|81)$/)
    const [r, , , a] = await pixel(450, 450, { transparent: true })
    assert.ok(r === 0 || r < 5, String(r)); assert.ok(Math.abs(a - 128) < 5, String(a))
    await pick.locator(".cp-hex").fill("#12ab34")
    assert.match(await fill(), /^#12ab34(7f|80|81)$/)
    await page.keyboard.press("Escape")
    assert.equal(await pick.count(), 0)
    clean()
})

test("see-through gradient colours: on the page, in the SVG and after opening again", async () => {
    await rect(200, 200, 400, 200)
    const paint = { from: "#ff000000", to: "#ff0000", direction: "right", angle: 0 }
    await run(p => { studio.editor.select(studio.editor.objects); studio.editor.paintSelected(p) }, paint)
    const left = (await pixel(210, 300, { transparent: true }))[3], right = (await pixel(590, 300, { transparent: true }))[3]
    assert.ok(left < 20 && right > 235, `${left} ${right}`)
    assert.match(await run(() => studio.editor.toSVG()), /stop-opacity="0"/)
    assert.deepEqual(await run(async () => { await studio.editor.open(await studio.editor.project()); return studio.editor.paintOf(studio.editor.objects[0]) }), paint)
    clean()
})

test("the pipette in the colour circle takes a colour from the page and moves nothing; dots keep the opacity", async () => {
    await rect(100, 600, 200, 200, "#12ab34")
    await rect(300, 300, 300, 300, "#ff000080")
    await use("select")
    await run(() => studio.editor.select([studio.editor.objects[1]]))
    await page.locator("#bar .color").first().click()
    const pick = page.locator(".picker"), get = () => run(() => studio.editor.objects.map(o => [o.fill, Math.round(o.left), Math.round(o.top)]))
    const before = await get()
    await pick.locator(".quick .icon").click()
    const [x, y] = await at(200, 700)
    await page.mouse.move(x - 5, y)
    await page.mouse.move(x, y)
    assert.equal(await page.locator(".pipette-colour").evaluate(e => getComputedStyle(e).backgroundColor), "rgb(18, 171, 52)")
    if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 })
    await page.mouse.click(x, y)
    assert.deepEqual(await get(), [before[0], ["#12ab3480", ...before[1].slice(1)]])
    assert.equal(await page.locator(".pipette").count(), 0)
    await pick.locator(".quick .dot").nth(1).click()
    assert.equal((await get())[1][0], "#2f5bea80")
    await pick.locator(".quick .icon").click()
    await page.keyboard.press("Escape")
    assert.equal(await page.locator(".pipette").count(), 0)
    assert.equal(await pick.count(), 1)
    await page.keyboard.press("Escape")
    assert.equal(await pick.count(), 0)
    clean()
})

test("the four dots are the last used colours, newest first, also after a restart", async () => {
    await run(() => localStorage.removeItem("used"))
    await page.reload()
    await page.waitForFunction(() => document.documentElement.dataset.ready)
    const open = async () => {
        await run(() => { const e = studio.editor; if (!e.objects.length) e.add(studio.tools.shapeObject("rect", 300, 300, { left: 300, top: 300, fill: "#ff0000" })); studio.tools.use("select"); e.select([e.objects[0]]) })
        await page.locator("#bar .color").first().click()
    }
    const dots = () => page.locator(".quick .dot").evaluateAll(all => all.map(d => d.title)), close = () => page.keyboard.press("Escape")
    await open()
    assert.deepEqual(await dots(), ["#ff2a2a", "#2f5bea", "#12d612", "#ffe81a"])
    await close()
    await open()
    assert.deepEqual(await dots(), ["#ff2a2a", "#2f5bea", "#12d612", "#ffe81a"], "only looking changes nothing")
    await page.locator(".cp-hex").fill("#aabbcc")
    await page.locator(".cp-hex").fill("#12ab34")
    assert.equal((await dots())[0], "#ff2a2a", "they stay in place while choosing")
    await close()
    await open()
    assert.deepEqual(await dots(), ["#12ab34", "#ff2a2a", "#2f5bea", "#12d612"])
    await page.locator(".quick .dot").nth(2).click()
    await close()
    await page.reload()
    await page.waitForFunction(() => document.documentElement.dataset.ready)
    await open()
    assert.deepEqual(await dots(), ["#2f5bea", "#12ab34", "#ff2a2a", "#12d612"])
    await close()
    clean()
})

test("on a phone the colour circle fits and makes room for the pipette", async () => {
    const size = page.viewportSize()
    await rect(100, 100, 300, 300, "#12ab34")
    await rect(500, 500, 300, 300, "#ff0000")
    try {
        await page.setViewportSize({ width: 360, height: 640 })
        await page.waitForTimeout(200)
        await use("select")
        await run(() => studio.editor.select([studio.editor.objects[1]]))
        await page.locator("#bar .color").first().click()
        const box = await page.locator(".picker").boundingBox()
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 360 && box.y + box.height <= 640, JSON.stringify(box))
        await page.locator(".quick .icon").click()
        assert.equal(await page.locator(".picker").isVisible(), false)
        await page.mouse.click(...await at(250, 250))
        assert.equal(await run(() => studio.editor.objects[1].fill), "#12ab34")
        assert.equal(await page.locator(".picker").isVisible(), true)
        await page.keyboard.press("Escape")
        clean()
    } finally { await page.setViewportSize(size) }
})
