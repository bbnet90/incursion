// Tone lookup-table filter (blacks, whites, midtones, shadows, highlights and curve)
// plus pure helpers for temperature and sharpness matrices.
import { classRegistry, filters } from "fabric"
import type { T2DPipelineState, TMatColorMatrix, TWebGLPipelineState, TWebGLUniformLocationMap } from "fabric"

export type Curve = [number, number, number]
export type ToneProps = {
    blacks: number
    whites: number
    midtones: number
    shadows: number
    highlights: number
    curve: Curve
}

export const DEFAULT_CURVE: Curve = [0.25, 0.5, 0.75]

export const safeNum = (v: unknown, min: number, max: number, fallback = 0): number =>
    typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fallback

export function safeCurve(v: unknown): Curve {
    if (!Array.isArray(v) || v.length !== 3) return [0.25, 0.5, 0.75]
    return [
        safeNum(v[0], 0, 1, 0.25),
        safeNum(v[1], 0, 1, 0.5),
        safeNum(v[2], 0, 1, 0.75),
    ]
}

export const isDefaultCurve = (c: Curve): boolean =>
    c[0] === 0.25 && c[1] === 0.5 && c[2] === 0.75

// Monotone cubic interpolation (Fritsch-Carlson) through (0,0), (0.25,c0), (0.5,c1), (0.75,c2), (1,1).
function curveTangents(curve: Curve): { ys: number[]; ms: number[] } {
    const ys = [0, curve[0], curve[1], curve[2], 1]
    const ds = [
        (ys[1] - ys[0]) * 4,
        (ys[2] - ys[1]) * 4,
        (ys[3] - ys[2]) * 4,
        (ys[4] - ys[3]) * 4,
    ]
    const ms = [ds[0], 0, 0, 0, ds[3]]
    for (let k = 1; k <= 3; k++) {
        ms[k] = ds[k - 1] * ds[k] <= 0 ? 0 : (ds[k - 1] + ds[k]) * 0.5
    }
    for (let k = 0; k < 4; k++) {
        if (ds[k] === 0) {
            ms[k] = 0
            ms[k + 1] = 0
        } else {
            const a = ms[k] / ds[k]
            const b = ms[k + 1] / ds[k]
            const s = a * a + b * b
            if (s > 9) {
                const factor = 3 / Math.sqrt(s)
                ms[k] = factor * a * ds[k]
                ms[k + 1] = factor * b * ds[k]
            }
        }
    }
    return { ys, ms }
}

function evalCurve(v: number, ys: number[], ms: number[]): number {
    if (v <= 0) return 0
    if (v >= 1) return 1
    const k = Math.min(3, Math.floor(v * 4))
    const t = v * 4 - k
    const t2 = t * t
    const t3 = t2 * t
    const h00 = 2 * t3 - 3 * t2 + 1
    const h10 = t3 - 2 * t2 + t
    const h01 = -2 * t3 + 3 * t2
    const h11 = t3 - t2
    const out = h00 * ys[k] + h10 * 0.25 * ms[k] + h01 * ys[k + 1] + h11 * 0.25 * ms[k + 1]
    return out < 0 ? 0 : out > 1 ? 1 : out
}

export function sampleCurvePath(curve: Curve): string {
    const { ys, ms } = curveTangents(safeCurve(curve))
    let d = "M 0 100"
    for (let i = 1; i <= 32; i++) {
        const x = i / 32
        const y = evalCurve(x, ys, ms)
        d += ` L ${(x * 100).toFixed(2)} ${((1 - y) * 100).toFixed(2)}`
    }
    return d
}

export function buildToneLUT(props: ToneProps): Uint8Array {
    const blacks = safeNum(props.blacks, -1, 1, 0)
    const whites = safeNum(props.whites, -1, 1, 0)
    const midtones = safeNum(props.midtones, -1, 1, 0)
    const shadows = safeNum(props.shadows, -1, 1, 0)
    const highlights = safeNum(props.highlights, -1, 1, 0)
    const curve = safeCurve(props.curve)
    const gamma = midtones === 0 ? 1 : Math.pow(3, -midtones)
    const flatCurve = isDefaultCurve(curve)
    const { ys, ms } = curveTangents(curve)
    const lut = new Uint8Array(256)

    for (let i = 0; i < 256; i++) {
        let v = i / 255
        if (blacks > 0) {
            const b = blacks * 0.4
            v = Math.max(0, (v - b) / Math.max(0.01, 1 - b))
        } else if (blacks < 0) {
            const b = -blacks * 0.3
            v = b + v * (1 - b)
        }
        if (whites > 0) {
            const w = 1 - whites * 0.4
            v = Math.min(1, v / Math.max(0.01, w))
        } else if (whites < 0) {
            v = v * (1 + whites * 0.3)
        }
        if (gamma !== 1) v = Math.pow(v < 0 ? 0 : v > 1 ? 1 : v, gamma)
        if (shadows !== 0) v += shadows * 0.35 * (1 - v) * (1 - v) * (4 * v)
        if (highlights !== 0) v += highlights * 0.35 * v * v * (4 * (1 - v))
        v = v < 0 ? 0 : v > 1 ? 1 : v
        if (!flatCurve) v = evalCurve(v, ys, ms)
        lut[i] = Math.max(0, Math.min(255, Math.round(v * 255)))
    }
    return lut
}

