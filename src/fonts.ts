import { cache } from "fabric"
import { deleteFont, listFonts, saveFont } from "./store.ts"

// Family name -> has a real bold file. build.mjs embeds these as base64.
export const FONTS: [string, boolean][] = [
    ["Inter", true], ["Poppins", true], ["Space Grotesk", true], ["Oswald", true], ["Archivo Black", false],
    ["Bebas Neue", false], ["Playfair Display", true], ["DM Serif Display", false], ["Lora", true],
    ["Caveat", true], ["Pacifico", false]
]
export const SYSTEM_FONTS: string[] = ["Arial", "Georgia", "Times New Roman", "Courier New", "Comic Sans MS", "Impact"]

let availableCache: string[] | null = null

export function availableSystemFonts(): string[] {
    if (availableCache) return availableCache
    if (typeof document === "undefined") return [...SYSTEM_FONTS]
    const ctx = document.createElement("canvas").getContext("2d")
    if (!ctx) return availableCache = []
    const sample = "mmmmmmmmmmlliWWQ@0123456789"
    const bases: [string, number][] = (["monospace", "serif"] as const).map(fb => {
        ctx.font = `72px ${fb}`
        return [fb, ctx.measureText(sample).width]
    })
    availableCache = SYSTEM_FONTS.filter(name => bases.some(([fb, baseWidth]) => {
        ctx.font = `72px "${name}", ${fb}`
        return Math.abs(ctx.measureText(sample).width - baseWidth) > 0.01
    }))
    return availableCache
}

export const MAX_FONT_BYTES = 10 * 1024 * 1024
export const MAX_FONTS = 30
const MAX_FONT_NAME = 40
const FONT_EXT = /\.(ttf|otf|woff2?)$/i
const BUILT_IN = new Set([...FONTS.map(f => f[0].toLowerCase()), ...SYSTEM_FONTS.map(f => f.toLowerCase())])
const ALLOWED_FONT_URL = /^data:(font\/(ttf|otf|woff2?)|application\/(x-font-ttf|x-font-otf|font-woff2?|octet-stream));base64,([A-Za-z0-9+/=]+)$/i

const loaded = new Map<string, { data: ArrayBuffer; face: FontFace }>()

export const primaryFont = (family: string): string =>
    family.split(",")[0].replaceAll("'", "").replaceAll('"', "").trim()

export const ownFontNames = (): string[] => [...loaded.keys()].sort((a, b) => a.localeCompare(b))
export const hasOwnFont = (name: string): boolean => loaded.has(name)

export function cleanFontName(raw: string): string {
    const noExt = raw.replace(FONT_EXT, "")
    const cleaned = noExt.replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim()
    return (cleaned || "Font").slice(0, MAX_FONT_NAME).trim() || "Font"
}

export function uniqueFontName(raw: string, existing: Iterable<string> = []): string {
    const taken = new Set(BUILT_IN)
    for (const n of existing) taken.add(n.toLowerCase())
    const base = cleanFontName(raw)
    if (!taken.has(base.toLowerCase())) return base
    for (let i = 2; i < 1000; i++) {
        const suffix = " " + i
        const name = base.slice(0, MAX_FONT_NAME - suffix.length).trim() + suffix
        if (!taken.has(name.toLowerCase())) return name
    }
    return base.slice(0, MAX_FONT_NAME - 4).trim() + " " + (Date.now() % 1000)
}

function sniffMime(bytes: Uint8Array, fileName = ""): string {
    if (bytes.length >= 4) {
        const sig = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0
        if (sig === 0x774f4632) return "font/woff2"
        if (sig === 0x774f4646) return "font/woff"
        if (sig === 0x4f54544f) return "font/otf"
        if (sig === 0x00010000 || sig === 0x74727565) return "font/ttf"
    }
    const ext = fileName.match(FONT_EXT)?.[1]?.toLowerCase()
    if (ext === "woff2") return "font/woff2"
    if (ext === "woff") return "font/woff"
    if (ext === "otf") return "font/otf"
    return "font/ttf"
}

