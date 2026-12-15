# Inside the Canvas

**How design tools actually work, explained in 14 chapters with figures you can drag.**

Live: https://abby711.github.io/inside-the-canvas/

| # | Chapter | What you'll play with |
|---|---------|-----------------------|
| 1 | [Curves](https://abby711.github.io/inside-the-canvas/curves/) | Lerp, de Casteljau, cubic Bézier handles, smooth vs corner points, the 0.5523 circle, flattening |
| 2 | [Strokes](https://abby711.github.io/inside-the-canvas/strokes/) | Offset curves, miter/round/bevel joins and the miter limit, caps, dashes, stroke alignment |
| 3 | [Fill rules](https://abby711.github.io/inside-the-canvas/fill-rules/) | Ray casting, winding numbers, nonzero vs even-odd, holes and contour direction |
| 4 | [Boolean operations](https://abby711.github.io/inside-the-canvas/booleans/) | Union/subtract/intersect/exclude step by step: intersections, classification, stitching, degeneracies |
| 5 | [Pixels](https://abby711.github.io/inside-the-canvas/pixels/) | Coverage, supersampled anti-aliasing, scanline filling, blurry 1px lines, gamma |
| 6 | [Auto-layout](https://abby711.github.io/inside-the-canvas/auto-layout/) | Fixed/hug/fill, measure and arrange passes, min/max, nesting, the CSS flexbox equivalent |
| 7 | [Snapping](https://abby711.github.io/inside-the-canvas/snapping/) | Smart guides, candidate search, screen-space thresholds, equal spacing, zoom |
| 8 | [Blend modes](https://abby711.github.io/inside-the-canvas/blend-modes/) | Alpha compositing, 12 separable blend modes with formulas verified against the browser's pixels |
| 9 | [Text](https://abby711.github.io/inside-the-canvas/text/) | Font metrics, kerning, greedy vs optimal line breaking, justification, text box sizing, text on a path |
| 10 | [Transforms](https://abby711.github.io/inside-the-canvas/transforms/) | Affine matrices you can drag, order of operations, pivots, nested groups, scale vs resize, decomposition |
| 11 | [Selection](https://abby711.github.io/inside-the-canvas/selection/) | Hit-testing fills and strokes, z-order and groups, broad/narrow phase, quadtrees, marquee selection |
| 12 | [Pencil](https://abby711.github.io/inside-the-canvas/pencil/) | Freehand input, smoothing, Ramer–Douglas–Peucker, Schneider Bézier fitting, corners, variable width |
| 13 | [Infinite canvas](https://abby711.github.io/inside-the-canvas/infinite-canvas/) | World vs screen coordinates, zoom to cursor, culling, level of detail, tiles and dirty rectangles, frame budget |
| 14 | [Multiplayer](https://abby711.github.io/inside-the-canvas/multiplayer/) | Undo stacks, commands vs snapshots, coalescing, property-level last-writer-wins, fractional indexing |

Every chapter ends with a small challenge, and the home page remembers which chapters you've read (stored only in your browser).

## How it's built

- Plain HTML, CSS and `<canvas>`, with no frameworks, libraries or build step.
- `assets/site.js` adds the table of contents, reading progress and challenges.
- `assets/kit.js` is a ~500-line toolkit shared by every figure: a high-DPI responsive canvas, mouse/touch/keyboard dragging, theme-aware colours, Bézier maths (evaluate, split, adaptive flattening), segment intersection, polygon area and winding numbers.
- Each chapter keeps its core algorithm as pure functions (boolean engine, rasteriser, layout engine, snapping search, blend formulas) so they're unit-tested in Node, separately from the drawing code.
- The auto-layout engine was checked against the browser's own flexbox on 8,000 random frames. The boolean engine was checked against `polygon-clipping` on 2,400+ cases. The blend formulas were checked against Skia's pixels.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Credits

Written and built by [abby711](https://github.com/abby711). Part of [Abbozle](https://abby711.github.io/abbozle/). MIT licensed.
