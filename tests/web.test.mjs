// The web version: opens from a server, and again without one. Needs `npm run web` first.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import test from "node:test"
import { firefox } from "playwright"

const TYPES = { html: "text/html", js: "text/javascript", png: "image/png", webmanifest: "application/manifest+json" }

test("web version works, keeps the design and opens without internet", { skip: !existsSync("dist-web/index.html") && "run npm run web first" }, async () => {
    const server = createServer(async (request, response) => {
        const name = new URL(request.url, "http://x").pathname.slice(1) || "index.html"
        try { response.writeHead(200, { "content-type": TYPES[name.split(".").at(-1)] }).end(await readFile("dist-web/" + name.replaceAll("..", ""))) } catch { response.writeHead(404).end() }
    })
    await new Promise(ready => server.listen(0, "127.0.0.1", ready))
    const browser = await firefox.launch()
    try {
        const page = await browser.newPage(), errors = []
        page.on("pageerror", e => errors.push(e.message))
        page.on("console", m => m.type() === "error" && errors.push(m.text()))
        await page.goto(`http://127.0.0.1:${server.address().port}/`)
        await page.waitForSelector("html[data-ready]")
        await page.evaluate(() => navigator.serviceWorker.ready)
        await page.waitForFunction(() => navigator.serviceWorker.controller)
        await page.evaluate(() => { studio.editor.add(studio.editor.text("Web", { left: 100, top: 100, width: 400 })) })
        await page.waitForTimeout(1200)
        assert.deepEqual(errors, [])
        server.closeAllConnections()
        await new Promise(closed => server.close(closed))
        await page.reload()
        await page.waitForSelector("html[data-ready]")
        assert.equal(await page.evaluate(() => studio.editor.objects[0].text), "Web")
    } finally {
        await browser.close()
        server.close()
    }
})