function bufferToDataURL(buffer: ArrayBuffer, mime: string): string {
    const bytes = new Uint8Array(buffer)
    let bin = ""
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return `data:${mime};base64,${btoa(bin)}`
}

function dataURLToBuffer(url: string): ArrayBuffer | null {
    const match = ALLOWED_FONT_URL.exec(url.trim())
    if (!match) return null
    const b64 = match[4]
    // Reject oversized strings before decoding so untrusted files cannot exhaust memory.
    if (b64.length * 0.75 > MAX_FONT_BYTES + 4) return null
    try {
        const bin = atob(b64)
        if (!bin.length || bin.length > MAX_FONT_BYTES) return null
        const out = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
        return out.buffer
    } catch {
        return null
    }
}

async function registerFont(name: string, data: ArrayBuffer): Promise<FontFace> {
    // Load from ArrayBuffer directly so no URL is needed under the strict CSP.
    const face = new FontFace(name, data)
    await face.load()
    document.fonts.add(face)
    cache.clearFontCache(name) // letters measured before the font was there
    return face
}

export async function loadStoredFonts(): Promise<string[]> {
    const entries = await listFonts().catch(() => [])
    const names: string[] = []
    for (const { name, data } of entries) {
        if (loaded.size >= MAX_FONTS) break
        if (loaded.has(name) || BUILT_IN.has(name.toLowerCase())) continue
        if (cleanFontName(name) !== name) continue
        if (data.byteLength === 0 || data.byteLength > MAX_FONT_BYTES) continue
        try {
            const face = await registerFont(name, data)
            loaded.set(name, { data, face })
            names.push(name)
        } catch {
            // Skip broken stored font without stopping startup.
        }
    }
    return names
}

export async function addOwnFont(file: File): Promise<{ name: string } | { error: "type" | "size" | "limit" | "load" }> {
    if (!FONT_EXT.test(file.name)) return { error: "type" }
    if (file.size === 0 || file.size > MAX_FONT_BYTES) return { error: "size" }
    if (loaded.size >= MAX_FONTS) return { error: "limit" }
    const data = await file.arrayBuffer()
    if (data.byteLength === 0 || data.byteLength > MAX_FONT_BYTES) return { error: "size" }
    const name = uniqueFontName(file.name, loaded.keys())
    try {
        const face = await registerFont(name, data)
        loaded.set(name, { data, face })
        await saveFont(name, data).catch(() => {})
        return { name }
    } catch {
        return { error: "load" }
    }
}

export async function removeOwnFont(name: string): Promise<void> {
    const entry = loaded.get(name)
    if (entry) {
        document.fonts.delete(entry.face)
        loaded.delete(name)
        cache.clearFontCache(name)
    }
    await deleteFont(name).catch(() => {})
}

export function exportOwnFonts(usedFamilies: Iterable<string>): Record<string, string> {
    const out: Record<string, string> = {}
    for (const raw of usedFamilies) {
        const name = primaryFont(raw)
        const entry = loaded.get(name)
        if (!entry) continue
        out[name] = bufferToDataURL(entry.data, sniffMime(new Uint8Array(entry.data)))
    }
    return out
}

export async function importOwnFonts(fonts: Record<string, unknown> | undefined, usedFamilies: Iterable<string>): Promise<void> {
    if (!fonts || typeof fonts !== "object") return
    const used = new Set([...usedFamilies].map(primaryFont))
    for (const [name, url] of Object.entries(fonts)) {
        if (loaded.size >= MAX_FONTS) break
        if (!used.has(name)) continue
        // Existing font with the same name (built-in or already added) always wins.
        if (loaded.has(name) || BUILT_IN.has(name.toLowerCase())) continue
        if (cleanFontName(name) !== name) continue
        if (typeof url !== "string") continue
        const data = dataURLToBuffer(url)
        if (!data) continue
        try {
            const face = await registerFont(name, data)
            loaded.set(name, { data, face })
            await saveFont(name, data).catch(() => {})
        } catch {
            // Broken font in a file must not stop the design from opening.
        }
    }
}
