// Turning drawings into picture files without stopping the page, and the photo object of the page.
import { Canvas2dFilterBackend, FabricImage, WebGLFilterBackend, classRegistry, getFilterBackend, setFilterBackend, util } from "fabric"
import { paintTint } from "./gradient.ts"
import type { Abortable, ImageSource, SerializedImageProps, TOptions, filters } from "fabric"

interface Pending {
    el: HTMLCanvasElement
    type: string
    quality?: number
    resolve: (blob: Blob) => void
    reject: (error: Error) => void
}

export interface PhotoLookup {
    url(id: string): string | undefined
    canvas(id: string): HTMLCanvasElement | undefined
}

const PREVIEW_MAX = 1000
const WORKER_SOURCE = `onmessage=async({data:{id,bitmap,type,quality}})=>{try{const c=new OffscreenCanvas(bitmap.width,bitmap.height),g=c.getContext("2d");if(!g)throw new Error("export");g.drawImage(bitmap,0,0);bitmap.close();const blob=await c.convertToBlob(quality===undefined?{type}:{type,quality});postMessage({id,blob})}catch(e){bitmap.close();postMessage({id,error:String(e)})}}`

let worker: Worker | null = null
let workerFailed = false
let nextId = 1
const waiting = new Map<number, Pending>()
let lookup: PhotoLookup | null = null

export function setPhotoLookup(next: PhotoLookup): void {
    lookup = next
}

function toBlob(el: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
    return new Promise<Blob>((resolve, reject) => {
        el.toBlob(blob => blob ? resolve(blob) : reject(new Error("export")), type, quality)
    })
}

function failWorker(w: Worker, url: string): void {
    workerFailed = true
    w.terminate()
    worker = null
    if (url) URL.revokeObjectURL(url)
    const jobs = [...waiting.values()]
    waiting.clear()
    for (const job of jobs) toBlob(job.el, job.type, job.quality).then(job.resolve, job.reject)
}

function getWorker(): Worker | null {
    if (workerFailed) return null
    if (worker) return worker
    if (typeof Worker !== "function" || typeof OffscreenCanvas !== "function" || typeof createImageBitmap !== "function") {
        workerFailed = true
        return null
    }
    let url = ""
    try {
        url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }))
        const w = new Worker(url)
        w.onmessage = (event: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
            const { id, blob, error } = event.data
            const job = waiting.get(id)
            if (!job) return
            waiting.delete(id)
            if (blob && !error) job.resolve(blob)
            else toBlob(job.el, job.type, job.quality).then(job.resolve, job.reject)
        }
        w.onerror = () => failWorker(w, url)
        worker = w
        return w
    } catch {
        workerFailed = true
        if (url) URL.revokeObjectURL(url)
        return null
    }
}

export function encode(el: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
    const w = getWorker()
    if (!w) return toBlob(el, type, quality)
    // Snapshot the canvas synchronously before returning so later changes do not matter.
    const bitmapPromise = createImageBitmap(el)
    return new Promise<Blob>((resolve, reject) => {
        bitmapPromise.then(bitmap => {
            const current = getWorker()
            if (!current) {
                bitmap.close()
                toBlob(el, type, quality).then(resolve, reject)
                return
            }
            const id = nextId++
            waiting.set(id, { el, type, quality, resolve, reject })
            try {
                current.postMessage({ id, bitmap, type, quality }, [bitmap])
            } catch {
                waiting.delete(id)
                bitmap.close()
                toBlob(el, type, quality).then(resolve, reject)
            }
        }, () => {
            toBlob(el, type, quality).then(resolve, reject)
        })
    })
}

export function dataURL(blob: Blob): Promise<string> {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("export"))
        reader.onerror = () => reject(reader.error ?? new Error("export"))
        reader.readAsDataURL(blob)
    })
}

export class Photo extends FabricImage {
    static override type = "Image"
    declare _forSvg?: boolean
    declare _maskEl?: ImageSource
    declare _preview?: { small: HTMLCanvasElement; out: HTMLCanvasElement; width: number; height: number }

    setMask(el?: ImageSource): void {
        this._maskEl = el
        this.dirty = true
    }

    override needsItsOwnCache(): boolean {
        return Boolean(this._maskEl || this.tint) || super.needsItsOwnCache()
    }

