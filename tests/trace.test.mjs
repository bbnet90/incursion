import test from "node:test"
import assert from "node:assert/strict"
import { traceMask } from "../src/trace.ts"

function parsePath(d) {
    assert.match(d, /^[MLQZ0-9. -]*$/, "path must use only absolute M, L, Q, Z and numbers")
    const decimals = d.match(/\.\d+/g) || []
    for (const dec of decimals) {
        assert.ok(dec.length <= 3, `at most 2 decimals allowed, got ${dec}`)
    }

    const tokens = d.match(/[MLQZ]|-?\d+(?:\.\d+)?/g) || []
    const subpaths = []
    let cur = null
    let i = 0

    while (i < tokens.length) {
        const cmd = tokens[i++]
        if (cmd === "M") {
            const x = Number(tokens[i++])
            const y = Number(tokens[i++])
            cur = [{ cmd: "M", x, y }]
            subpaths.push(cur)
        } else if (cmd === "L") {
            cur.push({ cmd: "L", x: Number(tokens[i++]), y: Number(tokens[i++]) })
        } else if (cmd === "Q") {
            cur.push({
                cmd: "Q",
                cx: Number(tokens[i++]),
                cy: Number(tokens[i++]),
                x: Number(tokens[i++]),
                y: Number(tokens[i++])
            })
        } else if (cmd === "Z") {
            cur.push({ cmd: "Z" })
            cur = null
        } else {
            assert.fail(`unexpected token: ${cmd}`)
        }
    }
    return subpaths
}

// Exact signed area via Green's theorem (positive CW in y-down coords, negative CCW)
function subpathSignedArea(sub) {
    let area = 0
    const sx = sub[0].x
    const sy = sub[0].y
    let x0 = sx
    let y0 = sy

    for (let i = 1; i < sub.length; i++) {
        const seg = sub[i]
        if (seg.cmd === "L") {
            area += 0.5 * (x0 * seg.y - seg.x * y0)
            x0 = seg.x
            y0 = seg.y
        } else if (seg.cmd === "Q") {
            area += 0.5 * (x0 * seg.y - seg.x * y0) + ((seg.cx - x0) * (seg.y - y0) - (seg.cy - y0) * (seg.x - x0)) / 3
            x0 = seg.x
            y0 = seg.y
        } else if (seg.cmd === "Z") {
            area += 0.5 * (x0 * sy - sx * y0)
            x0 = sx
            y0 = sy
        }
    }
    return area
}

function sampleSubpath(sub, steps = 8) {
    const pts = []
    const sx = sub[0].x
    const sy = sub[0].y
    let x0 = sx
    let y0 = sy
    pts.push([x0, y0])

    for (let i = 1; i < sub.length; i++) {
        const seg = sub[i]
        if (seg.cmd === "L") {
            pts.push([seg.x, seg.y])
            x0 = seg.x
            y0 = seg.y
        } else if (seg.cmd === "Q") {
            for (let s = 1; s <= steps; s++) {
                const t = s / steps
                const om = 1 - t
                pts.push([
                    om * om * x0 + 2 * om * t * seg.cx + t * t * seg.x,
                    om * om * y0 + 2 * om * t * seg.cy + t * t * seg.y
                ])
            }
            x0 = seg.x
            y0 = seg.y
        } else if (seg.cmd === "Z") {
            pts.push([sx, sy])
        }
    }
    return pts
}

function fillRect(mask, w, x0, y0, x1, y1, val = 1) {
    for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
            mask[y * w + x] = val
        }
    }
}

function fillDisc(mask, w, h, cx, cy, r, val = 1) {
    const r2 = r * r
    for (let y = 0; y < h; y++) {
        const dy = y + 0.5 - cy
        for (let x = 0; x < w; x++) {
            const dx = x + 0.5 - cx
            if (dx * dx + dy * dy <= r2) {
                mask[y * w + x] = val
            }
        }
    }
}

test("empty mask returns empty string", () => {
    const mask = new Uint8Array(32 * 32)
    assert.equal(traceMask(mask, 32, 32), "")
})

test("single pixel and small blobs under 4 px are skipped", () => {
    const mask = new Uint8Array(20 * 20)
    mask[5 * 20 + 5] = 1
    assert.equal(traceMask(mask, 20, 20), "")

    // 3-pixel L-shape is still below the 4-pixel area threshold
    mask[10 * 20 + 10] = 1
    mask[10 * 20 + 11] = 1
    mask[11 * 20 + 10] = 1
    assert.equal(traceMask(mask, 20, 20), "")
})

