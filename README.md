# Design Studio (Tasarım Atölyesi)

A simple drag and drop design and drawing app for Linux. It works offline: nothing you make leaves your computer.

- **Design:** 12 ready designs, text, photos, 22 shapes, layers, groups, alignment lines
- **Draw:** pencil, 6 brushes, eraser, paint bucket, colour picker, free select, magnifier, polygon
- **Photos:** see-through PNGs stay see-through; crop, cut out by hand, flip, brightness, contrast, blur, round corners
- **Save:** PNG, JPG, WebP and SVG, plus a project file you can edit again later
- English and Turkish, light and dark

Every object can be grabbed and moved at any time. If you prefer to work layer by layer, turn on **Layer mode** in the Layers panel.

## Install

Fedora with GNOME already has what the window needs (`python3-gobject`, `webkitgtk6.0`, `libadwaita`). To build it you also need Node.js 20 or newer.

```sh
npm install
npm run build
./linux/install.sh
```

Then open **Design Studio** from the app menu. No password is needed: it is installed for your user only.

You can also open `dist/tasarim-atolyesi.html` in a browser. The browser and the app keep separate autosaves.

## Good to know

- Autosave keeps only the last design. Use **Save project** for designs you want to keep.
- Erasing part of a text or shape turns it into a picture. Undo brings the text back.
- An SVG file does not contain the fonts: text can look different on a computer without them.

## Development

`npm run build` puts everything into one HTML file. `npm test` needs that file and the test browser (`npx playwright install firefox`).

| File | What it does |
|---|---|
| `src/editor.js` | page, objects, layer mode, undo, saving |
| `src/tools.js` | drawing tools and crop |
| `src/ui.js` | buttons and panels |
| `src/templates.js` | page sizes and ready designs |
| `src/i18n.js` | English and Turkish words |
| `src/shapes.js`, `raster.js`, `snap.js` | shape outlines, paint bucket, alignment maths |
| `linux/` | the Linux window and installer |

Uses [Fabric.js](https://fabricjs.com) (MIT), [Lucide](https://lucide.dev) icons (ISC) and fonts under the SIL Open Font License.