    override _renderFill(ctx: CanvasRenderingContext2D): void {
        super._renderFill(ctx)
        if (this.tint) paintTint(ctx, this.tint, -this.width / 2, -this.height / 2, this.width, this.height)
        const mask = this._maskEl
        if (!mask) return
        const orig = this._originalElement
        const el = this._element
        if (!el) return
        const elW = ("naturalWidth" in el ? (el.naturalWidth || el.width) : el.width) || 1
        const elH = ("naturalHeight" in el ? (el.naturalHeight || el.height) : el.height) || 1
        const origW = (orig ? ("naturalWidth" in orig ? (orig.naturalWidth || orig.width) : orig.width) : elW / this._filterScalingX) || 1
        const origH = (orig ? ("naturalHeight" in orig ? (orig.naturalHeight || orig.height) : orig.height) : elH / this._filterScalingY) || 1
        const maskW = "naturalWidth" in mask ? (mask.naturalWidth || mask.width) : mask.width
        const maskH = "naturalHeight" in mask ? (mask.naturalHeight || mask.height) : mask.height
        if (!maskW || !maskH) return
        const w = this.width, h = this.height
        const cropX = Math.max(this.cropX, 0), cropY = Math.max(this.cropY, 0)
        const maxDestW = Math.min(w, elW / this._filterScalingX - cropX)
        const maxDestH = Math.min(h, elH / this._filterScalingY - cropY)
        const msx = maskW / origW, msy = maskH / origH
        const mCropX = Math.min(maskW, cropX * msx), mCropY = Math.min(maskH, cropY * msy)
        const mSW = Math.min(w * msx, maskW - mCropX), mSH = Math.min(h * msy, maskH - mCropY)
        if (mSW <= 0 || mSH <= 0 || maxDestW <= 0 || maxDestH <= 0) return
        ctx.save()
        ctx.globalCompositeOperation = "destination-in"
        ctx.drawImage(mask, mCropX, mCropY, mSW, mSH, -w / 2, -h / 2, maxDestW, maxDestH)
        ctx.restore()
    }

    // Fabric 7.4's _toSVG calls getSrc(true); route only SVG export through getSvgSrc.
    override _toSVG(): string[] {
        this._forSvg = true
        try {
            return super._toSVG()
        } finally {
            this._forSvg = false
        }
    }

    override getSrc(filtered?: boolean): string {
        if (this._forSvg) return this.getSvgSrc(filtered)
        // The editor keeps every picture by its asset id. Reading the long data URL here made each undo step slow.
        return this.assetId ? "" : super.getSrc(filtered)
    }

    override getSvgSrc(filtered?: boolean): string {
        const element = filtered ? this._element : this._originalElement
        if (filtered && element && (this._maskEl || this.tint)) {
            const w = ("naturalWidth" in element ? (element.naturalWidth || element.width) : element.width) || 1
            const h = ("naturalHeight" in element ? (element.naturalHeight || element.height) : element.height) || 1
            const c = document.createElement("canvas")
            c.width = w
            c.height = h
            const g = c.getContext("2d")!
            g.drawImage(element, 0, 0, w, h)
            const sx = this._filterScalingX, sy = this._filterScalingY
            if (this.tint) paintTint(g, this.tint, this.cropX * sx, this.cropY * sy, this.width * sx, this.height * sy)
            if (this._maskEl) {
                g.globalCompositeOperation = "destination-in"
                g.drawImage(this._maskEl, 0, 0, w, h)
            }
            return c.toDataURL()
        }
        if (element) {
            if ("toDataURL" in element) {
                if (element === this._originalElement && this.assetId) {
                    const known = lookup?.url(this.assetId)
                    if (known) return known
                }
                return element.toDataURL()
            }
            return this.srcFromAttribute ? element.getAttribute("src") || "" : element.src || ""
        }
        return this.src || ""
    }

