// The page for the Android app: the same one, but it may also load the background remover from the
// address that src/lib.rs answers. Every other version keeps the stricter rule.
import { mkdir, readFile, writeFile } from "node:fs/promises"

const page = await readFile("dist/tasarim-atolyesi.html", "utf8"), rule = "script-src 'unsafe-inline' 'wasm-unsafe-eval' 'self' file:"
if (page.split(rule).length !== 2) throw new Error("the security rule of the page has changed: look at src-tauri/page.mjs")
await mkdir("dist-android", { recursive: true })
await writeFile("dist-android/tasarim-atolyesi.html", page.replace(rule, "script-src 'unsafe-inline' 'wasm-unsafe-eval' 'self' https://parts.localhost"))
