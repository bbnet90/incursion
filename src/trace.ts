// Pixel-edge mask tracer producing smooth SVG paths (M, L, Q, Z) for nonzero & evenodd fill

const RDP_TOL = 0.55
const RDP_TOL_SQ = RDP_TOL * RDP_TOL
const CORNER_COS = 0.5 // ~60 deg exterior turn separates sharp corners from smooth arcs
const MAX_CURVE_DEV = 0.45 // Keeps total deviation under 1 px when combined with <0.5 px midpoint cut

function fmt(n: number): string {
    const r = Math.round(n * 100) / 100
    return r === 0 ? "0" : String(r)
}

function growInt32(arr: Int32Array, needed: number): Int32Array<ArrayBuffer> {
    let cap = arr.length
    while (cap < needed) cap <<= 1
    const next = new Int32Array(cap)
    next.set(arr)
    return next
}

function growInt8(arr: Int8Array, needed: number): Int8Array<ArrayBuffer> {
    let cap = arr.length
    while (cap < needed) cap <<= 1
    const next = new Int8Array(cap)
    next.set(arr)
    return next
}

function growUint8(arr: Uint8Array, needed: number): Uint8Array<ArrayBuffer> {
    let cap = arr.length
    while (cap < needed) cap <<= 1
    const next = new Uint8Array(cap)
    next.set(arr)
    return next
}

function growFloat64(arr: Float64Array, needed: number): Float64Array<ArrayBuffer> {
    let cap = arr.length
    while (cap < needed) cap <<= 1
    const next = new Float64Array(cap)
    next.set(arr)
    return next
}