    #clearPreview(): void {
        if (!this._preview) return
        this._preview = undefined
        this.removeTexture(`${this.cacheKey}_preview`)
        // Restore full-size element reference so applyFilters creates or reuses _filteredEl properly.
        this._element = this._filteredEl ?? this._originalElement
        this._filterScalingX = 1
        this._filterScalingY = 1
        this._lastScaleX = 1
        this._lastScaleY = 1
    }

    // Fabric works on a sheet of 4096 x 4096 and silently cuts off what does not fit: make the sheet larger for this photo.
    override applyFilters(list?: Parameters<FabricImage["applyFilters"]>[0]): void {
        const backend = getFilterBackend(), orig = this._originalElement
        const w = orig ? ("naturalWidth" in orig && orig.naturalWidth) || orig.width : 0, h = orig ? ("naturalHeight" in orig && orig.naturalHeight) || orig.height : 0
        if (!(backend instanceof WebGLFilterBackend) || !backend.gl || Math.max(w, h) <= backend.tileSize) return super.applyFilters(list)
        const { gl } = backend, sheet = backend.canvas, usual = backend.tileSize
        try {
            const possible = Math.max(w, h) <= gl.getParameter(gl.MAX_TEXTURE_SIZE)
            if (possible) { sheet.width = Math.max(usual, w); sheet.height = Math.max(usual, h) }
            // Slower, but any size
            if (!possible || gl.isContextLost() || gl.drawingBufferWidth < w || gl.drawingBufferHeight < h) setFilterBackend(new Canvas2dFilterBackend())
            super.applyFilters(list)
        } finally {
            setFilterBackend(backend)
            this.freeTextures() // hundreds of megabytes for one photo
            sheet.width = sheet.height = usual
        }
    }

    // The graphics card keeps a copy of every filtered photo until it is told not to. It is made again when needed.
    freeTextures(): void {
        for (const end of ["", "_filtered", "_preview"]) this.removeTexture(this.cacheKey + end)
    }

    // Runs active filters on a small copy (longest side <= 1000 px) while dragging sliders.
    previewFilters(): boolean {
        const active = (this.filters ?? []).filter(f => f && !f.isNeutralState())
        const orig = this._originalElement
        if (!orig) return false
        const origW = "naturalWidth" in orig ? (orig.naturalWidth || orig.width) : orig.width
        const origH = "naturalHeight" in orig ? (orig.naturalHeight || orig.height) : orig.height
        if (!active.length || Math.max(origW, origH) <= PREVIEW_MAX) {
            this.#clearPreview()
            return false
        }
        if (!this._preview || this._preview.width !== origW || this._preview.height !== origH) {
            const ratio = PREVIEW_MAX / Math.max(origW, origH)
            const pw = Math.max(1, Math.round(origW * ratio))
            const ph = Math.max(1, Math.round(origH * ratio))
            const small = document.createElement("canvas")
            small.width = pw
            small.height = ph
            small.getContext("2d")!.drawImage(orig, 0, 0, pw, ph)
            const out = document.createElement("canvas")
            out.width = pw
            out.height = ph
            this._preview = { small, out, width: origW, height: origH }
        }
        const { small, out } = this._preview
        if (out.width !== small.width) out.width = small.width
        if (out.height !== small.height) out.height = small.height
        const g = out.getContext("2d")!
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.clearRect(0, 0, out.width, out.height)
        // Use a separate cache key so the small preview texture never collides with the full photo.
        getFilterBackend().applyFilters(active, small, small.width, small.height, out, `${this.cacheKey}_preview`)
        this._element = out
        this._filterScalingX = out.width / origW
        this._filterScalingY = out.height / origH
        this._lastScaleX = 1
        this._lastScaleY = 1
        this.dirty = true
        return true
    }

    finishPreview(): void {
        if (!this._preview) return
        this.#clearPreview()
        this.applyFilters()
    }

    override dispose(): void {
        this._preview = undefined
        // Do not dispose _maskEl here: undo steps and copies may share it.
        this._maskEl = undefined
        this.removeTexture(`${this.cacheKey}_preview`)
        super.dispose()
    }

    static override fromObject<T extends TOptions<SerializedImageProps>>(
        { filters: f, resizeFilter: rf, src, crossOrigin, type, ...object }: T,
        options?: Abortable,
    ): Promise<Photo> {
        const raw: unknown = Object.getOwnPropertyDescriptor(object, "assetId")?.value
        const assetId = typeof raw === "string" ? raw : undefined
        const known = assetId ? lookup?.canvas(assetId) : undefined
        const fallbackSrc = src || (assetId ? lookup?.url(assetId) : undefined) || ""
        const rawMask: unknown = Object.getOwnPropertyDescriptor(object, "maskId")?.value
        const maskId = typeof rawMask === "string" ? rawMask : undefined
        const maskKnown = maskId ? lookup?.canvas(maskId) : undefined
        const maskSrc = maskId ? lookup?.url(maskId) : undefined
        const maskPromise: Promise<ImageSource | undefined> = maskKnown
            ? Promise.resolve(maskKnown)
            : maskSrc
                ? util.loadImage(maskSrc, { ...options, crossOrigin }).catch(() => undefined)
                : Promise.resolve(undefined)
        return Promise.all([
            known ? Promise.resolve<ImageSource>(known) : util.loadImage(fallbackSrc, { ...options, crossOrigin }),
            f && util.enlivenObjects<filters.BaseFilter<string>>(f, options),
            rf ? util.enlivenObjects<filters.Resize>([rf], options) : [],
            util.enlivenObjectEnlivables(object, options),
            maskPromise,
        ]).then(([el, filterList = [], [resizeFilter], hydratedProps = {}, maskEl]) => {
            const photo = new this(el, {
                ...object,
                src,
                filters: filterList,
                resizeFilter,
                ...hydratedProps,
            })
            if (maskEl) photo.setMask(maskEl)
            else delete photo.maskId // an unknown mask: show the whole photo
            return photo
        })
    }
}

classRegistry.setClass(Photo, "Image")
