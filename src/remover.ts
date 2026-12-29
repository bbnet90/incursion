export type RemoverState = "loading" | "working"

interface RemoverPayload {
    worker: string
    wasm: string
    model: string
}

type WorkerOut =
    | { type: "done", id: number, alpha: ArrayBuffer }
    | { type: "error", id?: number, message: string }

interface PendingJob {
    id: number
    resolve: (alpha: ArrayBuffer) => void
    reject: (err: unknown) => void
}

const MODEL_SIZE = 1024
const MAX_SIDE = 1500
const IDLE_MS = 60_000

let worker: Worker | null = null
let workerUrl: string | null = null
let workerGen = 0
let nextJobId = 1
let pending: PendingJob | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let queuedCount = 0
let tail: Promise<void> = Promise.resolve()

function abortError(): DOMException {
    return new DOMException("aborted", "AbortError")
}

function clearIdleTimer(): void {
    if (idleTimer !== null) {
        clearTimeout(idleTimer)
        idleTimer = null
    }
}

function revokeWorkerUrl(): void {
    if (workerUrl !== null) {
        URL.revokeObjectURL(workerUrl)
        workerUrl = null
    }
}

function terminateWorker(reason?: unknown): void {
    clearIdleTimer()
    workerGen++
    revokeWorkerUrl()
    const currentWorker = worker
    worker = null
    const job = pending
    pending = null
    if (currentWorker) {
        currentWorker.onmessage = null
        currentWorker.onerror = null
        currentWorker.onmessageerror = null
        currentWorker.terminate()
    }
    if (job) {
        job.reject(reason ?? new Error("worker terminated"))
    }
}

function scheduleIdleShutdown(): void {
    clearIdleTimer()
    if (!worker || queuedCount > 0) {
        return
    }
    idleTimer = setTimeout(() => {
        if (queuedCount === 0) {
            terminateWorker()
        }
    }, IDLE_MS)
}

function dropGlobalPayload(): void {
    const g = globalThis as typeof globalThis & { INCURSION_REMOVER?: RemoverPayload }
    delete g.INCURSION_REMOVER
}

function readAndDropPayload(): RemoverPayload {
    const g = globalThis as typeof globalThis & { INCURSION_REMOVER?: RemoverPayload }
    const payload = g.INCURSION_REMOVER
    if (
        !payload ||
        typeof payload.worker !== "string" ||
        typeof payload.wasm !== "string" ||
        typeof payload.model !== "string"
    ) {
        throw new Error("missing")
    }
    delete g.INCURSION_REMOVER
    return payload
}

function loadRemoverScript(): Promise<void> {
    return new Promise((resolve, reject) => {
        const script = document.createElement("script")
        // The Android app keeps this big file outside of the page, see src-tauri/src/lib.rs
        const android = "__TAURI__" in window && /Android/.test(navigator.userAgent)
        script.src = android ? location.protocol + "//parts.localhost/remover.js" : new URL("remover.js", document.baseURI).href
        script.async = true
        script.onload = () => {
            // Remove tag after execution so retries after failure or idle reload cleanly
            script.remove()
            resolve()
        }
        script.onerror = () => {
            script.remove()
            reject(new Error("missing"))
        }
        const parent = document.head ?? document.documentElement
        parent.appendChild(script)
    })
}

async function unpackGzipBase64(b64: string): Promise<ArrayBuffer> {
    const binary = atob(b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
    return new Response(stream).arrayBuffer()
}

async function ensureWorker(gen: number, signal?: AbortSignal): Promise<Worker> {
    if (worker) {
        return worker
    }
    await loadRemoverScript()
    if (gen !== workerGen || signal?.aborted) {
        dropGlobalPayload()
        throw abortError()
    }
    const payload = readAndDropPayload()
    const workerSource = payload.worker
    let wasmB64: string | null = payload.wasm
    let modelB64: string | null = payload.model
    payload.worker = ""
    payload.wasm = ""
    payload.model = ""

    // Decode sequentially so each base64 string can be collected right after unpacking
    const wasm = await unpackGzipBase64(wasmB64)
    wasmB64 = null
    if (gen !== workerGen || signal?.aborted) {
        modelB64 = null
        throw abortError()
    }
    const model = await unpackGzipBase64(modelB64)
    modelB64 = null
    if (gen !== workerGen || signal?.aborted) {
        throw abortError()
    }

    const blob = new Blob([workerSource], { type: "text/javascript" })
    const url = URL.createObjectURL(blob)
    let created: Worker
    try {
        created = new Worker(url)
    } catch (err) {
        URL.revokeObjectURL(url)
        throw err
    }

    workerUrl = url
    worker = created

    created.onmessage = (ev: MessageEvent<WorkerOut>) => {
        // Wait for first message before revoking so WebKit/WebView finishes loading the blob
        revokeWorkerUrl()
        const msg = ev.data
        if (msg.type === "error") {
            const err = new Error(msg.message)
            if (msg.id === undefined) {
                terminateWorker(err)
                return
            }
            if (pending && pending.id === msg.id) {
                const job = pending
                pending = null
                job.reject(err)
            }
            return
        }
        if (pending && pending.id === msg.id) {
            const job = pending
            pending = null
            job.resolve(msg.alpha)
        }
    }

    created.onerror = (ev: ErrorEvent) => {
        terminateWorker(new Error(ev.message || "worker error"))
    }

    created.onmessageerror = () => {
        terminateWorker(new Error("worker message error"))
    }

    created.postMessage({ type: "start", wasm, model }, [wasm, model])
    return created
}

function readPhotoRgba(photo: CanvasImageSource): ArrayBuffer {
    const canvas = document.createElement("canvas")
    canvas.width = MODEL_SIZE
    canvas.height = MODEL_SIZE
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) {
        throw new Error("no 2d context")
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    // Composite transparent areas onto neutral grey as expected by IS-Net
    ctx.fillStyle = "#808080"
    ctx.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE)
    ctx.drawImage(photo, 0, 0, MODEL_SIZE, MODEL_SIZE)
    const data = ctx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data
    if (data.buffer instanceof ArrayBuffer && data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) {
        return data.buffer
    }
    return new Uint8Array(data).buffer
}

