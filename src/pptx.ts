// Writes a PowerPoint file (.pptx): one slide per page, texts as real text boxes, the rest as pictures. No dependencies.
import type { Background, Blend } from "./types.ts"
import type { ZipEntry } from "./zip.ts"
import { makeZip } from "./zip.ts"
import { pointsOf } from "./pdf.ts"

export interface SlidePicture { kind: "picture"; name: string; png: Uint8Array; x: number; y: number; width: number; height: number }
export interface SlideText {
    kind: "text"; name: string; x: number; y: number; width: number; height: number; angle: number
    /** Paragraphs, each with the lines it is broken into on the page */
    paragraphs: string[][]
    font: string; size: number; bold: boolean; italic: boolean; underline: boolean; strike: boolean
    align: string; lineHeight: number; spacing: number; fill: { rgb: string; alpha: number } | Blend; opacity: number
}
export interface Slide { background: Background; items: (SlidePicture | SlideText)[] }

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const TYPE = "application/vnd.openxmlformats-officedocument"
const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
const FABRIC_LINE = 1.13 // Fabric's height of a line with line height 1

const escape = (text: string): string => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)
const colour = (full: string, whole = 1, hex = full.slice(0, 7), alpha = whole * (full.length > 7 ? parseInt(full.slice(7), 16) / 255 : 1)): string => `<a:srgbClr val="${hex.replace("#", "").toUpperCase()}">${alpha < 1 ? `<a:alpha val="${Math.round(alpha * 100000)}"/>` : ""}</a:srgbClr>`

function gradient(blend: Blend, alpha = 1): string {
    const { from, to, direction, angle } = blend, list = blend.stops ?? [{ at: 0, color: from }, { at: 1, color: to }]
    const stops = `<a:gsLst>${list.map(({ at, color }) => `<a:gs pos="${Math.round(at * 100000)}">${colour(color, alpha)}</a:gs>`).join("")}</a:gsLst>`
    if (direction === "out") return `<a:gradFill rotWithShape="1">${stops}<a:path path="circle"><a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill>`
    return `<a:gradFill rotWithShape="1">${stops}<a:lin ang="${Math.round((angle ?? { down: 90, right: 0, "down-right": 45, "up-right": 315 }[direction]) * 60000) % 21600000}" scaled="${angle === undefined ? 1 : 0}"/></a:gradFill>`
}

