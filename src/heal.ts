// Pure, deterministic spot healing: copies the best nearby patch and blends the border difference inward.

const MAX_BOX = 900
const COARSE_MAX = 64

function clampByte(v: number): number {
    return v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
}

interface Box { x0: number; y0: number; x1: number; y1: number }

function maskBox(mask: Uint8Array, w: number, h: number): Box | null {
    let x0 = w, y0 = h, x1 = -1, y1 = -1
    for (let y = 0; y < h; y++) {
        const row = y * w
        for (let x = 0; x < w; x++) {
            if (mask[row + x]) {
                if (x < x0) x0 = x
                if (x > x1) x1 = x
                if (y < y0) y0 = y
                if (y > y1) y1 = y
            }
        }
    }
    return x1 < 0 ? null : { x0, y0, x1, y1 }
}

// Spread the colour difference at the border into the hole.
function relaxGrid(
    w: number, h: number,
    fixed: Uint8Array,
    dR: Float32Array, dG: Float32Array, dB: Float32Array,
    iters: number, omega: number,
): void {
    const inv = 0.25
    const oneMinus = 1 - omega
    for (let it = 0; it < iters; it++) {
        for (let y = 1; y < h - 1; y++) {
            const row = y * w
            for (let x = 1; x < w - 1; x++) {
                const i = row + x
                if (fixed[i]) continue
                const tR = (dR[i - 1] + dR[i + 1] + dR[i - w] + dR[i + w]) * inv
                const tG = (dG[i - 1] + dG[i + 1] + dG[i - w] + dG[i + w]) * inv
                const tB = (dB[i - 1] + dB[i + 1] + dB[i - w] + dB[i + w]) * inv
                dR[i] = oneMinus * dR[i] + omega * tR
                dG[i] = oneMinus * dG[i] + omega * tG
                dB[i] = oneMinus * dB[i] + omega * tB
            }
        }
    }
}

function solveDelta(
    w: number, h: number,
    hole: Uint8Array,
    fixed: Uint8Array,
    dR: Float32Array, dG: Float32Array, dB: Float32Array,
): void {
    const maxDim = Math.max(w, h)
    if (maxDim > COARSE_MAX) {
        const cw = Math.max(3, Math.ceil(w / 2))
        const ch = Math.max(3, Math.ceil(h / 2))
        const cLen = cw * ch
        const cHole = new Uint8Array(cLen)
        const cFixed = new Uint8Array(cLen)
        const cR = new Float32Array(cLen)
        const cG = new Float32Array(cLen)
        const cB = new Float32Array(cLen)
        for (let cy = 0; cy < ch; cy++) {
            const y0 = cy * 2
            const y1 = Math.min(h - 1, y0 + 1)
            for (let cx = 0; cx < cw; cx++) {
                const x0 = cx * 2
                const x1 = Math.min(w - 1, x0 + 1)
                let cnt = 0, sR = 0, sG = 0, sB = 0, anyHole = 0
                for (let y = y0; y <= y1; y++) {
                    for (let x = x0; x <= x1; x++) {
                        const i = y * w + x
                        if (hole[i]) anyHole = 1
                        else if (fixed[i]) {
                            cnt++
                            sR += dR[i]; sG += dG[i]; sB += dB[i]
                        }
                    }
                }
                const ci = cy * cw + cx
                if (cnt > 0) {
                    cFixed[ci] = 1
                    cR[ci] = sR / cnt
                    cG[ci] = sG / cnt
                    cB[ci] = sB / cnt
                } else if (anyHole && cx > 0 && cx < cw - 1 && cy > 0 && cy < ch - 1) {
                    cHole[ci] = 1
                } else {
                    cFixed[ci] = 1
                }
            }
        }
        solveDelta(cw, ch, cHole, cFixed, cR, cG, cB)
        // Upsample coarse solution as the starting guess for masked pixels only.
        for (let y = 1; y < h - 1; y++) {
            const fy = Math.min(ch - 1, y * 0.5)
            const y0 = Math.floor(fy), y1 = Math.min(ch - 1, y0 + 1), ty = fy - y0
            for (let x = 1; x < w - 1; x++) {
                const i = y * w + x
                if (fixed[i]) continue
                const fx = Math.min(cw - 1, x * 0.5)
                const x0 = Math.floor(fx), x1 = Math.min(cw - 1, x0 + 1), tx = fx - x0
                const i00 = y0 * cw + x0, i10 = y0 * cw + x1
                const i01 = y1 * cw + x0, i11 = y1 * cw + x1
                const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty)
                const w01 = (1 - tx) * ty, w11 = tx * ty
                dR[i] = cR[i00] * w00 + cR[i10] * w10 + cR[i01] * w01 + cR[i11] * w11
                dG[i] = cG[i00] * w00 + cG[i10] * w10 + cG[i01] * w01 + cG[i11] * w11
                dB[i] = cB[i00] * w00 + cB[i10] * w10 + cB[i01] * w01 + cB[i11] * w11
            }
        }
        relaxGrid(w, h, fixed, dR, dG, dB, 100, 1.5)
    } else {
        relaxGrid(w, h, fixed, dR, dG, dB, 400, 1.65)
    }
}

