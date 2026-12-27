// All words on the screen. English first; other languages fall back to it.
const en = {
    appName: "Design Studio", untitled: "Untitled design",
    templates: "Templates", text: "Text", photos: "Photos", shapes: "Shapes", draw: "Draw", layers: "Layers", page: "Page",
    undo: "Undo", redo: "Redo", zoomIn: "Zoom in", zoomOut: "Zoom out", fit: "Fit page to window", dark: "Dark mode", light: "Light mode", help: "Shortcuts",
    newDesign: "New", openProject: "Open", saveProject: "Save project", download: "Download",
    projectHint: "Saves a file you can open and edit again later.",
    // templates and page
    startBlank: "Blank page", customSize: "Custom size", width: "Width", height: "Height", create: "Create", designs: "Ready designs",
    replaceDesign: "This replaces what is on the page. You can undo it.",
    pageSize: "Page size", pageColor: "Page colour", noBackground: "No background", helpers: "Helpers", grid: "Grid lines", snap: "Snap to edges and centres",
    // text
    addHeading: "Add a heading", addSubheading: "Add a subheading", addBody: "Add body text", heading: "Heading", subheading: "Subheading", body: "Write something here",
    textHint: "Double-click any text on the page to change it.", textStyles: "Text styles",
    // photos
    choosePhoto: "Choose photos", dropHere: "Drop photos here", photoHint: "Or drag photos from your files onto the page, or paste with Ctrl+V. See-through PNGs stay see-through.",
    inDesign: "In this design",
    // shapes and drawing
    shapeHint: "Click a shape to add it, or drag it onto the page. To draw one yourself, turn on the option below.",
    drawShapes: "Draw shapes by dragging", customShape: "Free polygon", polygonHint: "Click for each corner. Click the first corner again to finish.",
    tools: "Tools", brushes: "Brushes", size: "Size", opacity: "Opacity", colors: "Colours", color1: "Colour 1", color2: "Colour 2", swap: "Swap colours",
    select: "Select", lasso: "Free select", pan: "Move view", zoom: "Magnifier", erase: "Eraser", fill: "Fill", pick: "Pick colour",
    pencil: "Pencil", brush: "Brush", calligraphy: "Calligraphy", marker: "Marker", crayon: "Crayon", spray: "Spray", watercolor: "Watercolour",
    eraseAll: "Also erase photos, shapes and text", eraseAllHint: "Off: only your drawings are erased. Text you erase turns into a picture.",
    tolerance: "Fill spread", rightClick: "The right mouse button uses colour 2.",
    fillShape: "Filled", outline: "Outline",
    // layers
    layerMode: "Layer mode", layerModeHint: "Off: grab anything on the page at any time. On: only the layer you choose here can be changed.",
    noLayers: "Nothing on the page yet.", hide: "Hide", show: "Show", lock: "Lock", unlock: "Unlock", rename: "Double-click to rename",
    // the bar of the selected object
    font: "Font", fontSize: "Text size", color: "Colour", outlineColor: "Outline colour", outlineSize: "Outline size", bold: "Bold", italic: "Italic", underline: "Underline",
    alignLeft: "Align left", alignCenter: "Centre", alignRight: "Align right", spacing: "Spacing", letterSpacing: "Letters", lineSpacing: "Lines", shadow: "Shadow",
    crop: "Crop", cutOut: "Cut out by hand", cutOutHint: "Draw around the part you want to keep.", adjust: "Adjust", corners: "Round corners",
    brightness: "Brightness", contrast: "Contrast", saturation: "Saturation", blur: "Blur", grayscale: "Black and white",
    flipX: "Flip left to right", flipY: "Flip upside down", rotate: "Rotate 90°", position: "Position", forward: "To front", backward: "To back",
    up: "One step up", down: "One step down", duplicate: "Duplicate", remove: "Delete", group: "Group", ungroup: "Ungroup",
    left: "Left", center: "Centre", right: "Right", top: "Top", middle: "Middle", bottom: "Bottom", spaceX: "Equal gaps across", spaceY: "Equal gaps down",
    arrange: "Order", alignTo: "Align", none: "None", done: "Done", cancel: "Cancel", close: "Close",
    original: "Free", square: "Square",
    // download
    fileType: "File type", scale: "Size", transparent: "See-through background", copyImage: "Copy as picture", quality: "Quality",
    pngHint: "Best for most things", jpgHint: "Small file, no transparency", webpHint: "Small file for the web", svgHint: "For printing and other design apps",
    // messages
    saved: "Saved: {0}", copied: "Copied. You can paste it in another app.", copyFailed: "Copying is not possible here. Use Download.",
    openFailed: "This file is not a design made with this app.", photoFailed: "{0} could not be opened as a photo.", exportFailed: "The picture could not be made. Try a smaller size.",
    restored: "Your last design is back.", eraseNothing: "There is no drawing here to erase. To erase photos or text, turn on the option in the Draw panel.",
    storageFailed: "Autosave is not working here. Use Save project to keep your design.",
    // object names
    image: "Photo", stroke: "Drawing", shape: "Shape", polygon: "Polygon",
    line: "Line", curve: "Curve", oval: "Oval", rect: "Rectangle", roundrect: "Rounded rectangle", triangle: "Triangle", righttriangle: "Right triangle",
    diamond: "Diamond", pentagon: "Pentagon", hexagon: "Hexagon", "arrow-right": "Arrow right", "arrow-left": "Arrow left", "arrow-up": "Arrow up", "arrow-down": "Arrow down",
    star4: "Star, 4 points", star5: "Star, 5 points", star6: "Star, 6 points", "callout-rect": "Speech box", "callout-oval": "Speech bubble", "callout-cloud": "Thought cloud",
    heart: "Heart", lightning: "Lightning",
    // shortcuts
    keys: [["V", "Select"], ["P", "Pencil"], ["E", "Eraser"], ["B", "Fill"], ["I", "Pick colour"], ["T", "Text"], ["L", "Free select"], ["Z", "Magnifier"],
        ["Space + drag", "Move the view"], ["Ctrl + wheel", "Zoom"], ["Ctrl + 0", "Fit page"], ["Ctrl + Z / Y", "Undo / redo"], ["Ctrl + C / V / D", "Copy / paste / duplicate"],
        ["Ctrl + G", "Group"], ["Ctrl + S", "Save project"], ["Delete", "Delete"], ["Arrows", "Move a little (Shift: more)"], ["Shift while drawing", "Square or circle"], ["Alt while moving", "No snapping"], ["Esc", "Cancel"]]
}

const languages = { en }
let current = "en"

export const available = Object.keys(languages)
export const language = () => current
export function setLanguage(code) { if (languages[code]) current = code }
export function t(key, ...values) {
    const text = languages[current][key] ?? en[key] ?? key
    return typeof text === "string" ? text.replace(/\{(\d)\}/g, (_, i) => values[i] ?? "") : text
}
