// The colour circle: hue and saturation on the disc, brightness on the bar, opacity on the ring. Knows nothing about the page.
export interface PickerOptions {
    value: string
    alpha: boolean
    onInput: (colour: string) => void
    onDone?: () => void
    words: {
        hue: string
        saturation: string
        brightness: string
        opacity: string
        hex: string
    }
}

const RING_GAP = 16
const RING_HALF_GAP = RING_GAP / 2
const RING_SPAN = 360 - RING_GAP

function clamp(n: number, min: number, max: number): number {
    return n < min ? min : n > max ? max : n
}

function toHexByte(n: number): string {
    return clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
    const hue = ((h % 360) + 360) % 360
    const sat = clamp(s, 0, 1)
    const val = clamp(v, 0, 1)
    const c = val * sat
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
    const m = val - c
    let r = 0
    let g = 0
    let b = 0

    if (hue < 60) {
        r = c
        g = x
    } else if (hue < 120) {
        r = x
        g = c
    } else if (hue < 180) {
        g = c
        b = x
    } else if (hue < 240) {
        g = x
        b = c
    } else if (hue < 300) {
        r = x
        b = c
    } else {
        r = c
        b = x
    }

    return [
        Math.round((r + m) * 255),
        Math.round((g + m) * 255),
        Math.round((b + m) * 255)
    ]
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
    const rn = clamp(r, 0, 255) / 255
    const gn = clamp(g, 0, 255) / 255
    const bn = clamp(b, 0, 255) / 255
    const max = Math.max(rn, gn, bn)
    const min = Math.min(rn, gn, bn)
    const d = max - min
    let h = 0

    if (d !== 0) {
        if (max === rn) {
            h = 60 * (((gn - bn) / d + 6) % 6)
        } else if (max === gn) {
            h = 60 * ((bn - rn) / d + 2)
        } else {
            h = 60 * ((rn - gn) / d + 4)
        }
    }

    const s = max === 0 ? 0 : d / max
    return [h, s, max]
}

export function parseColour(text: string): { rgb: [number, number, number], alpha: number } | null {
    const raw = text.trim()
    const hex = raw.startsWith("#") ? raw.slice(1) : raw
    if (!/^[0-9a-fA-F]+$/.test(hex)) return null

    if (hex.length === 3) {
        const r = parseInt(hex[0] + hex[0], 16)
        const g = parseInt(hex[1] + hex[1], 16)
        const b = parseInt(hex[2] + hex[2], 16)
        return { rgb: [r, g, b], alpha: 1 }
    }

    if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16)
        const g = parseInt(hex.slice(2, 4), 16)
        const b = parseInt(hex.slice(4, 6), 16)
        const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
        return { rgb: [r, g, b], alpha }
    }

    return null
}

function makeEl<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag)
    el.className = className
    return el
}

