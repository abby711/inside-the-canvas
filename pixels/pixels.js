/* Chapter 5 · Pixels */
(function (root) {
  'use strict';

  /* ================================================================== */
  /* Pure rasterisation maths, no DOM. Units are pixels: pixel (c, r)    */
  /* covers [c, c+1] × [r, r+1] and its centre is (c + ½, r + ½).        */
  /* ================================================================== */

  /** Winding number of (x, y) for a closed polygon, y down. Edges are half-open in y, like Kit.math.winding. */
  function winding(poly, x, y) {
    var w = 0;
    for (var i = 0, n = poly.length; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      var cr = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (a.y <= y) { if (b.y > y && cr > 0) w++; }
      else if (b.y <= y && cr < 0) w--;
    }
    return w;
  }

  function inside(poly, x, y, rule) {
    var w = winding(poly, x, y);
    return rule === 'evenodd' ? (w & 1) === 1 : w !== 0;
  }

  /** Sample points of an n × n grid inside pixel (px, py). */
  function samples(px, py, n) {
    var out = [];
    for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) out.push({ x: px + (i + 0.5) / n, y: py + (j + 0.5) / n });
    return out;
  }

  /** Supersampled coverage: the fraction of the n × n samples that land inside. */
  function coverageSS(poly, px, py, n, rule) {
    var hit = 0;
    for (var j = 0; j < n; j++) {
      for (var i = 0; i < n; i++) if (inside(poly, px + (i + 0.5) / n, py + (j + 0.5) / n, rule)) hit++;
    }
    return hit / (n * n);
  }

  function area(poly) {
    var a = 0;
    for (var i = 0, n = poly.length; i < n; i++) {
      var p = poly[i], q = poly[(i + 1) % n];
      a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
  }

  /** Sutherland–Hodgman: clip a polygon to the rectangle [x0, x1] × [y0, y1]. */
  function clipRect(poly, x0, y0, x1, y1) {
    var planes = [
      function (p) { return p.x - x0; }, function (p) { return x1 - p.x; },
      function (p) { return p.y - y0; }, function (p) { return y1 - p.y; }
    ];
    var out = poly;
    for (var k = 0; k < 4 && out.length; k++) {
      var f = planes[k], src = out;
      out = [];
      for (var i = 0, n = src.length; i < n; i++) {
        var a = src[i], b = src[(i + 1) % n], fa = f(a), fb = f(b);
        if (fa >= 0) out.push(a);
        if ((fa >= 0) !== (fb >= 0)) {
          var t = fa / (fa - fb);
          out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
      }
    }
    return out;
  }

  /** Exact (analytic) coverage of pixel (px, py) by a simple polygon: the area of their overlap. */
  function coverageExact(poly, px, py) {
    return Math.min(1, Math.abs(area(clipRect(poly, px, py, px + 1, py + 1))));
  }

  /**
   * Rasterise a polygon onto a cols × rows grid. mode:
   *   'centre'  1 if the pixel centre is inside, else 0 (aliased)
   *   'ss'      supersampled coverage with n × n samples
   *   'exact'   exact area coverage (simple polygons only)
   */
  function rasterize(poly, cols, rows, mode, n, rule) {
    var out = new Float64Array(cols * rows);
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    poly.forEach(function (p) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); });
    var c0 = Math.max(0, Math.floor(x0)), c1 = Math.min(cols - 1, Math.floor(x1));
    var r0 = Math.max(0, Math.floor(y0)), r1 = Math.min(rows - 1, Math.floor(y1));
    for (var r = r0; r <= r1; r++) {
      for (var c = c0; c <= c1; c++) {
        out[r * cols + c] = mode === 'exact' ? coverageExact(poly, c, r)
          : mode === 'ss' ? coverageSS(poly, c, r, n, rule)
          : (inside(poly, c + 0.5, r + 0.5, rule) ? 1 : 0);
      }
    }
    return out;
  }

  /** Where the horizontal line at height y crosses the polygon's edges, sorted left to right.
   *  dir is +1 for an edge going up the screen and −1 for one going down, so a running sum
   *  from the left gives the winding number. Edges are half-open in y. */
  function crossings(poly, y) {
    var out = [];
    for (var i = 0, n = poly.length; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        out.push({ x: a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y), dir: b.y > a.y ? -1 : 1, edge: i });
      }
    }
    return out.sort(function (p, q) { return p.x - q.x; });
  }

  /** Spans [xStart, xEnd] that are inside, walking the crossings left to right. */
  function spans(cr, rule) {
    var out = [], w = 0, start = 0;
    function on(v) { return rule === 'evenodd' ? (v & 1) === 1 : v !== 0; }
    for (var k = 0; k < cr.length; k++) {
      var was = on(w);
      w += cr[k].dir;
      if (!was && on(w)) start = cr[k].x;
      else if (was && !on(w)) out.push([start, cr[k].x]);
    }
    return out;
  }

  /** Pixels of one row whose centres fall inside a span: the scanline fill of that row. */
  function rowFill(poly, row, cols, rule) {
    var lit = [];
    spans(crossings(poly, row + 0.5), rule).forEach(function (s) {
      var a = Math.max(0, Math.ceil(s[0] - 0.5)), b = Math.min(cols, Math.ceil(s[1] - 0.5));
      for (var c = a; c < b; c++) lit.push(c);
    });
    return lit;
  }

  /** How much of pixel row `row` a horizontal band from y0 to y1 covers (0…1). */
  function bandCoverage(y0, y1, row) {
    return Math.max(0, Math.min(y1, row + 1) - Math.max(y0, row));
  }

  /** Pixel snapping for a horizontal line of a whole-pixel width: move its centre so both edges land on pixel boundaries. */
  function snapCentre(y, width) {
    return Math.round(y - width / 2) + width / 2;
  }

  /** A straight stroke from a to b, width w, as a quad (for exact coverage). */
  function strokeQuad(a, b, w) {
    var dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2;
    return [{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }];
  }

  /** sRGB transfer functions (IEC 61966-2-1), values 0…1. */
  function toLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function toSrgb(l) { return l <= 0.0031308 ? 12.92 * l : 1.055 * Math.pow(l, 1 / 2.4) - 0.055; }

  /** Paint colour fg over bg with coverage a. linear: blend in linear light, else directly on sRGB values. */
  function blend(fg, bg, a, linear) {
    return linear ? toSrgb(a * toLinear(fg) + (1 - a) * toLinear(bg)) : a * fg + (1 - a) * bg;
  }

  var api = {
    winding: winding, inside: inside, samples: samples, coverageSS: coverageSS, coverageExact: coverageExact,
    area: area, clipRect: clipRect, rasterize: rasterize, crossings: crossings, spans: spans, rowFill: rowFill,
    bandCoverage: bandCoverage, snapCentre: snapCentre, strokeQuad: strokeQuad, toLinear: toLinear, toSrgb: toSrgb, blend: blend
  };
  if (typeof document === 'undefined') { module.exports = api; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var Kit = root.Kit, M = Kit.math, D = Kit.draw, C = Kit.colors;
  var COLS = 32, ROWS = 20;

  /** A grid of big pixels centred in a w × h area (with optional margins). */
  function gridIn(x, y, w, h, cols, rows) {
    var cell = Math.min(w / cols, h / rows);
    return { ox: x + (w - cell * cols) / 2, oy: y + (h - cell * rows) / 2, cell: cell, cols: cols, rows: rows };
  }
  function toPx(g, p) { return { x: g.ox + p.x * g.cell, y: g.oy + p.y * g.cell }; }
  function toGrid(g, p) { return { x: (p.x - g.ox) / g.cell, y: (p.y - g.oy) / g.cell }; }

  /** Draggable points whose real position lives in grid units (so they stay put on the grid when the layout changes). */
  function gridPoints(model) {
    var handles = model.map(function () { return { x: 0, y: 0 }; });
    return {
      handles: handles,
      sync: function (g) { model.forEach(function (m, i) { var p = toPx(g, m); handles[i].x = p.x; handles[i].y = p.y; }); },
      onDrag: function (g, p, i) {
        var m = toGrid(g, p);
        model[i].x = M.clamp(m.x, 0, g.cols);
        model[i].y = M.clamp(m.y, 0, g.rows);
      }
    };
  }

  /** Draw big pixels: one fillRect per pixel, alpha = coverage. */
  function drawPixels(ctx, g, cov, color) {
    ctx.save();
    ctx.fillStyle = color;
    for (var r = 0; r < g.rows; r++) {
      for (var c = 0; c < g.cols; c++) {
        var v = cov[r * g.cols + c];
        if (!v) continue;
        ctx.globalAlpha = v;
        ctx.fillRect(g.ox + c * g.cell, g.oy + r * g.cell, g.cell, g.cell);
      }
    }
    ctx.restore();
  }

  function drawGridLines(ctx, g, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var c = 0; c <= g.cols; c++) { var x = Math.round(g.ox + c * g.cell) + 0.5; ctx.moveTo(x, g.oy); ctx.lineTo(x, g.oy + g.rows * g.cell); }
    for (var r = 0; r <= g.rows; r++) { var y = Math.round(g.oy + r * g.cell) + 0.5; ctx.moveTo(g.ox, y); ctx.lineTo(g.ox + g.cols * g.cell, y); }
    ctx.stroke();
    ctx.restore();
  }

  function outline(ctx, g, poly, color, width, dash) {
    D.polyline(ctx, poly.map(function (p) { return toPx(g, p); }), color, width, true, dash);
  }

  function pct(v) { return Math.round(v * 100) + '%'; }

  /* ---------------- Figure 1: the pixel grid ---------------- */
  (function () {
    var fig = document.getElementById('fig-grid');
    var tri = [{ x: 3.6, y: 17.3 }, { x: 13.2, y: 2.6 }, { x: 29.1, y: 12.4 }];
    var pts = gridPoints(tri), g = null, drag;
    var showPixels = true, showCentres = true;
    var out = document.getElementById('grid-count');
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C();
      g = gridIn(8, 8, w - 16, h - 16, COLS, ROWS);
      pts.sync(g);
      var cov = rasterize(tri, COLS, ROWS, 'centre');
      if (showPixels) drawPixels(ctx, g, cov, c.accent2);
      else {
        ctx.save(); ctx.fillStyle = c.fillB;
        ctx.beginPath(); tri.forEach(function (p, i) { var q = toPx(g, p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      drawGridLines(ctx, g, c.border);
      if (showCentres && g.cell >= 11) {
        ctx.save();
        for (var r = 0; r < ROWS; r++) {
          for (var k = 0; k < COLS; k++) {
            var on = cov[r * COLS + k] > 0;
            ctx.fillStyle = on ? c.surface : c.muted;
            ctx.globalAlpha = on ? 0.9 : 0.45;
            ctx.beginPath(); ctx.arc(g.ox + (k + 0.5) * g.cell, g.oy + (r + 0.5) * g.cell, Math.max(1, g.cell * 0.07), 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();
      }
      outline(ctx, g, tri, c.ink, 1.5);
      pts.handles.forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', hot: drag.isHot(i) }); });
      var lit = 0;
      for (var i = 0; i < cov.length; i++) lit += cov[i];
      out.textContent = lit + ' of ' + COLS * ROWS + ' pixels lit · the triangle’s true area is ' + Math.abs(area(tri)).toFixed(1) + ' pixels';
    }, { aspect: 0.625, minHeight: 190, maxHeight: 540 });
    drag = Kit.drag(st, pts.handles, { onDrag: function (p, i) { pts.onDrag(g, p, i); } });
    st.redraw();
    Kit.ui.toggle(document.getElementById('grid-pixels'), function (v) { showPixels = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('grid-centres'), function (v) { showCentres = v; st.redraw(); });
  })();

  /* ---------------- Figure 2: anti-aliasing by coverage ---------------- */
  (function () {
    var fig = document.getElementById('fig-aa');
    var wrap = fig.querySelector('.canvas-wrap');
    var tri = [{ x: 3.6, y: 17.3 }, { x: 13.2, y: 2.6 }, { x: 29.1, y: 12.4 }];
    var probe = { x: 21.4, y: 7.6 };
    var pts = gridPoints(tri.concat([probe])), g = null, drag;
    var n = 4, exact = false;
    var out = document.getElementById('aa-readout');

    /** Grid on the left and a zoomed pixel on the right; on phones the zoom goes underneath. */
    function layout(w) {
      var pad = 12, L = { pad: pad };
      if (w >= 560) {
        L.s = Math.min(230, Math.round(w * 0.28));
        L.grid = gridIn(pad, pad, w - L.s - 3 * pad, 10000, COLS, ROWS);
        L.grid.oy = pad;
        L.h = Math.max(L.grid.cell * ROWS, L.s + 44) + 2 * pad;
        L.grid.oy = (L.h - L.grid.cell * ROWS) / 2;
        L.ix = w - pad - L.s; L.iy = (L.h - L.s) / 2 + 8;
      } else {
        var cell = (w - 2 * pad) / COLS;
        L.grid = { ox: pad, oy: pad, cell: cell, cols: COLS, rows: ROWS };
        L.s = Math.min(190, w - 2 * pad);
        L.ix = (w - L.s) / 2; L.iy = pad + cell * ROWS + 36;
        L.h = L.iy + L.s + 30;
      }
      return L;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C(), L = layout(w);
      g = L.grid;
      pts.sync(g);
      var cov = exact ? rasterize(tri, COLS, ROWS, 'exact') : rasterize(tri, COLS, ROWS, 'ss', n);
      ctx.save(); ctx.fillStyle = c.surface; ctx.fillRect(g.ox, g.oy, g.cell * COLS, g.cell * ROWS); ctx.restore();
      drawPixels(ctx, g, cov, c.accent2);
      drawGridLines(ctx, g, c.border);
      outline(ctx, g, tri, c.ink, 1.2);

      // the probed pixel
      var pc = M.clamp(Math.floor(probe.x), 0, COLS - 1), pr = M.clamp(Math.floor(probe.y), 0, ROWS - 1);
      ctx.save(); ctx.strokeStyle = c.ink; ctx.lineWidth = 2.5;
      ctx.strokeRect(g.ox + pc * g.cell, g.oy + pr * g.cell, g.cell, g.cell); ctx.restore();

      // zoomed view of that pixel
      var s = L.s, ix = L.ix, iy = L.iy;
      var ss = coverageSS(tri, pc, pr, n), ex = coverageExact(tri, pc, pr), shown = exact ? ex : ss;
      ctx.save();
      ctx.fillStyle = c.surface; ctx.fillRect(ix, iy, s, s);
      ctx.globalAlpha = shown; ctx.fillStyle = c.accent2; ctx.fillRect(ix, iy, s, s);
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.rect(ix, iy, s, s); ctx.clip();
      var zoom = function (p) { return { x: ix + (p.x - pc) * s, y: iy + (p.y - pr) * s }; };
      var zt = tri.map(zoom);
      ctx.fillStyle = c.ink; ctx.globalAlpha = 0.08;
      ctx.beginPath(); zt.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      D.polyline(ctx, zt, c.ink, 2, true);
      if (!exact) {
        var rad = M.clamp(s / n * 0.22, 1.5, 7);
        samples(pc, pr, n).forEach(function (q) {
          var z = zoom(q), hit = inside(tri, q.x, q.y);
          ctx.beginPath(); ctx.arc(z.x, z.y, rad, 0, Math.PI * 2);
          if (hit) { ctx.fillStyle = c.ink; ctx.fill(); }
          else { ctx.strokeStyle = c.muted; ctx.lineWidth = 1.2; ctx.stroke(); }
        });
      }
      ctx.restore();
      ctx.save(); ctx.strokeStyle = c.ink; ctx.lineWidth = 2; ctx.strokeRect(ix, iy, s, s); ctx.restore();
      D.label(ctx, 'Pixel (' + pc + ', ' + pr + '), zoomed in', ix, iy - 10, { size: 12, color: c.muted });
      var hits = Math.round(ss * n * n);
      D.label(ctx, exact ? 'exact area: ' + (ex * 100).toFixed(1) + '%' : hits + ' of ' + n * n + ' samples → ' + pct(ss), ix, iy + s + 18, { size: 12, color: c.text });

      // the probe itself
      var pp = pts.handles[3];
      D.handle(ctx, pp, { kind: 'handle', r: 7, color: c.ink, hot: drag.isHot(3) });
      D.line(ctx, { x: pp.x - 11, y: pp.y }, { x: pp.x + 11, y: pp.y }, c.ink, 1);
      D.line(ctx, { x: pp.x, y: pp.y - 11 }, { x: pp.x, y: pp.y + 11 }, c.ink, 1);
      pts.handles.slice(0, 3).forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', hot: drag.isHot(i) }); });

      // how far supersampling is from the true coverage, over the whole grid
      var worst = 0;
      if (!exact) {
        var ref = rasterize(tri, COLS, ROWS, 'exact');
        for (var i = 0; i < ref.length; i++) worst = Math.max(worst, Math.abs(ref[i] - cov[i]));
      }
      out.textContent = exact
        ? 'Exact coverage: each pixel’s value is the area of the triangle inside it, computed by clipping the triangle to the pixel square.'
        : 'Probed pixel: ' + pct(ss) + ' by samples vs ' + (ex * 100).toFixed(1) + '% exact. Worst pixel anywhere: off by ' + (worst * 100).toFixed(1) + ' points.';
    }, { get height() { return Math.round(layout(wrap.clientWidth).h); } });
    drag = Kit.drag(st, pts.handles, { onDrag: function (p, i) { pts.onDrag(g, p, i); } });
    st.redraw();
    var nIn = document.getElementById('aa-n');
    Kit.ui.slider(nIn, function (v) { n = v; st.redraw(); }, function (v) { return v + '×' + v + ' = ' + v * v; });
    Kit.ui.toggle(document.getElementById('aa-exact'), function (v) { exact = v; nIn.disabled = v; st.redraw(); });
  })();

  /* ---------------- Figure 3: scanline filling ---------------- */
  (function () {
    var fig = document.getElementById('fig-scan');
    // A five-pointed star drawn in one stroke (every second point), so its middle winds twice.
    var star = [];
    for (var k = 0; k < 5; k++) {
      var a = -Math.PI / 2 + (k * 2 % 5) * 2 * Math.PI / 5;
      star.push({ x: 16 + 9.4 * Math.cos(a), y: 10.6 + 9.4 * Math.sin(a) });
    }
    var pts = gridPoints(star), g = null, drag;
    var rule = 'nonzero', row = 9;
    var out = document.getElementById('scan-readout');
    var playBtn = document.getElementById('scan-play');

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C();
      g = gridIn(8, 8, w - 16, h - 16, COLS, ROWS);
      pts.sync(g);
      // rows already scanned
      var cov = new Float64Array(COLS * ROWS);
      for (var r = 0; r <= row; r++) rowFill(star, r, COLS, rule).forEach(function (k) { cov[r * COLS + k] = 1; });
      drawPixels(ctx, g, cov, c.accent2);
      drawGridLines(ctx, g, c.border);
      outline(ctx, g, star, c.ink, 1.2, [5, 4]);
      if (row >= 0 && row < ROWS) {
        var y = row + 0.5, cr = crossings(star, y), sp = spans(cr, rule);
        var py = g.oy + y * g.cell;
        // active edges
        cr.forEach(function (q) { D.line(ctx, toPx(g, star[q.edge]), toPx(g, star[(q.edge + 1) % star.length]), c.accent, 3); });
        // the spans being filled on this row
        ctx.save(); ctx.fillStyle = c.accent2; ctx.globalAlpha = 0.9;
        sp.forEach(function (s) { ctx.fillRect(g.ox + s[0] * g.cell, py - 3, (s[1] - s[0]) * g.cell, 6); });
        ctx.restore();
        D.line(ctx, { x: g.ox - 4, y: py }, { x: g.ox + COLS * g.cell + 4, y: py }, c.accent4, 1.5, [6, 4]);
        // crossings with their direction, and the running winding number between them
        var wsum = 0, small = g.cell < 14;
        cr.forEach(function (q, i) {
          var px = g.ox + q.x * g.cell;
          D.handle(ctx, { x: px, y: py }, { kind: 'dot', r: 4.5, color: c.accent });
          if (!small) D.label(ctx, q.dir > 0 ? '+1' : '−1', px, py - 9, { align: 'center', size: 11, mono: true, color: c.accent, bg: c.surface });
          wsum += q.dir;
          if (i < cr.length - 1) {
            var mid = g.ox + (q.x + cr[i + 1].x) / 2 * g.cell;
            if (!small || cr[i + 1].x - q.x > 1.6) D.label(ctx, String(wsum), mid, py + 19, { align: 'center', size: 11, mono: true, color: c.accent4, bg: c.surface });
          }
        });
        var label = 'Row ' + row + ' (y = ' + y + '): ' + cr.length + ' active edges';
        if (cr.length) label += ', crossings at x = ' + cr.map(function (q) { return q.x.toFixed(1); }).join(', ');
        label += '. ' + (sp.length ? 'Filled: ' + sp.map(function (s) { return s[0].toFixed(1) + '–' + s[1].toFixed(1); }).join(' and ') + '.' : 'Nothing to fill.');
        out.textContent = label;
      } else {
        out.textContent = row < 0 ? 'Press Play or Step to start scanning from the top row.' : 'Done: every row has been scanned.';
      }
      pts.handles.forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', hot: drag.isHot(i) }); });
    }, { aspect: 0.625, minHeight: 190, maxHeight: 540 });
    drag = Kit.drag(st, pts.handles, { onDrag: function (p, i) { pts.onDrag(g, p, i); } });
    st.redraw();

    var acc = 0;
    // Runs before the player's own handler: Play on a finished scan starts again from the top.
    playBtn.addEventListener('click', function () { if (!player.playing && row >= ROWS) { row = -1; st.redraw(); } });
    var player = Kit.ui.player(playBtn, function (dt) {
      acc += dt;
      if (acc < 0.14) return;
      acc = 0;
      row++;
      if (row >= ROWS) { row = ROWS; player.set(false); }
      st.redraw();
    });
    document.getElementById('scan-step').addEventListener('click', function () {
      player.set(false);
      row = row >= ROWS ? 0 : row + 1;
      st.redraw();
    });
    document.getElementById('scan-reset').addEventListener('click', function () { player.set(false); row = -1; st.redraw(); });
    Kit.ui.segmented(document.getElementById('scan-rule'), function (v) { rule = v; st.redraw(); });
  })();

  /* ---------------- Figure 4: why 1px lines go blurry ---------------- */
  (function () {
    var fig = document.getElementById('fig-line');
    var TOP = 6, NR = 9; // rows y = 6 … 14
    var offset = 0, width = 1, snap = false;
    var out = document.getElementById('line-readout');
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C(), NC = w < 520 ? 12 : 24; // fewer, bigger pixels on phones
      var g = gridIn(44, 10, w - 44 - 52, h - 20, NC, NR);
      var yc = 10 + offset;
      if (snap) yc = snapCentre(yc, width);
      var y0 = yc - width / 2, y1 = yc + width / 2;
      var cov = new Float64Array(NC * NR), rowsHit = [];
      for (var r = 0; r < NR; r++) {
        var v = bandCoverage(y0, y1, TOP + r);
        if (v > 1e-9) rowsHit.push({ row: TOP + r, v: v });
        for (var k = 2; k < NC - 2; k++) cov[r * NC + k] = v; // the line runs from x = 2 to x = NC − 2
      }
      ctx.save(); ctx.fillStyle = c.surface; ctx.fillRect(g.ox, g.oy, g.cell * NC, g.cell * NR); ctx.restore();
      drawPixels(ctx, g, cov, c.ink);
      drawGridLines(ctx, g, c.border);
      // pixel boundaries, labelled with their y
      for (var r2 = 0; r2 <= NR; r2++) {
        D.label(ctx, String(TOP + r2), g.ox - 8, g.oy + r2 * g.cell + 4, { align: 'right', size: 11, mono: true, color: c.muted });
      }
      rowsHit.forEach(function (q) {
        D.label(ctx, pct(q.v), g.ox + NC * g.cell + 8, g.oy + (q.row - TOP + 0.5) * g.cell + 4, { size: 12, mono: true, color: c.text });
      });
      // the ideal vector line
      var ax = g.ox + 2 * g.cell, bx = g.ox + (NC - 2) * g.cell;
      var vy0 = g.oy + (y0 - TOP) * g.cell, vy1 = g.oy + (y1 - TOP) * g.cell, vyc = g.oy + (yc - TOP) * g.cell;
      ctx.save(); ctx.strokeStyle = c.accent; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.strokeRect(ax, vy0, bx - ax, vy1 - vy0); ctx.restore();
      D.line(ctx, { x: ax - 6, y: vyc }, { x: bx + 6, y: vyc }, c.accent2, 1.5);
      D.label(ctx, 'centre y = ' + yc.toFixed(2), ax + 4, vy0 - 7, { size: 12, color: c.accent2, bg: c.surface });
      if (rowsHit.length === width) out.textContent = 'Crisp: the line fills ' + (width === 1 ? 'row ' + rowsHit[0].row : 'rows ' + rowsHit.map(function (q) { return q.row; }).join(' and ')) + ' exactly, at full strength.';
      else out.textContent = 'Blurry: ' + width + 'px of ink is spread over ' + rowsHit.length + ' rows (' + rowsHit.map(function (q) { return q.row + ': ' + pct(q.v); }).join(', ') + ').';
    }, { aspect: 0.42, minHeight: 210, maxHeight: 330 });
    Kit.ui.slider(document.getElementById('line-y'), function (v) { offset = v; st.redraw(); }, function (v) { return 'y = ' + (10 + v).toFixed(2); });
    Kit.ui.segmented(document.getElementById('line-w'), function (v) { width = +v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('line-snap'), function (v) { snap = v; st.redraw(); });
  })();

  /* ---------------- Figure 5: gamma ---------------- */
  (function () {
    var fig = document.getElementById('fig-gamma');
    var dark = false;
    var out = document.getElementById('gamma-readout');
    var GC = 12, GR = 6;
    var seg = [{ x: 0.6, y: 4.9 }, { x: 11.4, y: 1.3 }];
    var quad = strokeQuad(seg[0], seg[1], 1);
    var cov = rasterize(quad, GC, GR, 'exact');

    function grey(v) { var k = Math.round(M.clamp(v, 0, 1) * 255); return 'rgb(' + k + ',' + k + ',' + k + ')'; }

    /** Real-size spokes, one device pixel wide, blended pixel by pixel with ImageData. */
    function spokes(ctx, cx, cy, R, fg, bg, linear, dpr) {
      var size = Math.ceil(2 * R * dpr), img = ctx.createImageData(size, size), d = img.data;
      var acc = new Float64Array(size * size), n = 24, c = size / 2;
      for (var k = 0; k < n; k++) {
        var a = k * 2 * Math.PI / n + 0.13;
        var p = { x: c + Math.cos(a) * R * dpr * 0.28, y: c + Math.sin(a) * R * dpr * 0.28 };
        var q = { x: c + Math.cos(a) * (R * dpr - 2), y: c + Math.sin(a) * (R * dpr - 2) };
        var qd = strokeQuad(p, q, 1);
        var x0 = Math.max(0, Math.floor(Math.min(p.x, q.x) - 1)), x1 = Math.min(size - 1, Math.ceil(Math.max(p.x, q.x) + 1));
        var y0 = Math.max(0, Math.floor(Math.min(p.y, q.y) - 1)), y1 = Math.min(size - 1, Math.ceil(Math.max(p.y, q.y) + 1));
        for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
          if (M.distToSegment({ x: x + 0.5, y: y + 0.5 }, p, q) > 1.25) continue; // too far to be touched
          var v = coverageExact(qd, x, y);
          if (v) acc[y * size + x] = 1 - (1 - acc[y * size + x]) * (1 - v);
        }
      }
      for (var i = 0; i < size * size; i++) {
        var g = Math.round(blend(fg, bg, acc[i], linear) * 255);
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g;
        d[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, Math.round((cx - R) * dpr), Math.round((cy - R) * dpr));
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h, s) {
      var c = C(), fg = dark ? 1 : 0, bg = dark ? 0 : 1, pad = 12;
      var colW = (w - 3 * pad) / 2;
      [false, true].forEach(function (linear, col) {
        var x = pad + col * (colW + pad);
        D.label(ctx, linear ? 'Blended in linear light' : 'Blended in sRGB', x + colW / 2, 20, { align: 'center', size: 13, color: c.text });
        var gh = Math.min((h - 40) * 0.5, colW * GR / GC);
        var g = gridIn(x, 32, colW, gh, GC, GR);
        ctx.save(); ctx.fillStyle = grey(bg); ctx.fillRect(g.ox, g.oy, g.cell * GC, g.cell * GR); ctx.restore();
        for (var r = 0; r < GR; r++) for (var k = 0; k < GC; k++) {
          var v = cov[r * GC + k];
          if (!v) continue;
          ctx.fillStyle = grey(blend(fg, bg, v, linear));
          ctx.fillRect(g.ox + k * g.cell, g.oy + r * g.cell, g.cell, g.cell);
        }
        drawGridLines(ctx, g, dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.1)');
        ctx.save(); ctx.strokeStyle = c.border; ctx.strokeRect(g.ox, g.oy, g.cell * GC, g.cell * GR); ctx.restore();
        // the same coverage at real size
        var top = g.oy + g.cell * GR + 14, R = Math.max(20, Math.min((h - top - 10) / 2, colW / 2 - 4, 64));
        ctx.save(); ctx.fillStyle = grey(bg); ctx.fillRect(x + colW / 2 - R, top, 2 * R, 2 * R); ctx.restore();
        spokes(ctx, x + colW / 2, top + R, R, fg, bg, linear, s.dpr);
      });
      var half = blend(fg, bg, 0.5, false), halfLin = blend(fg, bg, 0.5, true);
      out.textContent = 'A pixel half covered by ' + (dark ? 'white on black' : 'black on white') + ': blending in sRGB gives ' + Math.round(half * 255) +
        ' (' + pct(toLinear(half)) + ' of full brightness), blending in linear light gives ' + Math.round(halfLin * 255) + ' (' + pct(toLinear(halfLin)) + '). ' +
        (dark ? 'So in sRGB the edges come out too dim, and light strokes look thinner.' : 'So in sRGB the edges come out too dark, and dark strokes look heavier.');
    }, { aspect: 0.5, minHeight: 250, maxHeight: 400 });
    Kit.ui.segmented(document.getElementById('gamma-mode'), function (v) { dark = v === 'dark'; st.redraw(); });
  })();

  /* ---------------- Challenge: make the icon crisp ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var GC = 20, GR = 11, SIDE = 6, BAR = 8, SNAP = 0.1;
    // Paths in pixel units: the square's top-left corner and the left end of the bar's centre line.
    var START = { sq: { x: 3.3, y: 2.7 }, bar: { x: 10.6, y: 7.35 } };
    var sq = { x: 0, y: 0 }, bar = { x: 0, y: 0 }, parts = [sq, bar];
    // Where each part is crisp: a 1px stroke wants its path on half pixels, a 2px stroke on whole ones.
    var WANT = [0.5, 0];
    var handles = [{ x: 0, y: 0 }, { x: 0, y: 0 }], g = null, drag;

    function reset() { sq.x = START.sq.x; sq.y = START.sq.y; bar.x = START.bar.x; bar.y = START.bar.y; }
    function keepInside(i) {
      if (i === 0) { sq.x = M.clamp(sq.x, 0.5, GC - SIDE - 0.5); sq.y = M.clamp(sq.y, 0.5, GR - SIDE - 0.5); }
      else { bar.x = M.clamp(bar.x, 0, GC - BAR); bar.y = M.clamp(bar.y, 1, GR - 1); }
    }
    /** How far v is from the nearest crisp position (a whole number + want). */
    function off(v, want) { return Math.abs(v - want - Math.round(v - want)); }
    /** Within a tenth of a pixel of a crisp position, click into it. */
    function magnet(v, want) { var k = Math.round(v - want) + want; return Math.abs(v - k) <= SNAP ? k : v; }
    function sgn(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }

    function rectCov(x0, y0, x1, y1, col, row) { return bandCoverage(x0, x1, col) * bandCoverage(y0, y1, row); }

    /** Exact coverage of every pixel: the square's 1px ring (outer box minus inner box) plus the 2px bar. */
    function coverage() {
      var cov = new Float64Array(GC * GR);
      for (var r = 0; r < GR; r++) {
        for (var k = 0; k < GC; k++) {
          var ring = rectCov(sq.x - 0.5, sq.y - 0.5, sq.x + SIDE + 0.5, sq.y + SIDE + 0.5, k, r) -
            rectCov(sq.x + 0.5, sq.y + 0.5, sq.x + SIDE - 0.5, sq.y + SIDE - 0.5, k, r);
          cov[r * GC + k] = Math.min(1, ring + rectCov(bar.x, bar.y - 1, bar.x + BAR, bar.y + 1, k, r));
        }
      }
      return cov;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C();
      g = gridIn(8, 8, w - 16, h - 16, GC, GR);
      var hs = toPx(g, { x: sq.x + SIDE / 2, y: sq.y + SIDE / 2 }), hb = toPx(g, { x: bar.x + BAR / 2, y: bar.y });
      handles[0].x = hs.x; handles[0].y = hs.y;
      handles[1].x = hb.x; handles[1].y = hb.y;

      var cov = coverage(), grey = 0;
      ctx.save(); ctx.fillStyle = c.surface; ctx.fillRect(g.ox, g.oy, g.cell * GC, g.cell * GR); ctx.restore();
      drawPixels(ctx, g, cov, c.ink);
      drawGridLines(ctx, g, c.border);
      // Ring every grey (partly covered) pixel in red.
      ctx.save();
      ctx.strokeStyle = c.danger;
      ctx.globalAlpha = 0.75;
      ctx.lineWidth = 1.25;
      for (var r = 0; r < GR; r++) {
        for (var k = 0; k < GC; k++) {
          var v = cov[r * GC + k];
          if (v <= 1e-6 || v >= 1 - 1e-6) continue;
          grey++;
          ctx.strokeRect(g.ox + k * g.cell + 2, g.oy + r * g.cell + 2, g.cell - 4, g.cell - 4);
        }
      }
      ctx.restore();

      // The paths themselves, with inspector-style positions.
      var p0 = toPx(g, sq), pb = toPx(g, bar);
      ctx.save();
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(p0.x, p0.y, SIDE * g.cell, SIDE * g.cell);
      ctx.restore();
      D.line(ctx, pb, toPx(g, { x: bar.x + BAR, y: bar.y }), c.accent2, 2);
      D.handle(ctx, handles[0], { kind: 'anchor', r: 5, color: c.accent, hot: drag.isHot(0) });
      D.handle(ctx, handles[1], { kind: 'handle', r: 6, color: c.accent2, hot: drag.isHot(1) });
      D.label(ctx, 'x ' + sq.x.toFixed(2) + ' · y ' + sq.y.toFixed(2), p0.x, Math.max(18, p0.y - g.cell * 0.5 - 6), { size: 11, mono: true, color: c.accent, bg: c.surface });
      D.label(ctx, 'x ' + bar.x.toFixed(2) + ' · y ' + bar.y.toFixed(2), pb.x, Math.min(h - 6, pb.y + g.cell * 1.5 + 14), { size: 11, mono: true, color: c.accent2, bg: c.surface });

      if (!grey) {
        out.textContent = 'No grey left: every pixel is either 100% or empty. Crisp!';
        if (window.Site) Site.solve('pixels-1');
        return;
      }
      var errs = [Math.max(off(sq.x, 0.5), off(sq.y, 0.5)), Math.max(off(bar.x, 0), off(bar.y, 0))];
      out.textContent = ['Square', 'Bar'].map(function (n, i) {
        return n + ': ' + (errs[i] < 1e-9 ? 'crisp' : errs[i].toFixed(2) + 'px off');
      }).join(' · ') + ' · ' + grey + ' grey pixel' + (grey === 1 ? '' : 's');
    }, { aspect: 0.56, minHeight: 190, maxHeight: 400 });

    reset();
    drag = Kit.drag(st, handles, {
      onDrag: function (p, i, dx, dy) {
        if (!g) return;
        var part = parts[i], want = WANT[i];
        if (drag.active < 0) {
          // Keyboard: nudge by a tenth of a pixel (a whole pixel with Shift), like a design tool.
          var step = Math.max(Math.abs(dx), Math.abs(dy)) >= 10 ? 1 : 0.1;
          part.x = Math.round((part.x + sgn(dx) * step) * 10) / 10;
          part.y = Math.round((part.y + sgn(dy) * step) * 10) / 10;
        } else {
          var m = toGrid(g, p);
          part.x = magnet(m.x - (i === 0 ? SIDE / 2 : BAR / 2), want);
          part.y = magnet(m.y - (i === 0 ? SIDE / 2 : 0), want);
        }
        keepInside(i);
      }
    });
    document.getElementById('ch-reset').addEventListener('click', function () { reset(); st.redraw(); });
    st.redraw();
  })();
})(typeof window !== 'undefined' ? window : global);
