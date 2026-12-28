import * as ort from "onnxruntime-web/wasm"

const SIZE = 1024
const PLANE = SIZE * SIZE

type WorkerIn =
    | { type: "start", wasm: ArrayBuffer, model: ArrayBuffer }
    | { type: "run", id: number, pixels: ArrayBuffer }

type WorkerOut =
    | { type: "done", id: number, alpha: ArrayBuffer }
    | { type: "error", id?: number, message: string }

interface WorkerScope {
    onmessage: ((ev: MessageEvent<WorkerIn>) => void) | null
    postMessage(message: WorkerOut, transfer?: Transferable[]): void
}

// Narrow self so this compiles under either DOM or WebWorker TS libs
const scope = self as unknown as WorkerScope

let resolveSession: ((session: ort.InferenceSession) => void) | null = null
let rejectSession: ((err: unknown) => void) | null = null
let startCalled = false

const sessionPromise = new Promise<ort.InferenceSession>((resolve, reject) => {
    resolveSession = resolve
    rejectSession = reject
})

// Prevent unhandled rejection when start fails before any run arrives
sessionPromise.catch(() => undefined)

function errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err)
}

function postError(message: string, id?: number): void {
    const msg: WorkerOut = id === undefined
        ? { type: "error", message }
        : { type: "error", id, message }
    scope.postMessage(msg)
}

async function handleStart(wasm: ArrayBuffer, model: ArrayBuffer): Promise<void> {
    if (startCalled) {
        return
    }
    startCalled = true
    try {
        ort.env.wasm.numThreads = 1
        ort.env.wasm.wasmBinary = wasm
        ort.env.wasm.proxy = false
        const session = await ort.InferenceSession.create(new Uint8Array(model), {
            executionProviders: ["wasm"],
            graphOptimizationLevel: "all",
        })
        resolveSession?.(session)
    } catch (err) {
        rejectSession?.(err)
        postError(errorMessage(err))
    }
}

function preprocess(pixels: ArrayBuffer): Float32Array {
    const rgba = new Uint8Array(pixels)
    let max = 0
    for (let i = 0; i < PLANE; i++) {
        const p = i * 4
        const r = rgba[p] ?? 0
        const g = rgba[p + 1] ?? 0
        const b = rgba[p + 2] ?? 0
        if (r > max) {
            max = r
        }
        if (g > max) {
            max = g
        }
        if (b > max) {
            max = b
        }
    }
    // Avoid dividing by zero on fully black frames
    const invMax = max > 0 ? 1 / max : 0
    const input = new Float32Array(PLANE * 3)
    const gOffset = PLANE
    const bOffset = PLANE * 2
    for (let i = 0; i < PLANE; i++) {
        const p = i * 4
        input[i] = (rgba[p] ?? 0) * invMax - 0.5
        input[gOffset + i] = (rgba[p + 1] ?? 0) * invMax - 0.5
        input[bOffset + i] = (rgba[p + 2] ?? 0) * invMax - 0.5
    }
    return input
}

function postprocess(data: Float32Array): Uint8Array {
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < PLANE; i++) {
        const v = data[i] ?? 0
        if (v < min) {
            min = v
        }
        if (v > max) {
            max = v
        }
    }
    const alpha = new Uint8Array(PLANE)
    const range = max - min
    if (!(range > 0) || !Number.isFinite(range)) {
        return alpha
    }
    for (let i = 0; i < PLANE; i++) {
        const norm = ((data[i] ?? 0) - min) / range
        alpha[i] = norm <= 0 ? 0 : norm >= 1 ? 255 : Math.round(norm * 255)
    }
    return alpha
}

async function handleRun(id: number, pixels: ArrayBuffer): Promise<void> {
    let inputTensor: ort.Tensor | null = null
    let outputTensor: ort.Tensor | null = null
    try {
        const session = await sessionPromise
        const input = preprocess(pixels)
        inputTensor = new ort.Tensor("float32", input, [1, 3, SIZE, SIZE])
        const results = await session.run({ input_image: inputTensor })
        const outName = session.outputNames[0]
        if (!outName) {
            throw new Error("missing model output")
        }
        const out = results[outName]
        if (!out || !(out.data instanceof Float32Array)) {
            throw new Error("unexpected model output")
        }
        outputTensor = out
        const alpha = postprocess(out.data)
        scope.postMessage({ type: "done", id, alpha: alpha.buffer as ArrayBuffer }, [alpha.buffer as ArrayBuffer])
    } catch (err) {
        postError(errorMessage(err), id)
    } finally {
        inputTensor?.dispose()
        outputTensor?.dispose()
    }
}

scope.onmessage = (ev: MessageEvent<WorkerIn>) => {
    const msg = ev.data
    if (msg.type === "start") {
        void handleStart(msg.wasm, msg.model)
    } else if (msg.type === "run") {
        void handleRun(msg.id, msg.pixels)
    }
}
