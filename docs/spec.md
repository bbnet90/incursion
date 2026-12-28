# Tasarım Atölyesi: specification

One offline HTML file (dist/tasarim-atolyesi.html) opened with file:// in Firefox or Chrome. The same page also runs in a small Linux app window (GTK and WebKit). No server, no network, no framework. TypeScript (ES2022) plus Fabric.js 7 (inlined). Turkish and English with a switch, light and dark theme.

## Object model
- Everything placed on the page (text, photo, shape, brush stroke, filled area) is its own Fabric object. With the Select tool any object can be grabbed and moved at any time.
- "Layer mode" is OFF by default. When ON, a layer list is active and only the chosen layer's object can be selected or edited; the others are locked. Turning it OFF frees everything again.
- The object list (order, hide, lock, rename, duplicate, delete) is visible in both modes.

## Features
1. Templates: Instagram post 1080x1080, story 1080x1920, poster 2480x3508, logo 1000x1000, presentation 1920x1080, business card, blank page of any size. Around 12 designed templates made of editable objects.
2. Text: heading, subheading, body, inline editing, font (built-in, system, and user-added .ttf/.otf/.woff/.woff2 fonts), size, colour, bold, italic, underline, strikethrough, bullet lists, curved text, align, spacing, outline, shadow.
3. Photos: drag from the file manager, paste, file button. PNG/WebP/SVG transparency always preserved. Crop, flip, opacity, rounded corners, clone stamp, spot healing, non-destructive layer mask, brightness, contrast, saturation, grayscale, blur, temperature, hue, shadows, highlights, black/white points, midtones, sharpness, tone curve. No background remover (decided 28 December).
4. MS Paint tools: select, free-form select, crop, resize, rotate, flip, pencil, brushes (round, calligraphy, marker, crayon, airspray, watercolour), eraser, fill bucket, colour picker, magnifier, text, shapes with outline and fill, line size, colour 1 and colour 2, palette, undo, redo, rulers, gridlines.
   Shapes: line, curve, oval, rectangle, rounded rectangle, polygon, triangle, right triangle, diamond, pentagon, hexagon, arrows (4), stars (4, 5, 6 points), 3 callouts, heart, lightning.
5. Export PNG (optional transparent background), JPG, WebP, SVG, PDF; scale 1x 2x 3x; copy to clipboard; multiple pages (strip, PageUp/PageDown, ZIP of all pages as pictures or SVGs). Save and open a project file (.json, format 1 for one page and format 2 for more), autosave of every design in IndexedDB (My designs).
6. Smart alignment guides, snapping, keyboard shortcuts, multi-select, group, align and distribute, zoom and pan, two-finger zoom on touch screens.
7. Two-colour blends (4 directions) for the page and shapes.

## User experience
Left: icon rail with a panel (Templates, Text, Photos, Shapes, Draw, Layers). Top: undo/redo, title, zoom, download. A contextual bar shows only the controls for the selected object. Every icon has a text label or tooltip. Keyboard reachable, visible focus.
