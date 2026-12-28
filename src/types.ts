// Shapes of the data that several files share. Types only: nothing here ends up in the app.
import type { FabricObject } from "fabric"

export type Direction = "down" | "right" | "down-right" | "up-right" | "out"
export interface Stop { at: number; color: string }
export interface Turn { at: number; angle: number }
/** Colours that flow into each other. Older files have only the first three parts. */
export interface Blend {
    from: string; to: string; direction: Direction
    stops?: Stop[] // more than two colours, or other places; from and to are the first and the last
    angle?: number // degrees, 0 to the right, 90 down; instead of the direction
    turns?: Turn[] // from here on (0 to 1 of the way) it goes on at another angle
}
/** A gradient laid over a picture, from 0 (not seen) to 1 (hides the picture, keeps its outline). */
export interface Tint extends Blend { strength: number }
/** A part taken away (or the only part kept): a line in the page of that time, with the way from there to the object. */
export interface Cut { d: string; at: [number, number, number, number, number, number]; width: number; keep?: boolean }
export type Background = string | Blend | null

export interface PageGuides { x: number[]; y: number[] }
export interface Page { width: number; height: number; background: Background; grid: boolean; guides?: PageGuides }
export interface XY { x: number; y: number }
export interface Box extends XY { w: number; h: number }

export interface Area { id: string; maskId: string; values: Record<string, unknown> }
/** One object as it is written to a project file. */
export interface ObjectData { type?: string; assetId?: string; maskId?: string; areas?: Area[]; temperature?: number; sharpness?: number; src?: string; fontFamily?: string; objects?: ObjectData[]; [key: string]: unknown }
export interface State { page: Page; objects: ObjectData[] }
export interface Step { pages: State[]; index: number }
export interface Project extends State { app: string; format: number; title: string; assets: Record<string, string>; fonts?: Record<string, string>; more?: State[] }

/** What the windows around the page may call. */
export interface Studio {
    version: string
    back: () => boolean
    closing: () => Promise<string>
    openText: (text: string) => Promise<string>
    convert: (text: string, type: string, scale: number, transparent: boolean) => Promise<string>
}

/** One line of a ready design or of an AI design. */
export interface TextRow { type: "text"; content: string; x: number; y: number; width: number; h?: number; size?: number; fill: string; font: string; align?: string; bold?: boolean; line?: number }
export interface ShapeRow { type: "shape"; id: string; x: number; y: number; w: number; h: number; fill?: string | null; stroke?: string | null; strokeWidth?: number; angle?: number }
export type Row = TextRow | ShapeRow
export interface Design { name: string; width: number; height: number; background: string | null; items: Row[] }
export interface Made { id: string; prompt: string; design: Design }

/** A design in the My designs list. */
export interface Card { id: string; title: string; width: number; height: number; time: number; picture: string; pages?: number; fonts?: string[] }

export type ToolName = "select" | "lasso" | "erase" | "fill" | "gradient" | "pick" | "text" | "pan" | "zoom" | "draw" | "shape" | "polygon" | "clone" | "heal" | "mask" | "area"
export interface ToolOptions {
    brush: string; size: number; color1: string; color2: string; opacity: number
    shape: string; outline: boolean; fill: boolean; tolerance: number; eraseAll: boolean
    blend: Blend
    maskMode: "hide" | "show"; maskSoftness: number
    areaMode: "add" | "remove"; areaSoftness: number
}

export type AnyObject = FabricObject

// Our own fields on Fabric's objects
declare module "fabric" {
    interface FabricObject {
        uid?: string
        name?: string
        kind?: string
        shapeId?: string
        assetId?: string
        maskId?: string
        /** Filters limited to a painted part of a photo */
        areas?: Area[]
        userLocked?: boolean
        radius?: number
        frame?: string
        look?: string
        curve?: number
        boxWidth?: number
        temperature?: number
        sharpness?: number
        tint?: Tint
        /** What the eraser and the scissors took away */
        cuts?: Cut[]
    }
}
