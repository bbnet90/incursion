**English** | [Türkçe](README.tr.md)

# Incursion

A simple design and drawing app for Linux: posters, posts, stories, slides, logos and cards by drag and drop. It works offline, needs no account, and nothing you make leaves your computer unless you use the optional AI menu.

![Incursion with a birthday design open](docs/images/incursion.png)

## What it can do

- **Design:** 30 ready designs, several pages, 22 shapes, 11 fonts and your own, curved text, gradients with many colours, any angle and turns, blend modes, saved colours, layers, groups, rulers and alignment lines
- **Draw:** 14 brushes, eraser, paint bucket, gradient tool, colour picker, free select, polygon; everything except texts and photos stays sharp at every zoom
- **Photos:** remove the background on your own device, change only a painted area (brighter here, greener there, sharper elsewhere), crop, cut out by hand, put inside a shape, clone stamp, spot healing, layer mask, brightness, contrast, tone curve, blur, ready looks. See-through PNGs stay see-through
- **Save:** PNG, JPG, WebP, SVG, PDF and PowerPoint (texts stay editable), all pages at once, plus a project file you can edit again later
- **Photoshop files:** open a `.psd` with its layers; simple texts stay editable. Layer effects and adjustment layers are not shown, and the app says how many there were
- **My designs:** every design is kept by itself and comes back after a restart
- **AI (optional):** describe a small design and get it as editable text and shapes
- English and Turkish, light and dark, keyboard shortcuts, two-finger zoom on touch screens

Every object can be grabbed and moved at any time. If you prefer to work layer by layer, turn on **Layer mode** in the Layers panel.

| | |
|---|---|
| ![Changing the colours of a photo](docs/images/photo.jpg) | ![Layers, in the dark theme](docs/images/layers.png) |
| ![Shapes and colours](docs/images/shapes.png) | <img src="docs/images/phone.png" alt="The narrow layout for phones" width="260"> |

The photo is from the trailer of [Big Buck Bunny](https://peach.blender.org), © Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## Download

| | File | Needs |
|---|---|---|
| **Linux** | [Incursion-linux.tar.gz](https://github.com/bbnet90/incursion/releases/latest/download/Incursion-linux.tar.gz) | tested on Fedora 45 with GNOME |
| **Android** | [Incursion-android.apk](https://github.com/bbnet90/incursion/releases/latest/download/Incursion-android.apk) | Android 8 or newer, ARM (nearly every phone and tablet) |

**Linux:** unpack and install. No password is needed, it is installed for your user only.

```sh
tar xf Incursion-linux.tar.gz
./incursion/linux/install.sh
```

Then open **Incursion** from the app menu, or type `incursion` in a terminal. The window needs `python3-gobject`, `webkitgtk6.0` and `libadwaita`; the installer shows the command for a missing one and asks before it runs it.

**Android:** open the APK on your phone and allow installing from that source when Android asks. The app is not in the Play Store, so Android may show a warning.

### Build it yourself

You need Node.js 22.18 or newer.

```sh
git clone https://github.com/bbnet90/incursion.git
cd incursion
npm install
npm run build
./linux/install.sh
```

You can also open `dist/incursion.html` in a browser. The browser and the app keep separate autosaves.

The app was first called `tasarim-atolyesi`. The installed folder, the Android package and the project files keep that name inside, so that saved designs stay within reach.

## From the terminal, for scripts and AI assistants

A design can be written as a small JSON file, by hand or by an AI, and opened or turned into finished files without a window:

```sh
incursion poster.json                  # open it in the app
incursion poster.json --png poster.png # make a picture (also --pdf, --pptx, --svg, --jpg, --webp)
incursion --guide                      # how to write such a file
```

The guide is also in [docs/design-files.md](docs/design-files.md). Nothing is sent anywhere.

## AI menu

It needs your own [OpenRouter](https://openrouter.ai/keys) key, and the app asks for it only inside that menu. The models offered are free ones.

- Only your sentence is sent to OpenRouter and the model's company, never your page or photos. Free models may keep what you write.
- The key is stored on that device, without encryption, and never in projects or pictures. If you open the HTML file in a browser, other local HTML files may be able to read it: use a key with a low spending limit.
- Check the result: the AI can invent details, such as a discount.

## Removing a background

**Photos → Remove background** takes about 10 seconds on a laptop, and longer on a phone. The photo never leaves the device. The result is a mask, so nothing is lost: **Mask → Show again** paints parts back. It works best with one clear subject; a white shirt on a bright wall may need the brush.

The model is IS-Net (Apache-2.0) and is most of the download. When you build the app yourself, see [models/README.md](models/README.md).

## Command Center

`command-center.toml` tells [Command Center](https://github.com/bbnet90/command-center) how to show and open the app: `command-center add incursion`.

## Good to know

- **My designs** lives inside the browser or the app window. A different browser or a moved or renamed HTML file can start with an empty list: use **Save project** to move a design or keep a copy.
- A ready design you only look at is not kept. It is kept from your first change.
- Erasing part of a text or shape turns it into a picture. Undo brings the text back.
- An SVG file does not contain the fonts: text can look different on a computer without them.

## Development

### Android app

`npx tauri android build --apk --target aarch64 --target armv7` makes the APK in `src-tauri/gen/android/app/build/outputs/apk/`. It needs Rust, Java 21 and the Android SDK (`JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME`). The signing key is outside the project, in `~/.local/share/tasarim-atolyesi-key/`; `src-tauri/gen/android/keystore.properties` points to it and is never committed. Without the same key a new version cannot be installed over the old one. Raise `version` in `src-tauri/tauri.conf.json` for every new APK.

The code is TypeScript. `npm run build` checks the types and puts everything into one HTML file; `npm run check` only checks the types. `npm run test:window` tries out the real Linux window on a hidden screen: closing, crashing, a full disk, saving, and the `incursion` command. `npm test` needs that file and the test browser (`npx playwright install firefox`).

| File | What it does |
|---|---|
| `src/editor.ts` | page, objects, layer mode, undo, saving |
| `src/tools.ts` | drawing tools and crop |
| `src/ui.ts` | buttons and panels |
| `src/templates.ts` | page sizes and ready designs |
| `src/pictures.ts` | photos, and turning drawings into picture files in the background |
| `src/store.ts`, `gradient.ts` | My designs, colour blends |
| `src/vector.ts`, `brushes.ts`, `trace.ts` | Sharp at every zoom: working copies, brush strokes, eraser, filled areas |
| `src/simple.ts` | reads the simple design files and explains mistakes in them |
| `src/ai.ts` | instructions for the AI model, checking its answer |
| `src/i18n.ts` | English and Turkish words |
| `src/shapes.ts`, `raster.ts`, `snap.ts` | shape outlines, paint bucket, alignment maths |
| `src/types.ts` | the data that several files share: a good place to start reading |
| `linux/` | the Linux window and installer |
| `src-tauri/` | the Android app (Tauri): a small Rust shell around the same page |
| `web/` | the web version: `npm run web` makes the folder `dist-web/`, which any web host can serve |
| `src/heal.ts`, `tone.ts` | spot healing, detailed colours |
| `src/pdf.ts`, `pptx.ts`, `zip.ts` | PDF, PowerPoint and ZIP files |

## License

[MIT](LICENSE). The app also contains [Fabric.js](https://fabricjs.com) (MIT), [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT), [Lucide](https://lucide.dev) icons (ISC) and fonts from [Fontsource](https://fontsource.org) under the SIL Open Font License: see [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