export function colourPicker(options: PickerOptions): { el: HTMLElement, set: (colour: string) => void, choose: (colour: string) => void } {
    let h = 0
    let s = 0
    let v = 0
    let a = 1

    let rafId = 0
    let pendingEmit = false
    let lastEmitted = ""

    const root = makeEl("div", options.alpha ? "cp-root cp-has-alpha" : "cp-root")
    const stage = makeEl("div", "cp-stage")
    root.appendChild(stage)

    let ring: HTMLDivElement | null = null
    let ringHandle: HTMLDivElement | null = null
    let alphaInput: HTMLInputElement | null = null

    if (options.alpha) {
        ring = makeEl("div", "cp-ring")
        const ringMask = makeEl("div", "cp-ring-mask")
        const ringFill = makeEl("div", "cp-ring-fill")
        ringMask.appendChild(ringFill)
        ring.appendChild(ringMask)

        ringHandle = makeEl("div", "cp-handle cp-ring-handle")
        ringHandle.tabIndex = 0
        ringHandle.setAttribute("role", "slider")
        ringHandle.setAttribute("aria-label", options.words.opacity)
        ringHandle.setAttribute("aria-valuemin", "0")
        ringHandle.setAttribute("aria-valuemax", "100")
        ring.appendChild(ringHandle)
        stage.appendChild(ring)
    }

    const disc = makeEl("div", "cp-disc")
    const discSat = makeEl("div", "cp-disc-sat")
    const discDark = makeEl("div", "cp-disc-dark")
    const discHandle = makeEl("div", "cp-handle cp-disc-handle")
    discHandle.tabIndex = 0
    discHandle.setAttribute("role", "slider")
    discHandle.setAttribute("aria-label", options.words.hue)
    discHandle.setAttribute("aria-valuemin", "0")
    discHandle.setAttribute("aria-valuemax", "360")
    disc.appendChild(discSat)
    disc.appendChild(discDark)
    disc.appendChild(discHandle)
    stage.appendChild(disc)

    const bar = makeEl("div", "cp-bar")
    bar.tabIndex = 0
    bar.setAttribute("role", "slider")
    bar.setAttribute("aria-label", options.words.brightness)
    bar.setAttribute("aria-valuemin", "0")
    bar.setAttribute("aria-valuemax", "100")
    const barHandle = makeEl("div", "cp-handle cp-bar-handle")
    bar.appendChild(barHandle)
    root.appendChild(bar)

    const row = makeEl("div", "cp-row")
    const hexInput = makeEl("input", "cp-hex")
    hexInput.type = "text"
    hexInput.spellcheck = false
    hexInput.autocomplete = "off"
    hexInput.maxLength = 9
    hexInput.setAttribute("aria-label", options.words.hex)
    row.appendChild(hexInput)

    if (options.alpha) {
        const alphaWrap = makeEl("div", "cp-alpha-wrap")
        alphaInput = makeEl("input", "cp-alpha")
        alphaInput.type = "number"
        alphaInput.min = "0"
        alphaInput.max = "100"
        alphaInput.step = "1"
        alphaInput.inputMode = "numeric"
        alphaInput.setAttribute("aria-label", options.words.opacity)
        const pct = makeEl("span", "cp-pct")
        pct.textContent = "%"
        pct.setAttribute("aria-hidden", "true")
        alphaWrap.appendChild(alphaInput)
        alphaWrap.appendChild(pct)
        row.appendChild(alphaWrap)
    }

    root.appendChild(row)

    function formatHex6(): string {
        const [r, g, b] = hsvToRgb(h, s, v)
        return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
    }

    function formatOutput(): string {
        const hex6 = formatHex6()
        if (!options.alpha) return hex6
        const alphaByte = Math.round(clamp(a, 0, 1) * 255)
        if (alphaByte >= 255) return hex6
        return `${hex6}${toHexByte(alphaByte)}`
    }

    function applyRgb(rgb: [number, number, number]): void {
        const [nh, ns, nv] = rgbToHsv(rgb[0], rgb[1], rgb[2])
        // Keep hue and saturation when brightness is 0, and hue when saturation is 0
        if (nv === 0) {
            v = 0
        } else if (ns === 0) {
            s = 0
            v = nv
        } else {
            h = nh
            s = ns
            v = nv
        }
    }

    function syncInputs(forceHex: boolean, forceAlpha: boolean): void {
        if (forceHex || document.activeElement !== hexInput) {
            hexInput.value = formatHex6()
        }
        if (alphaInput && (forceAlpha || document.activeElement !== alphaInput)) {
            alphaInput.value = String(Math.round(a * 100))
        }
    }

    function render(forceHex = false, forceAlpha = false): void {
        const [r, g, b] = hsvToRgb(h, s, v)
        const [br, bg, bb] = hsvToRgb(h, s, 1)
        const rgbCss = `rgb(${r}, ${g}, ${b})`
        const rgbaCss = `rgba(${r}, ${g}, ${b}, ${a.toFixed(4)})`
        const brightCss = `rgb(${br}, ${bg}, ${bb})`

        root.style.setProperty("--cp-rgb", rgbCss)
        root.style.setProperty("--cp-rgba", rgbaCss)
        root.style.setProperty("--cp-bright", brightCss)

        discDark.style.opacity = String(1 - v)

        const discRad = h * (Math.PI / 180)
        const dx = 50 + Math.cos(discRad) * s * 50
        const dy = 50 + Math.sin(discRad) * s * 50
        discHandle.style.left = `${dx.toFixed(4)}%`
        discHandle.style.top = `${dy.toFixed(4)}%`
        discHandle.setAttribute("aria-valuenow", String(Math.round(h)))
        discHandle.setAttribute("aria-valuetext", `${Math.round(h)}°, ${Math.round(s * 100)}%`)

        // Keep bar handle centered inside the 8px rounded ends
        barHandle.style.left = `calc(${(v * 100).toFixed(4)}% + ${(8 - 16 * v).toFixed(3)}px)`
        bar.setAttribute("aria-valuenow", String(Math.round(v * 100)))

        if (ringHandle) {
            const ringDeg = RING_HALF_GAP + a * RING_SPAN
            const ringRad = ringDeg * (Math.PI / 180)
            const sin = Math.sin(ringRad)
            const cos = Math.cos(ringRad)
            // Position on the midline of the 16px ring without nested calc multiplication
            ringHandle.style.left = `calc(${(50 + sin * 50).toFixed(4)}% - ${(sin * 8).toFixed(3)}px)`
            ringHandle.style.top = `calc(${(50 - cos * 50).toFixed(4)}% + ${(cos * 8).toFixed(3)}px)`
            ringHandle.setAttribute("aria-valuenow", String(Math.round(a * 100)))
        }

        syncInputs(forceHex, forceAlpha)
    }

    function emitNow(): void {
        if (rafId) {
            cancelAnimationFrame(rafId)
            rafId = 0
        }
        pendingEmit = false
        const next = formatOutput()
        if (next !== lastEmitted) {
            lastEmitted = next
            options.onInput(next)
        }
    }

    function scheduleEmit(): void {
        pendingEmit = true
        if (rafId) return
        rafId = requestAnimationFrame(() => {
            rafId = 0
            if (!pendingEmit) return
            pendingEmit = false
            const next = formatOutput()
            if (next !== lastEmitted) {
                lastEmitted = next
                options.onInput(next)
            }
        })
    }

    function updateDiscFromPointer(e: PointerEvent): void {
        const rect = disc.getBoundingClientRect()
        const radius = rect.width / 2
        if (radius <= 0) return
        const dx = e.clientX - (rect.left + radius)
        const dy = e.clientY - (rect.top + radius)
        const dist = Math.hypot(dx, dy)
        s = clamp(dist / radius, 0, 1)
        if (dist > 0) {
            let deg = Math.atan2(dy, dx) * (180 / Math.PI)
            if (deg < 0) deg += 360
            h = deg
        }
        if (v === 0) v = 1
        render(true, false)
        scheduleEmit()
    }

    function pointerDegFromTop(el: HTMLElement, e: PointerEvent): number {
        const rect = el.getBoundingClientRect()
        const dx = e.clientX - (rect.left + rect.width / 2)
        const dy = e.clientY - (rect.top + rect.height / 2)
        let deg = Math.atan2(dx, -dy) * (180 / Math.PI)
        if (deg < 0) deg += 360
        return deg
    }

    function updateBarFromPointer(e: PointerEvent): void {
        const rect = bar.getBoundingClientRect()
        const pad = rect.height / 2
        const span = rect.width - pad * 2
        if (span <= 0) return
        v = clamp((e.clientX - rect.left - pad) / span, 0, 1)
        render(true, false)
        scheduleEmit()
    }

    function bindDrag(
        target: HTMLElement,
        onStart: (e: PointerEvent) => void,
        onMove: (e: PointerEvent) => void
    ): void {
        let activeId: number | null = null

        target.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 || activeId !== null) return
            // Prevent moving focus away from editable text on the page
            e.preventDefault()
            activeId = e.pointerId
            target.setPointerCapture(e.pointerId)
            onStart(e)
        })

        target.addEventListener("pointermove", (e) => {
            if (e.pointerId !== activeId) return
            onMove(e)
        })

        const finish = (e: PointerEvent): void => {
            if (e.pointerId !== activeId) return
            activeId = null
            if (target.hasPointerCapture(e.pointerId)) {
                target.releasePointerCapture(e.pointerId)
            }
            emitNow()
            options.onDone?.()
        }

        target.addEventListener("pointerup", finish)
        target.addEventListener("pointercancel", finish)
    }

    bindDrag(disc, updateDiscFromPointer, updateDiscFromPointer)
    bindDrag(bar, updateBarFromPointer, updateBarFromPointer)

    if (ring) {
        const ringEl = ring
        let prevDeg = 0
        // Unwrapped angle keeps a drag pinned at 0% or 100% instead of jumping across the top gap
        let ringTrack = RING_HALF_GAP

        bindDrag(
            ringEl,
            (e) => {
                const deg = pointerDegFromTop(ringEl, e)
                prevDeg = deg
                ringTrack = deg
                a = clamp((ringTrack - RING_HALF_GAP) / RING_SPAN, 0, 1)
                render(false, true)
                scheduleEmit()
            },
            (e) => {
                const deg = pointerDegFromTop(ringEl, e)
                let delta = deg - prevDeg
                if (delta > 180) delta -= 360
                if (delta < -180) delta += 360
                ringTrack += delta
                prevDeg = deg
                a = clamp((ringTrack - RING_HALF_GAP) / RING_SPAN, 0, 1)
                render(false, true)
                scheduleEmit()
            }
        )
    }

    discHandle.addEventListener("keydown", (e) => {
        let used = true
        if (e.key === "ArrowRight") {
            h = (h + 2) % 360
        } else if (e.key === "ArrowLeft") {
            h = (h - 2 + 360) % 360
        } else if (e.key === "ArrowUp") {
            s = clamp(s + 0.02, 0, 1)
        } else if (e.key === "ArrowDown") {
            s = clamp(s - 0.02, 0, 1)
        } else {
            used = false
        }
        if (!used) return
        e.preventDefault()
        e.stopPropagation()
        if (v === 0) v = 1
        render(true, false)
        emitNow()
        options.onDone?.()
    })

    function handleLinearKeys(e: KeyboardEvent, current: number, apply: (next: number) => void): void {
        let next = current
        let used = true
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            next = clamp(current + 0.01, 0, 1)
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            next = clamp(current - 0.01, 0, 1)
        } else if (e.key === "PageUp") {
            next = clamp(current + 0.1, 0, 1)
        } else if (e.key === "PageDown") {
            next = clamp(current - 0.1, 0, 1)
        } else if (e.key === "Home") {
            next = 0
        } else if (e.key === "End") {
            next = 1
        } else {
            used = false
        }
        if (!used) return
        e.preventDefault()
        e.stopPropagation()
        apply(next)
        emitNow()
        options.onDone?.()
    }

    bar.addEventListener("keydown", (e) => {
        handleLinearKeys(e, v, (next) => {
            v = next
            render(true, false)
        })
    })

    if (ringHandle) {
        ringHandle.addEventListener("keydown", (e) => {
            handleLinearKeys(e, a, (next) => {
                a = next
                render(false, true)
            })
        })
    }

    let hexDirty = false

    hexInput.addEventListener("input", () => {
        const parsed = parseColour(hexInput.value)
        if (!parsed) return
        applyRgb(parsed.rgb)
        const digits = hexInput.value.trim().replace(/^#/, "")
        // Only overwrite opacity when the user explicitly entered 8-digit hex
        if (options.alpha && digits.length === 8) {
            a = parsed.alpha
        }
        hexDirty = true
        render(false, true)
        emitNow()
    })

    hexInput.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return
        e.preventDefault()
        e.stopPropagation()
        hexInput.value = formatHex6()
        if (hexDirty) {
            hexDirty = false
            options.onDone?.()
        }
    })

    hexInput.addEventListener("blur", () => {
        hexInput.value = formatHex6()
        if (hexDirty) {
            hexDirty = false
            options.onDone?.()
        }
    })

    if (alphaInput) {
        const input = alphaInput
        let alphaDirty = false

        input.addEventListener("input", () => {
            const trimmed = input.value.trim()
            if (trimmed === "") return
            const num = Number(trimmed)
            if (!Number.isFinite(num)) return
            a = clamp(num, 0, 100) / 100
            alphaDirty = true
            render(false, false)
            emitNow()
        })

        input.addEventListener("keydown", (e) => {
            if (e.key !== "Enter") return
            e.preventDefault()
            e.stopPropagation()
            input.value = String(Math.round(a * 100))
            if (alphaDirty) {
                alphaDirty = false
                options.onDone?.()
            }
        })

        input.addEventListener("blur", () => {
            input.value = String(Math.round(a * 100))
            if (alphaDirty) {
                alphaDirty = false
                options.onDone?.()
            }
        })
    }

    function set(colour: string): void {
        if (rafId) {
            cancelAnimationFrame(rafId)
            rafId = 0
        }
        pendingEmit = false
        const parsed = parseColour(colour)
        if (parsed) {
            applyRgb(parsed.rgb)
            a = options.alpha ? clamp(parsed.alpha, 0, 1) : 1
        }
        lastEmitted = formatOutput()
        render(true, true)
    }

    set(options.value)

    // A colour from outside, such as the pipette: the opacity stays, and it counts as chosen here.
    function choose(colour: string): void {
        const parsed = parseColour(colour)
        if (!parsed) return
        applyRgb(parsed.rgb)
        render(true, true)
        emitNow()
        options.onDone?.()
    }

    return { el: root, set, choose }
}
