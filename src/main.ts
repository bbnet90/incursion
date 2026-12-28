import { Editor } from "./editor.ts"
import { Tools } from "./tools.ts"
import type { Studio } from "./types.ts"
import { startUI } from "./ui.ts"

declare global {
    interface Window {
        studio?: Studio & { editor: Editor; tools: Tools }
    }
}

const editor = new Editor(document.getElementById("canvas") as HTMLCanvasElement, document.getElementById("holder")!)
const tools = new Tools(editor)
window.studio = { editor, tools, version: VERSION, ...startUI(editor, tools) }