const rels = (list: [string, string, string][]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`

function theme(): string {
    const colours = { dk1: "000000", lt1: "FFFFFF", dk2: "1D2A44", lt2: "EEF1F0", accent1: "0B7A5C", accent2: "E4572E", accent3: "FFD21F", accent4: "1677C9", accent5: "C9B6FF", accent6: "2E9E5B", hlink: "1677C9", folHlink: "5F6368" }
    const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>', effect = "<a:effectStyle><a:effectLst/></a:effectStyle>"
    return `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Design"><a:themeElements><a:clrScheme name="Design">${Object.entries(colours).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("")}</a:clrScheme>`
        + `<a:fontScheme name="Design"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>`
        + `<a:fmtScheme name="Design"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map(w => `<a:ln w="${w}">${solid}</a:ln>`).join("")}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
}

/** PowerPoint has one size for all slides: a page with another shape is made to fit, in the middle. */
export function fitSlide(slide: Slide, from: { width: number; height: number }, to: { width: number; height: number }): Slide {
    const s = Math.min(to.width / from.width, to.height / from.height), dx = (to.width - from.width * s) / 2, dy = (to.height - from.height * s) / 2
    if (s === 1 && !dx && !dy) return slide
    return { ...slide, items: slide.items.map(o => {
        const box = { x: o.x * s + dx, y: o.y * s + dy, width: o.width * s, height: o.height * s }
        return o.kind === "text" ? { ...o, ...box, size: o.size * s } : { ...o, ...box }
    }) }
}

export function makePPTX(slides: Slide[], width: number, height: number, title: string, lang = "en-US"): Blob {
    if (!slides.length) throw new Error("pages")
    // PowerPoint takes slides from 1 to 56 inches: a very big or very small page keeps its shape and gets another size.
    const natural = pointsOf(width, height)[0] / width * 12700
    const unit = Math.min(51206400 / Math.max(width, height), Math.max(914400 / Math.min(width, height), natural))
    const emu = (px: number): number => Math.round(px * unit), points = (px: number): number => px * unit / 12700
    const files: ZipEntry[] = [], encoder = new TextEncoder()
    const add = (name: string, xml: string): void => { files.push({ name, data: encoder.encode(xml) }) }

    const textXML = (o: SlideText, id: number): string => {
        const line = o.size * o.lineHeight * FABRIC_LINE
        // PowerPoint puts the extra space of a line above the letters, the page puts it below.
        const down = o.size * (.89 - FABRIC_LINE * o.lineHeight * .8)
        const turn = o.angle * Math.PI / 180, cx = o.x - down * Math.sin(turn), cy = o.y + down * Math.cos(turn)
        // The lines are already broken as on the page. Without wrapping, a wider font in place of a missing one adds no lines.
        const wrap = o.align.startsWith("justify") ? "square" : "none"
        const fill = "from" in o.fill ? gradient(o.fill, o.opacity) : `<a:solidFill>${colour(o.fill.rgb, o.fill.alpha * o.opacity)}</a:solidFill>`
        const size = Math.max(100, Math.min(400000, Math.round(points(o.size) * 100)))
        const look = (tag: string): string => `<a:${tag} lang="${escape(lang)}" sz="${size}" b="${o.bold ? 1 : 0}" i="${o.italic ? 1 : 0}"${o.underline ? ' u="sng"' : ""}${o.strike ? ' strike="sngStrike"' : ""}${o.spacing ? ` spc="${Math.round(points(o.size) * o.spacing / 10)}"` : ""} dirty="0">${fill}<a:latin typeface="${escape(o.font)}"/><a:ea typeface="${escape(o.font)}"/><a:cs typeface="${escape(o.font)}"/></a:${tag}>`
        const align = o.align === "center" ? "ctr" : o.align === "right" ? "r" : o.align.startsWith("justify") ? "just" : "l"
        const paragraphs = o.paragraphs.map(lines => `<a:p><a:pPr algn="${align}"><a:lnSpc><a:spcPts val="${Math.min(158400, Math.round(points(line) * 100))}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/></a:pPr>`
            + lines.map(text => text ? `<a:r>${look("rPr")}<a:t>${escape(text)}</a:t></a:r>` : "").join(`<a:br>${look("rPr")}</a:br>`) + `${look("endParaRPr")}</a:p>`).join("")
        return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escape(o.name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm rot="${Math.round((o.angle % 360 + 360) % 360 * 60000)}"><a:off x="${emu(cx - o.width / 2)}" y="${emu(cy - o.height / 2)}"/><a:ext cx="${emu(o.width)}" cy="${emu(o.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
            + `<p:txBody><a:bodyPr wrap="${wrap}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
    }

    let media = 0
    slides.forEach((slide, i) => {
        const links: [string, string, string][] = [["rId1", REL + "/slideLayout", "../slideLayouts/slideLayout1.xml"]]
        const items = slide.items.map((o, n) => {
            if (o.kind === "text") return textXML(o, n + 2)
            const file = `image${++media}.png`, id = `rId${links.length + 1}`
            files.push({ name: "ppt/media/" + file, data: o.png })
            links.push([id, REL + "/image", "../media/" + file])
            return `<p:pic><p:nvPicPr><p:cNvPr id="${n + 2}" name="${escape(o.name)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${emu(o.x)}" y="${emu(o.y)}"/><a:ext cx="${Math.max(1, emu(o.width))}" cy="${Math.max(1, emu(o.height))}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
        }).join("")
        const back = slide.background, fill = !back ? `<a:solidFill>${colour("ffffff")}</a:solidFill>` : typeof back === "string" ? `<a:solidFill>${colour(back)}</a:solidFill>` : gradient(back)
        add(`ppt/slides/slide${i + 1}.xml`, `${HEAD}<p:sld ${NS}><p:cSld><p:bg><p:bgPr>${fill}<a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY_TREE}${items}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
        add(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(links))
    })

    const levels = '<a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr>'
    add("ppt/slideMasters/slideMaster1.xml", `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${levels}</p:titleStyle><p:bodyStyle>${levels}</p:bodyStyle><p:otherStyle>${levels}</p:otherStyle></p:txStyles></p:sldMaster>`)
    add("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", REL + "/slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", REL + "/theme", "../theme/theme1.xml"]]))
    add("ppt/slideLayouts/slideLayout1.xml", `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`)
    add("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", REL + "/slideMaster", "../slideMasters/slideMaster1.xml"]]))
    add("ppt/theme/theme1.xml", theme())
    add("ppt/presentation.xml", `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(width)}" cy="${emu(height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`)
    add("ppt/_rels/presentation.xml.rels", rels([["rId1", REL + "/slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", REL + "/theme", "theme/theme1.xml"], ...slides.map((_, i): [string, string, string] => [`rId${i + 3}`, REL + "/slide", `slides/slide${i + 1}.xml`])]))
    add("docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(title)}</dc:title></cp:coreProperties>`)
    add("_rels/.rels", rels([["rId1", REL + "/officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]]))
    const parts: [string, string][] = [["ppt/presentation.xml", "presentationml.presentation.main"], ["ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster"], ["ppt/slideLayouts/slideLayout1.xml", "presentationml.slideLayout"], ["ppt/theme/theme1.xml", "theme"],
        ...slides.map((_, i): [string, string] => [`ppt/slides/slide${i + 1}.xml`, "presentationml.slide"])]
    // The list of contents comes first in the file, as Office itself writes it.
    files.unshift({ name: "[Content_Types].xml", data: encoder.encode(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${parts.map(([name, type]) => `<Override PartName="/${name}" ContentType="${TYPE}.${type}+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`) })
    return new Blob([makeZip(files)], { type: `${TYPE}.presentationml.presentation` })
}
