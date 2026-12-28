// Writes an uncompressed (stored) ZIP file with CRC-32 and UTF-8 file names. No dependencies.
export interface ZipEntry { name: string; data: Uint8Array }

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    CRC_TABLE[i] = c >>> 0
}

function crc32(data: Uint8Array): number {
    let c = 0xFFFFFFFF
    for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8)
    return (c ^ 0xFFFFFFFF) >>> 0
}

export function makeZip(files: ZipEntry[]): Blob {
    const encoder = new TextEncoder()
    const now = new Date()
    const dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >>> 1) & 0x1F)
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0x0F) << 5) | (now.getDate() & 0x1F)
    const parts: BlobPart[] = []
    const central: BlobPart[] = []
    let offset = 0
    let cdSize = 0

    for (const file of files) {
        const name = encoder.encode(file.name)
        const data = new Uint8Array(file.data)
        const crc = crc32(data)

        const local = new Uint8Array(30)
        const lv = new DataView(local.buffer)
        lv.setUint32(0, 0x04034B50, true)
        lv.setUint16(4, 20, true)
        lv.setUint16(6, 0x0800, true) // UTF-8 file name flag
        lv.setUint16(8, 0, true) // stored without compression
        lv.setUint16(10, dosTime, true)
        lv.setUint16(12, dosDate, true)
        lv.setUint32(14, crc, true)
        lv.setUint32(18, data.byteLength, true)
        lv.setUint32(22, data.byteLength, true)
        lv.setUint16(26, name.byteLength, true)
        lv.setUint16(28, 0, true)
        parts.push(local, name, data)

        const dir = new Uint8Array(46)
        const dv = new DataView(dir.buffer)
        dv.setUint32(0, 0x02014B50, true)
        dv.setUint16(4, 20, true)
        dv.setUint16(6, 20, true)
        dv.setUint16(8, 0x0800, true)
        dv.setUint16(10, 0, true)
        dv.setUint16(12, dosTime, true)
        dv.setUint16(14, dosDate, true)
        dv.setUint32(16, crc, true)
        dv.setUint32(20, data.byteLength, true)
        dv.setUint32(24, data.byteLength, true)
        dv.setUint16(28, name.byteLength, true)
        dv.setUint16(30, 0, true)
        dv.setUint16(32, 0, true)
        dv.setUint16(34, 0, true)
        dv.setUint16(36, 0, true)
        dv.setUint32(38, 0, true)
        dv.setUint32(42, offset, true)
        central.push(dir, name)

        offset += local.byteLength + name.byteLength + data.byteLength
        cdSize += dir.byteLength + name.byteLength
    }

    const end = new Uint8Array(22)
    const ev = new DataView(end.buffer)
    ev.setUint32(0, 0x06054B50, true)
    ev.setUint16(4, 0, true)
    ev.setUint16(6, 0, true)
    ev.setUint16(8, files.length, true)
    ev.setUint16(10, files.length, true)
    ev.setUint32(12, cdSize, true)
    ev.setUint32(16, offset, true)
    ev.setUint16(20, 0, true)

    return new Blob([...parts, ...central, end], { type: "application/zip" })
}
