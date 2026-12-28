import { Editor } from "./editor.ts"
import { Tools } from "./tools.ts"
import { startUI } from "./ui.ts"

declare global {
    interface Window {
        studio?: { editor: Editor; tools: Tools; version: string; back: () => boolean; closing: () => Promise<string> }
    }
}

const editor = new Editor(document.getElementById("canvas") as HTMLCanvasElement, document.getElementById("holder")!)
const tools = new Tools(editor)
const { back, closing } = startUI(editor, tools)
window.studio = { editor, tools, version: VERSION, back, closing }
