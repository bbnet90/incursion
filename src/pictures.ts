// Turning drawings into picture files without stopping the page, and the photo object of the page.
import { Canvas2dFilterBackend, FabricImage, WebGLFilterBackend, classRegistry, getFilterBackend, setFilterBackend, util } from "fabric"
import { paintTint } from "./gradient.ts"
import type { Abortable, ImageSource, SerializedImageProps, TOptions, filters } from "fabric"
import type { Area } from "./types.ts"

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
// A slow phone gets a smaller picture while a slider moves. Learned from the time the steps really take.
const PREVIEW_MIN = 320, STEP_MS = 24
let previewSide = PREVIEW_MAX, slowBefore = false
// Fabric filters on a sheet of 4096 x 4096 and copies all of it, however small the picture is.
// Previews and small photos get a small sheet of their own: many times faster.
let smallSheet: WebGLFilterBackend | null = null
function onSmallSheet(work: () => void): void {
    const usual = getFilterBackend()
    if (!(usual instanceof WebGLFilterBackend)) { work(); return }
    // The browser takes the graphics card away now and then, for example while the app is in the background
    if (smallSheet?.gl?.isContextLost()) smallSheet = null
    smallSheet ??= new WebGLFilterBackend({ tileSize: PREVIEW_MAX })
    if (!smallSheet.gl) { work(); return }
    setFilterBackend(smallSheet)
    try { work() } finally { setFilterBackend(usual) }
}
/** True when this device needs longer than a moment for the filters of a big photo. */
export const slowFilters = (): boolean => previewSide < PREVIEW_MAX
const WORKER_SOURCE = `onmessage=async({data:{id,bitmap,type,quality}})=>{try{const c=new OffscreenCanvas(bitmap.width,bitmap.height),g=c.getContext("2d");if(!g)throw new Error("export");g.drawImage(bitmap,0,0);bitmap.close();const blob=await c.convertToBlob(quality===undefined?{type}:{type,quality});postMessage({id,blob})}catch(e){bitmap.close();postMessage({id,error:String(e)})}}`

let worker: Worker | null = null
let workerFailed = false
let nextId = 1
const waiting = new Map<number, Pending>()
let lookup: PhotoLookup | null = null

type AreaFilterBuilder = (values: Record<string, unknown>) => filters.BaseFilter<string>[]
let areaFilters: AreaFilterBuilder | null = null

export function setPhotoLookup(next: PhotoLookup): void {
    lookup = next
}

