# Writing a design file

A design file is a small JSON file. A person, a script or an AI can write it, and Incursion turns it into a normal design with editable texts, shapes and photos.

```sh
incursion poster.json                      # open it in the app
incursion poster.json --png poster.png     # make a picture, no window
incursion poster.json --pdf poster.pdf --pptx poster.pptx
incursion poster.json --json project.json  # a full project file
```

Also: `--jpg`, `--webp`, `--svg`, `--scale 2` (larger pictures), `--transparent`. Several pages become `poster-1.png`, `poster-2.png` and so on.

A mistake in the file stops the command and says where it is, for example `pages[0].items[2]: no shape "circle"`. Lines that start with `note:` warn about texts that go over the edge of the page. After a change, look at the PNG: it is exactly what the app shows.

## Example

```json
{
  "title": "Lemonade",
  "pages": [
    {
      "width": 1080, "height": 1080, "background": "#fff3c4",
      "items": [
        { "type": "shape", "shape": "oval", "x": 340, "y": 90, "w": 400, "h": 400, "fill": "#ffcf33" },
        { "type": "text", "text": "FRESH\nLEMONADE", "x": 90, "y": 540, "w": 900, "h": 280, "font": "Archivo Black", "align": "center", "fill": "#17452f" },
        { "type": "text", "text": "Ice cold, all summer", "x": 90, "y": 880, "w": 900, "size": 48, "font": "Poppins", "align": "center" }
      ]
    }
  ]
}
```

With one page you can leave out `pages` and put `width`, `height`, `background` and `items` directly in the file.

## Page

`width` and `height` in pixels (16 to 20000) and `items` are needed. `background` is a colour, or `null` for see-through; without it the page is white.

Common sizes: post 1080 x 1080, story 1080 x 1920, A4 poster 2480 x 3508, slide 1920 x 1080, logo 1000 x 1000, business card 1050 x 600.

## Items

Later items cover earlier ones. `x` and `y` are the top left corner. Every item needs `type`, `x`, `y` and `w`, and may have `angle` (degrees, around its middle) and `opacity` (0 to 1). Colours look like `"#17452f"`.

**text**: `text` (`\n` starts a new line) and one of these two:
- `size`: the letter size. Long lines wrap inside `w`.
- `h`: the text is made as large as fits in the box `w` x `h`.

Optional: `font`, `fill`, `bold`, `align` (left, center, right), `line` (line spacing, normally 1.1).
Fonts: Inter, Poppins, Space Grotesk, Oswald, Archivo Black, Bebas Neue, Playfair Display, DM Serif Display, Lora, Caveat, Pacifico.

**shape**: `shape`, `h`, and `fill` or `stroke` (or both). `strokeWidth` is 6 when left out. `line` and `curve` have only a stroke; a line goes from the top left to the bottom right corner of its box.
Shapes: line, curve, oval, rect, roundrect, triangle, righttriangle, diamond, pentagon, hexagon, arrow-right, arrow-left, arrow-up, arrow-down, star4, star5, star6, callout-rect, callout-oval, callout-cloud, heart, lightning.

**photo**: `src` is a PNG, JPG, WebP or GIF in the folder of the design file, or below it. Without `h` the photo keeps its shape. With `h` it fills the box, and what sticks out is cut off. Photos only work with the `incursion` command, not with the Open button.

## Not possible here

Drawing with brushes, gradients, curved text and photo changes: do these in the app. For the full project use `--json`, but do not write that format by hand.