function buildMaskCanvas(
    alphaBuffer: ArrayBuffer,
    photo: CanvasImageSource,
    width: number,
    height: number
): HTMLCanvasElement {
    const alpha = new Uint8Array(alphaBuffer)
    const mask = document.createElement("canvas")
    mask.width = MODEL_SIZE
    mask.height = MODEL_SIZE
    const maskCtx = mask.getContext("2d")
    if (!maskCtx) {
        throw new Error("no 2d context")
    }
    const imageData = maskCtx.createImageData(MODEL_SIZE, MODEL_SIZE)
    const pixels = imageData.data
    for (let i = 0; i < alpha.length; i++) {
        const p = i * 4
        pixels[p] = 255
        pixels[p + 1] = 255
        pixels[p + 2] = 255
        pixels[p + 3] = alpha[i] ?? 0
    }
    maskCtx.putImageData(imageData, 0, 0)

    const longest = Math.max(width, height)
    const scale = longest > MAX_SIDE ? MAX_SIDE / longest : 1
    const outW = Math.max(1, Math.round(width * scale))
    const outH = Math.max(1, Math.round(height * scale))

    const out = document.createElement("canvas")
    out.width = outW
    out.height = outH
    const outCtx = out.getContext("2d")
    if (!outCtx) {
        throw new Error("no 2d context")
    }
    outCtx.imageSmoothingEnabled = true
    outCtx.imageSmoothingQuality = "high"
    outCtx.drawImage(mask, 0, 0, outW, outH)
    // Multiply predicted mask alpha by the photo's own alpha
    outCtx.globalCompositeOperation = "destination-in"
    outCtx.drawImage(photo, 0, 0, outW, outH)
    outCtx.globalCompositeOperation = "source-over"
    return out
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    queuedCount++
    const run = tail.then(fn, fn)
    tail = run.then(
        () => undefined,
        () => undefined
    )
    return run.finally(() => {
        queuedCount--
        if (queuedCount === 0) {
            scheduleIdleShutdown()
        }
    })
}

async function runJob(
    photo: CanvasImageSource,
    width: number,
    height: number,
    onState?: (s: RemoverState) => void,
    signal?: AbortSignal
): Promise<HTMLCanvasElement> {
    if (signal?.aborted) {
        throw abortError()
    }
    clearIdleTimer()

    let rejectOnAbort: ((err: unknown) => void) | null = null
    const onAbort = () => {
        const err = abortError()
        terminateWorker(err)
        rejectOnAbort?.(err)
    }
    signal?.addEventListener("abort", onAbort, { once: true })

    try {
        const activeWorker = worker ?? await (() => {
            onState?.("loading")
            return ensureWorker(workerGen, signal)
        })()
        if (signal?.aborted) {
            throw abortError()
        }

        onState?.("working")
        const pixels = readPhotoRgba(photo)
        const id = nextJobId++

        const alpha = await new Promise<ArrayBuffer>((resolve, reject) => {
            rejectOnAbort = reject
            pending = { id, resolve, reject }
            activeWorker.postMessage({ type: "run", id, pixels }, [pixels])
        })
        if (signal?.aborted) {
            throw abortError()
        }
        return buildMaskCanvas(alpha, photo, width, height)
    } finally {
        rejectOnAbort = null
        signal?.removeEventListener("abort", onAbort)
    }
}

export async function removeBackground(
    photo: CanvasImageSource,
    width: number,
    height: number,
    onState?: (s: RemoverState) => void,
    signal?: AbortSignal
): Promise<HTMLCanvasElement> {
    if (!(width > 0) || !(height > 0)) {
        throw new Error("invalid size")
    }
    if (signal?.aborted) {
        throw abortError()
    }
    return enqueue(() => runJob(photo, width, height, onState, signal))
}
