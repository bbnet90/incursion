import { Editor } from "./editor.js"
import { Tools } from "./tools.js"
import { startUI } from "./ui.js"

const editor = new Editor(document.getElementById("canvas"), document.getElementById("holder"))
const tools = new Tools(editor)
startUI(editor, tools)
window.studio = { editor, tools, version: VERSION }
