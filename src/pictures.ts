// Turning drawings into picture files without stopping the page, and the photo object of the page.
import { FabricImage, classRegistry, getFilterBackend, util } from "fabric"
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
    declare _preview?: { small: HTMLCanvasElement; out: HTMLCanvasElement; width: number; height: number }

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
        return Promise.all([
            known ? Promise.resolve<ImageSource>(known) : util.loadImage(fallbackSrc, { ...options, crossOrigin }),
            f && util.enlivenObjects<filters.BaseFilter<string>>(f, options),
            rf ? util.enlivenObjects<filters.Resize>([rf], options) : [],
            util.enlivenObjectEnlivables(object, options),
        ]).then(([el, filterList = [], [resizeFilter], hydratedProps = {}]) => {
            return new this(el, {
                ...object,
                src,
                filters: filterList,
                resizeFilter,
                ...hydratedProps,
            })
        })
    }
}

classRegistry.setClass(Photo, "Image")
