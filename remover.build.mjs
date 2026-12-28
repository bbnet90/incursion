import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

const WORKER_ENTRY = "src/remover-worker.ts"
const WASM_PATH = "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"
const BUNDLED_ORT_PATH = "node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs"
const OUT_PATH = "dist/remover.js"

// Prefer the self-contained ORT build so the blob worker never imports an external .mjs file
const inlineOrtPlugin = {
    name: "inline-ort-wasm",
    setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^onnxruntime-web\/wasm$/ }, () => {
            const candidate = resolve(BUNDLED_ORT_PATH)
            if (existsSync(candidate)) {
                return { path: candidate }
            }
            return null
        })
    },
}

export async function buildRemover(modelPath) {
    const result = await build({
        entryPoints: [WORKER_ENTRY],
        bundle: true,
        format: "iife",
        minify: true,
        platform: "browser",
        target: "es2022",
        write: false,
        // Avoid syntax errors and Invalid URL throws from import.meta.url inside an iife
        define: {
            "import.meta.url": JSON.stringify("http://localhost/"),
            // A worker made from a file:// page has the origin "null", which ONNX Runtime takes for an address
            location: JSON.stringify({ origin: "http://localhost", href: "http://localhost/" }),
        },
        plugins: [inlineOrtPlugin],
    })

    const workerFile = result.outputFiles[0]
    if (!workerFile) {
        throw new Error("esbuild produced no output")
    }

    const wasmB64 = gzipSync(readFileSync(WASM_PATH), { level: 9 }).toString("base64")
    const modelB64 = gzipSync(readFileSync(modelPath), { level: 9 }).toString("base64")

    const output = "globalThis.INCURSION_REMOVER = " + JSON.stringify({
        worker: workerFile.text,
        wasm: wasmB64,
        model: modelB64,
    }) + "\n"

    mkdirSync(dirname(OUT_PATH), { recursive: true })
    const bytes = Buffer.from(output, "utf8")
    writeFileSync(OUT_PATH, bytes)
    return bytes.length
}
