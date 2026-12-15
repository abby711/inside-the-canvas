/* Chapter 12 · Pencil */
(function (root) {
  'use strict';
  // In Node (tests) there is no page: load the toolkit through a window shim so Kit.math exists.
  if (!root.Kit && typeof require === 'function') { root.window = root; require('../assets/kit.js'); }
  var Kit = root.Kit, M = Kit.math;

  /* ================================================================== */
  /* Pure functions, no DOM: sample strokes, smoothing, simplification, */
  /* Schneider's curve fitter, corners and variable-width outlines.     */
  /* ================================================================== */

  function pt(x, y) { return { x: x, y: y }; }

  /** Seeded PRNG (mulberry32), so the sample strokes look the same on every visit. */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function smoothstep(x) { x = M.clamp(x, 0, 1); return x * x * (3 - 2 * x); }

  /** Cumulative arc length of a polyline: s[i] = length from pts[0] to pts[i]. */
  function arcLengths(pts) {
    var s = [0];
    for (var i = 1; i < pts.length; i++) s.push(s[i - 1] + M.dist(pts[i], pts[i - 1]));
    return s;
  }

  /* ---------------- Sample strokes ---------------- */

  /** A path made of several pieces, each a function of u in 0…1, played one after another. */
  function seq(parts) {
    return function (u) {
      var k = Math.min(parts.length - 1, Math.floor(u * parts.length));
      return parts[k](u * parts.length - k);
    };
  }
  function cubicSeg(p0, p1, p2, p3) {
    var b = [pt(p0[0], p0[1]), pt(p1[0], p1[1]), pt(p2[0], p2[1]), pt(p3[0], p3[1])];
    return function (u) { return M.bezier(b, u); };
  }
  function lineSeg(a, b) { return function (u) { return pt(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u); }; }

  /**
   * Fake a recorded stroke so every figure has something in it before you draw. path(u) gives a point
   * in 0…1 canvas coordinates. The pen eases in and out, slows down in tight bends (as hands do) and
   * wobbles a little. The device reports at o.hz; every o.perFrame-th report is the one a plain
   * pointermove would deliver, and the reports in between are the "coalesced" extras.
   * o: { w, h, speed (px/ms), minSpeed, hz, perFrame, wobble (px), noise (px), seed }
   */
  function synthStroke(path, o) {
    var w = o.w, h = o.h, N = 3000, dense = [], i;
    for (i = 0; i <= N; i++) { var q = path(i / N); dense.push(pt(q.x * w, q.y * h)); }
    var s = arcLengths(dense), L = s[N];
    // Curvature at each dense sample, then the slowest speed nearby (hands brake before a bend).
    var kap = [0];
    for (i = 1; i < N; i++) {
      var a = M.sub(dense[i], dense[i - 1]), b = M.sub(dense[i + 1], dense[i]);
      var turn = Math.abs(Math.atan2(M.cross(a, b), M.dot(a, b)));
      kap.push(turn / Math.max(1e-6, (M.len(a) + M.len(b)) / 2));
    }
    kap.push(0);
    var cf = kap.map(function (k) { return M.clamp(Math.pow(Math.max(k, 1e-6) * 60, -1 / 3), 0.3, 1.25); });
    var slow = cf.map(function (v, j) {
      var m = v;
      for (var d = -12; d <= 12; d++) { var jj = j + d; if (jj >= 0 && jj <= N) m = Math.min(m, cf[jj]); }
      return m;
    });
    var r = rng(o.seed || 1), ph1 = r() * 6.28, ph2 = r() * 6.28;
    var hz = o.hz || 240, dt = 1000 / hz, per = o.perFrame || 4;
    var vmax = o.speed || 1.6, vmin = o.minSpeed || 0.12, ramp = Math.min(140, L / 4);
    var out = [], pos = 0, j = 0, k = 0;
    for (;;) {
      while (j < N - 1 && s[j + 1] < pos) j++;
      var seg = s[j + 1] - s[j], f = seg ? (pos - s[j]) / seg : 0;
      var p = M.lerpP(dense[j], dense[j + 1], M.clamp(f, 0, 1));
      var tan = M.norm(M.sub(dense[j + 1], dense[j])), nrm = M.perp(tan);
      var env = smoothstep(pos / ramp) * smoothstep((L - pos) / ramp);
      var v = Math.max(vmin, vmax * env * slow[j]);
      var off = (o.wobble || 0) * (0.6 * Math.sin(pos / 83 * 6.283 + ph1) + 0.4 * Math.sin(pos / 37 * 6.283 + ph2)) + (o.noise || 0) * (r() * 2 - 1);
      var pr = M.clamp(0.22 + 0.72 * (1 - v / vmax), 0.08, 1) * Math.pow(Math.min(1, (pos + 6) / 50, (L - pos + 6) / 90), 0.6);
      var last = pos >= L;
      out.push({
        x: p.x + nrm.x * off + (o.noise || 0) * 0.4 * (r() - 0.5),
        y: p.y + nrm.y * off + (o.noise || 0) * 0.4 * (r() - 0.5),
        t: k * dt, p: M.clamp(pr + 0.04 * (r() - 0.5), 0.05, 1),
        c: !(k === 0 || k % per === 0 || last)
      });
      if (last) break;
      pos = Math.min(L, pos + v * dt);
      k++;
    }
    return out;
  }

  /** The sample strokes, in 0…1 canvas coordinates. */
  var PATHS = {
    // A row of cursive loops: fast in the middle, slow at the ends.
    loops: function (u) {
      var th = -Math.PI * 0.5 + u * Math.PI * 2 * 3.25;
      return pt(0.08 + 0.82 * u - 0.07 * Math.sin(th), 0.52 - 0.25 * Math.cos(th) - 0.05 * u);
    },
    // A spiral that unwinds into a swoosh.
    spiral: (function () {
      function sp(u) {
        var phi = u * Math.PI * 4.2, R = 14 + 120 * u;
        return pt(0.3 + R * Math.cos(phi) / 900, 0.5 + R * Math.sin(phi) / 405);
      }
      var e = sp(1), e2 = sp(0.999), d = M.norm(M.sub(e, e2));
      var tail = cubicSeg([e.x, e.y], [e.x + d.x * 0.18, e.y + d.y * 0.4], [0.68, 0.95], [0.93, 0.3]);
      return seq([sp, sp, sp, tail].map(function (f, i) {
        return i < 3 ? function (u) { return sp((i + u) / 3); } : f;
      }));
    })(),
    // A hand-drawn heartbeat: long flat runs and sharp spikes.
    ecg: function (u) {
      function bump(z) { return Math.abs(z) < 1 ? 0.5 + 0.5 * Math.cos(Math.PI * z) : 0; }
      function tri(z) { return Math.abs(z) < 1 ? 1 - Math.abs(z) : 0; }
      var x = 0.04 + 0.92 * u, y = 0.64;
      [0.3, 0.72].forEach(function (c) {
        y -= 0.08 * bump((x - (c - 0.11)) / 0.035);
        y += 0.06 * tri((x - (c - 0.026)) / 0.012);
        y -= 0.5 * tri((x - c) / 0.016);
        y += 0.2 * tri((x - (c + 0.026)) / 0.012);
        y -= 0.13 * bump((x - (c + 0.13)) / 0.05);
      });
      return pt(x, y);
    },
    // A lazy figure eight.
    eight: function (u) {
      var t = -0.3 + u * (Math.PI * 2 + 0.75), d = 1 + Math.sin(t) * Math.sin(t);
      return pt(0.5 + 0.4 * Math.cos(t) / d, 0.5 + 0.78 * Math.sin(t) * Math.cos(t) / d);
    },
    // A zigzag whose corners get gentler (turns of about 143°, 95° and 55°), then a smooth loop.
    zigzag: seq([
      lineSeg([0.05, 0.78], [0.13, 0.22]),
      lineSeg([0.13, 0.22], [0.22, 0.78]),
      lineSeg([0.22, 0.78], [0.38, 0.62]),
      lineSeg([0.38, 0.62], [0.5, 0.776]),
      cubicSeg([0.5, 0.776], [0.6, 0.93], [0.8, 0.8], [0.8, 0.5]),
      cubicSeg([0.8, 0.5], [0.8, 0.22], [0.6, 0.18], [0.6, 0.4]),
      cubicSeg([0.6, 0.4], [0.6, 0.62], [0.8, 0.7], [0.95, 0.55])
    ]),
    // A signature-like swash: a growing wave, then an underline that swoops back.
    swash: (function () {
      function wave(u) { return pt(0.06 + 0.5 * u, 0.42 - 0.2 * Math.sin(Math.PI * 4 * u) * (0.45 + 0.55 * u)); }
      var e = wave(1);
      return seq([
        function (u) { return wave(u * 0.5); },
        function (u) { return wave(0.5 + u * 0.5); },
        cubicSeg([e.x, e.y], [e.x + 0.06, e.y + 0.5], [0.06, 0.95], [0.3, 0.8]),
        cubicSeg([0.3, 0.8], [0.5, 0.68], [0.76, 0.64], [0.94, 0.7])
      ]);
    })()
  };

  /* ---------------- Cleaning up the input ---------------- */

  /** Drop points closer than minDist to the last kept one. The real end point is always kept. */
  function dedupe(pts, minDist) {
    if (!pts.length) return [];
    var out = [pts[0]], i;
    for (i = 1; i < pts.length - 1; i++) if (M.dist(pts[i], out[out.length - 1]) >= minDist) out.push(pts[i]);
    var last = pts[pts.length - 1];
    if (pts.length > 1) {
      if (out.length > 1 && M.dist(last, out[out.length - 1]) < minDist) out[out.length - 1] = last;
      else if (M.dist(last, out[out.length - 1]) > 1e-9) out.push(last);
    }
    return out;
  }

  /**
   * Exponential smoothing, the live kind: each new ink point moves a fraction α of the way from the
   * previous ink point toward the pen. α depends on the time since the last sample, α = 1 − e^(−dt/τ),
   * so the result doesn't depend on how often the device reports. Steady motion lags by about τ ms.
   */
  function emaSmooth(pts, tau) {
    if (!pts.length) return [];
    var out = [{ x: pts[0].x, y: pts[0].y, t: pts[0].t }];
    for (var i = 1; i < pts.length; i++) {
      var prev = out[i - 1], dt = pts[i].t - pts[i - 1].t;
      if (!isFinite(dt) || dt < 0) dt = 4;
      var a = tau > 0 ? 1 - Math.exp(-dt / tau) : 1;
      out.push({ x: prev.x + a * (pts[i].x - prev.x), y: prev.y + a * (pts[i].y - prev.y), t: pts[i].t });
    }
    return out;
  }

  /** Centred moving average over `win` points (odd). The window shrinks near the ends, so the
   *  first and last points stay exactly where they were. */
  function movingAverage(pts, win) {
    var half = Math.max(0, Math.floor(win / 2)), n = pts.length, out = [];
    for (var i = 0; i < n; i++) {
      var k = Math.min(half, i, n - 1 - i), sx = 0, sy = 0;
      for (var j = i - k; j <= i + k; j++) { sx += pts[j].x; sy += pts[j].y; }
      out.push({ x: sx / (2 * k + 1), y: sy / (2 * k + 1), t: pts[i].t, p: pts[i].p });
    }
    return out;
  }

  /** Average distance from each point to the midpoint of its neighbours: a measure of jitter. */
  function wobble(pts) {
    if (pts.length < 3) return 0;
    var sum = 0;
    for (var i = 1; i < pts.length - 1; i++) {
      sum += Math.hypot(pts[i].x - (pts[i - 1].x + pts[i + 1].x) / 2, pts[i].y - (pts[i - 1].y + pts[i + 1].y) / 2);
    }
    return sum / (pts.length - 2);
  }

  /** The light clean-up the fitter gets: a 5-point moving average, then points at least 2px apart. */
  function prepare(raw) { return dedupe(movingAverage(raw, 5), 2); }

  /* ---------------- Ramer–Douglas–Peucker ---------------- */

  /**
   * Keep the two ends. Find the point farthest from the line between them. If it's within eps, drop
   * everything in between; otherwise keep it and repeat on both halves. Uses a stack instead of
   * recursion and records every test in `steps`, in the order a recursive version would make them.
   * Distances are to the segment (not the infinite line), which also copes with loops that end
   * where they started.
   */
  function rdp(pts, eps) {
    var n = pts.length, keep = [], steps = [], i;
    for (i = 0; i < n; i++) keep.push(n <= 2 || i === 0 || i === n - 1);
    var stack = n > 2 ? [[0, n - 1]] : [];
    while (stack.length) {
      var seg = stack.pop(), a = seg[0], b = seg[1];
      if (b - a < 2) continue;
      var far = -1, dmax = -1;
      for (i = a + 1; i < b; i++) {
        var d = M.distToSegment(pts[i], pts[a], pts[b]);
        if (d > dmax) { dmax = d; far = i; }
      }
      var kept = dmax > eps;
      steps.push({ a: a, b: b, far: far, dist: dmax, kept: kept });
      if (kept) {
        keep[far] = true;
        stack.push([far, b]);
        stack.push([a, far]);
      }
    }
    var idx = [];
    for (i = 0; i < n; i++) if (keep[i]) idx.push(i);
    return { keep: idx, steps: steps };
  }

  /* ---------------- Schneider's curve fitter ---------------- */
  /*
   * Philip J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves", Graphics Gems (1990).
   * Fit one cubic to a run of points with fixed end tangents (least squares picks the handle lengths).
   * If the worst point is within the error, keep it. If it's close, improve the parameters with
   * Newton–Raphson and try again, up to four times ("close" is a tuning knob: here, a miss under 10×
   * the error). Otherwise split at the worst point and fit both halves, sharing a tangent there so the
   * joint is smooth. Errors here are distances in px (the original code compares squared distances).
   */

  function bezAt(b, t) {
    var u = 1 - t, a = u * u * u, c = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
    return pt(a * b[0].x + c * b[1].x + d * b[2].x + e * b[3].x, a * b[0].y + c * b[1].y + d * b[2].y + e * b[3].y);
  }
  function bezD1(b, t) { return M.cubicTangent(b[0], b[1], b[2], b[3], t); }
  function bezD2(b, t) {
    var u = 1 - t;
    return pt(6 * u * (b[2].x - 2 * b[1].x + b[0].x) + 6 * t * (b[3].x - 2 * b[2].x + b[1].x),
      6 * u * (b[2].y - 2 * b[1].y + b[0].y) + 6 * t * (b[3].y - 2 * b[2].y + b[1].y));
  }

  /** Unit vector from d[i] toward the first point at least `reach` px away, stepping by `step`, never past `stop`.
   *  With reach 0 this is Schneider's neighbour-to-neighbour tangent; a few px of reach ignores jitter. */
  function tangentFrom(d, i, step, stop, reach) {
    var j = i + step;
    while (j !== stop && M.dist(d[j], d[i]) < reach) j += step;
    var v = M.sub(d[j], d[i]), l = M.len(v);
    return l > 1e-12 ? pt(v.x / l, v.y / l) : pt(step, 0);
  }
  /** Tangent at an interior split point, pointing backwards (toward `first`). */
  function centerTangent(d, c, first, last, reach) {
    var back = tangentFrom(d, c, -1, first, reach), fwd = tangentFrom(d, c, 1, last, reach);
    var v = M.sub(back, fwd), l = M.len(v);
    return l > 1e-9 ? pt(v.x / l, v.y / l) : back; // a cusp: fall back to the incoming direction
  }

  /** Chord-length parameters: u runs 0…1 in proportion to distance along the points. */
  function chordParams(d, first, last) {
    var u = [0], i;
    for (i = first + 1; i <= last; i++) u.push(u[u.length - 1] + M.dist(d[i], d[i - 1]));
    var L = u[u.length - 1] || 1;
    for (i = 0; i < u.length; i++) u[i] /= L;
    return u;
  }

  /** Least squares for the two handle lengths, with the handle directions fixed to t1 and t2. */
  function generateBezier(d, first, last, u, t1, t2) {
    var p0 = d[first], p3 = d[last], c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (var i = 0; i < u.length; i++) {
      var s = u[i], r = 1 - s, b0 = r * r * r, b1 = 3 * s * r * r, b2 = 3 * s * s * r, b3 = s * s * s;
      var a1 = M.scale(t1, b1), a2 = M.scale(t2, b2);
      c00 += M.dot(a1, a1); c01 += M.dot(a1, a2); c11 += M.dot(a2, a2);
      var tmp = pt(d[first + i].x - (p0.x * (b0 + b1) + p3.x * (b2 + b3)), d[first + i].y - (p0.y * (b0 + b1) + p3.y * (b2 + b3)));
      x0 += M.dot(a1, tmp); x1 += M.dot(a2, tmp);
    }
    var det = c00 * c11 - c01 * c01;
    var al = det ? (x0 * c11 - x1 * c01) / det : 0, ar = det ? (c00 * x1 - c01 * x0) / det : 0;
    var seg = M.dist(p0, p3), eps = 1e-6 * seg;
    // Too short or backwards: fall back to Wu and Barsky's rule of thumb, a third of the chord.
    if (!(al >= eps) || !(ar >= eps)) { al = seg / 3; ar = seg / 3; }
    return [p0, M.add(p0, M.scale(t1, al)), M.add(p3, M.scale(t2, ar)), p3];
  }

  /** Worst distance between each interior point and the curve at that point's parameter. */
  function maxError(d, first, last, b, u) {
    var max = 0, at = Math.floor((first + last) / 2);
    for (var i = first + 1; i < last; i++) {
      var e = M.dist(bezAt(b, u[i - first]), d[i]);
      if (e >= max) { max = e; at = i; }
    }
    return { err: max, at: at };
  }

  /** One Newton–Raphson step for each parameter: slide it to where the curve is closest to its point. */
  function reparameterize(d, first, b, u) {
    return u.map(function (s, i) {
      var p = d[first + i], q = bezAt(b, s), q1 = bezD1(b, s), q2 = bezD2(b, s);
      var num = (q.x - p.x) * q1.x + (q.y - p.y) * q1.y;
      var den = q1.x * q1.x + q1.y * q1.y + (q.x - p.x) * q2.x + (q.y - p.y) * q2.y;
      return den ? M.clamp(s - num / den, 0, 1) : s;
    });
  }

  function fitCubic(d, first, last, t1, t2, error, o, out, trace) {
    var b;
    if (last - first === 1) {
      var third = M.dist(d[first], d[last]) / 3;
      b = [d[first], M.add(d[first], M.scale(t1, third)), M.add(d[last], M.scale(t2, third)), d[last]];
      out.push({ p: b, first: first, last: last });
      trace.push({ p: b, first: first, last: last, err: 0, at: -1, ok: true });
      return;
    }
    var u = chordParams(d, first, last);
    b = generateBezier(d, first, last, u, t1, t2);
    var me = maxError(d, first, last, b, u);
    if (me.err > error && me.err < error * o.iterFactor) {
      for (var k = 0; k < o.iterations && me.err > error; k++) {
        u = reparameterize(d, first, b, u);
        b = generateBezier(d, first, last, u, t1, t2);
        me = maxError(d, first, last, b, u);
      }
    }
    var ok = me.err <= error;
    trace.push({ p: b, first: first, last: last, err: me.err, at: me.at, ut: u[me.at - first], ok: ok });
    if (ok) { out.push({ p: b, first: first, last: last }); return; }
    var c = centerTangent(d, me.at, first, last, o.reach);
    fitCubic(d, first, me.at, t1, c, error, o, out, trace);
    fitCubic(d, me.at, last, M.scale(c, -1), t2, error, o, out, trace);
  }

  /**
   * Fit cubic Béziers to points within `error` px. Returns { curves: [{p: [p0, p1, p2, p3], first, last}],
   * attempts (every curve tried, in order), pts (the de-duplicated points that were fitted) }.
   * opts.reach: how far (px) to look for tangent directions (0 = neighbouring points, as in the original).
   */
  function fitCurve(points, error, opts) {
    opts = opts || {};
    var d = dedupe(points, opts.minDist || 1e-6), out = [], trace = [];
    if (d.length < 2) return { curves: out, attempts: trace, pts: d };
    var o = { reach: opts.reach || 0, iterFactor: opts.iterFactor || 10, iterations: opts.iterations || 4 }, n = d.length - 1;
    fitCubic(d, 0, n, tangentFrom(d, 0, 1, n, o.reach), tangentFrom(d, n, -1, 0, o.reach), error, o, out, trace);
    return { curves: out, attempts: trace, pts: d };
  }

  function closestOnSegment(p, a, b) {
    var ab = M.sub(b, a), l2 = M.dot(ab, ab), t = l2 ? M.clamp(M.dot(M.sub(p, a), ab) / l2, 0, 1) : 0;
    return pt(a.x + ab.x * t, a.y + ab.y * t);
  }

  /** True fitting error: the largest distance from a point to its curve (found on a finely flattened copy). */
  function fitError(d, curves) {
    var worst = { err: 0, index: -1, near: null };
    curves.forEach(function (c) {
      var poly = M.flatten(c.p, 0.02);
      for (var i = c.first; i <= c.last; i++) {
        var best = Infinity, near = null;
        for (var k = 1; k < poly.length; k++) {
          var q = closestOnSegment(d[i], poly[k - 1], poly[k]), e = M.dist(q, d[i]);
          if (e < best) { best = e; near = q; }
        }
        if (best > worst.err) worst = { err: best, index: i, near: near };
      }
    });
    return worst;
  }

  /* ---------------- Corners ---------------- */

  /**
   * Find sharp turns. At each point, compare the direction from a point `reach` px back with the
   * direction to a point `reach` px ahead (looking a little way off ignores jitter). Where the turn is
   * at least `angleDeg`, keep only the sharpest point of each run, and keep corners `reach` apart.
   * Returns [{ index, angle }].
   */
  function findCorners(d, angleDeg, reach) {
    var n = d.length, s = arcLengths(d), turn = [], i, j = 0, k = 1;
    for (i = 0; i < n; i++) turn.push(0);
    for (i = 1; i < n - 1; i++) {
      while (j + 1 < i && s[i] - s[j + 1] >= reach) j++;
      if (k <= i) k = i + 1;
      while (k < n - 1 && s[k] - s[i] < reach) k++;
      if (s[i] - s[j] < reach * 0.6 || s[k] - s[i] < reach * 0.6) continue; // too near an end to judge
      var a = M.sub(d[i], d[j]), b = M.sub(d[k], d[i]);
      turn[i] = Math.atan2(Math.abs(M.cross(a, b)), M.dot(a, b)) * 180 / Math.PI;
    }
    var picks = [], run = null;
    for (i = 0; i <= n; i++) {
      var on = i < n && turn[i] >= angleDeg;
      if (on) { if (run === null || turn[i] > turn[run]) run = i; }
      else if (run !== null) { picks.push(run); run = null; }
    }
    // Two picks closer than `reach` along the stroke are the same corner: keep the sharper.
    var out = [];
    picks.forEach(function (p) {
      var prev = out[out.length - 1];
      if (prev && s[p] - s[prev.index] < reach) { if (turn[p] > prev.angle) { prev.index = p; prev.angle = turn[p]; } }
      else out.push({ index: p, angle: turn[p] });
    });
    return out;
  }

  /** Cut the points at the corners and fit each run on its own, so the curves meet at an angle there. */
  function fitWithCorners(d, error, corners, opts) {
    var cuts = [0].concat(corners.map(function (c) { return c.index; }), [d.length - 1]);
    var res = { curves: [], attempts: [], pts: d };
    for (var i = 0; i < cuts.length - 1; i++) {
      var a = cuts[i], b = cuts[i + 1];
      if (b <= a) continue;
      var r = fitCurve(d.slice(a, b + 1), error, opts);
      r.curves.forEach(function (c) { res.curves.push({ p: c.p, first: c.first + a, last: c.last + a }); });
      r.attempts.forEach(function (c) { c.first += a; c.last += a; if (c.at >= 0) c.at += a; res.attempts.push(c); });
    }
    return res;
  }

  /* ---------------- Variable width ---------------- */

  /** Pen speed at each point in px/ms, measured over at least 12 ms so identical timestamps can't blow up. */
  function speeds(pts) {
    var n = pts.length, out = [], s = arcLengths(pts);
    for (var i = 0; i < n; i++) {
      var a = i, b = i;
      while ((pts[b].t - pts[a].t < 12) && (a > 0 || b < n - 1)) { if (a > 0) a--; if (b < n - 1) b++; }
      var dt = pts[b].t - pts[a].t;
      out.push(dt > 0 && isFinite(dt) ? (s[b] - s[a]) / dt : 0);
    }
    return out;
  }

  /**
   * Radius at each point, with perfect-freehand's formula: r = size × (0.5 − thinning × (0.5 − pressure)).
   * source 'pressure' uses the pen's pressure; 'speed' fakes it (fast = light); 'none' uses 0.5 everywhere.
   */
  function radii(pts, o) {
    var v = o.source === 'speed' ? speeds(pts) : null, pr = 0.5;
    return pts.map(function (p, i) {
      var target = o.source === 'pressure' ? (p.p == null ? 0.5 : p.p) : o.source === 'speed' ? 1 - M.clamp(v[i] / (o.vRef || 2), 0, 1) : 0.5;
      pr = i ? pr + (target - pr) * (o.source === 'speed' ? 0.25 : 1) : target; // ease simulated pressure
      return Math.max(0.3, o.size * (0.5 - o.thinning * (0.5 - pr)));
    });
  }

  /**
   * Outline of a stroke whose radius varies: one side forwards, a round cap, the other side back, and a
   * round cap again. Where the stroke bends, the outer side gets a little arc (a round join) so it
   * doesn't leave a notch; the inner side takes a single point between the two segments' offsets.
   */
  function strokeOutline(pts, r, capSteps) {
    var n = pts.length, steps = capSteps || 10, out = [], i, k;
    if (!n) return out;
    if (n === 1) {
      for (i = 0; i < steps * 2; i++) { var a0 = i / (steps * 2) * Math.PI * 2; out.push(pt(pts[0].x + r[0] * Math.cos(a0), pts[0].y + r[0] * Math.sin(a0))); }
      return out;
    }
    var dirs = [], norms = [];
    for (i = 0; i < n - 1; i++) { var dv = M.norm(M.sub(pts[i + 1], pts[i])); dirs.push(dv); norms.push(M.perp(dv)); }
    var left = [], right = [];
    function off(c, nv, rad) { return pt(c.x + nv.x * rad, c.y + nv.y * rad); }
    function arc(list, c, rad, from, to) { // from one normal to the other the short way, both ends included
      var a = Math.atan2(from.y, from.x), da = Math.atan2(M.cross(from, to), M.dot(from, to)), m = Math.ceil(Math.abs(da) / (Math.PI / 10));
      for (var j = 0; j <= m; j++) list.push(pt(c.x + rad * Math.cos(a + da * j / m), c.y + rad * Math.sin(a + da * j / m)));
    }
    for (i = 0; i < n; i++) {
      var np = norms[Math.max(0, i - 1)], nn = norms[Math.min(n - 2, i)], p = pts[i];
      var turn = Math.atan2(M.cross(np, nn), M.dot(np, nn));
      var avg = M.add(np, nn), al = M.len(avg), mid = al > 0.2 ? M.scale(avg, 1 / al) : nn;
      if (Math.abs(turn) < 0.3) { left.push(off(p, mid, r[i])); right.push(off(p, mid, -r[i])); continue; }
      // Bending toward the +normal side makes that side the inner one.
      var inner = M.dot(dirs[Math.min(n - 2, i)], np) > 0 ? 1 : -1;
      if (inner > 0) { left.push(off(p, mid, r[i])); arc(right, p, r[i], M.scale(np, -1), M.scale(nn, -1)); }
      else { arc(left, p, r[i], np, nn); right.push(off(p, mid, -r[i])); }
    }
    function cap(c, rad, from) { // the points strictly inside a half circle that starts at angle `from`
      for (k = 1; k < steps; k++) { var a = from - Math.PI * k / steps; out.push(pt(c.x + rad * Math.cos(a), c.y + rad * Math.sin(a))); }
    }
    var d0 = dirs[0], d1 = dirs[n - 2];
    for (i = 0; i < left.length; i++) out.push(left[i]);
    cap(pts[n - 1], r[n - 1], Math.atan2(d1.y, d1.x) + Math.PI / 2);
    for (i = right.length - 1; i >= 0; i--) out.push(right[i]);
    cap(pts[0], r[0], Math.atan2(d0.y, d0.x) - Math.PI / 2);
    return out;
  }

  /* ---------------- The challenge's dashed S ---------------- */

  /** Cubics for a circular arc from angle a0 to a1 (radians, y down), at most 90° each, k = 4/3·tan(θ/4). */
  function arcCubics(c, r, a0, a1) {
    var n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9)), da = (a1 - a0) / n, k = 4 / 3 * Math.tan(da / 4), out = [];
    for (var i = 0; i < n; i++) {
      var a = a0 + da * i, b = a + da;
      var p0 = pt(c.x + r * Math.cos(a), c.y + r * Math.sin(a)), p3 = pt(c.x + r * Math.cos(b), c.y + r * Math.sin(b));
      out.push([p0, pt(p0.x - k * r * Math.sin(a), p0.y + k * r * Math.cos(a)), pt(p3.x + k * r * Math.sin(b), p3.y - k * r * Math.cos(b)), p3]);
    }
    return out;
  }

  /** The S: two stacked 240° arcs, three cubics each. Sized to fit a w × h canvas. */
  function sGuide(w, h) {
    var s = Math.min((h - 40) / 0.86, (w - 32) / 0.43), cx = w / 2, cy = h / 2, r = 0.215 * s;
    var up = pt(cx, cy - 0.215 * s), lo = pt(cx, cy + 0.215 * s);
    return arcCubics(up, r, -Math.PI / 6, -Math.PI * 1.5).concat(arcCubics(lo, r, -Math.PI / 2, Math.PI * 5 / 6));
  }

  /** Points every `step` px along a list of cubics. */
  function sampleCubics(cubics, step) {
    var poly = [];
    cubics.forEach(function (b, i) { M.flatten(b, 0.1).forEach(function (p, j) { if (i === 0 || j > 0) poly.push(p); }); });
    var s = arcLengths(poly), L = s[s.length - 1], out = [], j = 0;
    for (var d = 0; d <= L + 1e-9; d += step) {
      while (j < poly.length - 2 && s[j + 1] < d) j++;
      var seg = s[j + 1] - s[j];
      out.push(M.lerpP(poly[j], poly[j + 1], seg ? M.clamp((d - s[j]) / seg, 0, 1) : 0));
    }
    return out;
  }

  /** Distance from p to a polyline. */
  function distToPolyline(p, poly) {
    var best = Infinity;
    for (var i = 1; i < poly.length; i++) best = Math.min(best, M.distToSegment(p, poly[i - 1], poly[i]));
    if (poly.length === 1) best = M.dist(p, poly[0]);
    return best;
  }

  /**
   * How well a stroke traces a guide. covered[i] is true if guide sample i is within `radius` of the
   * stroke; worst is the stroke point farthest from the guide.
   */
  function traceScore(guide, stroke, radius) {
    var covered = guide.map(function (g) { return stroke.length > 0 && distToPolyline(g, stroke) <= radius; });
    var worst = 0;
    stroke.forEach(function (p) { worst = Math.max(worst, distToPolyline(p, guide)); });
    var n = covered.filter(Boolean).length;
    return { covered: covered, coverage: guide.length ? n / guide.length : 0, worst: worst };
  }

  var api = {
    rng: rng, synthStroke: synthStroke, PATHS: PATHS, arcLengths: arcLengths,
    dedupe: dedupe, emaSmooth: emaSmooth, movingAverage: movingAverage, wobble: wobble, prepare: prepare,
    rdp: rdp, bezAt: bezAt, fitCurve: fitCurve, fitError: fitError, chordParams: chordParams,
    generateBezier: generateBezier, findCorners: findCorners, fitWithCorners: fitWithCorners,
    speeds: speeds, radii: radii, strokeOutline: strokeOutline,
    arcCubics: arcCubics, sGuide: sGuide, sampleCubics: sampleCubics, distToPolyline: distToPolyline, traceScore: traceScore
  };
  if (typeof document === 'undefined') { module.exports = api; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;
  var COALESCED = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;

  function extend(a, b) { for (var k in b) if (Object.prototype.hasOwnProperty.call(b, k)) a[k] = b[k]; return a; }
  function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function byId(id) { return document.getElementById(id); }

  /**
   * Turn pointer events on a canvas into stroke points {x, y, t, p, c}. Pointer capture keeps the
   * stroke going if you leave the canvas, and touch-action: none stops the page scrolling while you
   * draw. Each pointermove asks for its coalesced events, so no sample is lost between frames;
   * c marks those extras (the last one in the list is the event itself).
   */
  function inkInput(canvas, on) {
    var active = null;
    canvas.style.touchAction = 'none';
    canvas.style.webkitUserSelect = 'none';
    canvas.style.userSelect = 'none';
    function rel(ev, r, extra) { return { x: ev.clientX - r.left, y: ev.clientY - r.top, t: ev.timeStamp, p: ev.pressure, c: extra }; }
    canvas.addEventListener('pointerdown', function (e) {
      if (active !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      active = e.pointerId;
      if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture is a nicety */ } }
      on.start(rel(e, canvas.getBoundingClientRect(), false), e);
    });
    canvas.addEventListener('pointermove', function (e) {
      if (e.pointerId !== active) return;
      var r = canvas.getBoundingClientRect();
      var list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      if (!list || !list.length) list = [e];
      on.move(list.map(function (ev, i) { return rel(ev, r, i < list.length - 1); }), e);
    });
    function end(e) {
      if (e.pointerId !== active) return;
      active = null;
      on.end(e);
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
  }

  /**
   * A canvas you can draw on. Keeps one stroke (or several with opts.multi), rescales them when the
   * canvas resizes, and can put the sample stroke back. opts: sample(w, h), sampleKind, multi, onChange(why).
   */
  function pad(st, opts) {
    var api = { strokes: [], drawing: false };
    var prev = { w: st.w, h: st.h };
    st.onResize = function (w, h) {
      var kx = w / (prev.w || w), ky = h / (prev.h || h);
      api.strokes.forEach(function (s) { s.pts.forEach(function (p) { p.x *= kx; p.y *= ky; }); });
      prev = { w: w, h: h };
      changed('resize');
    };
    function changed(why) { if (opts.onChange) opts.onChange(why); st.redraw(); }
    function cur() { return api.strokes[api.strokes.length - 1]; }
    inkInput(st.canvas, {
      start: function (p, e) {
        var s = { pts: [p], kind: e.pointerType || 'mouse', sample: false };
        var keep = opts.multi && api.strokes.length && !api.strokes[0].sample;
        api.strokes = keep ? api.strokes.concat([s]) : [s];
        api.drawing = true;
        changed('start');
      },
      move: function (list) {
        var s = cur();
        if (!s) return;
        Array.prototype.push.apply(s.pts, list);
        changed('move');
      },
      end: function () { api.drawing = false; changed('end'); }
    });
    api.sample = function () {
      api.strokes = [{ pts: opts.sample(st.w, st.h), kind: opts.sampleKind || 'mouse', sample: true }];
      api.drawing = false;
      changed('sample');
    };
    api.clear = function () { api.strokes = []; api.drawing = false; changed('clear'); };
    return api;
  }

  var SAMPLES = {
    raw: { path: 'loops', speed: 2.4, wobble: 0.6, noise: 0.35, seed: 3 },
    smooth: { path: 'spiral', speed: 1.5, wobble: 2.2, noise: 1.6, seed: 7 },
    rdp: { path: 'ecg', speed: 1.4, wobble: 0.8, noise: 0.5, seed: 11 },
    fit: { path: 'eight', speed: 1.5, wobble: 1, noise: 0.5, seed: 5 },
    corners: { path: 'zigzag', speed: 1.6, wobble: 0.8, noise: 0.5, seed: 9 },
    width: { path: 'swash', speed: 1.9, wobble: 0.6, noise: 0.4, seed: 13 }
  };
  function sampleFor(name) {
    var o = SAMPLES[name];
    return function (w, h) { return synthStroke(PATHS[o.path], extend({ w: w, h: h }, o)); };
  }

  function dot(ctx, p, r, fill, stroke, lw) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = lw || 1.5; ctx.strokeStyle = stroke; ctx.stroke(); }
  }
  function dots(ctx, pts, r, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    pts.forEach(function (p) { ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); });
    ctx.fill();
    ctx.restore();
  }
  function tracePoly(ctx, pts) {
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
  }
  /** Stroke a list of curves ({p: [p0, p1, p2, p3]}) as one path. */
  function strokeCurves(ctx, curves, color, width, dash) {
    if (!curves.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    var last = null;
    curves.forEach(function (q) {
      var b = q.p;
      if (!last || M.dist(last, b[0]) > 1e-6) ctx.moveTo(b[0].x, b[0].y);
      ctx.bezierCurveTo(b[1].x, b[1].y, b[2].x, b[2].y, b[3].x, b[3].y);
      last = b[3];
    });
    ctx.stroke();
    ctx.restore();
  }
  /** Handles, drawn like the pen tool in chapter 1: a line from each anchor to a round handle. */
  function curveHandles(ctx, curves, color) {
    var hc = color || C().accent;
    curves.forEach(function (q) { D.line(ctx, q.p[0], q.p[1], hc, 1.2); D.line(ctx, q.p[3], q.p[2], hc, 1.2); });
    curves.forEach(function (q) { D.handle(ctx, q.p[1], { kind: 'handle', r: 3.5, color: hc }); D.handle(ctx, q.p[2], { kind: 'handle', r: 3.5, color: hc }); });
  }
  /** Square anchors where curves start and end. */
  function curveAnchors(ctx, curves, color) {
    curves.forEach(function (q, i) {
      if (i === 0 || M.dist(curves[i - 1].p[3], q.p[0]) > 1e-6) D.handle(ctx, q.p[0], { kind: 'anchor', r: 4, color: color });
      D.handle(ctx, q.p[3], { kind: 'anchor', r: 4, color: color });
    });
  }
  function clampTo(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function empty(ctx, w, h, text) { D.label(ctx, text, w / 2, h / 2, { align: 'center', size: 13, color: C().muted }); }

  /* ---------------- Figure 1: raw input ---------------- */
  (function () {
    var fig = byId('fig-raw');
    if (!fig) return;
    var extras = true, ink;
    var out = byId('raw-read');
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = ink.strokes[0];
      if (!s) { empty(ctx, w, h, 'Draw a line, fast in places'); out.textContent = 'Nothing drawn yet.'; return; }
      var all = s.pts, shown = extras ? all : all.filter(function (p) { return !p.c; });
      var nExtra = all.filter(function (p) { return p.c; }).length, nFrame = all.length - nExtra;
      ctx.save();
      ctx.globalAlpha = 0.5;
      D.polyline(ctx, shown, c.ink, 1.5);
      ctx.restore();
      var gap = 0, gi = -1, i;
      for (i = 1; i < shown.length; i++) { var g = M.dist(shown[i], shown[i - 1]); if (g > gap) { gap = g; gi = i; } }
      shown.forEach(function (p) { if (p.c) dot(ctx, p, 2.4, c.surface, c.accent, 1.4); });
      dots(ctx, shown.filter(function (p) { return !p.c; }), 3.2, c.accent2);
      if (gi > 0 && gap > 6) {
        var a = shown[gi - 1], b = shown[gi], m = M.lerpP(a, b, 0.5), nr = M.perp(M.norm(M.sub(b, a)));
        if (nr.y > 0) nr = M.scale(nr, -1);
        [a, b].forEach(function (p) { dot(ctx, p, 7, null, c.danger, 1.5); });
        D.label(ctx, Math.round(gap) + 'px gap', clampTo(m.x + nr.x * 18, 40, w - 40), clampTo(m.y + nr.y * 18 + 4, 18, h - 8),
          { align: 'center', size: 11, color: c.danger, bg: c.surface });
      }
      var top = all.length > 1 ? Math.max.apply(null, speeds(all)) : 0;
      out.textContent = extras
        ? plural(all.length, 'sample') + ': ' + nFrame + ' from pointermove + ' + nExtra + ' coalesced · top speed ' + f1(top) + ' px/ms · biggest gap ' + Math.round(gap) + 'px'
        : nFrame + ' samples from pointermove alone (' + nExtra + ' coalesced hidden) · biggest gap ' + Math.round(gap) + 'px';
    }, { aspect: 0.45, minHeight: 260, maxHeight: 400 });
    ink = pad(st, { sample: sampleFor('raw') });
    ink.sample();
    Kit.ui.toggle(byId('raw-extras'), function (v) { extras = v; st.redraw(); });
    byId('raw-sample').addEventListener('click', ink.sample);
    byId('raw-support').textContent = COALESCED
      ? 'Your browser supports getCoalescedEvents(), so strokes you draw here include the samples between frames.'
      : 'Your browser doesn’t offer getCoalescedEvents(), so strokes you draw here get one sample per event. The sample stroke shows what that misses.';
  })();

  /* ---------------- Figure 2: smoothing ---------------- */
  (function () {
    var fig = byId('fig-smooth');
    if (!fig) return;
    var mode = 'ema', amount = 15, ink, T = Infinity, player = null;
    var out = byId('smooth-read');
    function tau() { return amount * 2; }
    function win() { return 1 + 2 * Math.round(amount / 100 * 15); }
    function duration() { var s = ink && ink.strokes[0]; return s && s.pts.length > 1 ? s.pts[s.pts.length - 1].t - s.pts[0].t : 0; }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = ink.strokes[0];
      if (!s || s.pts.length < 2) { empty(ctx, w, h, 'Draw a stroke to smooth it'); out.textContent = 'Nothing drawn yet.'; return; }
      var raw = s.pts, n = raw.length, t0 = raw[0].t, i;
      var sm = mode === 'ema' ? emaSmooth(raw, tau()) : movingAverage(raw, win());
      var half = mode === 'ma' ? Math.floor(win() / 2) : 0;
      var playing = !!(player && player.playing) && T < duration();
      var live = ink.drawing || playing;
      var iEnd = n - 1;
      if (playing) while (iEnd > 0 && raw[iEnd].t - t0 > T) iEnd--;
      // A centred average only knows point j once the `half` points after it have arrived.
      var jEnd = live ? iEnd - half : n - 1;
      D.polyline(ctx, raw.slice(0, iEnd + 1), c.muted, 1.3);
      if (jEnd >= 1) D.polyline(ctx, sm.slice(0, jEnd + 1), c.accent2, 3.2);
      if (live) {
        var pen = raw[iEnd], tip = sm[Math.max(0, jEnd)], lag = M.dist(pen, tip);
        D.line(ctx, pen, tip, c.ink, 1, [3, 3]);
        dot(ctx, tip, 4.5, c.accent2);
        dot(ctx, pen, 6, null, c.accent, 2.5);
        if (lag > 3) D.label(ctx, Math.round(lag) + 'px behind', clampTo(pen.x + 10, 4, w - 90), clampTo(pen.y - 12, 16, h - 6), { size: 11, color: c.accent, bg: c.surface });
      }
      var wob = 'Wobble: ' + f1(wobble(raw)) + 'px → ' + f1(wobble(sm)) + 'px.';
      if (mode === 'ema') {
        var sum = 0;
        for (i = 0; i < n; i++) sum += M.dist(raw[i], sm[i]);
        out.textContent = tau()
          ? 'The ink trails the pen by about ' + tau() + ' ms: ' + f1(sum / n) + 'px on average for this stroke, and it stops ' + f1(M.dist(raw[n - 1], sm[n - 1])) + 'px short of where the pen lifted. ' + wob
          : 'τ = 0 ms: no smoothing at all, so the ink is exactly where the pen was.';
      } else {
        var shift = 0, dt = (raw[n - 1].t - t0) / (n - 1);
        for (i = 0; i < n; i++) shift = Math.max(shift, M.dist(raw[i], sm[i]));
        out.textContent = half
          ? 'No lag once the stroke is finished, but drawn live the ink has to wait for ' + half + ' more samples (about ' + Math.round(half * dt) + ' ms here). Biggest shift away from the pen’s path: ' + f1(shift) + 'px. ' + wob
          : 'A window of one point: no smoothing at all.';
      }
    }, { aspect: 0.45, minHeight: 260, maxHeight: 400 });

    ink = pad(st, {
      sample: sampleFor('smooth'),
      onChange: function (why) { if ((why === 'start' || why === 'sample') && player) { player.set(false); T = Infinity; } }
    });
    ink.sample();
    var slider = Kit.ui.slider(byId('smooth-amt'), function (v) { amount = v; st.redraw(); }, function (v) {
      return mode === 'ema' ? 'τ ' + v * 2 + ' ms' : (1 + 2 * Math.round(v / 100 * 15)) + ' points';
    });
    Kit.ui.segmented(byId('smooth-mode'), function (v) { mode = v; slider.set(amount); });
    var playBtn = byId('smooth-play');
    // Runs before the player's own click handler: Play on a finished replay starts it over.
    playBtn.addEventListener('click', function () { if (player && !player.playing && !(T < duration())) T = 0; });
    player = Kit.ui.player(playBtn, function (dt) {
      if (ink.drawing || duration() <= 0) { player.set(false); return; }
      T += dt * 1000;
      if (T >= duration()) { T = Infinity; player.set(false); }
      st.redraw();
    });
    byId('smooth-sample').addEventListener('click', ink.sample);
  })();

  /* ---------------- Figure 3: Ramer–Douglas–Peucker ---------------- */
  (function () {
    var fig = byId('fig-rdp');
    if (!fig) return;
    var eps = 4, shown = Infinity, nSteps = 0, ink;
    var out = byId('rdp-read');
    function epsOf(v) { return 0.5 * Math.pow(2, v / 4); } // quarter-octave steps: 0.5px … 32px
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = ink.strokes[0];
      if (!s || s.pts.length < 2) { empty(ctx, w, h, 'Draw a stroke to simplify it'); out.textContent = 'Nothing drawn yet.'; nSteps = 0; return; }
      var pts = s.pts, res = rdp(pts, eps), steps = res.steps, i;
      nSteps = steps.length;
      var stepping = shown !== Infinity && !ink.drawing && steps.length > 0, k = Math.min(shown, steps.length), keep;
      if (stepping) {
        var on = pts.map(function (p, j) { return j === 0 || j === pts.length - 1; });
        for (i = 0; i < k; i++) if (steps[i].kept) on[steps[i].far] = true;
        keep = [];
        on.forEach(function (v, j) { if (v) keep.push(j); });
      } else keep = res.keep;
      var simp = keep.map(function (j) { return pts[j]; });
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = eps * 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      tracePoly(ctx, simp);
      ctx.stroke();
      ctx.restore();
      dots(ctx, pts, 1.6, c.muted, 0.55);
      D.polyline(ctx, simp, c.accent2, 2.2);
      var cur = stepping ? steps[k - 1] : null;
      if (cur) {
        var a = pts[cur.a], b = pts[cur.b], f = pts[cur.far], foot = closestOnSegment(f, a, b), col = cur.kept ? c.danger : c.accent3;
        dots(ctx, pts.slice(cur.a + 1, cur.b), 2, c.ink, 0.8);
        D.line(ctx, a, b, c.accent, 1.5, [6, 4]);
        D.line(ctx, f, foot, col, 2);
        dot(ctx, f, 5.5, null, col, 2);
        D.label(ctx, f1(cur.dist) + 'px', clampTo(f.x + 10, 4, w - 50), clampTo(f.y - 10, 16, h - 6), { size: 11, mono: true, color: col, bg: c.surface });
      }
      simp.forEach(function (p) { D.handle(ctx, p, { kind: 'anchor', r: 3.2, color: c.accent2 }); });
      if (cur) {
        var between = cur.b - cur.a - 1;
        out.textContent = 'Test ' + k + ' of ' + steps.length + ': of the ' + plural(between, 'point') + ' under the dashed line, the farthest is ' + f1(cur.dist) + 'px away. ' +
          (cur.kept ? 'That’s more than ε (' + f1(eps) + 'px), so it stays, and the parts on either side get tested next.'
            : 'That’s within ε (' + f1(eps) + 'px), so ' + (between === 1 ? 'it goes.' : 'all ' + between + ' go.'));
      } else {
        out.textContent = pts.length + ' → ' + keep.length + ' points (' + Math.round((1 - keep.length / pts.length) * 100) + '% fewer). Every dropped point lies within ' + f1(eps) + 'px of the orange line.';
      }
    }, { aspect: 0.45, minHeight: 260, maxHeight: 400 });
    ink = pad(st, { sample: sampleFor('rdp'), onChange: function (why) { if (why === 'start' || why === 'sample') shown = Infinity; } });
    ink.sample();
    Kit.ui.slider(byId('rdp-eps'), function (v) { eps = epsOf(v); st.redraw(); }, function (v) { var e = epsOf(v); return (e < 1 ? e.toFixed(2) : e.toFixed(1)) + 'px'; });
    byId('rdp-step').addEventListener('click', function () {
      if (!nSteps) return;
      shown = shown === Infinity ? 1 : shown + 1;
      if (shown > nSteps) shown = Infinity;
      st.redraw();
    });
    byId('rdp-all').addEventListener('click', function () { shown = Infinity; st.redraw(); });
    byId('rdp-sample').addEventListener('click', ink.sample);
  })();

  /* ---------------- Figure 4: Schneider's curve fitting ---------------- */
  (function () {
    var fig = byId('fig-fit');
    if (!fig) return;
    var tol = 4, showPts = true, showHandles = true, shown = Infinity, nTries = 0, ink;
    var out = byId('fit-read');
    function tolOf(v) { return 0.5 * Math.pow(2, v / 4); } // quarter-octave steps: 0.5px … 22.6px
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = ink.strokes[0];
      if (!s || s.pts.length < 2) { empty(ctx, w, h, 'Draw a curvy stroke'); out.textContent = 'Nothing drawn yet.'; nTries = 0; return; }
      var d = prepare(s.pts), fit = fitCurve(d, tol, { reach: 6 }), att = fit.attempts;
      nTries = att.length;
      var stepping = shown !== Infinity && !ink.drawing && att.length > 0, k = Math.min(shown, att.length);
      if (showPts) dots(ctx, d, 1.8, c.muted, 0.6);
      if (!stepping) {
        strokeCurves(ctx, fit.curves, c.accent2, 3);
        if (showHandles) curveHandles(ctx, fit.curves);
        curveAnchors(ctx, fit.curves);
        var e = fitError(d, fit.curves);
        if (e.index >= 0 && e.err > 0.3) {
          var q = d[e.index];
          D.line(ctx, q, e.near, c.danger, 2);
          dot(ctx, q, 6, null, c.danger, 2);
          D.label(ctx, f1(e.err) + 'px', clampTo(q.x + 10, 4, w - 46), clampTo(q.y - 10, 16, h - 6), { size: 11, mono: true, color: c.danger, bg: c.surface });
        }
        out.textContent = d.length + ' points → ' + plural(fit.curves.length, 'curve') + ' · worst point ' + f1(e.err) + 'px from the curve (limit ' + f1(tol) + 'px)';
      } else {
        var cur = att[k - 1], done = att.slice(0, k).filter(function (a) { return a.ok; });
        dots(ctx, d.slice(cur.first, cur.last + 1), 2.2, c.ink, 0.85);
        strokeCurves(ctx, done, c.accent2, 3);
        curveAnchors(ctx, done);
        if (!cur.ok) {
          strokeCurves(ctx, [cur], c.accent4, 2.5, [7, 5]);
          if (showHandles) curveHandles(ctx, [cur], c.accent4);
          var wp = d[cur.at], on = bezAt(cur.p, cur.ut); // the worst point, and where the curve put it
          D.line(ctx, wp, on, c.danger, 2);
          dot(ctx, wp, 6, null, c.danger, 2);
          D.label(ctx, 'split here', clampTo(wp.x + 10, 4, w - 70), clampTo(wp.y - 10, 16, h - 6), { size: 11, color: c.danger, bg: c.surface });
        } else if (showHandles) curveHandles(ctx, [cur]);
        out.textContent = 'Try ' + k + ' of ' + att.length + ', one curve through ' + (cur.last - cur.first + 1) + ' points: ' +
          (cur.ok ? 'the worst miss is ' + f1(cur.err) + 'px, within ' + f1(tol) + 'px, so this curve is kept.'
            : 'the worst miss is ' + f1(cur.err) + 'px, more than ' + f1(tol) + 'px, so the run is split at that point and each half is fitted on its own.');
      }
    }, { aspect: 0.5, minHeight: 280, maxHeight: 420 });
    ink = pad(st, { sample: sampleFor('fit'), onChange: function (why) { if (why === 'start' || why === 'sample') shown = Infinity; } });
    ink.sample();
    Kit.ui.slider(byId('fit-tol'), function (v) { tol = tolOf(v); st.redraw(); }, function (v) { var t = tolOf(v); return (t < 1 ? t.toFixed(2) : t.toFixed(1)) + 'px'; });
    Kit.ui.toggle(byId('fit-points'), function (v) { showPts = v; st.redraw(); });
    Kit.ui.toggle(byId('fit-handles'), function (v) { showHandles = v; st.redraw(); });
    byId('fit-step').addEventListener('click', function () {
      if (!nTries) return;
      shown = shown === Infinity ? 1 : shown + 1;
      if (shown > nTries) shown = Infinity;
      st.redraw();
    });
    byId('fit-all').addEventListener('click', function () { shown = Infinity; st.redraw(); });
    byId('fit-sample').addEventListener('click', ink.sample);
  })();

  /* ---------------- Figure 5: corners ---------------- */
  (function () {
    var fig = byId('fig-corners');
    if (!fig) return;
    var angle = 60, split = true, ink, TOL = 3, REACH = 12;
    var out = byId('corners-read');
    function diamond(ctx, p, r, color, filled) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x + r, p.y); ctx.lineTo(p.x, p.y + r); ctx.lineTo(p.x - r, p.y);
      ctx.closePath();
      ctx.fillStyle = filled ? color : C().surface;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      if (!filled) ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.restore();
    }
    /** A 3× magnifier on the sharpest corner, placed in whichever corner of the canvas is emptiest. */
    function magnify(ctx, w, h, d, curves, corner, c) {
      var R = Math.min(62, w * 0.16, h * 0.24), Z = 3, m = R + 10, at = d[corner.index], best = null, bestD = -1, spots = [];
      for (var k = 0; k <= 4; k++) { var x = m + (w - 2 * m) * k / 4; spots.push(pt(x, m), pt(x, h - m)); }
      spots.forEach(function (s) {
        var dmin = M.dist(s, at) - R; // keep clear of the corner it magnifies, too
        for (var i = 0; i < d.length; i += 2) dmin = Math.min(dmin, M.dist(s, d[i]));
        if (dmin > bestD) { bestD = dmin; best = s; }
      });
      ctx.save();
      ctx.beginPath();
      ctx.arc(best.x, best.y, R, 0, Math.PI * 2);
      ctx.fillStyle = c.surface;
      ctx.fill();
      ctx.clip();
      ctx.translate(best.x, best.y);
      ctx.scale(Z, Z);
      ctx.translate(-at.x, -at.y);
      dots(ctx, d, 0.7, c.muted, 0.7);
      strokeCurves(ctx, curves, c.accent2, 1);
      ctx.fillStyle = c.accent;
      curves.forEach(function (q) { [q.p[0], q.p[3]].forEach(function (p) { ctx.fillRect(p.x - 1.2, p.y - 1.2, 2.4, 2.4); }); });
      ctx.restore();
      dot(ctx, best, R, null, c.border, 1.5);
      dot(ctx, at, R / Z, null, c.muted, 1);
      D.label(ctx, Z + '×', best.x, best.y + R - 8, { align: 'center', size: 11, color: c.muted });
    }
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = ink.strokes[0];
      if (!s || s.pts.length < 2) { empty(ctx, w, h, 'Draw corners and curves'); out.textContent = 'Nothing drawn yet.'; return; }
      var d = prepare(s.pts), corners = findCorners(d, angle, REACH);
      var withC = fitWithCorners(d, TOL, corners, { reach: 6 }), without = fitCurve(d, TOL, { reach: 6 });
      var use = split ? withC : without;
      dots(ctx, d, 1.6, c.muted, 0.5);
      strokeCurves(ctx, use.curves, c.accent2, 3);
      curveAnchors(ctx, use.curves);
      corners.forEach(function (k) {
        var p = d[k.index];
        diamond(ctx, p, 7, c.danger, split);
        // Label on the outside of the turn, where the stroke isn't.
        var a = M.norm(M.sub(d[Math.max(0, k.index - 6)], p)), b = M.norm(M.sub(d[Math.min(d.length - 1, k.index + 6)], p));
        var o = M.add(a, b), ol = M.len(o);
        o = ol > 0.05 ? M.scale(o, -1 / ol) : M.perp(a);
        D.label(ctx, Math.round(k.angle) + '°', clampTo(p.x + o.x * 22, 18, w - 18), clampTo(p.y + o.y * 22 + 4, 16, h - 6), { align: 'center', size: 11, mono: true, color: c.danger, bg: c.surface });
      });
      if (corners.length) magnify(ctx, w, h, d, use.curves, corners.reduce(function (a, b) { return b.angle > a.angle ? b : a; }), c);
      var list = corners.length ? plural(corners.length, 'turn') + ' sharper than ' + angle + '°' : 'No turns sharper than ' + angle + '°';
      out.textContent = list + ' · split there: ' + plural(withC.curves.length, 'curve') + ' · not split: ' + plural(without.curves.length, 'curve') + (split || !corners.length ? '' : ', with those corners rounded off');
    }, { aspect: 0.45, minHeight: 260, maxHeight: 400 });
    ink = pad(st, { sample: sampleFor('corners') });
    ink.sample();
    Kit.ui.slider(byId('corners-angle'), function (v) { angle = v; st.redraw(); }, function (v) { return v + '°'; });
    Kit.ui.toggle(byId('corners-split'), function (v) { split = v; st.redraw(); });
    byId('corners-sample').addEventListener('click', ink.sample);
  })();

  /* ---------------- Figure 6: variable width ---------------- */
  (function () {
    var fig = byId('fig-width');
    if (!fig) return;
    var size = 16, thinning = 0.6, source = 'speed', showOutline = false, ink;
    var out = byId('width-read');
    var NAMES = { mouse: 'mouse', touch: 'finger', pen: 'pen' };
    function flat(pts) {
      for (var i = 1; i < pts.length; i++) if (Math.abs((pts[i].p || 0) - (pts[0].p || 0)) > 1e-3) return false;
      return true;
    }
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C();
      D.grid(ctx, w, h);
      if (!ink.strokes.length) { empty(ctx, w, h, 'Write or doodle something'); out.textContent = 'Nothing drawn yet.'; return; }
      var total = 0, flatKind = null;
      ink.strokes.forEach(function (s) {
        var d = dedupe(movingAverage(s.pts, 5), 1.5), src = source;
        if (src === 'pressure' && flat(s.pts)) { src = 'none'; flatKind = s.kind; }
        var poly = strokeOutline(d, radii(d, { size: size, thinning: thinning, source: src }), 8);
        total += poly.length;
        ctx.save();
        ctx.fillStyle = c.ink;
        ctx.globalAlpha = showOutline ? 0.16 : 1;
        tracePoly(ctx, poly);
        ctx.closePath();
        ctx.fill('nonzero');
        ctx.restore();
        if (showOutline) {
          ctx.save();
          ctx.strokeStyle = c.accent;
          ctx.lineWidth = 1;
          ctx.lineJoin = 'round';
          tracePoly(ctx, poly);
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
          dots(ctx, poly, 1.7, c.accent);
          dots(ctx, d, 1.3, c.accent2, 0.9);
        }
      });
      var what = source === 'speed' ? 'Width from speed: slow is heavy, fast is light.'
        : source === 'pressure' ? 'Width from pressure.' + (flatKind ? ' Your ' + (NAMES[flatKind] || 'pointer') + ' reports the same pressure all the way along, so its stroke gets an even width.' : '')
        : 'Every point gets pressure 0.5, so the stroke is ' + size + 'px wide all the way.';
      out.textContent = what + ' ' + plural(ink.strokes.length, 'stroke') + ', ' + total + ' outline points.';
    }, { aspect: 0.45, minHeight: 260, maxHeight: 400 });
    ink = pad(st, { sample: sampleFor('width'), sampleKind: 'pen', multi: true });
    ink.sample();
    if (st.w < 480) byId('width-size').value = 10; // a lighter default on phones, where the sample is small
    Kit.ui.slider(byId('width-size'), function (v) { size = v; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.slider(byId('width-thin'), function (v) { thinning = v; st.redraw(); }, function (v) { return v.toFixed(2); });
    Kit.ui.segmented(byId('width-source'), function (v) { source = v; st.redraw(); });
    Kit.ui.toggle(byId('width-outline'), function (v) { showOutline = v; st.redraw(); });
    byId('width-sample').addEventListener('click', ink.sample);
    byId('width-clear').addEventListener('click', ink.clear);
  })();

  /* ---------------- Challenge: trace the S ---------------- */
  (function () {
    var fig = byId('fig-challenge');
    if (!fig) return;
    var RADIUS = 12, TOL = 5, MAX_CURVES = 6, COVER = 0.9;
    var ink, result = null;
    var out = byId('challenge-read');

    /** Score a finished stroke: coverage, the farthest point, and what the fitter makes of it. */
    function judge(w, h) {
      var s = ink.strokes[0];
      result = null;
      if (!s || ink.drawing) return;
      var gs = sampleCubics(sGuide(w, h), 4), score = traceScore(gs, s.pts, RADIUS);
      var fit = fitCurve(prepare(s.pts), TOL, { reach: 6 });
      result = { score: score, fit: fit, ideal: fitCurve(gs, TOL, { reach: 6 }).curves.length };
      result.pass = s.pts.length > 2 && score.coverage >= COVER && score.worst <= RADIUS && fit.curves.length <= MAX_CURVES;
    }

    /** The same score as traceScore, kept up to date point by point while you draw, so long strokes stay cheap. */
    var live = null;
    function liveScore(gs, pts, w, h) {
      var key = w + 'x' + h;
      if (!live || live.key !== key || live.pts !== pts || live.n > pts.length) {
        live = { key: key, pts: pts, n: 0, covered: gs.map(function () { return false; }), off: [], worst: 0 };
      }
      for (var i = live.n; i < pts.length; i++) {
        var o = distToPolyline(pts[i], gs);
        live.off.push(o);
        live.worst = Math.max(live.worst, o);
        for (var k = 0; k < gs.length; k++) {
          if (!live.covered[k] && (i ? M.distToSegment(gs[k], pts[i - 1], pts[i]) : M.dist(gs[k], pts[0])) <= RADIUS) live.covered[k] = true;
        }
      }
      live.n = pts.length;
      var n = live.covered.filter(Boolean).length;
      return { covered: live.covered, coverage: n / gs.length, worst: live.worst, off: live.off };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ink) return;
      var c = C(), i;
      D.grid(ctx, w, h);
      var guide = sGuide(w, h), gs = sampleCubics(guide, 4);
      ctx.save();
      ctx.globalAlpha = 0.1;
      ctx.strokeStyle = c.accent4;
      ctx.lineWidth = RADIUS * 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      tracePoly(ctx, gs);
      ctx.stroke();
      ctx.restore();
      strokeCurves(ctx, guide.map(function (b) { return { p: b }; }), c.accent4, 2.5, [8, 7]);
      dot(ctx, gs[0], 5, c.surface, c.accent4, 2);
      dot(ctx, gs[gs.length - 1], 5, c.surface, c.accent4, 2);
      var s = ink.strokes[0];
      if (!s) { out.textContent = 'Trace the S in one stroke, from either end.'; return; }
      var score = result ? result.score : liveScore(gs, s.pts, w, h);
      ctx.save();
      ctx.strokeStyle = c.accent3;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (i = 1; i < gs.length; i++) if (score.covered[i] && score.covered[i - 1]) { ctx.moveTo(gs[i - 1].x, gs[i - 1].y); ctx.lineTo(gs[i].x, gs[i].y); }
      ctx.stroke();
      ctx.restore();
      ctx.save();
      if (result) ctx.globalAlpha = 0.45; // once fitted, the curves are the main thing
      D.polyline(ctx, s.pts, c.ink, result ? 1.5 : 2);
      ctx.restore();
      dots(ctx, s.pts.filter(function (p, k) { return score.off ? score.off[k] > RADIUS : distToPolyline(p, gs) > RADIUS; }), 3, c.danger);
      var pct = Math.round(score.coverage * 100), off = Math.round(score.worst);
      if (!result) { out.textContent = 'Covered ' + pct + '% · farthest ' + off + 'px off'; return; }
      strokeCurves(ctx, result.fit.curves, c.accent2, 3);
      curveAnchors(ctx, result.fit.curves);
      var n = result.fit.curves.length;
      if (result.pass) {
        out.textContent = 'Traced! Covered ' + pct + '%, never more than ' + off + 'px off, and the fitter made it ' + plural(n, 'curve') + ' (a perfect trace would need ' + result.ideal + ').';
      } else {
        var why = [];
        if (score.coverage < COVER) why.push('covered ' + pct + '% (aim for ' + COVER * 100 + '%)');
        if (score.worst > RADIUS) why.push('strayed ' + off + 'px from the line (limit ' + RADIUS + 'px)');
        if (n > MAX_CURVES) why.push('the fitter needed ' + n + ' curves (limit ' + MAX_CURVES + '); a steadier, quicker stroke needs fewer');
        out.textContent = 'Not quite: ' + why.join(', ') + '. Try again.';
      }
    }, { aspect: 0.62, minHeight: 320, maxHeight: 460 });

    ink = pad(st, {
      sample: function () { return []; },
      onChange: function (why) {
        if (why === 'end' || why === 'resize') judge(st.w, st.h);
        else if (why !== 'move') result = null;
        if (why === 'end' && result && result.pass && root.Site) root.Site.solve('pencil-1');
      }
    });
    byId('challenge-clear').addEventListener('click', ink.clear);
  })();
})(typeof window !== 'undefined' ? window : global);
