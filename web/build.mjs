// Makes dist-web/ from the finished page: a folder that any web host can serve. Nothing is published here.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises"

let html = await readFile("dist/tasarim-atolyesi.html", "utf8")
const swap = (from, to) => {
    if (html.split(from).length !== 2) throw new Error("web/build.mjs: not found once: " + from)
    html = html.replace(from, () => to)
}
swap("img-src data: blob:;", "img-src 'self' data: blob:; manifest-src 'self';")
swap(" ipc: http://ipc.localhost; worker-src blob:\"", " 'self'; worker-src 'self' blob:\"") // the ipc addresses are for the Android app
swap("<title>", `<meta name="theme-color" content="#0b7a5c">\n<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon-192.png">\n<link rel="apple-touch-icon" href="icon-192.png">\n<title>`)
swap("</body>", `<script>navigator.serviceWorker?.register("sw.js").catch(() => {})</script>\n</body>`)

await rm("dist-web", { recursive: true, force: true })
await mkdir("dist-web")
await writeFile("dist-web/index.html", html)
for (const file of ["sw.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"]) await cp("web/" + file, "dist-web/" + file)
console.log("dist-web/ is ready")