export function traceMask(mask: Uint8Array, w: number, h: number): string {
    if (w <= 0 || h <= 0 || mask.length < w * h) return ""

    const total = w * h
    // Every closed contour (outer or hole) has at least one top-of-filled rightward edge (d = 0)
    const visited = new Uint8Array((total + 7) >> 3)

    // Reusable contour buffers avoid per-pixel allocations across the whole image
    let rawX = new Int32Array(1024)
    let rawY = new Int32Array(1024)
    let rawTurn = new Int8Array(1024)
    let edgeStep = new Uint8Array(1024)
    let edgeBorder = new Uint8Array(1024)
    let rawPin = new Uint8Array(1024)

    let sx = new Float64Array(2048)
    let sy = new Float64Array(2048)
    let sPin = new Uint8Array(2048)
    let sBorderEdge = new Uint8Array(2048)
    let keep = new Uint8Array(2048)

    let stackA = new Int32Array(64)
    let stackB = new Int32Array(64)

    let vIdx = new Int32Array(1024)
    let vCorner = new Uint8Array(1024)
    let tx = new Float64Array(1024)
    let ty = new Float64Array(1024)

    const paths: string[] = []
    const parts: string[] = []

    const rdpRange = (start: number, end: number): void => {
        if (end - start <= 1) return
        let sp = 0
        stackA[sp] = start
        stackB[sp] = end
        sp++

        while (sp > 0) {
            sp--
            const a = stackA[sp]
            const b = stackB[sp]
            if (b - a <= 1) continue

            const ax = sx[a]
            const ay = sy[a]
            const bx = sx[b]
            const by = sy[b]
            const dx = bx - ax
            const dy = by - ay
            const lenSq = dx * dx + dy * dy

            let maxDistSq = -1
            let maxIdx = -1

            for (let j = a + 1; j < b; j++) {
                const px = sx[j] - ax
                const py = sy[j] - ay
                let dSq: number
                if (lenSq === 0) {
                    dSq = px * px + py * py
                } else {
                    const proj = (px * dx + py * dy) / lenSq
                    if (proj <= 0) {
                        dSq = px * px + py * py
                    } else if (proj >= 1) {
                        const qx = sx[j] - bx
                        const qy = sy[j] - by
                        dSq = qx * qx + qy * qy
                    } else {
                        const cross = px * dy - py * dx
                        dSq = (cross * cross) / lenSq
                    }
                }
                if (dSq > maxDistSq) {
                    maxDistSq = dSq
                    maxIdx = j
                }
            }

            if (maxDistSq > RDP_TOL_SQ && maxIdx !== -1) {
                keep[maxIdx] = 1
                if (sp + 2 > stackA.length) {
                    stackA = growInt32(stackA, sp + 2)
                    stackB = growInt32(stackB, sp + 2)
                }
                // Push larger interval first so stack depth stays O(log n)
                if (maxIdx - a >= b - maxIdx) {
                    stackA[sp] = a
                    stackB[sp] = maxIdx
                    sp++
                    stackA[sp] = maxIdx
                    stackB[sp] = b
                    sp++
                } else {
                    stackA[sp] = maxIdx
                    stackB[sp] = b
                    sp++
                    stackA[sp] = a
                    stackB[sp] = maxIdx
                    sp++
                }
            }
        }
    }

    const emitQuadOrLine = (
        x0: number,
        y0: number,
        qx: number,
        qy: number,
        x1: number,
        y1: number,
        dx: number,
        dy: number,
        segLen: number,
        a: number,
        b: number,
        isLast: boolean
    ): void => {
        const crossC = (qx - x0) * dy - (qy - y0) * dx
        const sagitta = (0.5 * Math.abs(crossC)) / segLen
        if (sagitta < 0.04) {
            if (!isLast) parts.push("L" + fmt(x1) + " " + fmt(y1))
            return
        }

        const signC = crossC >= 0 ? 1 : -1
        let maxSame = 0
        let maxChord = 0
        const invLenSq = 1 / (segLen * segLen)

        for (let j = a + 1; j < b; j++) {
            const px = sx[j] - x0
            const py = sy[j] - y0
            const sd = (px * dy - py * dx) / segLen
            const absSd = Math.abs(sd)
            if (absSd > maxChord) maxChord = absSd
            const same = sd * signC
            if (same > maxSame) maxSame = same
        }

        // Straight runs between curves should stay ruler-straight instead of wobbling
        if (b > a + 1 && maxChord < 0.08) {
            if (!isLast) parts.push("L" + fmt(x1) + " " + fmt(y1))
            return
        }

        const maxSagitta = maxSame + MAX_CURVE_DEV
        let cx = qx
        let cy = qy
        if (sagitta > maxSagitta) {
            const mx = (x0 + x1) * 0.5
            const my = (y0 + y1) * 0.5
            const scale = maxSagitta / sagitta
            cx = mx + (qx - mx) * scale
            cy = my + (qy - my) * scale
        }

        let maxQuadErr = 0
        for (let j = a + 1; j < b; j++) {
            let u = ((sx[j] - x0) * dx + (sy[j] - y0) * dy) * invLenSq
            if (u < 0) u = 0
            else if (u > 1) u = 1
            const om = 1 - u
            const bx = om * om * x0 + 2 * om * u * cx + u * u * x1
            const by = om * om * y0 + 2 * om * u * cy + u * u * y1
            const err = Math.hypot(sx[j] - bx, sy[j] - by)
            if (err > maxQuadErr) maxQuadErr = err
        }

        if (maxQuadErr > MAX_CURVE_DEV && maxChord < maxQuadErr) {
            if (!isLast) parts.push("L" + fmt(x1) + " " + fmt(y1))
        } else {
            parts.push("Q" + fmt(cx) + " " + fmt(cy) + " " + fmt(x1) + " " + fmt(y1))
        }
    }

    for (let y = 0; y < h; y++) {
        const rowOff = y * w
        for (let x = 0; x < w; x++) {
            const idx = rowOff + x
            if (mask[idx] === 0) continue
            if (y > 0 && mask[idx - w] !== 0) continue
            if ((visited[idx >> 3] & (1 << (idx & 7))) !== 0) continue

            // Stage 1: trace closed pixel-edge loop with filled on the right (CW outer, CCW hole)
            let cx = x
            let cy = y
            let dir = 0 // 0=R, 1=D, 2=L, 3=U
            let rawLen = 0

            do {
                let nextDir: number
                let turn: number

                if (dir === 0) {
                    const vBit = cy * w + cx
                    visited[vBit >> 3] |= 1 << (vBit & 7)
                    cx++
                    // Turning right when aheadRight is empty keeps diagonal neighbours disconnected
                    const aheadRight = cx < w && mask[cy * w + cx] !== 0
                    if (!aheadRight) {
                        nextDir = 1
                        turn = 1
                    } else if (cy > 0 && mask[(cy - 1) * w + cx] !== 0) {
                        nextDir = 3
                        turn = -1
                    } else {
                        nextDir = 0
                        turn = 0
                    }
                } else if (dir === 1) {
                    cy++
                    const aheadRight = cy < h && mask[cy * w + cx - 1] !== 0
                    if (!aheadRight) {
                        nextDir = 2
                        turn = 1
                    } else if (cx < w && mask[cy * w + cx] !== 0) {
                        nextDir = 0
                        turn = -1
                    } else {
                        nextDir = 1
                        turn = 0
                    }
                } else if (dir === 2) {
                    cx--
                    const aheadRight = cx > 0 && mask[(cy - 1) * w + cx - 1] !== 0
                    if (!aheadRight) {
                        nextDir = 3
                        turn = 1
                    } else if (cy < h && mask[cy * w + cx - 1] !== 0) {
                        nextDir = 1
                        turn = -1
                    } else {
                        nextDir = 2
                        turn = 0
                    }
                } else {
                    cy--
                    const aheadRight = cy > 0 && mask[(cy - 1) * w + cx] !== 0
                    if (!aheadRight) {
                        nextDir = 0
                        turn = 1
                    } else if (cx > 0 && mask[(cy - 1) * w + cx - 1] !== 0) {
                        nextDir = 2
                        turn = -1
                    } else {
                        nextDir = 3
                        turn = 0
                    }
                }

                if (turn !== 0) {
                    if (rawLen >= rawX.length) {
                        rawX = growInt32(rawX, rawLen + 1)
                        rawY = growInt32(rawY, rawLen + 1)
                        rawTurn = growInt8(rawTurn, rawLen + 1)
                    }
                    rawX[rawLen] = cx
                    rawY[rawLen] = cy
                    rawTurn[rawLen] = turn
                    rawLen++
                }
                dir = nextDir
            } while (cx !== x || cy !== y || dir !== 0)

            // Skip contours with fewer than 4 pixels of area (|2 * area| < 8)
            let area2 = 0
            let prevX = rawX[rawLen - 1]
            let prevY = rawY[rawLen - 1]
            for (let i = 0; i < rawLen; i++) {
                const curX = rawX[i]
                const curY = rawY[i]
                area2 += prevX * curY - curX * prevY
                prevX = curX
                prevY = curY
            }
            if (Math.abs(area2) < 8) continue

            // Stage 2: de-staircase by replacing 1-px S-step corners with edge midpoints (<0.5 px shift)
            if (rawLen > edgeStep.length) {
                edgeStep = growUint8(edgeStep, rawLen)
                edgeBorder = growUint8(edgeBorder, rawLen)
                rawPin = growUint8(rawPin, rawLen)
            }

            for (let k = 0; k < rawLen; k++) {
                const k1 = k + 1 < rawLen ? k + 1 : 0
                const x0 = rawX[k]
                const y0 = rawY[k]
                const x1 = rawX[k1]
                const y1 = rawY[k1]
                const onBorder = (x0 === 0 && x1 === 0) || (x0 === w && x1 === w) || (y0 === 0 && y1 === 0) || (y0 === h && y1 === h)
                edgeBorder[k] = onBorder ? 1 : 0
                const runLen = Math.abs(x1 - x0) + Math.abs(y1 - y0)
                // Only alternating-turn 1-px runs are staircases; U-turns on thin bars stay sharp
                edgeStep[k] = !onBorder && runLen === 1 && rawTurn[k] !== rawTurn[k1] ? 1 : 0
            }

            for (let k = 0; k < rawLen; k++) {
                const km1 = k === 0 ? rawLen - 1 : k - 1
                if ((edgeBorder[km1] | edgeBorder[k]) !== 0) {
                    rawPin[k] = 2 // Border vertex stays pinned on the picture edge
                } else if (edgeStep[km1] === 0 && edgeStep[k] === 0) {
                    rawPin[k] = 1 // True rectilinear corner stays exact
                } else {
                    rawPin[k] = 0
                }
            }

            const maxS = rawLen * 2 + 2
            if (maxS > sx.length) {
                sx = growFloat64(sx, maxS)
                sy = growFloat64(sy, maxS)
                sPin = growUint8(sPin, maxS)
                sBorderEdge = growUint8(sBorderEdge, maxS)
            }

            let sLen = 0
            for (let k = 0; k < rawLen; k++) {
                const k1 = k + 1 < rawLen ? k + 1 : 0
                const pk = rawPin[k]
                if (pk !== 0) {
                    sx[sLen] = rawX[k]
                    sy[sLen] = rawY[k]
                    sPin[sLen] = pk
                    sBorderEdge[sLen] = edgeBorder[k]
                    sLen++
                }
                if (pk === 0 || rawPin[k1] === 0) {
                    sx[sLen] = (rawX[k] + rawX[k1]) * 0.5
                    sy[sLen] = (rawY[k] + rawY[k1]) * 0.5
                    sPin[sLen] = 0
                    sBorderEdge[sLen] = 0
                    sLen++
                }
            }

            // Stage 3: linearize closed loop and run iterative RDP between anchor vertices
            let firstPin = -1
            for (let i = 0; i < sLen; i++) {
                if (sPin[i] !== 0) {
                    firstPin = i
                    break
                }
            }

            let start0 = firstPin
            if (start0 < 0) {
                // Split unpinned loops at an extreme hull vertex so no seam corner is invented
                start0 = 0
                for (let i = 1; i < sLen; i++) {
                    if (sx[i] < sx[start0] || (sx[i] === sx[start0] && sy[i] < sy[start0])) {
                        start0 = i
                    }
                }
            }

            const linEnd = sLen + start0
            const linNeeded = linEnd + 1
            if (linNeeded > sx.length) {
                sx = growFloat64(sx, linNeeded)
                sy = growFloat64(sy, linNeeded)
                sPin = growUint8(sPin, linNeeded)
                sBorderEdge = growUint8(sBorderEdge, linNeeded)
            }
            if (linNeeded > keep.length) {
                keep = growUint8(keep, linNeeded)
            }

            for (let i = 0; i <= start0; i++) {
                sx[sLen + i] = sx[i]
                sy[sLen + i] = sy[i]
                sPin[sLen + i] = sPin[i]
                sBorderEdge[sLen + i] = sBorderEdge[i]
            }
            keep.fill(0, start0, linNeeded)

            if (firstPin >= 0) {
                let prevPin = start0
                keep[start0] = 1
                for (let i = start0 + 1; i <= linEnd; i++) {
                    if (sPin[i] !== 0) {
                        keep[i] = 1
                        if (i > prevPin + 1) rdpRange(prevPin, i)
                        prevPin = i
                    }
                }
            } else {
                let farIdx = start0 + 1
                let maxD2 = -1
                const ox = sx[start0]
                const oy = sy[start0]
                for (let i = start0 + 1; i < linEnd; i++) {
                    const ddx = sx[i] - ox
                    const ddy = sy[i] - oy
                    const d2 = ddx * ddx + ddy * ddy
                    if (d2 > maxD2) {
                        maxD2 = d2
                        farIdx = i
                    }
                }
                keep[start0] = 1
                keep[farIdx] = 1
                keep[linEnd] = 1
                rdpRange(start0, farIdx)
                rdpRange(farIdx, linEnd)
            }

            let m = 0
            if (sLen + 1 > vIdx.length) {
                vIdx = growInt32(vIdx, sLen + 1)
            }
            for (let i = start0; i < linEnd; i++) {
                if (keep[i] !== 0) {
                    vIdx[m] = i
                    m++
                }
            }
            if (m < 3) continue
            vIdx[m] = linEnd

            // Stage 4: classify corners and compute exact circumcircle tangents for smooth vertices
            if (m > vCorner.length) {
                vCorner = growUint8(vCorner, m)
                tx = growFloat64(tx, m)
                ty = growFloat64(ty, m)
            }

            for (let i = 0; i < m; i++) {
                const im1 = i === 0 ? m - 1 : i - 1
                const ip1 = i + 1 < m ? i + 1 : 0
                const ia = vIdx[im1]
                const ib = vIdx[i]
                const ic = vIdx[ip1]

                const dx0 = sx[ib] - sx[ia]
                const dy0 = sy[ib] - sy[ia]
                const len0 = Math.hypot(dx0, dy0)
                const dx1 = sx[ic] - sx[ib]
                const dy1 = sy[ic] - sy[ib]
                const len1 = Math.hypot(dx1, dy1)

                if (len0 < 1e-9 || len1 < 1e-9) {
                    vCorner[i] = 1
                    tx[i] = 1
                    ty[i] = 0
                    continue
                }

                const u0x = dx0 / len0
                const u0y = dy0 / len0
                const u1x = dx1 / len1
                const u1y = dy1 / len1
                const dot = u0x * u1x + u0y * u1y
                const pin = sPin[ib]

                if (pin === 1 || dot < CORNER_COS) {
                    vCorner[i] = 1
                    tx[i] = 0
                    ty[i] = 0
                    continue
                }

                vCorner[i] = 0
                const prevBorder = vIdx[im1] + 1 === vIdx[im1 + 1] && sBorderEdge[vIdx[im1]] !== 0
                const nextBorder = vIdx[i] + 1 === vIdx[i + 1] && sBorderEdge[vIdx[i]] !== 0

                if (prevBorder && !nextBorder) {
                    tx[i] = u0x
                    ty[i] = u0y
                } else if (nextBorder && !prevBorder) {
                    tx[i] = u1x
                    ty[i] = u1y
                } else {
                    // Inverse-chord weighting gives the exact tangent to the circle through the 3 points
                    const gx = len1 * u0x + len0 * u1x
                    const gy = len1 * u0y + len0 * u1y
                    const gLen = Math.hypot(gx, gy)
                    if (gLen > 1e-9) {
                        tx[i] = gx / gLen
                        ty[i] = gy / gLen
                    } else {
                        tx[i] = u0x
                        ty[i] = u0y
                    }
                }
            }

            // Stage 5: emit SVG commands (absolute M, L, Q, Z)
            parts.length = 0
            parts.push("M" + fmt(sx[vIdx[0]]) + " " + fmt(sy[vIdx[0]]))

            for (let i = 0; i < m; i++) {
                const a = vIdx[i]
                const b = vIdx[i + 1]
                const ip1 = i + 1 < m ? i + 1 : 0
                const isLast = i === m - 1

                const x0 = sx[a]
                const y0 = sy[a]
                const x1 = sx[b]
                const y1 = sy[b]
                const dx = x1 - x0
                const dy = y1 - y0
                const segLen = Math.hypot(dx, dy)
                if (segLen < 1e-9) continue

                const isBorderSeg = b === a + 1 && sBorderEdge[a] !== 0
                const c0 = vCorner[i] !== 0
                const c1 = vCorner[ip1] !== 0

                if (isBorderSeg || (c0 && c1)) {
                    if (!isLast) parts.push("L" + fmt(x1) + " " + fmt(y1))
                    continue
                }

                if (!c0 && !c1) {
                    const t0x = tx[i]
                    const t0y = ty[i]
                    const t1x = tx[ip1]
                    const t1y = ty[ip1]
                    const det = t0x * t1y - t0y * t1x
                    let handled = false

                    if (Math.abs(det) > 1e-6) {
                        const s = (dx * t1y - dy * t1x) / det
                        const t = (t0x * dy - t0y * dx) / det
                        if (s > 0 && t > 0 && s < 0.85 * segLen && t < 0.85 * segLen) {
                            emitQuadOrLine(x0, y0, x0 + s * t0x, y0 + s * t0y, x1, y1, dx, dy, segLen, a, b, isLast)
                            handled = true
                        }
                    }

                    if (!handled) {
                        // Inflection segment: split into a C1 bi-quadratic bounded within MAX_CURVE_DEV
                        const sin0 = Math.abs(t0x * dy - t0y * dx) / segLen
                        const sin1 = Math.abs(t1x * dy - t1y * dx) / segLen
                        const maxSin = Math.max(sin0, sin1)
                        let maxChord = 0
                        for (let j = a + 1; j < b; j++) {
                            const d = Math.abs((sx[j] - x0) * dy - (sy[j] - y0) * dx) / segLen
                            if (d > maxChord) maxChord = d
                        }

                        if (maxSin < 0.05 || (b > a + 1 && maxChord < 0.08)) {
                            if (!isLast) parts.push("L" + fmt(x1) + " " + fmt(y1))
                        } else {
                            const alpha = Math.min(segLen * 0.25, MAX_CURVE_DEV / maxSin)
                            if (alpha * maxSin < 0.08) {
                                if (!isLast) parts.push("L" + fmt(x1) + " " + fmt(y1))
                            } else {
                                const c1x = x0 + alpha * t0x
                                const c1y = y0 + alpha * t0y
                                const c2x = x1 - alpha * t1x
                                const c2y = y1 - alpha * t1y
                                const mx = (c1x + c2x) * 0.5
                                const my = (c1y + c2y) * 0.5
                                parts.push("Q" + fmt(c1x) + " " + fmt(c1y) + " " + fmt(mx) + " " + fmt(my))
                                parts.push("Q" + fmt(c2x) + " " + fmt(c2y) + " " + fmt(x1) + " " + fmt(y1))
                            }
                        }
                    }
                } else if (!c0) {
                    const t0x = tx[i]
                    const t0y = ty[i]
                    const cosT = (dx * t0x + dy * t0y) / segLen
                    if (cosT > 0.35) {
                        const s = Math.min((segLen * 0.5) / cosT, 0.85 * segLen)
                        emitQuadOrLine(x0, y0, x0 + s * t0x, y0 + s * t0y, x1, y1, dx, dy, segLen, a, b, isLast)
                    } else if (!isLast) {
                        parts.push("L" + fmt(x1) + " " + fmt(y1))
                    }
                } else {
                    const t1x = tx[ip1]
                    const t1y = ty[ip1]
                    const cosT = (dx * t1x + dy * t1y) / segLen
                    if (cosT > 0.35) {
                        const t = Math.min((segLen * 0.5) / cosT, 0.85 * segLen)
                        emitQuadOrLine(x0, y0, x1 - t * t1x, y1 - t * t1y, x1, y1, dx, dy, segLen, a, b, isLast)
                    } else if (!isLast) {
                        parts.push("L" + fmt(x1) + " " + fmt(y1))
                    }
                }
            }

            parts.push("Z")
            paths.push(parts.join(""))
        }
    }

    return paths.join(" ")
}