// Provided by editor.ts so this module stays free of import cycles.
export function setAreaFilters(f: AreaFilterBuilder): void {
    areaFilters = f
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
    declare _areaMasks?: Map<string, ImageSource>
    declare _areaOut?: HTMLCanvasElement
    declare _preview?: { small: HTMLCanvasElement; out: HTMLCanvasElement; width: number; height: number }

    setAreaMask(id: string, el?: ImageSource): void {
        if (!el) this._areaMasks?.delete(id)
        else {
            if (!this._areaMasks) this._areaMasks = new Map()
            this._areaMasks.set(id, el)
        }
        this.dirty = true
    }

    // Not a # method: Fabric applies the filters inside its constructor, when # methods do not exist yet.
    _areaJobs(): { mask: ImageSource; list: filters.BaseFilter<string>[] }[] {
        if (!areaFilters || !this.areas?.length || !this._areaMasks?.size) return []
        const jobs: { mask: ImageSource; list: filters.BaseFilter<string>[] }[] = []
        for (const area of this.areas) {
            const mask = this._areaMasks.get(area.id)
            if (!mask) continue
            const list = areaFilters(area.values).filter(f => f && !f.isNeutralState())
            if (list.length) jobs.push({ mask, list })
        }
        return jobs
    }

    _withAreas(base: ImageSource, w: number, h: number, key: string): HTMLCanvasElement | null {
        const jobs = this._areaJobs()
        if (!jobs.length || w <= 0 || h <= 0) return null
        const result = document.createElement("canvas")
        result.width = w
        result.height = h
        const rg = result.getContext("2d")!
        rg.drawImage(base, 0, 0, w, h)
        const out = document.createElement("canvas")
        out.width = w
        out.height = h
        const og = out.getContext("2d")!
        const backend = getFilterBackend()
        const areaKey = `${key}_area`
        for (const { mask, list } of jobs) {
            if (out.width !== w) out.width = w
            if (out.height !== h) out.height = h
            og.setTransform(1, 0, 0, 1, 0, 0)
            og.globalCompositeOperation = "source-over"
            og.clearRect(0, 0, w, h)
            // The picture under this key changes for every area, so drop any cached texture before and after.
            this.removeTexture(areaKey)
            try {
                backend.applyFilters(list, result, w, h, out, areaKey)
            } finally {
                this.removeTexture(areaKey)
            }
            og.save()
            og.globalCompositeOperation = "destination-in"
            og.drawImage(mask, 0, 0, w, h)
            og.restore()
            rg.save()
            rg.globalCompositeOperation = "source-atop"
            rg.drawImage(out, 0, 0, w, h)
            rg.restore()
        }
        return result
    }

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
        this.removeTexture(`${this.cacheKey}_preview_area`)
        // Restore full-size element reference so applyFilters creates or reuses _filteredEl properly.
        this._element = this._filteredEl ?? this._originalElement
        this._areaOut = undefined
        this._filterScalingX = 1
        this._filterScalingY = 1
        this._lastScaleX = 1
        this._lastScaleY = 1
    }

    // Fabric works on a sheet of 4096 x 4096 and silently cuts off what does not fit: make the sheet larger for this photo.
    override applyFilters(list?: Parameters<FabricImage["applyFilters"]>[0]): void {
        // Restore Fabric's own element before it runs so it never writes into or reads from _areaOut.
        if (!this._preview && this._areaOut && this._element === this._areaOut) {
            this._element = this._filteredEl ?? this._originalElement
        }
        const applyAreas = (): void => {
            if (this._preview) return
            const base = this._element
            if (!base) { this._areaOut = undefined; return }
            const bw = ("naturalWidth" in base && base.naturalWidth) || base.width
            const bh = ("naturalHeight" in base && base.naturalHeight) || base.height
            const areaOut = this._withAreas(base, bw, bh, this.cacheKey)
            if (areaOut) {
                this._areaOut = areaOut
                this._element = areaOut
                this._filterScalingX = 1
                this._filterScalingY = 1
                this._lastScaleX = 1
                this._lastScaleY = 1
                this.dirty = true
            } else {
                if (this._areaOut) this.dirty = true
                this._areaOut = undefined
            }
        }
        const backend = getFilterBackend(), orig = this._originalElement
        const w = orig ? ("naturalWidth" in orig && orig.naturalWidth) || orig.width : 0, h = orig ? ("naturalHeight" in orig && orig.naturalHeight) || orig.height : 0
        if (!(backend instanceof WebGLFilterBackend) || !backend.gl || Math.max(w, h) <= backend.tileSize) {
            const run = (): void => { super.applyFilters(list); applyAreas() }
            if (backend instanceof WebGLFilterBackend && backend !== smallSheet && w > 0 && h > 0 && Math.max(w, h) <= PREVIEW_MAX) onSmallSheet(run)
            else run()
            return
        }
        const { gl } = backend, sheet = backend.canvas, usual = backend.tileSize
        try {
            const possible = Math.max(w, h) <= gl.getParameter(gl.MAX_TEXTURE_SIZE)
            if (possible) { sheet.width = Math.max(usual, w); sheet.height = Math.max(usual, h) }
            // Slower, but any size
            if (!possible || gl.isContextLost() || gl.drawingBufferWidth < w || gl.drawingBufferHeight < h) setFilterBackend(new Canvas2dFilterBackend())
            super.applyFilters(list)
            applyAreas()
        } finally {
            setFilterBackend(backend)
            this.freeTextures() // hundreds of megabytes for one photo
            sheet.width = sheet.height = usual
        }
    }

    override removeTexture(key: string): void {
        super.removeTexture(key)
        smallSheet?.evictCachesForKey(key)
    }

    // The graphics card keeps a copy of every filtered photo until it is told not to. It is made again when needed.
    freeTextures(): void {
        for (const end of ["", "_filtered", "_preview", "_area", "_preview_area"]) this.removeTexture(this.cacheKey + end)
    }

    // Runs active filters on a small copy (longest side <= 1000 px) while dragging sliders.
    previewFilters(): boolean {
        const active = (this.filters ?? []).filter(f => f && !f.isNeutralState())
        const orig = this._originalElement
        if (!orig) return false
        const origW = "naturalWidth" in orig ? (orig.naturalWidth || orig.width) : orig.width
        const origH = "naturalHeight" in orig ? (orig.naturalHeight || orig.height) : orig.height
        const hasAreas = this._areaJobs().length > 0
        if ((!active.length && !hasAreas) || Math.max(origW, origH) <= PREVIEW_MAX) {
            this.#clearPreview()
            return false
        }
        const fresh = !this._preview || this._preview.width !== origW || this._preview.height !== origH
        if (!this._preview || fresh || Math.max(this._preview.small.width, this._preview.small.height) > previewSide) {
            const ratio = previewSide / Math.max(origW, origH)
            const pw = Math.max(1, Math.round(origW * ratio))
            const ph = Math.max(1, Math.round(origH * ratio))
            const small = document.createElement("canvas")
            small.width = pw
            small.height = ph
            // From the preview before, if there is one: reading the whole photo again takes long
            small.getContext("2d")!.drawImage(fresh ? orig : this._preview!.small, 0, 0, pw, ph)
            this.removeTexture(`${this.cacheKey}_preview`) // the graphics card still has the bigger one
            const out = document.createElement("canvas")
            out.width = pw
            out.height = ph
            this._preview = { small, out, width: origW, height: origH }
        }
        const { small, out } = this._preview, began = performance.now()
        if (out.width !== small.width) out.width = small.width
        if (out.height !== small.height) out.height = small.height
        const g = out.getContext("2d")!
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.clearRect(0, 0, out.width, out.height)
        // Use a separate cache key so the small preview texture never collides with the full photo.
        let areaOut: HTMLCanvasElement | null = null
        onSmallSheet(() => {
            if (active.length) getFilterBackend().applyFilters(active, small, small.width, small.height, out, `${this.cacheKey}_preview`)
            else g.drawImage(small, 0, 0)
            if (hasAreas) areaOut = this._withAreas(out, out.width, out.height, `${this.cacheKey}_preview`)
        })
        this._element = areaOut ?? out
        this._filterScalingX = out.width / origW
        this._filterScalingY = out.height / origH
        this._lastScaleX = 1
        this._lastScaleY = 1
        this.dirty = true
        // The first step also loads the photo and prepares the graphics card, so it says nothing about the next ones.
        const took = performance.now() - began
        // One slow step can be chance, two in a row are the device.
        const slow = !fresh && took > STEP_MS
        if (slow && slowBefore) previewSide = Math.max(PREVIEW_MIN, Math.round(Math.max(small.width, small.height) * Math.max(0.5, Math.sqrt(STEP_MS / took))))
        slowBefore = slow
        return true
    }

    finishPreview(): void {
        if (!this._preview) return
        this.#clearPreview()
        this.applyFilters()
    }

    override dispose(): void {
        this._preview = undefined
        // Do not dispose _maskEl or area masks here: undo steps and copies may share them.
        this._maskEl = undefined
        this._areaMasks = undefined
        this._areaOut = undefined
        this.removeTexture(`${this.cacheKey}_preview`)
        this.removeTexture(`${this.cacheKey}_area`)
        this.removeTexture(`${this.cacheKey}_preview_area`)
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
        const loadMask = (id: string): Promise<ImageSource | undefined> => {
            const cached = lookup?.canvas(id)
            if (cached) return Promise.resolve(cached)
            const url = lookup?.url(id)
            return url ? util.loadImage(url, { ...options, crossOrigin }).catch(() => undefined) : Promise.resolve(undefined)
        }
        const maskPromise: Promise<ImageSource | undefined> = maskId ? loadMask(maskId) : Promise.resolve(undefined)
        const rawAreas: unknown = Object.getOwnPropertyDescriptor(object, "areas")?.value
        const areas = Array.isArray(rawAreas) ? rawAreas as Area[] : []
        const areasPromise: Promise<{ area: Area; el?: ImageSource }[]> = Promise.all(
            areas.map(area => (area && typeof area === "object" && typeof area.id === "string" && typeof area.maskId === "string"
                ? loadMask(area.maskId)
                : Promise.resolve(undefined)
            ).then(el => ({ area, el })))
        )
        return Promise.all([
            known ? Promise.resolve<ImageSource>(known) : util.loadImage(fallbackSrc, { ...options, crossOrigin }),
            f && util.enlivenObjects<filters.BaseFilter<string>>(f, options),
            rf ? util.enlivenObjects<filters.Resize>([rf], options) : [],
            util.enlivenObjectEnlivables(object, options),
            maskPromise,
            areasPromise,
        ]).then(([el, filterList = [], [resizeFilter], hydratedProps = {}, maskEl, loadedAreas]) => {
            const photo = new this(el, {
                ...object,
                src,
                // Wait to apply filters until area masks are attached.
                filters: loadedAreas.length ? [] : filterList,
                resizeFilter,
                ...hydratedProps,
            })
            if (maskEl) photo.setMask(maskEl)
            else delete photo.maskId // an unknown mask: show the whole photo
            if (loadedAreas.length) {
                const kept: Area[] = []
                for (const { area, el: areaMask } of loadedAreas) {
                    if (!areaMask) continue
                    photo.setAreaMask(area.id, areaMask)
                    kept.push(area)
                }
                if (kept.length) photo.areas = kept
                else delete photo.areas
                photo.filters = filterList
                photo.applyFilters()
            }
            return photo
        })
    }
}

classRegistry.setClass(Photo, "Image")
