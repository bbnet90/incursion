// Writes a PDF 1.7 file with one full-page JPEG image per page. No dependencies.
import { SIZES } from "./templates.ts"

export interface PDFPage { jpeg: Uint8Array; pixelWidth: number; pixelHeight: number; width: number; height: number }

const PRINT = new Set<string>(
    SIZES.filter(([name]) => name === "Poster (A4)" || name === "Business card")
        .flatMap(([, w, h]) => [`${w}x${h}`, `${h}x${w}`])
)

// Print sizes are 300 dpi (72 / 300 = 0.24 pt/px); everything else is 96 dpi (72 / 96 = 0.75 pt/px).
export function pointsOf(width: number, height: number): [number, number] {
    const factor = PRINT.has(`${width}x${height}`) ? 72 / 300 : 72 / 96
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
    pushText(`<< /Title ${utf16Hex(title)} /Producer (Design Studio) >>\nendobj\n`)

    const xrefOffset = offset
    const size = infoId + 1
    pushText(`xref\n0 ${size}\n`)
    pushText("0000000000 65535 f \n")
    for (let id = 1; id < size; id++) pushText(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`)
    pushText(`trailer\n<< /Size ${size} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

    return new Blob(parts, { type: "application/pdf" })
}
