# README demo GIFs

| File | Used in | Length | Size |
|---|---|---|---|
| `gonavi-demo-en.gif` | `README.md` | ~14 s, 640×360 | 3.4 MB |
| `gonavi-demo-zh-CN.gif` | `README.zh-CN.md` | ~14 s, 640×360 | 3.4 MB |

Both GIFs are rendered from a storyboard, not screen-recorded. Every line of text comes from the README or gonavi.org; colours and fonts are taken from gonavi.org.

- `storyboard/en/`, `storyboard/zh-CN/`
  - `storyboard.json`: the scenes (headings, numbers, which part of the site to show)
  - `style.json`: colours, fonts and motion
  - `script.md`: the text of each scene, in order

## Regenerating

When the wording, the numbers or the site change, edit `storyboard.json` and re-render it with [make-demo-video](https://github.com/muchuanhung/make-demo-video) (a Claude Code plugin). It captures gonavi.org again, renders the frames in a browser and writes a new MP4 and GIF. Replace the GIF here with the new one.