export function temperatureMatrix(amount: number): TMatColorMatrix {
    const t = safeNum(amount, -1, 1, 0)
    return [
        1 + t * 0.18, 0, 0, 0, t * 0.04,
        0, 1 + t * 0.02, 0, 0, 0,
        0, 0, 1 - t * 0.18, 0, -t * 0.04,
        0, 0, 0, 1, 0,
    ]
}

export function sharpenMatrix(amount: number): number[] {
    const k = safeNum(amount, 0, 1, 0)
    return [0, -k, 0, -k, 1 + 4 * k, -k, 0, -k, 0]
}

const FRAGMENT_SOURCE = `
  precision highp float;
  uniform sampler2D uTexture;
  uniform sampler2D uLut;
  varying vec2 vTexCoord;
  void main() {
    vec4 color = texture2D(uTexture, vTexCoord);
    float s = 255.0 / 256.0;
    float o = 0.5 / 256.0;
    color.r = texture2D(uLut, vec2(color.r * s + o, 0.5)).r;
    color.g = texture2D(uLut, vec2(color.g * s + o, 0.5)).r;
    color.b = texture2D(uLut, vec2(color.b * s + o, 0.5)).r;
    gl_FragColor = color;
  }
`

export const toneDefaultValues: ToneProps = {
    blacks: 0,
    whites: 0,
    midtones: 0,
    shadows: 0,
    highlights: 0,
    curve: [0.25, 0.5, 0.75],
}

export class Tone extends filters.BaseFilter<"Tone", ToneProps> {
    declare blacks: number
    declare whites: number
    declare midtones: number
    declare shadows: number
    declare highlights: number
    declare curve: Curve

    static override type = "Tone"
    static override defaults: ToneProps = toneDefaultValues
    static override uniformLocations = ["uLut"]

    constructor(options: Partial<ToneProps> = {}) {
        super(options)
        this.blacks = safeNum(this.blacks, -1, 1, 0)
        this.whites = safeNum(this.whites, -1, 1, 0)
        this.midtones = safeNum(this.midtones, -1, 1, 0)
        this.shadows = safeNum(this.shadows, -1, 1, 0)
        this.highlights = safeNum(this.highlights, -1, 1, 0)
        this.curve = safeCurve(this.curve)
    }

    override getFragmentSource(): string {
        return FRAGMENT_SOURCE
    }

    override isNeutralState(): boolean {
        return this.blacks === 0 && this.whites === 0 && this.midtones === 0
            && this.shadows === 0 && this.highlights === 0 && isDefaultCurve(this.curve)
    }

    override applyTo2d({ imageData: { data } }: T2DPipelineState): void {
        const lut = buildToneLUT(this)
        for (let i = 0; i < data.length; i += 4) {
            data[i] = lut[data[i]]
            data[i + 1] = lut[data[i + 1]]
            data[i + 2] = lut[data[i + 2]]
        }
    }

    override applyToWebGL(options: TWebGLPipelineState): void {
        const gl = options.context
        const lut = buildToneLUT(this)
        const rgba = new Uint8Array(256 * 4)
        for (let i = 0; i < 256; i++) {
            const v = lut[i]
            const o = i * 4
            rgba[o] = v
            rgba[o + 1] = v
            rgba[o + 2] = v
            rgba[o + 3] = 255
        }
        const texture = gl.createTexture()
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
        gl.activeTexture(gl.TEXTURE0)
        super.applyToWebGL(options)
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, null)
        gl.activeTexture(gl.TEXTURE0)
        if (texture) gl.deleteTexture(texture)
    }

    override sendUniformData(gl: WebGLRenderingContext, uniformLocations: TWebGLUniformLocationMap): void {
        gl.uniform1i(uniformLocations.uLut, 1)
    }

    override toObject(): { type: "Tone" } & ToneProps {
        return {
            type: "Tone",
            blacks: this.blacks,
            whites: this.whites,
            midtones: this.midtones,
            shadows: this.shadows,
            highlights: this.highlights,
            curve: [this.curve[0], this.curve[1], this.curve[2]],
        }
    }
}

classRegistry.setClass(Tone)