function healRegion(data: Uint8ClampedArray, w: number, h: number, hole: Uint8Array): void {
    const hb = maskBox(hole, w, h)
    if (!hb) return
    const hw = hb.x1 - hb.x0 + 1
    const hh = hb.y1 - hb.y0 + 1
    const total = w * h

    // A pixel is valid source/border material when not in the hole and not transparent.
    const valid = new Uint8Array(total)
    for (let i = 0; i < total; i++) {
        if (!hole[i] && data[i * 4 + 3] > 0) valid[i] = 1
    }

    // Collect the immediate boundary ring around the hole and hole indices.
    const ring: number[] = []
    const holes: number[] = []
    const ringSet = new Uint8Array(total)
    for (let y = Math.max(0, hb.y0 - 2); y <= Math.min(h - 1, hb.y1 + 2); y++) {
        for (let x = Math.max(0, hb.x0 - 2); x <= Math.min(w - 1, hb.x1 + 2); x++) {
            const i = y * w + x
            if (hole[i]) {
                holes.push(i)
                continue
            }
            if (!valid[i]) continue
            let near = false
            for (let dy = -2; dy <= 2 && !near; dy++) {
                const ny = y + dy
                if (ny < 0 || ny >= h) continue
                for (let dx = -2; dx <= 2; dx++) {
                    const nx = x + dx
                    if (nx < 0 || nx >= w) continue
                    if (hole[ny * w + nx]) { near = true; break }
                }
            }
            if (near) {
                ring.push(i)
                ringSet[i] = 1
            }
        }
    }
    if (!ring.length || !holes.length) return

    // Subsample deterministically so large strokes compare quickly.
    const ringStep = Math.max(1, Math.floor(ring.length / 160))
    const sampleRing: number[] = []
    let rMeanR = 0, rMeanG = 0, rMeanB = 0
    for (let k = 0; k < ring.length; k += ringStep) {
        const i = ring[k]
        sampleRing.push(i)
        const p = i * 4
        rMeanR += data[p]; rMeanG += data[p + 1]; rMeanB += data[p + 2]
    }
    const rCount = sampleRing.length
    rMeanR /= rCount; rMeanG /= rCount; rMeanB /= rCount

    const holeStep = Math.max(1, Math.floor(holes.length / 200))
    const sampleHole: number[] = []
    for (let k = 0; k < holes.length; k += holeStep) sampleHole.push(holes[k])

    // Search deterministic nearby offsets in 12 directions at several distances.
    const maxDim = Math.max(hw, hh)
    const minDist = Math.max(3, Math.round(maxDim * 0.55))
    const maxDist = Math.max(minDist + 4, Math.min(Math.max(w, h), Math.round(maxDim * 2.2)))
    const distStep = Math.max(2, Math.round((maxDist - minDist) / 6))
    let bestOx = 0, bestOy = 0, bestScore = Infinity, found = false

    const consider = (ox: number, oy: number): void => {
        // Every sampled hole pixel must land on valid known pixels.
        let ok = true
        for (let k = 0; k < sampleHole.length; k++) {
            const i = sampleHole[k]
            const x = (i % w) + ox
            const y = ((i / w) | 0) + oy
            if (x < 0 || x >= w || y < 0 || y >= h || !valid[y * w + x]) { ok = false; break }
        }
        if (!ok) return

        // Also verify the whole hole bbox extremes stay inside bounds.
        if (hb.x0 + ox < 0 || hb.x1 + ox >= w || hb.y0 + oy < 0 || hb.y1 + oy >= h) return

        // Compare ring pixels with mean-subtracted SSD so lighting shifts blend smoothly.
        let sMeanR = 0, sMeanG = 0, sMeanB = 0, compared = 0
        for (let k = 0; k < rCount; k++) {
            const i = sampleRing[k]
            const x = (i % w) + ox
            const y = ((i / w) | 0) + oy
            if (x < 0 || x >= w || y < 0 || y >= h || !valid[y * w + x]) continue
            const p = (y * w + x) * 4
            sMeanR += data[p]; sMeanG += data[p + 1]; sMeanB += data[p + 2]
            compared++
        }
        if (compared < Math.max(4, rCount * 0.5)) return
        sMeanR /= compared; sMeanG /= compared; sMeanB /= compared

        let ssd = 0
        for (let k = 0; k < rCount; k++) {
            const i = sampleRing[k]
            const x = (i % w) + ox
            const y = ((i / w) | 0) + oy
            if (x < 0 || x >= w || y < 0 || y >= h || !valid[y * w + x]) continue
            const sp = (y * w + x) * 4
            const rp = i * 4
            const dr = (data[rp] - rMeanR) - (data[sp] - sMeanR)
            const dg = (data[rp + 1] - rMeanG) - (data[sp + 1] - sMeanG)
            const db = (data[rp + 2] - rMeanB) - (data[sp + 2] - sMeanB)
            ssd += dr * dr + dg * dg + db * db
        }
        const score = ssd / compared + Math.hypot(ox, oy) * 0.05
        if (score < bestScore) {
            bestScore = score
            bestOx = ox
            bestOy = oy
            found = true
        }
    }
    for (let dist = minDist; dist <= maxDist; dist += distStep) {
        for (let a = 0; a < 24; a++) {
            const angle = (a / 24) * Math.PI * 2
            consider(Math.round(Math.cos(angle) * dist), Math.round(Math.sin(angle) * dist))
        }
    }
    // Then look closer around the best place, so that stripes and edges meet.
    for (let step = Math.ceil(distStep / 2); found && step >= 1; step = step > 1 ? Math.ceil(step / 2) : 0) {
        const cx = bestOx, cy = bestOy
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx || dy) consider(cx + dx * step, cy + dy * step)
    }

    // Build patch RGB buffer and border colour differences for Laplace blending.
    const pad = 1
    const gx0 = Math.max(0, hb.x0 - pad)
    const gy0 = Math.max(0, hb.y0 - pad)
    const gx1 = Math.min(w - 1, hb.x1 + pad)
    const gy1 = Math.min(h - 1, hb.y1 + pad)
    const gw = gx1 - gx0 + 1
    const gh = gy1 - gy0 + 1
    const gLen = gw * gh

    const gHole = new Uint8Array(gLen)
    const gFixed = new Uint8Array(gLen)
    const pR = new Float32Array(gLen)
    const pG = new Float32Array(gLen)
    const pB = new Float32Array(gLen)
    const dR = new Float32Array(gLen)
    const dG = new Float32Array(gLen)
    const dB = new Float32Array(gLen)

    let bSumR = 0, bSumG = 0, bSumB = 0, bCnt = 0
    for (let gy = 0; gy < gh; gy++) {
        const y = gy0 + gy
        for (let gx = 0; gx < gw; gx++) {
            const x = gx0 + gx
            const i = y * w + x
            const gi = gy * gw + gx
            const p = i * 4
            if (hole[i]) {
                gHole[gi] = 1
                if (found) {
                    const sx = x + bestOx, sy = y + bestOy
                    if (sx >= 0 && sx < w && sy >= 0 && sy < h && valid[sy * w + sx]) {
                        const sp = (sy * w + sx) * 4
                        pR[gi] = data[sp]; pG[gi] = data[sp + 1]; pB[gi] = data[sp + 2]
                    } else {
                        pR[gi] = rMeanR; pG[gi] = rMeanG; pB[gi] = rMeanB
                    }
                } else {
                    pR[gi] = rMeanR; pG[gi] = rMeanG; pB[gi] = rMeanB
                }
            } else {
                gFixed[gi] = 1
                if (valid[i]) {
                    let sr = rMeanR, sg = rMeanG, sb = rMeanB
                    if (found) {
                        const sx = x + bestOx, sy = y + bestOy
                        if (sx >= 0 && sx < w && sy >= 0 && sy < h && valid[sy * w + sx]) {
                            const sp = (sy * w + sx) * 4
                            sr = data[sp]; sg = data[sp + 1]; sb = data[sp + 2]
                        }
                    }
                    pR[gi] = sr; pG[gi] = sg; pB[gi] = sb
                    dR[gi] = data[p] - sr
                    dG[gi] = data[p + 1] - sg
                    dB[gi] = data[p + 2] - sb
                    if (ringSet[i]) {
                        bSumR += dR[gi]; bSumG += dG[gi]; bSumB += dB[gi]; bCnt++
                    }
                } else {
                    // Transparent borders must not pull black into the healed area.
                    pR[gi] = rMeanR; pG[gi] = rMeanG; pB[gi] = rMeanB
                }
            }
        }
    }

    // Seed hole differences with the mean border difference for fast, uniform convergence.
    const avgR = bCnt ? bSumR / bCnt : 0
    const avgG = bCnt ? bSumG / bCnt : 0
    const avgB = bCnt ? bSumB / bCnt : 0
    for (let gi = 0; gi < gLen; gi++) {
        if (!gFixed[gi]) {
            dR[gi] = avgR; dG[gi] = avgG; dB[gi] = avgB
        }
    }

    // Pixels right on the outer edge of the image cannot relax across a missing neighbour.
    for (let gy = 0; gy < gh; gy++) {
        gFixed[gy * gw] = 1
        gFixed[gy * gw + gw - 1] = 1
    }
    for (let gx = 0; gx < gw; gx++) {
        gFixed[gx] = 1
        gFixed[(gh - 1) * gw + gx] = 1
    }

    // Invalid (transparent) pixels should copy from valid neighbours instead of zero.
    for (let gy = 1; gy < gh - 1; gy++) {
        for (let gx = 1; gx < gw - 1; gx++) {
            const x = gx0 + gx, y = gy0 + gy
            const i = y * w + x
            const gi = gy * gw + gx
            if (!hole[i] && !valid[i]) {
                dR[gi] = avgR; dG[gi] = avgG; dB[gi] = avgB
            }
        }
    }

    solveDelta(gw, gh, gHole, gFixed, dR, dG, dB)

    // Write healed pixels back, leaving alpha and unmasked pixels untouched.
    for (let gy = 0; gy < gh; gy++) {
        const y = gy0 + gy
        for (let gx = 0; gx < gw; gx++) {
            const x = gx0 + gx
            const i = y * w + x
            if (!hole[i]) continue
            const gi = gy * gw + gx
            const p = i * 4
            if (data[p + 3] === 0) continue
            data[p] = clampByte(pR[gi] + dR[gi])
            data[p + 1] = clampByte(pG[gi] + dG[gi])
            data[p + 2] = clampByte(pB[gi] + dB[gi])
        }
    }
}

