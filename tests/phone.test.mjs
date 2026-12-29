// What makes the app quick and clear on a phone
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { after, before, test } from "node:test"
import { firefox } from "playwright"

const file = "file://" + new URL("../dist/tasarim-atolyesi.html", import.meta.url).pathname
let browser
before(async () => { browser = await firefox.launch() })
after(() => browser.close())
async function open(init, options = {}) {
    const page = await browser.newPage({ viewport: { width: 400, height: 780 }, ...options }), errors = []
    page.on("pageerror", e => errors.push(e.message))
    if (init) await page.addInitScript(init)
    await page.goto(file); await page.waitForFunction(() => document.documentElement.dataset.ready)
    return { page, errors }
}

for (const slow of [false, true]) test(`a slider on a big photo shows the right colours at once${slow ? ", on a slow phone with a smaller picture" : ""}`, async () => {
    const { page, errors } = await open()
    const r = await page.evaluate(async slow => {
        const c = document.createElement("canvas"); c.width = 3000; c.height = 2000
        const g = c.getContext("2d"); g.fillStyle = "#406080"; g.fillRect(0, 0, 3000, 2000); g.fillStyle = "#a04020"; g.fillRect(1500, 0, 1500, 2000)
        const e = studio.editor, o = await e.image(c.toDataURL()); o.set({ left: 0, top: 0, originX: "left", originY: "top", scaleX: 0.3, scaleY: 0.3 }); e.add(o); e.select([o])
        // A clock that says every step took 90 ms
        if (slow) { let t = performance.now(); performance.now = () => t += 90 }
        const seen = el => { const s = document.createElement("canvas"); s.width = 100; s.height = 100; const q = s.getContext("2d"); q.drawImage(el, 0, 0, 100, 100); return [[25, 50], [75, 50]].map(p => [...q.getImageData(...p, 1, 1).data]) }
        for (let i = 1; i <= 8; i++) { e.adjust({ brightness: i / 40, saturation: 0.3 }); await new Promise(r => setTimeout(r, 10)) }
        const during = { width: o._element.width, height: o._element.height, colours: seen(o._element), left: o.left, shown: o.getScaledWidth() }
        await new Promise(r => setTimeout(r, 1500))
        return { during, after: { width: o._element.width, colours: seen(o._element), left: o.left, shown: o.getScaledWidth() } }
    }, slow)
    assert.equal(r.after.width, 3000, "the whole photo in the end")
    if (slow) assert.ok(r.during.width <= 330 && r.during.width >= 300, "small while it moves: " + r.during.width)
    else assert.ok(r.during.width <= 1000)
    assert.ok(Math.abs(r.during.width / r.during.height - 1.5) < 0.02, "the shape stays")
    assert.deepEqual([r.during.left, r.during.shown], [r.after.left, r.after.shown], "the photo does not move")
    r.during.colours.flat().forEach((v, i) => assert.ok(Math.abs(v - r.after.colours.flat()[i]) <= 3, `${r.during.colours} / ${r.after.colours}`))
    assert.notDeepEqual(r.after.colours[0].slice(0, 3), [0x40, 0x60, 0x80])
    assert.deepEqual(errors, []); await page.close()
})

test("phones are told to tap, computers to click", async () => {
    const touch = () => { const real = matchMedia.bind(window); window.matchMedia = q => q.includes("pointer") ? { matches: q.includes("coarse"), addEventListener() {}, addListener() {} } : real(q) }
    const texts = async page => page.evaluate(async () => { let all = ""; for (const b of document.querySelectorAll("#rail button")) { b.click(); await new Promise(r => setTimeout(r, 60)); all += document.querySelector("#panel")?.innerText ?? document.body.innerText } return all })
    const phone = await open(touch), desk = await open(undefined, { viewport: { width: 1300, height: 850 } })
    const a = await texts(phone.page), b = await texts(desk.page)
    assert.match(a, /Double-tap/); assert.doesNotMatch(a, /Ctrl|[Cc]lick|mouse/)
    assert.match(b, /Double-click/); assert.match(b, /Ctrl\+V/)
    assert.deepEqual([...phone.errors, ...desk.errors], []); await phone.page.close(); await desk.page.close()
})

test("only the Android page may load the background remover from the app", () => {
    execFileSync("node", ["src-tauri/page.mjs"], { cwd: new URL("..", import.meta.url) })
    const rule = f => readFileSync(new URL(f, import.meta.url), "utf8").match(/script-src[^;]*/)[0]
    assert.match(rule("../dist-android/tasarim-atolyesi.html"), /https:\/\/parts\.localhost/)
    assert.doesNotMatch(rule("../dist/tasarim-atolyesi.html"), /localhost/)
    assert.ok(!existsSync(new URL("../dist-android/remover.js", import.meta.url)), "it would be in the app twice again")
})
