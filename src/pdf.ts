// Writes a PDF 1.7 file with one full-page JPEG image per page. No dependencies.
import { SIZES } from "./templates.ts"

export interface PDFPage { jpeg: Uint8Array; pixelWidth: number; pixelHeight: number; width: number; height: number }

const MM = 1 / 25.4
const CARD_INCHES: [number, number][] = SIZES
    .filter(([name]) => name === "Business card")
    .map(([, w, h]) => [Math.min(w, h) / 300, Math.max(w, h) / 300])
// Usual print paper sizes in inches (short side, long side): A3-A6, US Letter/Legal/Tabloid, and app business card sizes.
const PAPERS: [number, number][] = [
    [297 * MM, 420 * MM], // A3
    [210 * MM, 297 * MM], // A4
    [148 * MM, 210 * MM], // A5
    [105 * MM, 148 * MM], // A6
    [8.5, 11],            // US Letter
    [8.5, 14],            // US Legal
    [11, 17],             // Tabloid
    ...CARD_INCHES
]
const PRINT_DPI = [300, 150] as const

// Print sizes matching a usual paper size at 300 or 150 dpi (within 1% in both directions) use that dpi;
// everything else is 96 dpi (72 / 96 = 0.75 pt/px).
export function pointsOf(width: number, height: number): [number, number] {
    const short = Math.min(width, height), long = Math.max(width, height)
    let bestDpi = 0, bestErr = 0.01
    if (short > 0 && long > 0) {
        for (const dpi of PRINT_DPI) {
            for (const [ps, pl] of PAPERS) {
                const ts = ps * dpi, tl = pl * dpi
                const err = Math.max(Math.abs(short - ts) / ts, Math.abs(long - tl) / tl)
                if (err <= bestErr && (err < bestErr || !bestDpi)) {
                    bestErr = err
                    bestDpi = dpi
                }
            }
        }
    }
    const factor = bestDpi ? 72 / bestDpi : 72 / 96
    return [width * factor, height * factor]
}

const fmt = (n: number): string => String(Math.round(n * 100) / 100)

function utf16Hex(text: string): string {
    let out = "FEFF"
    for (let i = 0; i < text.length; i++) out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")
    return `<${out}>`
}

export function makePDF(pages: PDFPage[], title: string): Blob {
    if (!pages.length) throw new Error("pages")
    const encoder = new TextEncoder()
    const parts: BlobPart[] = []
    const offsets: number[] = [0]
    let offset = 0

    const pushBytes = (bytes: Uint8Array<ArrayBuffer>): void => {
        parts.push(bytes)
        offset += bytes.byteLength
    }
    const pushText = (text: string): void => pushBytes(encoder.encode(text))
    const startObject = (id: number): void => {
        offsets[id] = offset
        pushText(`${id} 0 obj\n`)
    }

    pushText("%PDF-1.7\n")
    // Four high bytes mark this file as binary for tools that inspect headers.
    pushBytes(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]))

    const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")
    const infoId = 3 + pages.length * 3

    startObject(1)
    pushText("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")

    startObject(2)
    pushText(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`)

    pages.forEach((page, i) => {
        const pageId = 3 + i * 3
        const contentId = pageId + 1
        const imageId = pageId + 2
        const w = fmt(page.width), h = fmt(page.height)
        const content = encoder.encode(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`)
        const jpeg = new Uint8Array(page.jpeg)

        startObject(pageId)
        pushText(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`)

        startObject(contentId)
        pushText(`<< /Length ${content.byteLength} >>\nstream\n`)
        pushBytes(content)
        pushText("\nendstream\nendobj\n")

        startObject(imageId)
        pushText(`<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`)
        pushBytes(jpeg)
        pushText("\nendstream\nendobj\n")
    })

    startObject(infoId)
    pushText(`<< /Title ${utf16Hex(title)} /Producer (Incursion) >>\nendobj\n`)

    const xrefOffset = offset
    const size = infoId + 1
    pushText(`xref\n0 ${size}\n`)
    pushText("0000000000 65535 f \n")
    for (let id = 1; id < size; id++) pushText(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`)
    pushText(`trailer\n<< /Size ${size} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

    return new Blob(parts, { type: "application/pdf" })
}