/**
 * Inpaint the pixels where mask[i] > 0 so they match their surroundings.
 * Modifies pixels in place. Deterministic: never uses Math.random.
 */
export function heal(pixels: ImageData, mask: Uint8Array): void {
    const w = pixels.width
    const h = pixels.height
    const data = pixels.data
    if (!w || !h || mask.length !== w * h) return

    const mb = maskBox(mask, w, h)
    if (!mb) return
    const mw = mb.x1 - mb.x0 + 1
    const mh = mb.y1 - mb.y0 + 1
    const margin = Math.max(20, Math.round(Math.max(mw, mh) * 1.6))
    const x0 = Math.max(0, mb.x0 - margin)
    const y0 = Math.max(0, mb.y0 - margin)
    const x1 = Math.min(w - 1, mb.x1 + margin)
    const y1 = Math.min(h - 1, mb.y1 + margin)
    const rw = x1 - x0 + 1
    const rh = y1 - y0 + 1

    const maxSide = Math.max(rw, rh)
    if (maxSide <= MAX_BOX) {
        const sub = new Uint8ClampedArray(rw * rh * 4)
        const subMask = new Uint8Array(rw * rh)
        for (let y = 0; y < rh; y++) {
            const srcRow = (y0 + y) * w + x0
            const dstRow = y * rw
            sub.set(data.subarray(srcRow * 4, (srcRow + rw) * 4), dstRow * 4)
            for (let x = 0; x < rw; x++) {
                if (mask[srcRow + x] && data[(srcRow + x) * 4 + 3] > 0) subMask[dstRow + x] = 1
            }
        }
        healRegion(sub, rw, rh, subMask)
        for (let y = 0; y < rh; y++) {
            const dstRow = (y0 + y) * w + x0
            const srcRow = y * rw
            for (let x = 0; x < rw; x++) {
                if (!subMask[srcRow + x]) continue
                const sp = (srcRow + x) * 4
                const dp = (dstRow + x) * 4
                data[dp] = sub[sp]
                data[dp + 1] = sub[sp + 1]
                data[dp + 2] = sub[sp + 2]
            }
        }
        return
    }

    // Work on a reduced grid when the box is very large.
    const ratio = MAX_BOX / maxSide
    const sw = Math.max(3, Math.round(rw * ratio))
    const sh = Math.max(3, Math.round(rh * ratio))
    const small = new Uint8ClampedArray(sw * sh * 4)
    const smallMask = new Uint8Array(sw * sh)
    for (let sy = 0; sy < sh; sy++) {
        const iy0 = y0 + Math.floor((sy * rh) / sh)
        const iy1 = Math.min(y1, y0 + Math.max(Math.floor((sy * rh) / sh), Math.floor(((sy + 1) * rh) / sh) - 1))
        for (let sx = 0; sx < sw; sx++) {
            const ix0 = x0 + Math.floor((sx * rw) / sw)
            const ix1 = Math.min(x1, x0 + Math.max(Math.floor((sx * rw) / sw), Math.floor(((sx + 1) * rw) / sw) - 1))
            let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0, masked = 0
            for (let iy = iy0; iy <= iy1; iy++) {
                for (let ix = ix0; ix <= ix1; ix++) {
                    const p = (iy * w + ix) * 4
                    sr += data[p]; sg += data[p + 1]; sb += data[p + 2]; sa += data[p + 3]
                    if (mask[iy * w + ix] && data[p + 3] > 0) masked = 1
                    cnt++
                }
            }
            const sp = (sy * sw + sx) * 4
            small[sp] = Math.round(sr / cnt)
            small[sp + 1] = Math.round(sg / cnt)
            small[sp + 2] = Math.round(sb / cnt)
            small[sp + 3] = Math.round(sa / cnt)
            if (masked && small[sp + 3] > 0) smallMask[sy * sw + sx] = 1
        }
    }

    healRegion(small, sw, sh, smallMask)

    // Bilinearly upsample healed pixels back onto masked positions only.
    for (let y = 0; y < rh; y++) {
        const fy = ((y + 0.5) * sh) / rh - 0.5
        const sy0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)))
        const sy1 = Math.min(sh - 1, sy0 + 1)
        const ty = Math.max(0, Math.min(1, fy - sy0))
        for (let x = 0; x < rw; x++) {
            const idx = (y0 + y) * w + (x0 + x)
            if (!mask[idx]) continue
            const dp = idx * 4
            if (data[dp + 3] === 0) continue
            const fx = ((x + 0.5) * sw) / rw - 0.5
            const sx0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)))
            const sx1 = Math.min(sw - 1, sx0 + 1)
            const tx = Math.max(0, Math.min(1, fx - sx0))
            const p00 = (sy0 * sw + sx0) * 4, p10 = (sy0 * sw + sx1) * 4
            const p01 = (sy1 * sw + sx0) * 4, p11 = (sy1 * sw + sx1) * 4
            const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty)
            const w01 = (1 - tx) * ty, w11 = tx * ty
            data[dp] = clampByte(small[p00] * w00 + small[p10] * w10 + small[p01] * w01 + small[p11] * w11)
            data[dp + 1] = clampByte(small[p00 + 1] * w00 + small[p10 + 1] * w10 + small[p01 + 1] * w01 + small[p11 + 1] * w11)
            data[dp + 2] = clampByte(small[p00 + 2] * w00 + small[p10 + 2] * w10 + small[p01 + 2] * w01 + small[p11 + 2] * w11)
        }
    }
}
