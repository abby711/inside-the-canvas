/* Chapter 3 · Fill rules */
(function () {
  'use strict';

  /* ================================================================== */
  /* Pure geometry. No DOM and no Kit, so it runs (and is tested) in     */
  /* Node. Points are {x, y} in screen space (y down). A shape is a list */
  /* of contours, and a contour is a closed polygon (array of points).   */
  /* ================================================================== */

  var TAU = Math.PI * 2;

  /** Regular star polygon {n/k}: n points on a circle joined every k-th one, as one closed contour. */
  function starPolygon(cx, cy, r, n, k, rot) {
    var out = [];
    for (var i = 0; i < n; i++) {
      var a = rot + ((i * k) % n) * TAU / n;
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
    return out;
  }

  /** Circle as an n-gon. Clockwise on screen unless ccw is true. */
  function circlePoly(cx, cy, r, n, ccw) {
    var out = [];
    for (var i = 0; i < n; i++) {
      var a = (ccw ? -1 : 1) * i * TAU / n;
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
    return out;
  }

  /** Axis-aligned rectangle, clockwise on screen. */
  function rectPoly(x, y, w, h) {
    return [{ x: x, y: y }, { x: x + w, y: y }, { x: x + w, y: y + h }, { x: x, y: y + h }];
  }

  /** A curve that loops around its middle twice (a limaçon), its inner loop centred on (cx, cy). */
  function curlPoly(cx, cy, s, n) {
    var out = [];
    for (var i = 0; i < n; i++) {
      var t = i * TAU / n, r = 0.25 + 0.75 * Math.cos(t);   // r < 0 traces the inner loop
      out.push({ x: cx + s * (r * Math.cos(t) - 0.25), y: cy + s * r * Math.sin(t) });
    }
    return out;
  }

  /** A figure eight (lemniscate of Gerono): two lobes that wind in opposite directions. */
  function eightPoly(cx, cy, s, n) {
    var out = [];
    for (var i = 0; i < n; i++) {
      var t = i * TAU / n;
      out.push({ x: cx + s * Math.cos(t), y: cy + s * 1.1 * Math.sin(t) * Math.cos(t) });
    }
    return out;
  }

  var RAY = {                       // rotations that turn each ray direction into +x
    right: [1, 0, 0, 1],
    down: [0, 1, -1, 0],
    left: [-1, 0, 0, -1],
    up: [0, -1, 1, 0]
  };

  /**
   * Where a ray from p crosses the contours, nearest first.
   * Each crossing is {x, y, sign, d}: sign is +1 if the edge passes the ray clockwise around p
   * (for a ray pointing right, that's an edge heading down the screen), −1 if anticlockwise.
   * Half-open rule: an edge counts only if one end is on or above the ray's line and the other
   * strictly below, so a vertex lying exactly on the ray is never counted twice.
   */
  function crossings(contours, p, dir) {
    var R = RAY[dir || 'right'], out = [];
    function tf(q) { var dx = q.x - p.x, dy = q.y - p.y; return { x: R[0] * dx + R[1] * dy, y: R[2] * dx + R[3] * dy }; }
    contours.forEach(function (poly) {
      for (var i = 0, n = poly.length; i < n; i++) {
        var a = poly[i], b = poly[(i + 1) % n], A = tf(a), B = tf(b);
        var down = A.y <= 0 && B.y > 0, up = B.y <= 0 && A.y > 0;
        if (!down && !up) continue;
        var t = -A.y / (B.y - A.y), x = A.x + t * (B.x - A.x);
        if (x <= 0) continue;
        out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), sign: down ? 1 : -1, d: x });
      }
    });
    return out.sort(function (u, v) { return u.d - v.d; });
  }

  /** Winding number: the sum of the crossing signs (any ray direction gives the same total). */
  function windingAt(contours, p) {
    return crossings(contours, p, 'right').reduce(function (s, c) { return s + c.sign; }, 0);
  }

  function insideNonzero(contours, p) { return windingAt(contours, p) !== 0; }
  function insideEvenOdd(contours, p) { return crossings(contours, p, 'right').length % 2 === 1; }

  /** Twice the signed area, summed over contours (shoelace). Positive = clockwise on screen. */
  function signedArea(contours) {
    var a = 0;
    contours.forEach(function (poly) {
      for (var i = 0, n = poly.length; i < n; i++) {
        var p = poly[i], q = poly[(i + 1) % n];
        a += p.x * q.y - q.x * p.y;
      }
    });
    return a / 2;
  }

  /** Winding number sampled at the centre of each cell of a grid. windFn(p) defaults to windingAt. */
  function windingGrid(contours, w, h, step, windFn) {
    var cols = Math.ceil(w / step), rows = Math.ceil(h / step), data = new Int16Array(cols * rows);
    var f = windFn || function (p) { return windingAt(contours, p); };
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) data[r * cols + c] = f({ x: (c + 0.5) * step, y: (r + 0.5) * step });
    }
    return { cols: cols, rows: rows, step: step, data: data };
  }

  /** Σ winding × cell area: a grid estimate of the shoelace area. */
  function gridIntegral(grid) {
    var s = 0;
    for (var i = 0; i < grid.data.length; i++) s += grid.data[i];
    return s * grid.step * grid.step;
  }

  /**
   * Connected regions of equal winding number, each with a label spot as far from its edges as
   * possible. Cells the contours pass through act as walls, so regions that only touch at a
   * corner (like two points of a star) stay separate. Zero regions touching the border (the
   * outside) are skipped; holes are kept. Returns [{w, x, y, cells}].
   */
  function regionLabels(grid, contours, minCells) {
    var cols = grid.cols, rows = grid.rows, data = grid.data, N = cols * rows, step = grid.step;
    var comp = new Int32Array(N).fill(-1), dist = new Int32Array(N), out = [];
    var WALL = -2, id = 0;
    contours.forEach(function (poly) {
      for (var i = 0, n = poly.length; i < n; i++) {
        var a = poly[i], b = poly[(i + 1) % n];
        var k = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (step / 2)) + 1;
        for (var j = 0; j <= k; j++) {
          var cx = Math.floor((a.x + (b.x - a.x) * j / k) / step), cy = Math.floor((a.y + (b.y - a.y) * j / k) / step);
          if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) comp[cy * cols + cx] = WALL;
        }
      }
    });
    function nb(k, fn) {
      var x = k % cols, y = (k - x) / cols;
      if (x > 0) fn(k - 1); if (x < cols - 1) fn(k + 1);
      if (y > 0) fn(k - cols); if (y < rows - 1) fn(k + cols);
    }
    for (var s = 0; s < N; s++) {
      if (comp[s] !== -1) continue;
      var w = data[s], cells = [s], border = false;
      comp[s] = id;
      for (var i = 0; i < cells.length; i++) {
        var k = cells[i], kx = k % cols, ky = (k - kx) / cols;
        if (kx === 0 || ky === 0 || kx === cols - 1 || ky === rows - 1) border = true;
        nb(k, function (j) { if (comp[j] === -1 && data[j] === w) { comp[j] = id; cells.push(j); } });
      }
      if (!(w === 0 && border) && cells.length >= (minCells || 1)) {
        // Multi-source BFS from the region's edge cells; the deepest cell is the label spot.
        var queue = [], best = cells[0];
        cells.forEach(function (k) {
          var edge = false;
          var kx = k % cols, ky = (k - kx) / cols;
          if (kx === 0 || ky === 0 || kx === cols - 1 || ky === rows - 1) edge = true;
          nb(k, function (j) { if (comp[j] !== comp[k]) edge = true; });
          dist[k] = edge ? 0 : -1;
          if (edge) queue.push(k);
        });
        for (var q = 0; q < queue.length; q++) {
          var cur = queue[q];
          if (dist[cur] > dist[best]) best = cur;
          nb(cur, function (j) { if (comp[j] === comp[cur] && dist[j] < 0) { dist[j] = dist[cur] + 1; queue.push(j); } });
        }
        var bx = best % cols, by = (best - bx) / cols;
        out.push({ w: w, x: (bx + 0.5) * grid.step, y: (by + 0.5) * grid.step, cells: cells.length });
      }
      id++;
    }
    return out;
  }

  var F = {
    starPolygon: starPolygon, circlePoly: circlePoly, rectPoly: rectPoly, curlPoly: curlPoly, eightPoly: eightPoly,
    crossings: crossings, windingAt: windingAt, insideNonzero: insideNonzero, insideEvenOdd: insideEvenOdd,
    signedArea: signedArea, windingGrid: windingGrid, gridIntegral: gridIntegral, regionLabels: regionLabels
  };

  if (typeof document === 'undefined') { module.exports = F; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var M = Kit.math, D = Kit.draw, C = Kit.colors;

  // Positions are stored as fractions of the canvas size so figures survive resizing.
  function scaler(st, rel) {
    var pts = rel.map(function (p) { return { x: p[0] * st.w, y: p[1] * st.h }; });
    var prev = { w: st.w, h: st.h };
    st.onResize = function (w, h) {
      pts.forEach(function (p) { p.x = p.x / prev.w * w; p.y = p.y / prev.h * h; });
      prev = { w: w, h: h };
    };
    return pts;
  }

  function tracePath(ctx, contours) {
    ctx.beginPath();
    contours.forEach(function (poly) {
      poly.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.closePath();
    });
  }

  function fillShape(ctx, contours, rule, color, alpha) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    tracePath(ctx, contours);
    ctx.fill(rule);
    ctx.restore();
  }

  function outline(ctx, contours, color, width) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 2;
    ctx.lineJoin = 'round';
    tracePath(ctx, contours);
    ctx.stroke();
    ctx.restore();
  }

  /** Small arrowheads along each contour, every `spacing` px, showing its direction. */
  function arrows(ctx, contours, spacing, color) {
    ctx.save();
    ctx.fillStyle = color;
    contours.forEach(function (poly) {
      var next = spacing / 2;
      var walked = 0;
      for (var i = 0, n = poly.length; i < n; i++) {
        var a = poly[i], b = poly[(i + 1) % n], len = M.dist(a, b);
        while (next <= walked + len && len > 0) {
          var t = (next - walked) / len, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
          var ang = Math.atan2(b.y - a.y, b.x - a.x), s = 6;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(ang) * s, y + Math.sin(ang) * s);
          ctx.lineTo(x + Math.cos(ang + 2.5) * s, y + Math.sin(ang + 2.5) * s);
          ctx.lineTo(x + Math.cos(ang - 2.5) * s, y + Math.sin(ang - 2.5) * s);
          ctx.closePath();
          ctx.fill();
          next += spacing;
        }
        walked += len;
      }
    });
    ctx.restore();
  }

  /** Where a ray from p leaves the canvas. */
  function rayEnd(p, dir, w, h) {
    if (dir === 'right') return { x: w, y: p.y };
    if (dir === 'left') return { x: 0, y: p.y };
    if (dir === 'up') return { x: p.x, y: 0 };
    return { x: p.x, y: h };
  }

  function drawRay(ctx, p, dir, w, h, color) {
    var e = rayEnd(p, dir, w, h);
    D.line(ctx, p, e, color, 2, [6, 5]);
  }

  /** Winding-number labels for every region of a shape. */
  function labels(ctx, contours, w, h, opts) {
    opts = opts || {};
    var c = C();
    var step = opts.step || 6;
    var grid = F.windingGrid(contours, w, h, step, function (p) {
      var s = 0;
      contours.forEach(function (poly) { s += M.winding(p, poly); });
      return s;
    });
    F.regionLabels(grid, contours, opts.minCells || 30).forEach(function (L) {
      var txt = L.w > 0 && opts.plus ? '+' + L.w : L.w < 0 ? '−' + (-L.w) : String(L.w);
      var y = L.y;
      if (opts.avoid && M.dist(opts.avoid, L) < 16) y += 22;   // keep clear of a drag handle
      D.label(ctx, txt, L.x, y + 5, { align: 'center', size: 13, mono: true, bg: c.surface, color: L.w === 0 ? c.muted : c.text });
    });
    return grid;
  }

  function signed(n) { return n > 0 ? '+' + n : n < 0 ? '−' + (-n) : '0'; }

  /* ---------------- Figure 1: ray casting and even-odd ---------------- */
  (function () {
    var fig = document.getElementById('fig-ray');
    var dir = 'right', probe;
    var out = document.getElementById('ray-readout');

    function star(w, h) { return [F.starPolygon(w / 2, h * 0.53, Math.min(w, h) * 0.44, 5, 2, -Math.PI / 2)]; }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!probe) return;
      var c = C(), p = probe[0], shape = star(w, h);
      D.grid(ctx, w, h);
      fillShape(ctx, shape, 'evenodd', c.fillA);
      outline(ctx, shape, c.ink, 2);
      drawRay(ctx, p, dir, w, h, c.accent2);
      var xs = F.crossings(shape, p, dir);
      xs.forEach(function (x, i) {
        D.handle(ctx, x, { kind: 'handle', r: 9, color: c.accent2 });
        D.label(ctx, String(i + 1), x.x, x.y + 4, { align: 'center', size: 11, color: c.text });
      });
      var odd = xs.length % 2 === 1;
      D.handle(ctx, p, { kind: odd ? 'dot' : 'handle', r: 7, hot: drag.isHot(0), color: odd ? c.accent2 : c.muted });
      out.innerHTML = xs.length + ' crossing' + (xs.length === 1 ? '' : 's') + ' → ' +
        (odd ? 'odd → <span class="c2">inside</span>' : 'even → outside');
    }, { aspect: 0.55, minHeight: 280, maxHeight: 420 });

    probe = scaler(st, [[0.5, 0.47]]);
    var drag = Kit.drag(st, probe);
    Kit.ui.segmented(document.getElementById('ray-dir'), function (v) { dir = v; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Figure 2: winding numbers and nonzero ---------------- */
  (function () {
    var fig = document.getElementById('fig-winding');
    var shapeName = 'star', reversed = false, probe;
    var out = document.getElementById('winding-readout');

    function shape(w, h) {
      var s = Math.min(w, h), cx = w / 2, cy = h * 0.52, poly;
      if (shapeName === 'star') poly = F.starPolygon(cx, cy, s * 0.44, 5, 2, -Math.PI / 2);
      else if (shapeName === 'curl') poly = F.curlPoly(cx, cy, s * 0.6, 160);
      else poly = F.eightPoly(cx, cy, Math.min(w * 0.4, s * 0.8), 160);
      if (reversed) poly = poly.slice().reverse();
      return [poly];
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!probe) return;
      var c = C(), p = probe[0], sh = shape(w, h);
      D.grid(ctx, w, h);
      fillShape(ctx, sh, 'nonzero', c.fillA);
      outline(ctx, sh, c.ink, 2);
      arrows(ctx, sh, 64, c.ink);
      drawRay(ctx, p, 'right', w, h, c.accent2);
      var xs = F.crossings(sh, p, 'right'), sum = 0;
      xs.forEach(function (x) {
        sum += x.sign;
        var col = x.sign > 0 ? c.accent3 : c.accent4;
        D.handle(ctx, x, { kind: 'handle', r: 11, color: col });
        D.label(ctx, x.sign > 0 ? '+1' : '−1', x.x, x.y + 4, { align: 'center', size: 10, color: col, weight: 700 });
      });
      var inside = sum !== 0;
      D.handle(ctx, p, { kind: inside ? 'dot' : 'handle', r: 7, hot: drag.isHot(0), color: inside ? c.accent2 : c.muted });
      var terms = xs.map(function (x) { return '<span class="' + (x.sign > 0 ? 'c3' : 'c4') + '">' + (x.sign > 0 ? '+1' : '−1') + '</span>'; });
      out.innerHTML = (xs.length ? terms.join(' ') + ' = ' : 'No crossings: ') + signed(sum) + ' → nonzero says ' +
        (inside ? '<span class="c2">inside</span>' : 'outside') +
        ' <span style="color:var(--muted)">(even-odd says ' + (xs.length % 2 ? 'inside' : 'outside') + ')</span>';
    }, { aspect: 0.55, minHeight: 280, maxHeight: 420 });

    probe = scaler(st, [[0.5, 0.47]]);
    var drag = Kit.drag(st, probe);
    Kit.ui.segmented(document.getElementById('winding-shape'), function (v) { shapeName = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('winding-reverse'), function (v) { reversed = v; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Figure 3: same path, two rules ---------------- */
  (function () {
    var fig = document.getElementById('fig-rules');
    var rule = 'nonzero', shapeName = 'five', showNumbers = true;
    var out = document.getElementById('rules-readout');

    function shape(w, h) {
      var s = Math.min(w, h), cx = w / 2, cy = h * 0.52;
      if (shapeName === 'five') return [F.starPolygon(cx, cy, s * 0.45, 5, 2, -Math.PI / 2)];
      if (shapeName === 'seven') return [F.starPolygon(cx, cy, s * 0.46, 7, 3, -Math.PI / 2)];
      // Three overlapping rectangles, all drawn clockwise, with one spot inside all three
      var u = Math.min(w / 6, h / 3.7);
      return [
        F.rectPoly(cx - 2.6 * u, cy - 1.6 * u, 3.2 * u, 2 * u),
        F.rectPoly(cx - 0.6 * u, cy - 1.7 * u, 3.2 * u, 2 * u),
        F.rectPoly(cx - 1.6 * u, cy - 0.4 * u, 3.2 * u, 2 * u)
      ];
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C(), sh = shape(w, h);
      D.grid(ctx, w, h);
      fillShape(ctx, sh, rule, c.accent2, 0.55);
      outline(ctx, sh, c.ink, 2);
      if (showNumbers) labels(ctx, sh, w, h, { minCells: 12, step: 5 });
      out.innerHTML = rule === 'nonzero'
        ? '<strong>Nonzero</strong> fills every region whose winding number isn’t 0.'
        : '<strong>Even-odd</strong> fills only the regions with an odd winding number.';
    }, { aspect: 0.55, minHeight: 280, maxHeight: 420 });

    Kit.ui.segmented(document.getElementById('rules-rule'), function (v) { rule = v; st.redraw(); });
    Kit.ui.segmented(document.getElementById('rules-shape'), function (v) { shapeName = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('rules-numbers'), function (v) { showNumbers = v; st.redraw(); });
  })();

  /* ---------------- Figure 4: holes ---------------- */
  (function () {
    var fig = document.getElementById('fig-donut');
    var rule = 'nonzero', reversed = false, hole;
    var out = document.getElementById('donut-readout');

    function geom(w, h) {
      var R = Math.min(w * 0.3, h * 0.42);
      return { cx: w / 2, cy: h / 2, R: R, r: R * 0.5 };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!hole) return;
      var c = C(), g = geom(w, h), p = hole[0];
      var sh = [F.circlePoly(g.cx, g.cy, g.R, 96, false), F.circlePoly(p.x, p.y, g.r, 64, reversed)];
      D.grid(ctx, w, h);
      fillShape(ctx, sh, rule, c.accent2, 0.55);
      outline(ctx, sh, c.ink, 2);
      arrows(ctx, [sh[0]], 70, c.ink);
      arrows(ctx, [sh[1]], 48, reversed ? c.accent4 : c.ink);
      labels(ctx, sh, w, h, { minCells: 10, step: 5, avoid: p });
      D.handle(ctx, p, { kind: 'handle', r: 5, hot: drag.isHot(0), color: c.accent });
      var mid = 0;
      sh.forEach(function (poly) { mid += M.winding(p, poly); });
      var filled = rule === 'nonzero' ? mid !== 0 : mid % 2 !== 0;
      out.innerHTML = 'The inner circle runs ' + (reversed ? '<span class="c4">anticlockwise</span>, against' : 'clockwise, the same way as') +
        ' the outer one, so the middle has winding number ' + (mid < 0 ? '−' + (-mid) : mid) + '. ' +
        (rule === 'nonzero' ? 'Nonzero' : 'Even-odd') + (filled ? ' fills it.' : ' leaves a hole.');
    }, { aspect: 0.55, minHeight: 280, maxHeight: 420 });

    hole = scaler(st, [[0.5, 0.5]]);
    var drag = Kit.drag(st, hole);
    Kit.ui.segmented(document.getElementById('donut-rule'), function (v) { rule = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('donut-reverse'), function (v) { reversed = v; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Figure 5: winding playground ---------------- */
  (function () {
    var fig = document.getElementById('fig-play');
    var mode = 'winding', pts;
    var out = document.getElementById('play-readout');
    var START = [[0.14, 0.3], [0.78, 0.14], [0.36, 0.88], [0.56, 0.08], [0.88, 0.7], [0.18, 0.66], [0.62, 0.9]];

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C(), sh = [pts];
      D.grid(ctx, w, h);
      var step = w < 480 ? 6 : 8;
      var grid = F.windingGrid(sh, w, h, step, function (p) { return M.winding(p, pts); });
      if (mode === 'winding') {
        ctx.save();
        for (var r = 0; r < grid.rows; r++) {
          for (var k = 0; k < grid.cols; k++) {
            var v = grid.data[r * grid.cols + k];
            if (!v) continue;
            ctx.fillStyle = v > 0 ? c.accent : c.accent4;
            ctx.globalAlpha = Math.min(0.75, 0.2 * Math.abs(v));
            ctx.fillRect(k * step, r * step, step - 1, step - 1);
          }
        }
        ctx.restore();
      } else {
        fillShape(ctx, sh, mode, c.accent2, 0.55);
      }
      outline(ctx, sh, c.ink, 2);
      arrows(ctx, sh, 80, c.ink);
      F.regionLabels(grid, sh, w < 480 ? 16 : 12).forEach(function (L) {
        D.label(ctx, signed(L.w), L.x, L.y + 5, { align: 'center', size: 12, mono: true, bg: c.surface, color: L.w === 0 ? c.muted : c.text });
      });
      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', r: 5, hot: drag.isHot(i) }); });

      var area = M.area(pts), est = F.gridIntegral(grid);
      function fmt(v) { return (v < 0 ? '−' : '+') + Math.round(Math.abs(v)).toLocaleString('en-US') + ' px²'; }
      out.textContent = 'Shoelace area: ' + fmt(area) + ' · Σ winding × area (grid): ' + fmt(est);
    }, { aspect: 0.6, minHeight: 300, maxHeight: 460 });

    pts = scaler(st, START);
    var drag = Kit.drag(st, function () { return pts; });
    Kit.ui.segmented(document.getElementById('play-mode'), function (v) { mode = v; st.redraw(); });
    document.getElementById('play-reverse').addEventListener('click', function () { pts.reverse(); st.redraw(); });
    document.getElementById('play-add').addEventListener('click', function () {
      if (pts.length >= 12) return;
      var best = 0, bl = -1;
      pts.forEach(function (p, i) { var l = M.dist(p, pts[(i + 1) % pts.length]); if (l > bl) { bl = l; best = i; } });
      pts.splice(best + 1, 0, M.lerpP(pts[best], pts[(best + 1) % pts.length], 0.5));
      st.redraw();
    });
    document.getElementById('play-remove').addEventListener('click', function () {
      if (pts.length > 3) { pts.pop(); st.redraw(); }
    });
    document.getElementById('play-reset').addEventListener('click', function () {
      pts.length = 0;
      START.forEach(function (r) { pts.push({ x: r[0] * st.w, y: r[1] * st.h }); });
      st.redraw();
    });
    st.redraw();
  })();

  /* ---------------- Challenge: make the rules disagree ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var TARGET = [0.5, 0.52], STEP = 6;
    var pts, drag;

    // A regular pentagon around the target, in fractions of the canvas so it survives resizing.
    // It winds once around the target, and getting to twice takes moving at least three corners.
    function pentagon(w, h) {
      var r = Math.min(w, h) * 0.38, rel = [];
      for (var k = 0; k < 5; k++) {
        var a = -Math.PI / 2 + k * 2 * Math.PI / 5;
        rel.push([TARGET[0] + r * Math.cos(a) / w, TARGET[1] + r * Math.sin(a) / h]);
      }
      return rel;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C(), sh = [pts], t = { x: TARGET[0] * w, y: TARGET[1] * h };
      D.grid(ctx, w, h);
      // Orange: both rules fill it (odd winding). Purple: only nonzero does (even, but not zero).
      fillShape(ctx, sh, 'evenodd', c.accent2, 0.35);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.closePath();
      ctx.clip('evenodd');   // a big rectangle with the even-odd fill cut out of it
      fillShape(ctx, sh, 'nonzero', c.accent4, 0.5);
      ctx.restore();
      outline(ctx, sh, c.ink, 2);
      arrows(ctx, sh, 72, c.ink);

      var wn = F.windingAt(sh, t), split = wn !== 0 && wn % 2 === 0;
      ctx.save();
      ctx.strokeStyle = split ? c.accent3 : c.ink;
      ctx.fillStyle = split ? c.accent3 : c.ink;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(t.x, t.y, 10, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(t.x, t.y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      D.label(ctx, 'target', t.x, t.y + 27, { align: 'center', size: 11, color: c.muted, bg: c.surface });
      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', r: 5, hot: drag.isHot(i) }); });

      var wTxt = 'Winding number at the target: ' + signed(wn);
      if (split) {
        out.textContent = wTxt + '. Nonzero fills it and even-odd leaves it empty.';
        if (window.Site) Site.solve('fill-rules-1');
        return;
      }
      // How far is the nearest purple spot?
      var best = Infinity;
      var grid = F.windingGrid(sh, w, h, STEP, function (p) { return M.winding(p, pts); });
      for (var r = 0; r < grid.rows; r++) {
        for (var k = 0; k < grid.cols; k++) {
          var v = grid.data[r * grid.cols + k];
          if (v !== 0 && v % 2 === 0) best = Math.min(best, Math.hypot((k + 0.5) * STEP - t.x, (r + 0.5) * STEP - t.y));
        }
      }
      out.textContent = wTxt + (wn === 0 ? ', so both rules leave it empty.' : ', which is odd, so both rules fill it.') +
        (isFinite(best) ? ' Nearest purple: ' + Math.round(best) + 'px away.' : ' Nothing is wrapped twice yet. Think of the star.');
    }, { aspect: 0.55, minHeight: 300, maxHeight: 440 });

    pts = scaler(st, pentagon(st.w, st.h));
    drag = Kit.drag(st, pts);
    document.getElementById('ch-reset').addEventListener('click', function () {
      pentagon(st.w, st.h).forEach(function (r, i) { pts[i].x = r[0] * st.w; pts[i].y = r[1] * st.h; });
      st.redraw();
    });
    st.redraw();
  })();
})();
