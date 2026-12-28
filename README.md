# Incursion

The file, folder and package names still say `tasarim-atolyesi`, the first name of the app: changing them would cut the app off from saved designs.

A simple drag and drop design and drawing app for Linux. It works offline: nothing you make leaves your computer, unless you use the optional AI menu.

- **Design:** 30 ready designs, several pages, text (strikethrough, bullet lists, curved text, your own fonts), photos, 22 shapes, colour blends, blend modes, saved colours, layers, groups, alignment lines, rulers and guide lines
- **My designs:** every design is kept by itself, with a small picture
- **Phone and tablet:** two fingers zoom and move the view, with any tool
- **Draw:** pencil, 6 brushes, eraser, paint bucket, colour picker, free select, magnifier, polygon
- **Photos:** see-through PNGs stay see-through; crop, put inside a shape, cut out by hand, clone stamp, spot healing, layer mask, flip, brightness, contrast, blur, detailed colours with a tone curve, ready looks, round corners
- **Save:** PNG, JPG, WebP, SVG, PDF and PowerPoint (PPTX, texts stay editable), or a ZIP of all pages, plus a project file you can edit again later
- **AI (optional):** describe a small design and get it as editable text and shapes
- English and Turkish, light and dark

Every object can be grabbed and moved at any time. If you prefer to work layer by layer, turn on **Layer mode** in the Layers panel.

## Install

Fedora with GNOME already has what the window needs (`python3-gobject`, `webkitgtk6.0`, `libadwaita`). To build it you also need Node.js 22.18 or newer.

```sh
npm install
npm run build
./linux/install.sh
```

Then open **Incursion** from the app menu. No password is needed: it is installed for your user only.

You can also open `dist/tasarim-atolyesi.html` in a browser. The browser and the app keep separate autosaves.

## AI menu

It needs your own [OpenRouter](https://openrouter.ai/keys) key, and the app asks for it only inside that menu. The models offered are free ones.

- Only your sentence is sent to OpenRouter and the model's company, never your page or photos. Free models may keep what you write.
- The key is stored on that device, without encryption, and never in projects or pictures. If you open the HTML file in a browser, other local HTML files may be able to read it: use a key with a low spending limit.
- Check the result: the AI can invent details, such as a discount.

## Good to know

- **My designs** lives inside the browser or the app window. A different browser or a moved or renamed HTML file can start with an empty list: use **Save project** to move a design or keep a copy.
- A ready design you only look at is not kept. It is kept from your first change.
- Erasing part of a text or shape turns it into a picture. Undo brings the text back.
- An SVG file does not contain the fonts: text can look different on a computer without them.

## Development

### Android app

`npx tauri android build --apk --target aarch64 --target armv7` makes the APK in `src-tauri/gen/android/app/build/outputs/apk/`. It needs Rust, Java 21 and the Android SDK (`JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME`). The signing key is outside the project, in `~/.local/share/tasarim-atolyesi-key/`; `src-tauri/gen/android/keystore.properties` points to it and is never committed. Without the same key a new version cannot be installed over the old one. Raise `version` in `src-tauri/tauri.conf.json` for every new APK.

The code is TypeScript. `npm run build` checks the types and puts everything into one HTML file; `npm run check` only checks the types. `npm run test:window` tries out the real Linux window on a hidden screen: closing, crashing, a full disk, saving. `npm test` needs that file and the test browser (`npx playwright install firefox`).

| File | What it does |
|---|---|
| `src/editor.ts` | page, objects, layer mode, undo, saving |
| `src/tools.ts` | drawing tools and crop |
| `src/ui.ts` | buttons and panels |
| `src/templates.ts` | page sizes and ready designs |
| `src/pictures.ts` | photos, and turning drawings into picture files in the background |
| `src/store.ts`, `gradient.ts` | My designs, colour blends |
| `src/ai.ts` | instructions for the AI model, checking its answer |
| `src/i18n.ts` | English and Turkish words |
| `src/shapes.ts`, `raster.ts`, `snap.ts` | shape outlines, paint bucket, alignment maths |
| `src/types.ts` | the data that several files share: a good place to start reading |
| `linux/` | the Linux window and installer |
| `src-tauri/` | the Android app (Tauri): a small Rust shell around the same page |
| `web/` | the web version: `npm run web` makes the folder `dist-web/`, which any web host can serve |
| `src/heal.ts`, `tone.ts` | spot healing, detailed colours |
| `src/pdf.ts`, `pptx.ts`, `zip.ts` | PDF, PowerPoint and ZIP files |

Uses [Fabric.js](https://fabricjs.com) (MIT), [Lucide](https://lucide.dev) icons (ISC) and fonts under the SIL Open Font License.
