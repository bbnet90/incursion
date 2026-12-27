// Puts everything in one file: dist/tasarim-atolyesi.html
import { build } from "esbuild"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { FONTS } from "./src/fonts.js"

const RANGES = {
    latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    "latin-ext": "U+0100-0130,U+0132-0151,U+0154-02BA,U+02BD-02C5,U+02C7-02CC,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0"
}
let fonts = ""
for (const [family, bold] of FONTS) for (const weight of bold ? [400, 700] : [400]) for (const [subset, range] of Object.entries(RANGES)) {
    const id = family.toLowerCase().replaceAll(" ", "-")
    const data = await readFile(`node_modules/@fontsource/${id}/files/${id}-${subset}-${weight}-normal.woff2`)
    fonts += `@font-face{font-family:"${family}";font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${data.toString("base64")}) format("woff2");unicode-range:${range}}\n`
}
const { outputFiles } = await build({
    entryPoints: ["src/main.js"], bundle: true, minify: true, write: false, format: "iife", target: "es2022",
    loader: { ".svg": "text" }, legalComments: "inline", define: { VERSION: JSON.stringify(JSON.parse(await readFile("package.json", "utf8")).version) }
})
const page = await readFile("src/index.html", "utf8"), css = await readFile("src/style.css", "utf8")
const script = outputFiles[0].text.replaceAll("</script", "<\\/script")
await mkdir("dist", { recursive: true })
const html = page.replace("/*FONTS*/", () => fonts).replace("/*CSS*/", () => css).replace("/*JS*/", () => script)
await writeFile("dist/tasarim-atolyesi.html", html)
console.log(`dist/tasarim-atolyesi.html ${(html.length / 1e6).toFixed(1)} MB`)
