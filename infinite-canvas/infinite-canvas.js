/* Chapter 13 · Infinite canvas */
(function (root) {
  'use strict';

  /* ================================================================== */
  /* Pure functions, no DOM: camera maths, culling, level of detail,     */
  /* tile invalidation and frame timing. Tested in Node.                 */
  /* ================================================================== */

  /*
   * A camera is { x, y, zoom }. (x, y) is the world point that sits at the screen's top-left
   * corner, and zoom is screen pixels per world unit. Everything else follows from two lines:
   *   screen = (world − camera) × zoom
   *   world  = screen ÷ zoom + camera
   */
  function toScreen(cam, p) { return { x: (p.x - cam.x) * cam.zoom, y: (p.y - cam.y) * cam.zoom }; }
  function toWorld(cam, s) { return { x: s.x / cam.zoom + cam.x, y: s.y / cam.zoom + cam.y }; }

  /** Drag the world by (dx, dy) screen px. The world follows your hand, so the camera moves the other way. */
  function panBy(cam, dx, dy) { return { x: cam.x - dx / cam.zoom, y: cam.y - dy / cam.zoom, zoom: cam.zoom }; }

  /** Naive zoom: change the zoom and nothing else. Only the world point at the top-left corner stays put. */
  function zoomNaive(cam, zoom) { return { x: cam.x, y: cam.y, zoom: zoom }; }

  /** Zoom about screen point s: the world point under s before the zoom is still under s after it.
   *  cursorWorld = s ÷ oldZoom + camera, then newCamera = cursorWorld − s ÷ newZoom. */
  function zoomAt(cam, s, zoom) {
    var w = toWorld(cam, s);
    return { x: w.x - s.x / zoom, y: w.y - s.y / zoom, zoom: zoom };
  }

  /** The part of the world a w × h screen shows, as a world-space rectangle. */
  function viewRect(cam, w, h) { return { x: cam.x, y: cam.y, w: w / cam.zoom, h: h / cam.zoom }; }

  /** Camera that shows world point p in the middle of a w × h screen. */
  function centerOn(p, zoom, w, h) { return { x: p.x - w / 2 / zoom, y: p.y - h / 2 / zoom, zoom: zoom }; }

  /** Spacing for grid dots or ruler ticks: 1, 2 or 5 × a power of ten world units, at least minPx apart on screen. */
  function niceStep(zoom, minPx) {
    var raw = minPx / zoom, p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10) - 1), mult = [1, 2, 5];
    for (var k = 0; k < 8; k++) {
      for (var i = 0; i < 3; i++) if (mult[i] * p >= raw * (1 - 1e-12)) return mult[i] * p;
      p *= 10;
    }
    return raw;
  }

  /* ---------------- Culling ---------------- */

  /** Do two rectangles {x, y, w, h} overlap? Rectangles that only touch along an edge don't. */
  function intersects(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  /** Culling by brute force: test every shape's bounding box against the view. Indices come out in paint order. */
  function cullLinear(shapes, view) {
    var hits = [];
    for (var i = 0; i < shapes.length; i++) if (intersects(shapes[i], view)) hits.push(i);
    return { hits: hits, checked: shapes.length };
  }

  /** A uniform grid index: each cell (cell × cell world units) lists the shapes whose bounding box reaches it. */
  function buildGrid(shapes, cell) {
    var g = { cell: cell, c0: 0, r0: 0, cols: 0, rows: 0, cells: [] };
    if (!shapes.length) return g;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, i, s;
    for (i = 0; i < shapes.length; i++) {
      s = shapes[i];
      if (s.x < minX) minX = s.x;
      if (s.y < minY) minY = s.y;
      if (s.x + s.w > maxX) maxX = s.x + s.w;
      if (s.y + s.h > maxY) maxY = s.y + s.h;
    }
    g.c0 = Math.floor(minX / cell);
    g.r0 = Math.floor(minY / cell);
    g.cols = Math.floor(maxX / cell) - g.c0 + 1;
    g.rows = Math.floor(maxY / cell) - g.r0 + 1;
    g.cells = new Array(g.cols * g.rows);
    for (i = 0; i < shapes.length; i++) {
      s = shapes[i];
      var c0 = Math.floor(s.x / cell) - g.c0, c1 = Math.floor((s.x + s.w) / cell) - g.c0;
      var r0 = Math.floor(s.y / cell) - g.r0, r1 = Math.floor((s.y + s.h) / cell) - g.r0;
      for (var r = r0; r <= r1; r++) {
        for (var c = c0; c <= c1; c++) {
          var k = r * g.cols + c;
          (g.cells[k] || (g.cells[k] = [])).push(i);
        }
      }
    }
    return g;
  }

  /**
   * Culling with the grid: only look at shapes in the cells the view covers. A shape that spans
   * several cells is reported once, from the first cell its range shares with the view's range.
   * The index hands shapes back in cell order, so they are sorted back into paint order at the end.
   */
  function queryGrid(g, shapes, rect) {
    var cell = g.cell, hits = [], checked = 0, cells = 0;
    var qc0 = Math.floor(rect.x / cell), qc1 = Math.floor((rect.x + rect.w) / cell);
    var qr0 = Math.floor(rect.y / cell), qr1 = Math.floor((rect.y + rect.h) / cell);
    var c0 = Math.max(qc0, g.c0), c1 = Math.min(qc1, g.c0 + g.cols - 1);
    var r0 = Math.max(qr0, g.r0), r1 = Math.min(qr1, g.r0 + g.rows - 1);
    for (var r = r0; r <= r1; r++) {
      for (var c = c0; c <= c1; c++) {
        cells++;
        var list = g.cells[(r - g.r0) * g.cols + (c - g.c0)];
        if (!list) continue;
        for (var k = 0; k < list.length; k++) {
          var i = list[k], s = shapes[i];
          checked++;
          if (c !== Math.max(Math.floor(s.x / cell), qc0) || r !== Math.max(Math.floor(s.y / cell), qr0)) continue;
          if (intersects(s, rect)) hits.push(i);
        }
      }
    }
    hits.sort(function (a, b) { return a - b; });
    return { hits: hits, checked: checked, cells: cells };
  }

  /* ---------------- Level of detail ---------------- */

  /** Detail for one layer: 'full' if its smaller side covers at least `threshold` screen px, otherwise 'box'. */
  function lodFor(node, zoom, threshold) {
    return Math.min(node.w, node.h) * zoom >= threshold ? 'full' : 'box';
  }

  function countLayers(list) {
    var n = 0;
    for (var i = 0; i < list.length; i++) n += 1 + (list[i].children ? countLayers(list[i].children) : 0);
    return n;
  }

  /**
   * Walk a layer tree (children in absolute world coordinates) and decide each layer's detail.
   * A layer drawn as a box stands in for its children, so they are skipped. visit(node, level) is
   * called, parents before children, for every layer that gets drawn. Returns the counts.
   */
  function walkLod(nodes, zoom, threshold, visit) {
    var n = { full: 0, box: 0, skipped: 0, text: 0, greeked: 0 };
    (function walk(list) {
      for (var i = 0; i < list.length; i++) {
        var node = list[i], level = lodFor(node, zoom, threshold);
        n[level]++;
        if (node.type === 'text') n[level === 'full' ? 'text' : 'greeked']++;
        if (visit) visit(node, level);
        if (node.children) {
          if (level === 'full') walk(node.children);
          else n.skipped += countLayers(node.children);
        }
      }
    })(nodes);
    return n;
  }

  /* ---------------- Tiles and dirty rectangles ---------------- */

  /** Grow a rectangle by pad on every side. */
  function expandRect(r, pad) { return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }; }

  function unionRect(a, b) {
    var x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x: x, y: y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  }

  /**
   * Everything a shape paints, not just its geometry: the shadow (moved by its offset and spread by
   * its blur; a canvas blur is a Gaussian with σ = blur ÷ 2, invisible beyond about 3σ), plus one
   * pixel for anti-aliased edges. shadow: { dx, dy, blur } or null.
   */
  function paintBounds(r, shadow) {
    var b = { x: r.x, y: r.y, w: r.w, h: r.h };
    if (shadow) b = unionRect(b, expandRect({ x: r.x + shadow.dx, y: r.y + shadow.dy, w: r.w, h: r.h }, shadow.blur * 1.5));
    return expandRect(b, 1);
  }

  /** Inclusive range of square tiles (size px) a rectangle touches, clipped to a cols × rows grid, or null. */
  function tileRange(r, size, cols, rows) {
    var c0 = Math.max(0, Math.floor(r.x / size)), r0 = Math.max(0, Math.floor(r.y / size));
    var c1 = Math.min(cols - 1, Math.ceil((r.x + r.w) / size) - 1), r1 = Math.min(rows - 1, Math.ceil((r.y + r.h) / size) - 1);
    return c0 > c1 || r0 > r1 ? null : { c0: c0, r0: r0, c1: c1, r1: r1 };
  }

  /**
   * The tiles an edit invalidates: every tile touched by any of the rectangles (typically the shape's
   * paint bounds before and after the edit). Returns sorted tile numbers, row × cols + col.
   */
  function dirtyTiles(rects, size, cols, rows) {
    var seen = {}, out = [];
    rects.forEach(function (r) {
      var t = r && tileRange(r, size, cols, rows);
      if (!t) return;
      for (var row = t.r0; row <= t.r1; row++) {
        for (var col = t.c0; col <= t.c1; col++) {
          var k = row * cols + col;
          if (!seen[k]) { seen[k] = true; out.push(k); }
        }
      }
    });
    return out.sort(function (a, b) { return a - b; });
  }

  /** Pixels inside tile k of a w × h canvas (edge tiles are cut off by the canvas edge). */
  function tileArea(k, size, cols, w, h) {
    var col = k % cols, row = (k - col) / cols;
    return Math.max(0, Math.min(size, w - col * size)) * Math.max(0, Math.min(size, h - row * size));
  }

  /* ---------------- Frame timing ---------------- */

  var BUDGET_60 = 1000 / 60, BUDGET_120 = 1000 / 120;

  /** Summary of frame times in ms: average, median, 95th percentile, worst, and how many missed each budget. */
  function frameStats(ms) {
    var n = ms.length;
    if (!n) return null;
    var sorted = ms.slice().sort(function (a, b) { return a - b; }), sum = 0, over60 = 0, over120 = 0;
    for (var i = 0; i < n; i++) {
      sum += ms[i];
      if (ms[i] > BUDGET_60) over60++;
      if (ms[i] > BUDGET_120) over120++;
    }
    return {
      n: n, avg: sum / n, median: sorted[(n - 1) >> 1], p95: sorted[Math.min(n - 1, Math.ceil(n * 0.95) - 1)],
      max: sorted[n - 1], over60: over60, over120: over120
    };
  }

  /* ---------------- A reproducible world ---------------- */

  /** Small seeded random number generator (mulberry32), so every visit gets the same world. */
  function rng(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** n shapes over a W × H world, mostly in clusters like a real file. The first k shapes never change with n. */
  function makeShapes(n, seed, W, H) {
    var rand = rng(seed), clusters = [], out = [];
    for (var k = 0; k < 40; k++) clusters.push({ x: 300 + rand() * (W - 600), y: 300 + rand() * (H - 600), r: 250 + rand() * 750 });
    for (var i = 0; i < n; i++) {
      var x, y;
      if (rand() < 0.72) {
        var cl = clusters[Math.floor(rand() * clusters.length)], a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * cl.r;
        x = cl.x + Math.cos(a) * d;
        y = cl.y + Math.sin(a) * d;
      } else {
        x = rand() * W;
        y = rand() * H;
      }
      var w = 12 + rand() * 64, h = rand() < 0.3 ? w : 12 + rand() * 52;
      out.push({
        x: Math.max(0, Math.min(W - w, x)), y: Math.max(0, Math.min(H - h, y)), w: w, h: h,
        kind: Math.floor(rand() * 3), color: Math.floor(rand() * 4)
      });
    }
    return out;
  }

  var api = {
    toScreen: toScreen, toWorld: toWorld, panBy: panBy, zoomNaive: zoomNaive, zoomAt: zoomAt,
    viewRect: viewRect, centerOn: centerOn, niceStep: niceStep,
    intersects: intersects, cullLinear: cullLinear, buildGrid: buildGrid, queryGrid: queryGrid,
    lodFor: lodFor, walkLod: walkLod, countLayers: countLayers,
    expandRect: expandRect, unionRect: unionRect, paintBounds: paintBounds, tileRange: tileRange,
    dirtyTiles: dirtyTiles, tileArea: tileArea,
    frameStats: frameStats, BUDGET_60: BUDGET_60, BUDGET_120: BUDGET_120,
    rng: rng, makeShapes: makeShapes
  };
  if (typeof document === 'undefined') { module.exports = api; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var M = Kit.math, D = Kit.draw, C = Kit.colors;
  var FONT = '"Libre Franklin", Helvetica, Arial, sans-serif';
  var WORLD = { x: 0, y: 0, w: 8000, h: 5000 };
  var ALL = null;
  function allShapes() { return ALL || (ALL = makeShapes(20000, 11, WORLD.w, WORLD.h)); }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function palette(c) { return [c.accent, c.accent2, c.accent3, c.accent4]; }

  /** Number with thousands separators, d decimals and a real minus sign. */
  function fmt(v, d) {
    var s = d ? Math.abs(v).toFixed(d) : String(Math.round(Math.abs(v)));
    var parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var neg = v < 0 && Number(s) !== 0;
    return (neg ? '−' : '') + parts.join('.');
  }
  function pct(z) { return z < 0.1 ? fmt(z * 100, 1) + '%' : fmt(z * 100) + '%'; }
  function ms(v) { return v < 10 ? v.toFixed(1) + ' ms' : Math.round(v) + ' ms'; }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  }

  function chip(ctx, text, x, y, color, opts) {
    opts = opts || {};
    D.label(ctx, text, x, y, { align: opts.align || 'left', size: opts.size || 11, color: color, bg: C().surface, mono: opts.mono !== false });
  }

  /** Make the canvas draw in world units: screen = (world − camera) × zoom. */
  function worldTransform(ctx, cam) {
    ctx.translate(-cam.x * cam.zoom, -cam.y * cam.zoom);
    ctx.scale(cam.zoom, cam.zoom);
  }

  /** Grid dots that live in the world, so they move and spread out with the camera. */
  function worldDots(ctx, cam, w, h, c) {
    var step = niceStep(cam.zoom, 22), v = viewRect(cam, w, h);
    var x0 = Math.ceil(v.x / step), x1 = Math.floor((v.x + v.w) / step);
    var y0 = Math.ceil(v.y / step), y1 = Math.floor((v.y + v.h) / step);
    ctx.save();
    ctx.fillStyle = c.grid;
    for (var i = x0; i <= x1; i++) {
      var sx = Math.round((i * step - cam.x) * cam.zoom);
      for (var j = y0; j <= y1; j++) ctx.fillRect(sx - 1, Math.round((j * step - cam.y) * cam.zoom) - 1, 2, 2);
    }
    ctx.restore();
  }

  /** The world's extent as a tinted rectangle, so you can see where the shapes end. */
  function worldBackdrop(ctx, cam, c) {
    var a = toScreen(cam, WORLD), b = toScreen(cam, { x: WORLD.x + WORLD.w, y: WORLD.y + WORLD.h });
    ctx.save();
    ctx.fillStyle = c.bg;
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.strokeStyle = c.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x), Math.round(b.y - a.y));
    ctx.restore();
  }

  function zoomChip(ctx, z, w) {
    chip(ctx, 'Zoom ' + pct(z), w - 10, 24, C().muted, { align: 'right' });
  }

  /** One shape from makeShapes, in world units. lowDetail draws it as a plain rectangle. */
  function drawShape(ctx, s, pal, lowDetail) {
    ctx.fillStyle = pal[s.color];
    if (s.kind === 0 || lowDetail) ctx.fillRect(s.x, s.y, s.w, s.h);
    else if (s.kind === 1) {
      ctx.beginPath();
      ctx.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      rr(ctx, s.x, s.y, s.w, s.h, Math.min(s.w, s.h) * 0.25);
      ctx.fill();
    }
  }

  /**
   * Pan and zoom a camera with mouse, touch, trackpad and keyboard.
   *   drag            pan (touch too: the canvas sets touch-action: none, and the hint says so)
   *   two fingers     pinch to zoom about their midpoint, and pan with them
   *   Ctrl/⌘ + wheel  zoom about the pointer (a trackpad pinch arrives as Ctrl + wheel). A plain wheel
   *                   is left alone so the page still scrolls; the hint briefly explains how to zoom.
   *   keyboard        arrows pan, + and − zoom, 0 resets
   * view: { cam, min, max, cursor }. opts: hint, zoomIn, zoomOut, reset (element ids), home(),
   * minimap() → {x, y, w, h, world} (pointer down inside it jumps the camera there), onChange(),
   * trackCursor (keep view.cursor up to date and redraw on hover; off by default so hovering costs nothing).
   */
  function panZoom(st, view, opts) {
    opts = opts || {};
    var canvas = st.canvas, pointers = {}, mini = false, safari = null, timer = 0;
    var hint = opts.hint, hintText = hint ? hint.textContent : '';
    canvas.style.touchAction = 'none';
    canvas.classList.add('can-drag');
    if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '0');

    function changed() { if (opts.onChange) opts.onChange(); st.redraw(); }
    function center() { return { x: st.w / 2, y: st.h / 2 }; }
    function zoomTo(z, at) {
      view.cam = zoomAt(view.cam, at || center(), clamp(z, view.min, view.max));
      changed();
    }
    function reset() { if (opts.home) { view.cam = opts.home(); changed(); } }
    function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function active() { var a = []; for (var k in pointers) a.push(pointers[k]); return a; }
    function mid(a) { return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 }; }
    function spread(a) { return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
    function miniAt(p) {
      var r = opts.minimap && opts.minimap();
      return r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h ? r : null;
    }
    function jump(p) {
      var r = opts.minimap();
      var wp = { x: r.world.x + clamp((p.x - r.x) / r.w, 0, 1) * r.world.w, y: r.world.y + clamp((p.y - r.y) / r.h, 0, 1) * r.world.h };
      view.cam = centerOn(wp, view.cam.zoom, st.w, st.h);
    }
    function nudgeHint() {
      if (!hint) return;
      hint.textContent = 'Hold Ctrl or ⌘ to zoom';
      clearTimeout(timer);
      timer = setTimeout(function () { hint.textContent = hintText; }, 1600);
    }

    canvas.addEventListener('pointerdown', function (e) {
      if (e.button > 0) return;
      var p = pos(e);
      e.preventDefault();
      if (canvas.focus) canvas.focus({ preventScroll: true });
      if (!active().length && miniAt(p)) { mini = true; jump(p); }
      pointers[e.pointerId] = p;
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      changed();
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = pos(e), prev = pointers[e.pointerId];
      if (opts.trackCursor && e.pointerType !== 'touch') view.cursor = p;
      if (!prev) { if (opts.trackCursor) changed(); return; }
      var before = active();
      pointers[e.pointerId] = p;
      if (mini) jump(p);
      else if (before.length === 1) view.cam = panBy(view.cam, p.x - prev.x, p.y - prev.y);
      else {
        var after = active(), m0 = mid(before), m1 = mid(after), d0 = spread(before);
        var z = clamp(view.cam.zoom * (d0 > 0 ? spread(after) / d0 : 1), view.min, view.max);
        view.cam = panBy(zoomAt(view.cam, m0, z), m1.x - m0.x, m1.y - m0.y);
      }
      changed();
    });
    function end(e) {
      if (!pointers[e.pointerId]) return;
      delete pointers[e.pointerId];
      if (!active().length) { mini = false; canvas.classList.remove('dragging'); }
      if (opts.onEnd) opts.onEnd();
      changed();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', function () {
      if (opts.trackCursor && !active().length && view.cursor) { view.cursor = null; changed(); }
    });
    canvas.addEventListener('wheel', function (e) {
      if (!(e.ctrlKey || e.metaKey)) { nudgeHint(); return; }
      e.preventDefault();
      if (safari) return;
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      zoomTo(view.cam.zoom * Math.exp(-clamp(dy, -50, 50) * 0.01), pos(e));
    }, { passive: false });
    // Safari reports trackpad pinches as gesture events instead of Ctrl + wheel.
    canvas.addEventListener('gesturestart', function (e) { e.preventDefault(); safari = { zoom: view.cam.zoom }; });
    canvas.addEventListener('gesturechange', function (e) {
      e.preventDefault();
      if (safari && active().length < 2) zoomTo(safari.zoom * e.scale, view.cursor || center());
    });
    canvas.addEventListener('gestureend', function (e) { e.preventDefault(); safari = null; });
    canvas.addEventListener('keydown', function (e) {
      var k = e.key, s = e.shiftKey ? 200 : 50;
      if (k === 'ArrowLeft') view.cam = panBy(view.cam, s, 0);
      else if (k === 'ArrowRight') view.cam = panBy(view.cam, -s, 0);
      else if (k === 'ArrowUp') view.cam = panBy(view.cam, 0, s);
      else if (k === 'ArrowDown') view.cam = panBy(view.cam, 0, -s);
      else if (k === '+' || k === '=') { zoomTo(view.cam.zoom * 2); e.preventDefault(); return; }
      else if (k === '-' || k === '_') { zoomTo(view.cam.zoom / 2); e.preventDefault(); return; }
      else if (k === '0') { reset(); e.preventDefault(); return; }
      else return;
      e.preventDefault();
      changed();
    });
    function bind(id, fn) { var b = id && document.getElementById(id); if (b) b.addEventListener('click', fn); }
    bind(opts.zoomIn, function () { zoomTo(view.cam.zoom * 2); });
    bind(opts.zoomOut, function () { zoomTo(view.cam.zoom / 2); });
    bind(opts.reset, reset);

    // Keep the middle of the view in the middle when the canvas changes size.
    var prev = { w: st.w, h: st.h };
    st.onResize = function (w, h) {
      if (prev.w && prev.h) view.cam = centerOn(toWorld(view.cam, { x: prev.w / 2, y: prev.h / 2 }), view.cam.zoom, w, h);
      prev = { w: w, h: h };
    };
    return { zoomTo: zoomTo, reset: reset, changed: changed };
  }

  /** A minimap of the whole world: cached dots for every shape, the view rectangle and an optional target. */
  function minimap(world) {
    var grey = document.createElement('canvas'), hot = document.createElement('canvas'), key = '';
    Kit.onTheme(function () { key = ''; });
    function paint(cv, shapes, r, dpr, color) {
      cv.width = Math.max(1, Math.round(r.w * dpr));
      cv.height = Math.max(1, Math.round(r.h * dpr));
      var g = cv.getContext('2d'), k = r.w / world.w * dpr;
      g.fillStyle = color;
      for (var i = 0; i < shapes.length; i++) {
        var s = shapes[i];
        g.fillRect(s.x * k, s.y * k, Math.max(1, s.w * k), Math.max(1, s.h * k));
      }
    }
    return {
      rect: function (w, h) {
        var mw = Math.round(clamp(w * 0.28, 96, 176)), mh = Math.round(mw * world.h / world.w);
        return { x: w - mw - 10, y: h - mh - 10, w: mw, h: mh, world: world };
      },
      /** o: { view (world rect), culled (only light up shapes in view), target (world point) } */
      draw: function (ctx, r, shapes, dpr, o) {
        var c = C(), k = r.w / world.w;
        var stamp = shapes.length + '|' + r.w + '|' + dpr;
        if (stamp !== key) { paint(grey, shapes, r, dpr, c.muted); paint(hot, shapes, r, dpr, c.accent2); key = stamp; }
        ctx.save();
        ctx.fillStyle = c.surface;
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        rr(ctx, r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1, 4);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip();
        ctx.globalAlpha = 0.5;
        ctx.drawImage(grey, r.x, r.y, r.w, r.h);
        ctx.globalAlpha = 1;
        var v = o.view, vx = r.x + (v.x - world.x) * k, vy = r.y + (v.y - world.y) * k, vw = v.w * k, vh = v.h * k;
        if (o.culled) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(vx, vy, vw, vh);
          ctx.clip();
          ctx.drawImage(hot, r.x, r.y, r.w, r.h);
          ctx.restore();
        } else {
          ctx.drawImage(hot, r.x, r.y, r.w, r.h);
        }
        if (o.target) {
          var tx = r.x + (o.target.x - world.x) * k, ty = r.y + (o.target.y - world.y) * k;
          ctx.strokeStyle = c.accent4;
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(tx, ty, 6, 0, Math.PI * 2); ctx.stroke();
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(tx, ty, 10, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(vx, vy, Math.max(2, vw), Math.max(2, vh));
        ctx.restore();
      }
    };
  }

  /* ---------------- Figure 1: world and screen ---------------- */
  (function () {
    var fig = document.getElementById('fig-coords');
    var camOut = document.getElementById('coords-cam'), curOut = document.getElementById('coords-cursor');
    var ready = false, R = 20;
    var view = { cam: { x: -60, y: -50, zoom: 1 }, min: 0.1, max: 20, cursor: null };

    function home() { return { x: -60, y: -50, zoom: 1 }; }

    function scene(ctx, c, zoom) {
      // A frame with a few layers in it, and a circle next to it. All in world units.
      ctx.fillStyle = c.surface;
      ctx.fillRect(0, 0, 320, 200);
      ctx.fillStyle = c.fillA;
      ctx.fillRect(0, 0, 320, 40);
      ctx.fillStyle = c.text;
      ctx.font = '700 30px ' + FONT;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('Hello, canvas', 20, 100);
      ctx.fillStyle = c.accent2;
      rr(ctx, 20, 128, 130, 44, 10);
      ctx.fill();
      ctx.fillStyle = c.surface;
      ctx.font = '700 18px ' + FONT;
      ctx.fillText('Button', 56, 156);
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1 / zoom;
      ctx.strokeRect(0, 0, 320, 200);
      ctx.fillStyle = c.fillB;
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(450, 100, 64, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    function label(v, step) {
      var d = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log(step) / Math.LN10 - 1e-9));
      return fmt(v, d);
    }

    function rulers(ctx, cam, w, h, c, cur) {
      var step = niceStep(cam.zoom, 70), v = viewRect(cam, w, h), i;
      ctx.save();
      ctx.fillStyle = c.surface;
      ctx.fillRect(0, 0, w, R);
      ctx.fillRect(0, 0, R, h);
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, R - 0.5); ctx.lineTo(w, R - 0.5);
      ctx.moveTo(R - 0.5, 0); ctx.lineTo(R - 0.5, h);
      ctx.stroke();
      ctx.strokeStyle = c.muted;
      ctx.fillStyle = c.muted;
      ctx.font = '600 10px ' + FONT;
      ctx.beginPath();
      for (i = Math.ceil(v.x / step); i * step <= v.x + v.w; i++) {
        var sx = Math.round((i * step - cam.x) * cam.zoom) + 0.5;
        if (sx < R + 2) continue;
        ctx.moveTo(sx, R - 7); ctx.lineTo(sx, R);
        ctx.fillText(label(i * step, step), sx + 3, 12);
      }
      for (i = Math.ceil(v.y / step); i * step <= v.y + v.h; i++) {
        var sy = Math.round((i * step - cam.y) * cam.zoom) + 0.5;
        if (sy < R + 2) continue;
        ctx.moveTo(R - 7, sy); ctx.lineTo(R, sy);
        ctx.save();
        ctx.translate(13, sy - 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(label(i * step, step), 0, 0);
        ctx.restore();
      }
      ctx.stroke();
      if (cur) {
        ctx.fillStyle = c.accent2;
        ctx.fillRect(Math.round(cur.x) - 1, 0, 2, R);
        ctx.fillRect(0, Math.round(cur.y) - 1, R, 2);
      }
      ctx.fillStyle = c.surface;
      ctx.fillRect(0, 0, R - 1, R - 1);
      ctx.restore();
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), cam = view.cam;
      worldDots(ctx, cam, w, h, c);
      // The world's axes: x = 0 and y = 0
      var o = toScreen(cam, { x: 0, y: 0 });
      ctx.save();
      ctx.strokeStyle = c.accent;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(o.x) + 0.5, 0); ctx.lineTo(Math.round(o.x) + 0.5, h);
      ctx.moveTo(0, Math.round(o.y) + 0.5); ctx.lineTo(w, Math.round(o.y) + 0.5);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      worldTransform(ctx, cam);
      scene(ctx, c, cam.zoom);
      ctx.restore();

      // Labels keep their screen size, like layer names in a design tool.
      D.label(ctx, 'Frame', o.x, o.y - 6, { size: 11, color: c.muted });
      var cc = toScreen(cam, { x: 450, y: 100 });
      chip(ctx, '(450, 100)', cc.x, cc.y + 4, c.accent2, { align: 'center' });
      chip(ctx, '(0, 0)', o.x + 6, o.y + 16, c.accent);

      var cur = view.cursor && view.cursor.x > R && view.cursor.y > R ? view.cursor : null;
      if (cur) {
        var wp = toWorld(cam, cur);
        D.line(ctx, { x: cur.x, y: R }, cur, c.accent2, 1, [3, 4]);
        D.line(ctx, { x: R, y: cur.y }, cur, c.accent2, 1, [3, 4]);
        D.handle(ctx, cur, { kind: 'dot', r: 3.5, color: c.accent2 });
        var txt = '(' + fmt(wp.x, 1) + ', ' + fmt(wp.y, 1) + ')';
        var right = cur.x > w - 150;
        chip(ctx, txt, cur.x + (right ? -12 : 12), cur.y - 12, c.accent2, { align: right ? 'right' : 'left' });
      }
      rulers(ctx, cam, w, h, c, cur);

      camOut.textContent = 'Camera (' + fmt(cam.x, 1) + ', ' + fmt(cam.y, 1) + '), zoom ' + fmt(cam.zoom, 2) + ' (' + pct(cam.zoom) + ').';
      var p = cur || { x: Math.round(w / 2), y: Math.round(h / 2) }, q = toWorld(cam, p);
      curOut.textContent = (cur ? 'Pointer' : 'Centre of the view') + ': screen (' + fmt(p.x) + ', ' + fmt(p.y) + ') px → world (' +
        fmt(q.x, 1) + ', ' + fmt(q.y, 1) + '), because x = ' + fmt(p.x) + ' ÷ ' + fmt(cam.zoom, 2) + ' + (' + fmt(cam.x, 1) + ') = ' + fmt(q.x, 1) + '.';
    }, { aspect: 0.55, minHeight: 280, maxHeight: 420 });

    panZoom(st, view, { hint: fig.querySelector('.hint'), zoomIn: 'coords-in', zoomOut: 'coords-out', reset: 'coords-reset', home: home, trackCursor: true });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 2: zoom toward the cursor ---------------- */
  (function () {
    var fig = document.getElementById('fig-zoom');
    var read = document.getElementById('zoom-read');
    var hint = fig.querySelector('.hint'), hintText = hint.textContent, hintTimer = 0;
    var ready = false, mode = 'naive', pts, drag, slider, anchor = null, v = 0;
    var SW = 800, SH = 400, cam = null, base = 1;

    /** The camera that fits the whole scene, which is what 0 on the slider means. */
    function fit(w, h) {
      base = Math.min(w / SW, h / SH);
      return centerOn({ x: SW / 2, y: SH / 2 }, base, w, h);
    }
    function aim() { anchor = toWorld(cam, pts[0]); }

    function scene(ctx, c, zoom) {
      ctx.fillStyle = c.surface;
      ctx.fillRect(40, 30, 720, 340);
      ctx.fillStyle = c.fillA;
      ctx.fillRect(40, 30, 720, 52);
      ctx.fillStyle = c.text;
      ctx.font = '700 24px ' + FONT;
      ctx.fillText('Plant shop', 64, 64);
      var cards = [[64, 106, 'Fern', '£12'], [296, 106, 'Cactus', '£8'], [528, 106, 'Monstera', '£24']];
      cards.forEach(function (k, i) {
        ctx.fillStyle = c.bg;
        rr(ctx, k[0], k[1], 208, 240, 12);
        ctx.fill();
        ctx.fillStyle = [c.accent3, c.accent2, c.accent4][i];
        ctx.globalAlpha = 0.35;
        rr(ctx, k[0] + 12, k[1] + 12, 184, 110, 8);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.text;
        ctx.font = '700 18px ' + FONT;
        ctx.fillText(k[2], k[0] + 14, k[1] + 150);
        ctx.fillStyle = c.muted;
        ctx.font = '400 15px ' + FONT;
        ctx.fillText(k[3], k[0] + 14, k[1] + 172);
        ctx.fillStyle = i === 2 ? c.accent2 : c.border;
        rr(ctx, k[0] + 14, k[1] + 188, 90, 36, 18);
        ctx.fill();
        ctx.fillStyle = i === 2 ? c.surface : c.text;
        ctx.font = '700 15px ' + FONT;
        ctx.fillText('Buy', k[0] + 44, k[1] + 211);
      });
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1 / zoom;
      ctx.strokeRect(40, 30, 720, 340);
    }

    function setZoom(nv) {
      v = nv;
      var z = base * Math.pow(2, v);
      cam = mode === 'naive' ? zoomNaive(cam, z) : zoomAt(cam, pts[0], z);
      st.redraw();
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      worldDots(ctx, cam, w, h, c);
      ctx.save();
      worldTransform(ctx, cam);
      scene(ctx, c, cam.zoom);
      ctx.restore();

      if (mode === 'naive') {
        // The one point a naive zoom keeps still: the top-left corner of the screen.
        ctx.save();
        ctx.strokeStyle = c.danger;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(2, 22); ctx.lineTo(2, 2); ctx.lineTo(22, 2); ctx.stroke();
        ctx.restore();
        chip(ctx, 'stays fixed', 10, 40, c.danger, { mono: false });
      }

      var m = pts[0], a = toScreen(cam, anchor), d = M.dist(a, m);
      if (d > 0.5) {
        var inside = a.x >= 6 && a.x <= w - 6 && a.y >= 6 && a.y <= h - 6;
        var end = a;
        if (!inside) {
          // Clip the drift line at the canvas edge and point the way.
          var t = 1, dx = a.x - m.x, dy = a.y - m.y;
          if (dx > 0) t = Math.min(t, (w - 14 - m.x) / dx); else if (dx < 0) t = Math.min(t, (14 - m.x) / dx);
          if (dy > 0) t = Math.min(t, (h - 14 - m.y) / dy); else if (dy < 0) t = Math.min(t, (14 - m.y) / dy);
          end = { x: m.x + dx * Math.max(0, t), y: m.y + dy * Math.max(0, t) };
          D.arrow(ctx, m, end, c.danger, 2);
        } else {
          D.line(ctx, m, a, c.danger, 2, [5, 4]);
        }
        var lx = (m.x + end.x) / 2, ly = (m.y + end.y) / 2;
        chip(ctx, 'drift ' + fmt(d) + ' px', lx, ly - 8, c.danger, { align: 'center' });
        if (inside) D.handle(ctx, a, { kind: 'dot', r: 6, color: c.accent2 });
      } else {
        D.handle(ctx, a, { kind: 'dot', r: 6, color: c.accent2 });
      }
      // The cursor: a crosshair you can drag
      ctx.save();
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(m.x - 16, m.y); ctx.lineTo(m.x - 6, m.y); ctx.moveTo(m.x + 6, m.y); ctx.lineTo(m.x + 16, m.y);
      ctx.moveTo(m.x, m.y - 16); ctx.lineTo(m.x, m.y - 6); ctx.moveTo(m.x, m.y + 6); ctx.lineTo(m.x, m.y + 16);
      ctx.stroke();
      ctx.restore();
      D.handle(ctx, m, { kind: 'handle', r: 5, hot: drag.isHot(0) });
      zoomChip(ctx, cam.zoom, w);

      var z = cam.zoom, cw = anchor;
      if (mode === 'naive') {
        read.textContent = 'Zoom ' + pct(z) + '. Only the zoom changed, so the camera still pins the top-left corner, and the point you aimed at (orange) ' +
          (d < 0.5 ? 'is still under the cursor. Zoom in or out to see it drift.' : 'has drifted ' + fmt(d) + ' px away from the cursor.');
      } else {
        var nc = zoomAt(cam, m, z);
        read.textContent = 'Zoom ' + pct(z) + '. camera = cursorWorld − cursorScreen ÷ zoom = (' + fmt(cw.x, 1) + ' − ' + fmt(m.x) + ' ÷ ' + fmt(z, 2) + ', ' +
          fmt(cw.y, 1) + ' − ' + fmt(m.y) + ' ÷ ' + fmt(z, 2) + ') = (' + fmt(nc.x, 1) + ', ' + fmt(nc.y, 1) + '). The point you aimed at stays under the cursor.';
      }
    }, { aspect: 0.5, minHeight: 260, maxHeight: 400 });

    cam = fit(st.w, st.h);
    // Aim at the Monstera's Buy button to start with.
    var start = toScreen(cam, { x: 587, y: 312 });
    pts = [{ x: start.x, y: start.y }];
    drag = Kit.drag(st, pts, { onDrag: aim });
    aim();
    // A new size starts over: fit the scene again and aim back at the button.
    st.onResize = function (w, h) {
      cam = fit(w, h);
      var s = toScreen(cam, { x: 587, y: 312 });
      pts[0].x = s.x; pts[0].y = s.y;
      if (slider) { v = 0; slider.set(0); }
      aim();
    };
    slider = Kit.ui.slider(document.getElementById('zoom-level'), function (nv) { if (ready) setZoom(nv); }, function (nv) { return pct(base * Math.pow(2, nv)); });
    Kit.ui.segmented(document.getElementById('zoom-mode'), function (val) { mode = val; if (ready) { aim(); st.redraw(); } });
    document.getElementById('zoom-reset').addEventListener('click', function () {
      cam = fit(st.w, st.h);
      slider.set(0);
      aim();
      st.redraw();
    });
    fig.querySelector('canvas').addEventListener('wheel', function (e) {
      if (!(e.ctrlKey || e.metaKey)) {
        hint.textContent = 'Hold Ctrl or ⌘ to zoom';
        clearTimeout(hintTimer);
        hintTimer = setTimeout(function () { hint.textContent = hintText; }, 1600);
        return;
      }
      e.preventDefault();
      var r = e.currentTarget.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (M.dist(p, pts[0]) > 3) { pts[0].x = p.x; pts[0].y = p.y; aim(); }
      var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      slider.set(clamp(v - clamp(dy, -50, 50) * 0.01 / Math.LN2, -1, 3));
    }, { passive: false });
    ready = true;
    aim();
    st.redraw();
  })();

  /* ---------------- Figure 3: culling ---------------- */
  (function () {
    var fig = document.getElementById('fig-cull');
    var read = document.getElementById('cull-read');
    var ready = false, cull = true, shapes = [], grid = null, times = [], mm = minimap(WORLD), last = '';
    var view = { cam: { x: 0, y: 0, zoom: 0.8 }, min: 0.04, max: 8, cursor: null };
    function home() { return centerOn({ x: 3900, y: 2300 }, 0.8, st.w, st.h); }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), pal = palette(c), cam = view.cam, v = viewRect(cam, w, h);
      worldBackdrop(ctx, cam, c);
      var t0 = performance.now();
      var q = cull ? queryGrid(grid, shapes, v) : null;
      ctx.save();
      worldTransform(ctx, cam);
      if (q) for (var i = 0; i < q.hits.length; i++) drawShape(ctx, shapes[q.hits[i]], pal);
      else for (var j = 0; j < shapes.length; j++) drawShape(ctx, shapes[j], pal);
      ctx.restore();
      times.push(performance.now() - t0);
      if (times.length > 30) times.shift();

      var drawn = q ? q.hits.length : shapes.length, r = mm.rect(w, h);
      mm.draw(ctx, r, shapes, st.dpr, { view: v, culled: cull });
      chip(ctx, 'drawn ' + fmt(drawn) + ' of ' + fmt(shapes.length), r.x + r.w, r.y - 8, c.accent2, { align: 'right' });
      zoomChip(ctx, cam.zoom, w);

      var avg = frameStats(times).avg, txt;
      if (q) {
        txt = 'Drawing ' + fmt(drawn) + ' of ' + fmt(shapes.length) + ' shapes. The grid index looked at ' + fmt(q.checked) + ' bounding boxes in ' + fmt(q.cells) +
          (q.cells === 1 ? ' cell' : ' cells') + ' to find them. Query plus drawing: ' + ms(avg) + ' per frame';
      } else {
        var off = shapes.length - cullLinear(shapes, v).hits.length;
        txt = 'Culling is off, so all ' + fmt(shapes.length) + ' shapes are drawn, though ' + fmt(off) + ' of them are off screen. Drawing: ' + ms(avg) + ' per frame';
      }
      txt += ' (average of the last ' + times.length + (times.length === 1 ? ' frame' : ' frames') + ').';
      if (txt !== last) { read.textContent = txt; last = txt; }
    }, { aspect: 0.56, minHeight: 300, maxHeight: 440 });

    panZoom(st, view, {
      hint: fig.querySelector('.hint'), zoomIn: 'cull-in', zoomOut: 'cull-out', reset: 'cull-reset', home: home,
      minimap: function () { return mm.rect(st.w, st.h); }
    });
    view.cam = home();
    Kit.ui.slider(document.getElementById('cull-n'), function (n) {
      shapes = allShapes().slice(0, n);
      grid = buildGrid(shapes, 250);
      times = [];
      st.redraw();
    }, function (n) { return fmt(n); });
    Kit.ui.toggle(document.getElementById('cull-on'), function (on) { cull = on; times = []; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 4: level of detail ---------------- */
  (function () {
    var fig = document.getElementById('fig-lod');
    var read = document.getElementById('lod-read');
    var ready = false, lod = true, tint = false, T = 8, times = [], last = '';
    var FW = 375, FH = 812, GAP = 150, COLS = 10, ROWS = 6;
    var TITLES = ['Welcome', 'Sign in', 'Browse', 'Search', 'Product', 'Basket', 'Checkout', 'Payment', 'Receipt', 'Orders',
      'Profile', 'Settings', 'Alerts', 'Messages', 'Help', 'About'];
    var LINES = ['Fresh plants, delivered', 'Free delivery over £30', 'Water once a week', 'Loves bright, indirect light',
      'Pet-friendly and easy', 'Ships in two days', 'Pick a pot to match', 'Repot every spring', 'Keep away from draughts',
      'Our most popular pick', 'Grows up to 1.5 m', 'Mist the leaves often'];
    var view = { cam: { x: 0, y: 0, zoom: 0.12 }, min: 0.02, max: 4, cursor: null };
    var worldW = COLS * FW + (COLS - 1) * GAP, worldH = ROWS * FH + (ROWS - 1) * GAP;
    function home() { return centerOn({ x: worldW / 2, y: worldH / 2 }, Math.min(st.w / worldW, st.h / worldH) * 0.94, st.w, st.h); }

    function text(x, y, s, size, weight, extra) {
      var t = { type: 'text', x: x, y: y, w: s.length * size * 0.52, h: size * 1.25, size: size, weight: weight, text: s };
      for (var k in extra) t[k] = extra[k];
      return t;
    }
    var frames = [];
    for (var r = 0; r < ROWS; r++) {
      for (var cI = 0; cI < COLS; cI++) {
        var x = cI * (FW + GAP), y = r * (FH + GAP), i = frames.length, col = i % 4, kids = [];
        kids.push({ type: 'rect', x: x, y: y, w: FW, h: 44, fill: 'border' });
        kids.push(text(x + 24, y + 66, TITLES[i % TITLES.length], 30, 700));
        kids.push({ type: 'circle', x: x + FW - 78, y: y + 60, w: 52, h: 52, fill: col });
        kids.push({
          type: 'image', x: x + 24, y: y + 136, w: FW - 48, h: 220, fill: col, children: [
            { type: 'circle', x: x + 250, y: y + 160, w: 44, h: 44, fill: 'surface' },
            { type: 'tri', x: x + 40, y: y + 226, w: 220, h: 130, fill: 'surface' }
          ]
        });
        for (var k = 0; k < 6; k++) kids.push(text(x + 24, y + 380 + k * 30, LINES[(i * 5 + k) % LINES.length], 17, 400));
        for (var k2 = 0; k2 < 2; k2++) {
          var cx = x + 24 + k2 * 171;
          kids.push({
            type: 'rect', x: cx, y: y + 576, w: 156, h: 120, fill: 'bg', children: [
              text(cx + 14, y + 592, ['Fern', 'Cactus', 'Monstera', 'Palm', 'Ivy', 'Aloe'][(i + k2) % 6], 16, 700),
              text(cx + 14, y + 618, '£' + (8 + ((i * 7 + k2 * 5) % 20)), 15, 400),
              { type: 'rect', x: cx + 14, y: y + 650, w: 60, h: 30, fill: 'border' }
            ]
          });
        }
        kids.push({
          type: 'rect', x: x + 24, y: y + FH - 92, w: FW - 48, h: 56, fill: 'accent2', round: 28, children: [
            text(x + FW / 2 - 40, y + FH - 76, 'Continue', 18, 700, { color: 'surface' })
          ]
        });
        frames.push({ type: 'frame', x: x, y: y, w: FW, h: FH, children: kids });
      }
    }

    function paint(ctx, node, level, c, pal) {
      var named = { border: c.border, surface: c.surface, bg: c.bg, accent2: c.accent2 };
      var fill = typeof node.fill === 'number' ? pal[node.fill] : named[node.fill];
      if (level === 'box') {
        ctx.globalAlpha = tint ? 0.55 : node.type === 'text' ? 0.4 : node.type === 'frame' ? 1 : 0.85;
        ctx.fillStyle = tint ? c.accent4 : node.type === 'text' ? c.muted : node.type === 'frame' ? c.border : fill;
        if (node.type === 'text') ctx.fillRect(node.x, node.y + node.h * 0.3, node.w, node.h * 0.4);
        else ctx.fillRect(node.x, node.y, node.w, node.h);
        ctx.globalAlpha = 1;
        return;
      }
      if (node.type === 'frame') {
        ctx.fillStyle = c.surface;
        ctx.fillRect(node.x, node.y, node.w, node.h);
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 2;
        ctx.strokeRect(node.x, node.y, node.w, node.h);
      } else if (node.type === 'text') {
        ctx.fillStyle = node.color === 'surface' ? c.surface : c.text;
        ctx.font = node.weight + ' ' + node.size + 'px ' + FONT;
        ctx.fillText(node.text, node.x, node.y + node.size);
      } else if (node.type === 'circle') {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(node.x + node.w / 2, node.y + node.h / 2, node.w / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (node.type === 'tri') {
        ctx.fillStyle = fill;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(node.x, node.y + node.h);
        ctx.lineTo(node.x + node.w * 0.45, node.y);
        ctx.lineTo(node.x + node.w, node.y + node.h);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = fill;
        if (node.type === 'image') ctx.globalAlpha = 0.45;
        rr(ctx, node.x, node.y, node.w, node.h, node.round || 10);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), pal = palette(c), cam = view.cam, v = viewRect(cam, w, h);
      worldDots(ctx, cam, w, h, c);
      var t0 = performance.now();
      var visible = frames.filter(function (f) { return intersects(f, v); });
      ctx.save();
      worldTransform(ctx, cam);
      ctx.textBaseline = 'alphabetic';
      var n = walkLod(visible, cam.zoom, lod ? T : 0, function (node, level) { paint(ctx, node, level, c, pal); });
      ctx.restore();
      times.push(performance.now() - t0);
      if (times.length > 30) times.shift();
      zoomChip(ctx, cam.zoom, w);

      var avg = frameStats(times).avg;
      var txt = fmt(visible.length) + (visible.length === 1 ? ' frame' : ' frames') + ' on screen. ' +
        'In full: ' + fmt(n.full) + ' layers. As boxes: ' + fmt(n.box) + (n.skipped ? ', standing in for ' + fmt(n.skipped) + ' more' : '') + '. ' +
        'Text: ' + fmt(n.text) + ' runs drawn as letters, ' + fmt(n.greeked) + ' as grey bars. ' + ms(avg) + ' per frame (average of ' + times.length + ').';
      if (txt !== last) { read.textContent = txt; last = txt; }
    }, { aspect: 0.56, minHeight: 300, maxHeight: 440 });

    panZoom(st, view, { hint: fig.querySelector('.hint'), zoomIn: 'lod-in', zoomOut: 'lod-out', reset: 'lod-reset', home: home });
    view.cam = home();
    Kit.ui.slider(document.getElementById('lod-t'), function (val) { T = val; times = []; st.redraw(); }, function (val) { return val + ' px'; });
    Kit.ui.toggle(document.getElementById('lod-on'), function (on) { lod = on; times = []; st.redraw(); });
    Kit.ui.toggle(document.getElementById('lod-tint'), function (on) { tint = on; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 5: tiles and dirty rectangles ---------------- */
  (function () {
    var fig = document.getElementById('fig-tiles');
    var read = document.getElementById('tiles-read');
    var canvas = fig.querySelector('canvas');
    var ready = false, size = 64, withShadow = true, needFull = true, pending = [], flashes = [], lastEdit = null;
    var dragTotal = null, active = -1, hover = -1, focus = 0, off = { x: 0, y: 0 }, anim = 0;
    var backing = document.createElement('canvas'), bctx = backing.getContext('2d');
    var VW = 600, VH = 330, map = { s: 1, ox: 0, oy: 0 };
    var SHADOW = { dx: 0, dy: 6, blur: 10 };
    var shapes = [
      { kind: 'card', x: 50, y: 52, w: 160, h: 100, color: 'accent', label: 'Card' },
      { kind: 'circle', x: 262, y: 150, w: 104, h: 104, color: 'accent2' },
      { kind: 'star', x: 420, y: 40, w: 116, h: 116, color: 'accent4' },
      { kind: 'pill', x: 400, y: 236, w: 160, h: 50, color: 'accent3', label: 'Button' },
      { kind: 'text', x: 62, y: 214, w: 170, h: 46, color: 'text', label: 'Aa Text' }
    ];

    function layout(w, h) {
      map.s = Math.min(w / VW, h / VH);
      map.ox = (w - VW * map.s) / 2;
      map.oy = (h - VH * map.s) / 2;
    }
    function screenRect(s) { return { x: map.ox + s.x * map.s, y: map.oy + s.y * map.s, w: s.w * map.s, h: s.h * map.s }; }
    function bounds(s, shadow) { return paintBounds(screenRect(s), shadow ? SHADOW : null); }
    function grid() { return { cols: Math.ceil(st.w / size), rows: Math.ceil(st.h / size) }; }

    function paintShape(g, s, c, dpr) {
      var r = screenRect(s), col = c[s.color];
      g.save();
      // Canvas shadows ignore the transform, so they are given in device pixels.
      g.shadowColor = col === c.text ? 'rgba(0,0,0,0.35)' : col;
      g.shadowBlur = SHADOW.blur * dpr;
      g.shadowOffsetX = SHADOW.dx * dpr;
      g.shadowOffsetY = SHADOW.dy * dpr;
      if (s.kind === 'text') {
        g.shadowColor = 'transparent';
        g.fillStyle = c.text;
        g.font = '700 ' + Math.round(r.h * 0.8) + 'px ' + FONT;
        g.textBaseline = 'middle';
        g.fillText(s.label, r.x, r.y + r.h / 2, r.w);
        g.restore();
        return;
      }
      g.globalAlpha = 1;
      g.fillStyle = col;
      g.beginPath();
      if (s.kind === 'circle') g.arc(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, 0, Math.PI * 2);
      else if (s.kind === 'star') {
        for (var i = 0; i < 10; i++) {
          var a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r.w * 0.2 : r.w / 2;
          var px = r.x + r.w / 2 + Math.cos(a) * rad, py = r.y + r.h * 0.53 + Math.sin(a) * rad;
          if (i) g.lineTo(px, py); else g.moveTo(px, py);
        }
        g.closePath();
      } else if (g.roundRect) g.roundRect(r.x, r.y, r.w, r.h, s.kind === 'pill' ? r.h / 2 : 10 * map.s);
      else g.rect(r.x, r.y, r.w, r.h);
      g.fill();
      g.shadowColor = 'transparent';
      if (s.label) {
        g.fillStyle = c.surface;
        g.font = '700 ' + Math.round(15 * map.s + 3) + 'px ' + FONT;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(s.label, r.x + r.w / 2, r.y + r.h / 2);
      }
      g.restore();
    }

    /** Repaint some tiles of the cached image: clear each one, then draw every shape that reaches it, clipped to the tile. */
    function repaint(keys, c) {
      var dpr = st.dpr, cols = grid().cols, step = 24;
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      keys.forEach(function (k) {
        var col = k % cols, row = (k - col) / cols, tile = { x: col * size, y: row * size, w: size, h: size };
        bctx.save();
        bctx.beginPath();
        bctx.rect(tile.x, tile.y, tile.w, tile.h);
        bctx.clip();
        bctx.fillStyle = c.surface;
        bctx.fillRect(tile.x, tile.y, tile.w, tile.h);
        bctx.fillStyle = c.grid;
        for (var gx = Math.ceil((tile.x - step / 2) / step) * step + step / 2; gx < tile.x + tile.w; gx += step) {
          for (var gy = Math.ceil((tile.y - step / 2) / step) * step + step / 2; gy < tile.y + tile.h; gy += step) bctx.fillRect(Math.round(gx) - 1, Math.round(gy) - 1, 2, 2);
        }
        // A real renderer draws every shape whose paint bounds reach the tile.
        shapes.forEach(function (s) { if (intersects(bounds(s, true), tile)) paintShape(bctx, s, c, dpr); });
        bctx.restore();
      });
    }

    function invalidate(rects) {
      var g = grid();
      dirtyTiles(rects, size, g.cols, g.rows).forEach(function (k) { if (pending.indexOf(k) < 0) pending.push(k); });
      st.redraw();
    }

    function tick() {
      anim = 0;
      st.redraw();
    }

    var st = Kit.stage(canvas, function (ctx, w, h) {
      if (!ready) return;
      var c = C(), g = grid(), now = performance.now(), i;
      if (backing.width !== canvas.width || backing.height !== canvas.height) {
        backing.width = canvas.width;
        backing.height = canvas.height;
        needFull = true;
      }
      if (needFull) {
        var all = [];
        for (i = 0; i < g.cols * g.rows; i++) all.push(i);
        repaint(all, c);
        needFull = false;
        pending = [];
      } else if (pending.length) {
        var keys = pending.slice().sort(function (a, b) { return a - b; });
        pending = [];
        repaint(keys, c);
        var px = 0, dpr2 = st.dpr * st.dpr;
        keys.forEach(function (k) { px += tileArea(k, size, g.cols, w, h) * dpr2; flashes.push({ k: k, t: now }); });
        var full = w * h * dpr2;
        lastEdit = { tiles: keys.length, total: g.cols * g.rows, px: px, full: full };
        if (dragTotal) { dragTotal.px += px; dragTotal.full += full; dragTotal.n++; }
      }
      ctx.drawImage(backing, 0, 0, w, h);

      // Tile grid
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (i = 1; i < g.cols; i++) { ctx.moveTo(i * size + 0.5, 0); ctx.lineTo(i * size + 0.5, h); }
      for (i = 1; i < g.rows; i++) { ctx.moveTo(0, i * size + 0.5); ctx.lineTo(w, i * size + 0.5); }
      ctx.stroke();
      ctx.restore();

      // Flash the tiles that were just repainted. With reduced motion, the last batch simply stays outlined.
      var life = 650, alive = false;
      if (Kit.prefersReducedMotion) {
        var newest = flashes.length ? flashes[flashes.length - 1].t : 0;
        flashes = flashes.filter(function (f) { return f.t === newest; });
      } else {
        flashes = flashes.filter(function (f) { return now - f.t < life; });
      }
      ctx.save();
      flashes.forEach(function (f) {
        var a = Kit.prefersReducedMotion ? 0.6 : 1 - (now - f.t) / life;
        var col = f.k % g.cols, row = (f.k - col) / g.cols;
        ctx.globalAlpha = 0.28 * a;
        ctx.fillStyle = c.accent2;
        ctx.fillRect(col * size, row * size, size, size);
        ctx.globalAlpha = a;
        ctx.strokeStyle = c.accent2;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(col * size + 1, row * size + 1, size - 2, size - 2);
        alive = true;
      });
      ctx.restore();

      var sel = active >= 0 ? active : (document.activeElement === canvas ? focus : hover);
      if (sel >= 0) {
        var b = bounds(shapes[sel], withShadow);
        ctx.save();
        ctx.strokeStyle = c.accent;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
        ctx.restore();
        if (active >= 0 || document.activeElement === canvas) chip(ctx, withShadow ? 'paint bounds' : 'geometry only', b.x, b.y - 6, c.accent, { mono: false });
      }

      if (lastEdit) {
        var t = 'Last repaint: ' + lastEdit.tiles + ' of ' + lastEdit.total + ' tiles, ' + fmt(lastEdit.px) + ' of ' + fmt(lastEdit.full) + ' pixels (' +
          fmt(lastEdit.px / lastEdit.full * 100, 1) + '%).';
        if (dragTotal && dragTotal.n) t += ' This drag: ' + fmt(dragTotal.px / 1e6, 2) + ' million pixels repainted, instead of ' + fmt(dragTotal.full / 1e6, 2) + ' million for ' + dragTotal.n + (dragTotal.n === 1 ? ' full redraw.' : ' full redraws.');
        read.textContent = t;
      }
      if (alive && !Kit.prefersReducedMotion && !anim) anim = requestAnimationFrame(tick);
    }, { aspect: 0.55, minHeight: 260, maxHeight: 420 });

    layout(st.w, st.h);
    st.onResize = function (w, h) { layout(w, h); needFull = true; flashes = []; };
    Kit.onTheme(function () { needFull = true; });

    function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function hit(p, pad) {
      for (var i = shapes.length - 1; i >= 0; i--) {
        var r = screenRect(shapes[i]);
        if (p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad) return i;
      }
      return -1;
    }
    /** Move shape i to virtual (x, y) and invalidate the tiles under its old and new paint bounds. */
    function moveTo(i, x, y) {
      var s = shapes[i], before = bounds(s, withShadow);
      s.x = clamp(x, -s.w * 0.5, VW - s.w * 0.5);
      s.y = clamp(y, -s.h * 0.5, VH - s.h * 0.5);
      invalidate([before, bounds(s, withShadow)]);
    }

    canvas.style.touchAction = 'pan-y pinch-zoom';
    canvas.setAttribute('tabindex', '0');
    canvas.addEventListener('touchstart', function (e) {
      var t = e.touches[0], r = canvas.getBoundingClientRect();
      if (t && hit({ x: t.clientX - r.left, y: t.clientY - r.top }, 6) >= 0) e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('pointerdown', function (e) {
      var p = pos(e), i = hit(p, e.pointerType === 'touch' ? 6 : 0);
      if (i < 0) return;
      e.preventDefault();
      active = focus = i;
      var s = shapes[i];
      off.x = s.x - (p.x - map.ox) / map.s;
      off.y = s.y - (p.y - map.oy) / map.s;
      dragTotal = { px: 0, full: 0, n: 0 };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      st.redraw();
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (active >= 0) { moveTo(active, (p.x - map.ox) / map.s + off.x, (p.y - map.oy) / map.s + off.y); return; }
      var hv = hit(p, 0);
      if (hv !== hover) { hover = hv; canvas.classList.toggle('can-drag', hv >= 0); st.redraw(); }
    });
    function end() {
      if (active < 0) return;
      active = -1;
      canvas.classList.remove('dragging');
      st.redraw();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', function () { if (active < 0 && hover >= 0) { hover = -1; canvas.classList.remove('can-drag'); st.redraw(); } });
    canvas.addEventListener('focus', function () { st.redraw(); });
    canvas.addEventListener('blur', function () { st.redraw(); });
    canvas.addEventListener('keydown', function (e) {
      var k = e.key, step = (e.shiftKey ? 16 : 4) / map.s, s = shapes[focus];
      if (k === ']' || k === 'n' || k === 'N') focus = (focus + 1) % shapes.length;
      else if (k === '[' || k === 'p' || k === 'P') focus = (focus - 1 + shapes.length) % shapes.length;
      else if (k === 'ArrowLeft') moveTo(focus, s.x - step, s.y);
      else if (k === 'ArrowRight') moveTo(focus, s.x + step, s.y);
      else if (k === 'ArrowUp') moveTo(focus, s.x, s.y - step);
      else if (k === 'ArrowDown') moveTo(focus, s.x, s.y + step);
      else return;
      if (k.indexOf('Arrow') === 0) dragTotal = null;
      e.preventDefault();
      st.redraw();
    });

    Kit.ui.segmented(document.getElementById('tiles-size'), function (v) { size = parseInt(v, 10); needFull = true; flashes = []; lastEdit = null; dragTotal = null; st.redraw(); });
    Kit.ui.toggle(document.getElementById('tiles-shadow'), function (on) { withShadow = on; st.redraw(); });
    document.getElementById('tiles-all').addEventListener('click', function () {
      dragTotal = null;
      invalidate([{ x: 0, y: 0, w: st.w, h: st.h }]);
    });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 6: the frame budget ---------------- */
  (function () {
    var fig = document.getElementById('fig-budget');
    var canvases = fig.querySelectorAll('canvas');
    var read = document.getElementById('budget-read');
    var btn = document.getElementById('budget-play');
    var ready = false, cull = true, lod = true, shapes = [], grid = null, labels = [];
    var samples = [], intervals = [], playing = false, raf = 0, lastT = 0, theta = 0, last = '';
    var view = { cam: { x: 0, y: 0, zoom: 0.6 }, min: 0.04, max: 6, cursor: null };
    function home() { return centerOn({ x: 4000, y: 2500 }, 0.6, st.w, st.h); }

    var st = Kit.stage(canvases[0], function (ctx, w, h) {
      if (!ready) return;
      var c = C(), pal = palette(c), cam = view.cam, v = viewRect(cam, w, h), z = cam.zoom, i;
      worldBackdrop(ctx, cam, c);
      var t0 = performance.now();
      var list = cull ? queryGrid(grid, shapes, v).hits : null, n = list ? list.length : shapes.length;
      ctx.save();
      worldTransform(ctx, cam);
      for (i = 0; i < n; i++) {
        var s = shapes[list ? list[i] : i];
        drawShape(ctx, s, pal, lod && Math.min(s.w, s.h) * z < 3);
      }
      // Each layer's name. Level of detail skips names shorter than 6 screen px.
      ctx.fillStyle = c.text;
      for (i = 0; i < n; i++) {
        var k = list ? list[i] : i, sh = shapes[k], fs = sh.h * 0.28;
        if (lod && fs * z < 6) continue;
        ctx.font = '600 ' + fs + 'px ' + FONT;
        ctx.fillText(labels[k], sh.x + 3, sh.y + sh.h * 0.62);
      }
      ctx.restore();
      samples.push(performance.now() - t0);
      if (samples.length > 240) samples.shift();
      zoomChip(ctx, z, w);
      graph.redraw();

      var recent = frameStats(samples.slice(-60)), txt = 'Last ' + recent.n + (recent.n === 1 ? ' frame' : ' frames') + ': average ' + ms(recent.avg) + ', worst ' + ms(recent.max) + '. ';
      txt += recent.over60 ? recent.over60 + ' went over the 60 Hz budget.' : recent.over120 ? 'All inside the 60 Hz budget, ' + recent.over120 + ' over the 120 Hz one.' : 'All inside even the 120 Hz budget.';
      if (playing && intervals.length >= 10) {
        var fr = frameStats(intervals.slice(-60));
        txt += ' Auto-pan is running at about ' + Math.round(1000 / fr.median) + ' frames per second.';
      }
      if (txt !== last) { read.textContent = txt; last = txt; }
    }, { aspect: 0.5, minHeight: 260, maxHeight: 400 });

    var graph = Kit.stage(canvases[1], function (ctx, w, h) {
      if (!ready) return;
      var c = C(), L = 40, Rr = 10, T = 14, B = 16, pw = w - L - Rr, ph = h - T - B;
      var bar = 4, n = Math.min(samples.length, Math.floor(pw / bar)), data = samples.slice(samples.length - n);
      var peak = data.reduce(function (m, x) { return Math.max(m, x); }, 0);
      var top = peak > 30 ? Math.min(200, Math.ceil(peak / 10) * 10) : 30;
      function gy(v) { return T + ph - Math.min(v, top) / top * ph; }
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(L, T + ph + 0.5); ctx.lineTo(w - Rr, T + ph + 0.5);
      ctx.stroke();
      ctx.restore();
      data.forEach(function (v, i) {
        var x = w - Rr - (n - i) * bar;
        ctx.fillStyle = v > BUDGET_60 ? c.danger : v > BUDGET_120 ? c.accent2 : c.accent3;
        ctx.fillRect(x, gy(v), bar - 1, T + ph - gy(v));
        if (v > top) { ctx.fillRect(x - 1, T - 3, bar + 1, 2); }
      });
      [[BUDGET_120, '8.3 ms · 120 Hz', c.accent3], [BUDGET_60, '16.7 ms · 60 Hz', c.accent2]].forEach(function (b) {
        var y = Math.round(gy(b[0])) + 0.5;
        D.line(ctx, { x: L, y: y }, { x: w - Rr, y: y }, b[2], 1, [4, 4]);
        D.label(ctx, b[1], L + 4, y - 4, { size: 10, color: b[2] });
      });
      D.label(ctx, top + ' ms', L - 6, T + 4, { size: 10, color: c.muted, align: 'right', mono: true });
      D.label(ctx, '0', L - 6, T + ph + 3, { size: 10, color: c.muted, align: 'right', mono: true });
      D.label(ctx, 'time to draw each frame →', w - Rr, h - 3, { size: 10, color: c.muted, align: 'right' });
      if (!data.length) D.label(ctx, 'Pan the canvas above, or press Auto-pan.', L + pw / 2, T + ph / 2, { size: 12, color: c.muted, align: 'center' });
    }, { height: 132 });

    panZoom(st, view, { hint: fig.querySelector('.hint'), zoomIn: 'budget-in', zoomOut: 'budget-out', reset: 'budget-reset', home: home });
    view.cam = home();

    function loop(t) {
      if (!playing) return;
      if (lastT) { intervals.push(t - lastT); if (intervals.length > 120) intervals.shift(); }
      var dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
      lastT = t;
      // Glide around the world at about 300 screen pixels per second.
      theta += dt * (300 / view.cam.zoom) / 2600;
      var p = { x: WORLD.w / 2 + Math.cos(theta) * 2700, y: WORLD.h / 2 + Math.sin(theta * 2) * 1500 };
      view.cam = centerOn(p, view.cam.zoom, st.w, st.h);
      st.redrawNow();
      raf = requestAnimationFrame(loop);
    }
    btn.addEventListener('click', function () {
      playing = !playing;
      btn.setAttribute('aria-pressed', String(playing));
      btn.textContent = playing ? 'Stop auto-pan' : 'Auto-pan';
      cancelAnimationFrame(raf);
      lastT = 0;
      intervals = [];
      if (playing) raf = requestAnimationFrame(loop);
      else st.redraw();
    });
    Kit.ui.slider(document.getElementById('budget-n'), function (n) {
      shapes = allShapes().slice(0, n);
      grid = buildGrid(shapes, 250);
      for (var i = labels.length; i < n; i++) labels.push('Layer ' + (i + 1));
      st.redraw();
    }, function (n) { return fmt(n); });
    Kit.ui.toggle(document.getElementById('budget-cull'), function (on) { cull = on; st.redraw(); });
    Kit.ui.toggle(document.getElementById('budget-lod'), function (on) { lod = on; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Challenge: find the hidden note ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    var read = document.getElementById('challenge-read');
    var ready = false, last = '', NEED = 16;
    var NOTE = { x: 6612, y: 4046, w: 6.6, h: 3.2 };
    var centre = { x: NOTE.x + NOTE.w / 2, y: NOTE.y + NOTE.h / 2 };
    var shapes = allShapes().slice(0, 3000).filter(function (s) { return !intersects(s, expandRect(NOTE, 60)); });
    var grid = buildGrid(shapes, 250), mm = minimap(WORLD);
    var view = { cam: { x: 0, y: 0, zoom: 0.5 }, min: 0.04, max: 40, cursor: null };
    function home() { return centerOn({ x: 2300, y: 1700 }, 0.5, st.w, st.h); }

    function note(ctx, c, z) {
      ctx.fillStyle = c.surface;
      ctx.strokeStyle = c.accent4;
      ctx.lineWidth = Math.max(0.08, 1.5 / z);
      rr(ctx, NOTE.x, NOTE.y, NOTE.w, NOTE.h, 0.4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = c.accent4;
      ctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.22 : 0.5;
        var px = NOTE.x + 0.9 + Math.cos(a) * r, py = NOTE.y + 1.65 + Math.sin(a) * r;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      if (0.62 * z >= 5) {
        ctx.fillStyle = c.text;
        ctx.font = '700 0.62px ' + FONT;
        ctx.textBaseline = 'middle';
        ctx.fillText('You found me!', NOTE.x + 1.6, NOTE.y + 1.62);
      } else {
        ctx.fillStyle = c.muted;
        ctx.globalAlpha = 0.5;
        ctx.fillRect(NOTE.x + 1.6, NOTE.y + 1.45, 4.4, 0.34);
        ctx.globalAlpha = 1;
      }
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), pal = palette(c), cam = view.cam, v = viewRect(cam, w, h);
      worldBackdrop(ctx, cam, c);
      var q = queryGrid(grid, shapes, v);
      ctx.save();
      worldTransform(ctx, cam);
      for (var i = 0; i < q.hits.length; i++) drawShape(ctx, shapes[q.hits[i]], pal, Math.min(shapes[q.hits[i]].w, shapes[q.hits[i]].h) * cam.zoom < 3);
      if (intersects(NOTE, v)) note(ctx, c, cam.zoom);
      ctx.restore();

      // A marker that keeps its size on screen, or an arrow at the edge when the note is off screen.
      var p = toScreen(cam, centre), m = 22, onScreen = p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h;
      var sw = NOTE.w * cam.zoom, r = mm.rect(w, h);
      if (onScreen && sw < 40) {
        ctx.save();
        ctx.strokeStyle = c.accent4;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.arc(p.x, p.y, 16, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      } else if (!onScreen) {
        var cx = w / 2, cy = h / 2, dx = p.x - cx, dy = p.y - cy;
        var t = Math.min(dx ? Math.abs((w / 2 - m) / dx) : Infinity, dy ? Math.abs((h / 2 - m) / dy) : Infinity);
        // Stop short of the minimap if the arrow would run underneath it.
        if (dx > 0 && dy > 0) t = Math.min(t, Math.max((r.x - 12 - cx) / dx, (r.y - 12 - cy) / dy));
        var tip = { x: cx + dx * t, y: cy + dy * t }, len = Math.hypot(dx, dy) || 1;
        D.arrow(ctx, { x: tip.x - dx / len * 26, y: tip.y - dy / len * 26 }, tip, c.accent4, 2.5);
        chip(ctx, 'note', tip.x - dx / len * 40, tip.y - dy / len * 40 + 4, c.accent4, { align: 'center', mono: false });
      }
      mm.draw(ctx, r, shapes, st.dpr, { view: v, culled: true, target: centre });
      zoomChip(ctx, cam.zoom, w);

      var inside = v.x <= NOTE.x && v.y <= NOTE.y && v.x + v.w >= NOTE.x + NOTE.w && v.y + v.h >= NOTE.y + NOTE.h;
      var z = cam.zoom, txt;
      if (z >= NEED - 1e-9 && inside) {
        txt = 'Found it at ' + pct(z) + ': the note says “You found me!”';
        if (window.Site) Site.solve('infinite-canvas-1');
      } else if (!onScreen && !intersects(NOTE, v)) {
        txt = 'Zoom ' + pct(z) + '. The note is off screen: follow the purple arrow, or click the ring on the minimap.';
      } else if (z < NEED) {
        txt = 'Zoom ' + pct(z) + '. The note is in view. Keep zooming in on the ring: you need 1,600%' + (z >= 4 ? ', and you’re ' + (z >= 8 ? 'nearly there.' : 'getting close.') : '.');
      } else {
        txt = 'Zoom ' + pct(z) + ' is enough, but part of the note is off the edge. Pan until all of it is on screen.';
      }
      if (txt !== last) { read.textContent = txt; last = txt; }
    }, { aspect: 0.56, minHeight: 300, maxHeight: 440 });

    panZoom(st, view, {
      hint: fig.querySelector('.hint'), zoomIn: 'challenge-in', zoomOut: 'challenge-out', reset: 'challenge-reset', home: home,
      minimap: function () { return mm.rect(st.w, st.h); }
    });
    view.cam = home();
    ready = true;
    st.redraw();
  })();
})(typeof window !== 'undefined' ? window : global);