test("rectangle preserves exact corners with straight edges", () => {
    const w = 64
    const h = 48
    const mask = new Uint8Array(w * h)
    fillRect(mask, w, 10, 12, 42, 30)

    const d = traceMask(mask, w, h)
    const subs = parsePath(d)
    assert.equal(subs.length, 1)
    assert.equal(subs[0].some((s) => s.cmd === "Q"), false)

    const corners = subs[0]
        .filter((s) => s.cmd === "M" || s.cmd === "L")
        .map((s) => `${s.x},${s.y}`)
        .sort()
    assert.deepEqual(corners, ["10,12", "10,30", "42,12", "42,30"])
    assert.equal(subpathSignedArea(subs[0]), 32 * 18)
})

test("disc is smoothed with Q curves and keeps area within 1 percent", () => {
    const w = 120
    const h = 120
    const r = 40
    const cx = 60
    const cy = 60
    const mask = new Uint8Array(w * h)
    fillDisc(mask, w, h, cx, cy, r)

    const d = traceMask(mask, w, h)
    const subs = parsePath(d)
    assert.equal(subs.length, 1)
    assert.equal(subs[0].some((s) => s.cmd === "Q"), true)

    const area = subpathSignedArea(subs[0])
    const expected = Math.PI * r * r
    assert.ok(Math.abs(area - expected) / expected < 0.01, `area ${area} outside 1% of ${expected}`)

    for (const [px, py] of sampleSubpath(subs[0])) {
        const distErr = Math.abs(Math.hypot(px - cx, py - cy) - r)
        assert.ok(distErr <= 1, `point (${px}, ${py}) deviates by ${distErr} px`)
    }
})

test("ring keeps outer and hole contours with opposite winding", () => {
    const w = 120
    const h = 120
    const mask = new Uint8Array(w * h)
    fillDisc(mask, w, h, 60, 60, 44, 1)
    fillDisc(mask, w, h, 60, 60, 20, 0)

    const d = traceMask(mask, w, h)
    const subs = parsePath(d)
    assert.equal(subs.length, 2)

    const areas = subs.map(subpathSignedArea)
    const outer = areas.find((a) => a > 0)
    const hole = areas.find((a) => a < 0)
    assert.ok(outer !== undefined && hole !== undefined, "outer and hole must have opposite winding")

    const expectedOuter = Math.PI * 44 * 44
    const expectedHole = Math.PI * 20 * 20
    assert.ok(Math.abs(outer - expectedOuter) / expectedOuter < 0.01)
    assert.ok(Math.abs(Math.abs(hole) - expectedHole) / expectedHole < 0.02)
})

test("two areas touching diagonally stay separate", () => {
    const w = 40
    const h = 40
    const mask = new Uint8Array(w * h)
    fillRect(mask, w, 5, 5, 15, 15)
    fillRect(mask, w, 15, 15, 25, 25)

    const d = traceMask(mask, w, h)
    const subs = parsePath(d)
    assert.equal(subs.length, 2)
    assert.equal(subpathSignedArea(subs[0]), 100)
    assert.equal(subpathSignedArea(subs[1]), 100)
})

test("area touching the border stays straight along the border", () => {
    const w = 100
    const h = 100
    const mask = new Uint8Array(w * h)
    // Semicircle clipped by the left picture border x = 0
    fillDisc(mask, w, h, 0, 50, 32)

    const d = traceMask(mask, w, h)
    const subs = parsePath(d)
    assert.equal(subs.length, 1)
    assert.equal(subs[0].some((s) => s.cmd === "Q"), true)

    let hasStraightLeftBorder = false
    const sub = subs[0]
    let x0 = sub[0].x
    let y0 = sub[0].y
    for (let i = 1; i < sub.length; i++) {
        const seg = sub[i]
        const x1 = seg.cmd === "Z" ? sub[0].x : seg.x
        const y1 = seg.cmd === "Z" ? sub[0].y : seg.y
        if ((seg.cmd === "L" || seg.cmd === "Z") && x0 === 0 && x1 === 0 && Math.abs(y1 - y0) > 50) {
            hasStraightLeftBorder = true
        }
        x0 = x1
        y0 = y1
    }
    assert.equal(hasStraightLeftBorder, true, "border contact must be a straight edge along x = 0")

    for (const [px, py] of sampleSubpath(sub)) {
        assert.ok(px >= 0 && px <= w && py >= 0 && py <= h, `point (${px}, ${py}) out of bounds`)
    }
})
