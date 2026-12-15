/* Chapter 2 · Strokes */
(function () {
  'use strict';

  /* ================================================================== */
  /* Pure geometry. No DOM and no Kit, so it runs (and is tested) in     */
  /* Node. Points are {x, y} in screen space (y down). A cubic is an     */
  /* array of four points [P0, P1, P2, P3].                              */
  /* ================================================================== */

  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function unit(v) { var l = Math.hypot(v.x, v.y); return l < 1e-12 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l }; }

  function cubicAt(s, t) {
    var u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return {
      x: a * s[0].x + b * s[1].x + c * s[2].x + d * s[3].x,
      y: a * s[0].y + b * s[1].y + c * s[2].y + d * s[3].y
    };
  }

  /** First derivative (velocity) of a cubic at t. */
  function cubicD1(s, t) {
    var u = 1 - t;
    return {
      x: 3 * u * u * (s[1].x - s[0].x) + 6 * u * t * (s[2].x - s[1].x) + 3 * t * t * (s[3].x - s[2].x),
      y: 3 * u * u * (s[1].y - s[0].y) + 6 * u * t * (s[2].y - s[1].y) + 3 * t * t * (s[3].y - s[2].y)
    };
  }

  /** Second derivative of a cubic at t. */
  function cubicD2(s, t) {
    var u = 1 - t;
    return {
      x: 6 * u * (s[2].x - 2 * s[1].x + s[0].x) + 6 * t * (s[3].x - 2 * s[2].x + s[1].x),
      y: 6 * u * (s[2].y - 2 * s[1].y + s[0].y) + 6 * t * (s[3].y - 2 * s[2].y + s[1].y)
    };
  }

  /** Unit tangent at t, falling back to nearby t (or the chord) where a handle sits on its anchor. */
  function tangentAt(s, t) {
    var d = cubicD1(s, t);
    if (Math.hypot(d.x, d.y) < 1e-9) d = cubicD1(s, t < 0.5 ? t + 1e-4 : t - 1e-4);
    if (Math.hypot(d.x, d.y) < 1e-9) d = sub(s[3], s[0]);
    return unit(d);
  }

  /** Unit normal at t: the tangent turned 90° clockwise on screen, so it points to the path's right. */
  function normalAt(s, t) {
    var u = tangentAt(s, t);
    return { x: -u.y, y: u.x };
  }

  /** Signed curvature (1 / radius). Positive where the path bends to its right (clockwise on screen). */
  function curvature(s, t) {
    var d1 = cubicD1(s, t), d2 = cubicD2(s, t);
    var l = Math.hypot(d1.x, d1.y);
    if (l < 1e-9) return 0;
    return (d1.x * d2.y - d1.y * d2.x) / (l * l * l);
  }

  /**
   * Sample a cubic and its two offset curves at ±half.
   * The offset at signed distance d moves with velocity |B'|·T·(1 − d·k), so it runs
   * backwards (folds) wherever d·k > 1: the bend is tighter than the offset distance.
   */
  function offsetSamples(s, half, n) {
    var out = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n, p = cubicAt(s, t), nv = normalAt(s, t), k = curvature(s, t);
      out.push({
        t: t, p: p, n: nv, k: k,
        right: { x: p.x + nv.x * half, y: p.y + nv.y * half },
        left: { x: p.x - nv.x * half, y: p.y - nv.y * half },
        foldRight: half * k > 1,
        foldLeft: -half * k > 1
      });
    }
    return out;
  }

  function segCross(a, b, c, d) {
    var rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
    var den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) return null;
    var qx = c.x - a.x, qy = c.y - a.y;
    var t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return { x: a.x + rx * t, y: a.y + ry * t };
  }

  /**
   * The loops an offset ties where it folds: places where the offset polyline crosses itself
   * around a stretch that runs backwards. Returns [{i, j, at}]: segment i crosses segment j at `at`,
   * and points i+1 … j form the loop.
   */
  function offsetLoops(pts, folded) {
    var loops = [], n = pts.length;
    for (var i = 0; i < n - 3; i++) {
      for (var j = n - 2; j >= i + 2; j--) {
        var x = segCross(pts[i], pts[i + 1], pts[j], pts[j + 1]);
        if (!x) continue;
        var any = false;
        for (var k = i + 1; k <= j; k++) if (folded[k]) { any = true; break; }
        if (any) { loops.push({ i: i, j: j, at: x }); i = j; break; }
      }
    }
    return loops;
  }

  /** The raw stroke outline with butt ends: right offset forwards, then left offset backwards. */
  function strokeOutline(s, half, n) {
    var smp = offsetSamples(s, half, n);
    var right = smp.map(function (q) { return q.right; });
    var left = smp.map(function (q) { return q.left; }).reverse();
    return right.concat(left);
  }

  /** Where the path bends hardest: {t, k, radius, p, center} (center of the osculating circle). */
  function tightestBend(s, n) {
    var best = { t: 0, k: 0 };
    for (var i = 0; i <= n; i++) {
      var t = i / n, k = curvature(s, t);
      if (Math.abs(k) > Math.abs(best.k)) best = { t: t, k: k };
    }
    best.radius = best.k ? 1 / Math.abs(best.k) : Infinity;
    best.p = cubicAt(s, best.t);
    var nv = normalAt(s, best.t), side = best.k >= 0 ? 1 : -1;
    best.center = isFinite(best.radius) ? { x: best.p.x + nv.x * side * best.radius, y: best.p.y + nv.y * side * best.radius } : null;
    return best;
  }

  /** Miter length ÷ stroke width for a corner whose two segments meet at angle theta (radians). */
  function miterRatio(theta) { return 1 / Math.sin(theta / 2); }

  /** The sharpest corner angle (radians) that still gets a miter under a given miter limit. */
  function limitAngle(limit) { return limit <= 1 ? Math.PI : 2 * Math.asin(1 / limit); }

  /**
   * Geometry of the join at v for the polyline a → v → c stroked at `width`.
   * theta: angle between the segments (π = straight, → 0 = hairpin).
   * tip / inner: outer tip and inner corner of the full miter (miter length = |tip − inner|).
   * o1 / o2: outer corners of the two segments' offsets (a bevel joins these).
   * miter: false when ratio > limit, i.e. when SVG and canvas fall back to a bevel.
   */
  function joinGeometry(a, v, c, width, limit) {
    var h = width / 2;
    var l1 = Math.hypot(v.x - a.x, v.y - a.y), l2 = Math.hypot(c.x - v.x, c.y - v.y);
    if (l1 < 1e-6 || l2 < 1e-6) return null;
    var d1 = unit(sub(v, a)), d2 = unit(sub(c, v));
    var n1 = { x: -d1.y, y: d1.x }, n2 = { x: -d2.y, y: d2.x };
    var turn = d1.x * d2.y - d1.y * d2.x;
    var side = turn > 0 ? -1 : 1;           // the outside of the corner is opposite to the turn
    var cosT = Math.max(-1, Math.min(1, -(d1.x * d2.x + d1.y * d2.y)));
    var theta = Math.acos(cosT);
    var ratio = theta < 1e-9 ? Infinity : miterRatio(theta);
    var bis = { x: n1.x + n2.x, y: n1.y + n2.y };
    var m = Math.hypot(bis.x, bis.y) < 1e-9 ? { x: d1.x, y: d1.y } : unit(bis);
    var reach = isFinite(ratio) ? h * ratio : 1e6;   // centre to tip = (w/2) ÷ sin(θ/2)
    return {
      theta: theta,
      ratio: ratio,
      miterLength: width * ratio,
      miter: ratio <= limit,
      side: side,
      tip: { x: v.x + side * m.x * reach, y: v.y + side * m.y * reach },
      inner: { x: v.x - side * m.x * reach, y: v.y - side * m.y * reach },
      o1: { x: v.x + side * n1.x * h, y: v.y + side * n1.y * h },
      o2: { x: v.x + side * n2.x * h, y: v.y + side * n2.y * h }
    };
  }

  /**
   * The "on" intervals [start, end] of a dash pattern along a path of length `total`.
   * Like canvas and SVG, the pattern starts `offset` units in (so it begins at −offset).
   * Zero-length dashes are kept as [s, s]: with round or square caps they still paint.
   */
  function dashIntervals(total, dash, gap, offset) {
    var period = dash + gap;
    if (!(period > 0)) return [[0, total]];
    var start = -(((offset || 0) % period) + period) % period;
    var out = [];
    for (var s = start; s <= total; s += period) {
      var a = Math.max(0, s), b = Math.min(total, s + dash);
      if (b > a || (dash === 0 && s >= 0)) out.push([a, b]);
    }
    return out;
  }

  /** How far a cap reaches past the end of a path (or of each dash). */
  function capExtension(cap, width) { return cap === 'butt' ? 0 : width / 2; }

  /** How far the painted stroke reaches outside the path for each stroke alignment. */
  function alignOutset(align, width) { return align === 'inside' ? 0 : align === 'outside' ? width : width / 2; }

  /** Smooth closed curve through the points (Catmull-Rom converted to cubic Béziers). */
  function smoothClosed(pts, tension) {
    var n = pts.length, k = (tension == null ? 1 : tension) / 6, segs = [];
    for (var i = 0; i < n; i++) {
      var p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      segs.push([
        p1,
        { x: p1.x + (p2.x - p0.x) * k, y: p1.y + (p2.y - p0.y) * k },
        { x: p2.x - (p3.x - p1.x) * k, y: p2.y - (p3.y - p1.y) * k },
        p2
      ]);
    }
    return segs;
  }

  /** Arc length of a cubic, by summing n chords. */
  function cubicLength(s, n) {
    n = n || 200;
    var len = 0, prev = s[0];
    for (var i = 1; i <= n; i++) {
      var p = cubicAt(s, i / n);
      len += Math.hypot(p.x - prev.x, p.y - prev.y);
      prev = p;
    }
    return len;
  }

  /** Bounding box of a list of cubics, sampled. */
  function cubicsBounds(segs, n) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    segs.forEach(function (s) {
      for (var i = 0; i <= (n || 48); i++) {
        var p = cubicAt(s, i / (n || 48));
        b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y);
        b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y);
      }
    });
    return b;
  }

  var S = {
    cubicAt: cubicAt, cubicD1: cubicD1, cubicD2: cubicD2, tangentAt: tangentAt, normalAt: normalAt,
    curvature: curvature, offsetSamples: offsetSamples, offsetLoops: offsetLoops, segCross: segCross,
    strokeOutline: strokeOutline, tightestBend: tightestBend,
    miterRatio: miterRatio, limitAngle: limitAngle, joinGeometry: joinGeometry,
    dashIntervals: dashIntervals, capExtension: capExtension, alignOutset: alignOutset,
    smoothClosed: smoothClosed, cubicLength: cubicLength, cubicsBounds: cubicsBounds
  };

  if (typeof document === 'undefined') { module.exports = S; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var M = Kit.math, D = Kit.draw, C = Kit.colors;
  var DEG = 180 / Math.PI;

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

  function cubicPath(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(s[0].x, s[0].y);
    ctx.bezierCurveTo(s[1].x, s[1].y, s[2].x, s[2].y, s[3].x, s[3].y);
  }

  function handles(ctx, pts, drag) {
    var c = C();
    D.line(ctx, pts[0], pts[1], c.accent, 1.2);
    D.line(ctx, pts[3], pts[2], c.accent, 1.2);
    pts.forEach(function (p, i) {
      D.handle(ctx, p, { kind: i === 0 || i === 3 ? 'anchor' : 'handle', hot: drag.isHot(i), r: i === 0 || i === 3 ? 6 : 5 });
    });
  }

  // Keep a label's anchor point inside the canvas.
  function inside(p, w, h, m) { return { x: M.clamp(p.x, m, w - m), y: M.clamp(p.y, m + 8, h - m) }; }

  function px(v) { return Math.round(v) + 'px'; }

  /* ---------------- Figure 1: a stroke is an offset ---------------- */
  (function () {
    var fig = document.getElementById('fig-offset');
    var half = 28, normals = true, evenOdd = false, pts;
    var out = document.getElementById('offset-readout');

    // Draw one offset curve, with any loop it ties (where it folds back) in red.
    function drawOffset(ctx, smp, key, foldKey, color) {
      var c = C();
      var line = smp.map(function (q) { return q[key]; });
      D.polyline(ctx, line, color, 2);
      var loops = S.offsetLoops(line, smp.map(function (q) { return q[foldKey]; }));
      loops.forEach(function (L) {
        var poly = [L.at].concat(line.slice(L.i + 1, L.j + 1), [L.at]);
        if (!evenOdd) {
          // Under even-odd, leave the loop untinted so the hole it punches shows.
          ctx.save();
          ctx.fillStyle = c.danger;
          ctx.globalAlpha = 0.16;
          ctx.beginPath();
          poly.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
          ctx.fill();
          ctx.restore();
        }
        D.polyline(ctx, poly, c.danger, evenOdd ? 1.5 : 2.5);
      });
      return loops.length + (smp.some(function (q) { return q[foldKey]; }) ? 0.5 : 0);
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);

      // What gets painted: the outline between the two offsets, filled like any shape.
      var outline = S.strokeOutline(pts, half, 240);
      ctx.save();
      ctx.fillStyle = c.fillB;
      ctx.beginPath();
      outline.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.closePath();
      ctx.fill(evenOdd ? 'evenodd' : 'nonzero');
      ctx.restore();

      var smp = S.offsetSamples(pts, half, 160);
      if (normals) {
        for (var i = 0; i < smp.length; i += 8) {
          D.line(ctx, smp[i].left, smp[i].right, c.muted, 1);
          D.handle(ctx, smp[i].p, { kind: 'dot', r: 2, color: c.muted });
        }
      }
      var folds = drawOffset(ctx, smp, 'right', 'foldRight', c.accent4) + drawOffset(ctx, smp, 'left', 'foldLeft', c.accent3);

      ctx.save();
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 2;
      cubicPath(ctx, pts);
      ctx.stroke();
      ctx.restore();

      // The tightest bend and its circle: the inner offset folds once w/2 exceeds this radius.
      var bend = S.tightestBend(pts, 400);
      if (bend.center && bend.radius > 2 && bend.radius < Math.max(w, h)) {
        ctx.save();
        ctx.strokeStyle = c.muted;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(bend.center.x, bend.center.y, bend.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        D.line(ctx, bend.center, bend.p, c.muted, 1);
        D.handle(ctx, bend.center, { kind: 'dot', r: 2.5, color: c.muted });
        var lp = inside({ x: bend.center.x + 8, y: bend.center.y - 8 }, w, h, 30);
        D.label(ctx, 'r = ' + Math.round(bend.radius), lp.x, lp.y, { color: c.muted, size: 11, mono: true, bg: c.surface });
      }

      // Label each offset at a different end, pushed outwards along the normal.
      var e = smp[smp.length - 1], b0 = smp[0];
      var lr = inside({ x: e.right.x + e.n.x * 16, y: e.right.y + e.n.y * 16 + 4 }, w, h, 22);
      var ll = inside({ x: b0.left.x - b0.n.x * 16, y: b0.left.y - b0.n.y * 16 + 4 }, w, h, 22);
      D.label(ctx, '+w/2', lr.x, lr.y, { color: c.accent4, size: 11, mono: true, align: 'center' });
      D.label(ctx, '−w/2', ll.x, ll.y, { color: c.accent3, size: 11, mono: true, align: 'center' });

      handles(ctx, pts, drag);

      var r = isFinite(bend.radius) ? Math.round(bend.radius) : '∞';
      out.innerHTML = 'Tightest bend: radius ' + r + 'px. Half the width: ' + Math.round(half) + 'px. ' +
        (folds ? '<strong style="color:var(--danger)">The inner offset folds back on itself (red).</strong>'
               : 'Both offsets run cleanly.');
    }, { aspect: 0.5, minHeight: 280, maxHeight: 440 });

    pts = scaler(st, [[0.25, 0.9], [0.55, 0.02], [0.45, 0.02], [0.75, 0.9]]);
    var drag = Kit.drag(st, pts);
    // Start with a stroke twice as wide as the tightest bend, whatever the screen size, so the fold shows.
    var wInput = document.getElementById('offset-width');
    wInput.value = Math.round(M.clamp(4 * S.tightestBend(pts, 400).radius, 20, 140));
    Kit.ui.slider(wInput, function (v) { half = v / 2; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.toggle(document.getElementById('offset-normals'), function (v) { normals = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('offset-evenodd'), function (v) { evenOdd = v; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Figure 2: joins and the miter limit ---------------- */
  (function () {
    var fig = document.getElementById('fig-joins');
    var join = 'miter', width = 44, limit = 4, pts;
    var out = document.getElementById('joins-readout');

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var a = pts[0], v = pts[1], b = pts[2];
      var g = S.joinGeometry(a, v, b, width, limit);
      var cut = g && join === 'miter' && !g.miter;

      // The spike the miter limit removed, as a ghost.
      if (cut) {
        ctx.save();
        ctx.fillStyle = c.danger;
        ctx.globalAlpha = 0.1;
        ctx.beginPath();
        ctx.moveTo(g.o1.x, g.o1.y); ctx.lineTo(g.tip.x, g.tip.y); ctx.lineTo(g.o2.x, g.o2.y);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = c.danger;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
      }

      // The real stroke, drawn by the canvas itself.
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = width;
      ctx.lineJoin = join;
      ctx.miterLimit = limit;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y); ctx.lineTo(v.x, v.y); ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();

      D.polyline(ctx, pts, c.ink, 1.5);

      if (g) {
        if (join === 'miter') {
          D.line(ctx, g.o1, g.tip, cut ? c.danger : c.accent, 1.2, [4, 4]);
          D.line(ctx, g.o2, g.tip, cut ? c.danger : c.accent, 1.2, [4, 4]);
          D.line(ctx, g.inner, g.tip, cut ? c.danger : c.accent4, 2);
          D.handle(ctx, g.tip, { kind: 'dot', r: 3.5, color: cut ? c.danger : c.accent4 });
          D.handle(ctx, g.inner, { kind: 'dot', r: 3.5, color: cut ? c.danger : c.accent4 });
          if (cut) {
            var tl = inside({ x: g.tip.x + 8, y: g.tip.y }, w, h, 40);
            D.label(ctx, 'cut off', tl.x, tl.y, { color: c.danger, size: 12, bg: c.surface });
          }
        }
        // Angle θ between the two segments.
        var a1 = Math.atan2(a.y - v.y, a.x - v.x), a2 = Math.atan2(b.y - v.y, b.x - v.x);
        var diff = a2 - a1;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        var rr = Math.max(18, Math.min(34, width * 0.45));
        ctx.save();
        ctx.strokeStyle = c.ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(v.x, v.y, rr, a1, a1 + diff, diff < 0);
        ctx.stroke();
        ctx.restore();
        // The miter line runs along the bisector, so nudge the label off to one side of it.
        var mid = a1 + diff / 2, mx = Math.cos(mid), my = Math.sin(mid);
        var lp = inside({ x: v.x + mx * (rr + 10) - my * 13, y: v.y + my * (rr + 10) + mx * 13 + 4 }, w, h, 24);
        D.label(ctx, 'θ', lp.x, lp.y, { align: 'center', size: 13, color: c.text, bg: c.surface });
      }

      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', hot: drag.isHot(i), color: i === 1 ? c.accent2 : c.accent }); });

      if (!g) { out.textContent = 'Pull the points apart to make a corner.'; return; }
      var deg = g.theta * DEG;
      var ratio = isFinite(g.ratio) ? g.ratio.toFixed(2) : '∞';
      var verdict;
      if (join !== 'miter') verdict = '<span style="color:var(--muted)">(only miter joins use the limit)</span>';
      else if (g.miter) verdict = '≤ limit ' + limit.toFixed(1) + ' → <span class="c4">miter</span>';
      else verdict = '> limit ' + limit.toFixed(1) + ' → <strong style="color:var(--danger)">falls back to bevel</strong>';
      out.innerHTML = 'θ = ' + deg.toFixed(0) + '° · miter length ÷ w = 1 ÷ sin(θ/2) = ' + ratio + ' ' + verdict;
    }, { aspect: 0.5, minHeight: 280, maxHeight: 420 });

    // A 44° corner whatever the canvas shape: under the default limit, but not by much.
    var arm = st.h * 0.62, sp = 22 / DEG;
    pts = scaler(st, [
      [0.5 - arm * Math.sin(sp) / st.w, 0.26 + arm * Math.cos(sp) / st.h],
      [0.5, 0.26],
      [0.5 + arm * Math.sin(sp) / st.w, 0.26 + arm * Math.cos(sp) / st.h]
    ]);
    var drag = Kit.drag(st, pts);
    Kit.ui.segmented(document.getElementById('joins-mode'), function (v) { join = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('joins-width'), function (v) { width = v; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.slider(document.getElementById('joins-limit'), function (v) { limit = v; st.redraw(); }, function (v) {
      return v.toFixed(1) + ' (' + (S.limitAngle(v) * DEG).toFixed(0) + '°)';
    });
    st.redraw();
  })();

  /* ---------------- Figure 3: caps ---------------- */
  (function () {
    var fig = document.getElementById('fig-caps');
    var cap = 'butt', width = 48, pts;
    var out = document.getElementById('caps-readout');

    function ghosts(ctx, e, u, h, c) {
      // e: end point, u: unit direction pointing out of the path, h: half width
      var nn = { x: -u.y, y: u.x };
      var A = { x: e.x + nn.x * h, y: e.y + nn.y * h }, B = { x: e.x - nn.x * h, y: e.y - nn.y * h };
      ctx.save();
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 4]);
      // square cap: half a square
      ctx.strokeStyle = cap === 'square' ? c.accent2 : c.muted;
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(A.x + u.x * h, A.y + u.y * h);
      ctx.lineTo(B.x + u.x * h, B.y + u.y * h);
      ctx.lineTo(B.x, B.y);
      ctx.stroke();
      // round cap: a half circle
      ctx.strokeStyle = cap === 'round' ? c.accent2 : c.muted;
      var ang = Math.atan2(nn.y, nn.x);
      ctx.beginPath();
      ctx.arc(e.x, e.y, h, ang, ang + Math.PI, u.x * Math.cos(ang + Math.PI / 2) + u.y * Math.sin(ang + Math.PI / 2) < 0);
      ctx.stroke();
      ctx.restore();
      // where the path really ends
      D.line(ctx, A, B, c.ink, 1.5);
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C(), half = width / 2;
      D.grid(ctx, w, h);

      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = width;
      ctx.lineCap = cap;
      cubicPath(ctx, pts);
      ctx.stroke();
      ctx.restore();

      var u0 = S.tangentAt(pts, 0), u1 = S.tangentAt(pts, 1);
      var outStart = { x: -u0.x, y: -u0.y }, outEnd = u1;
      ghosts(ctx, pts[0], outStart, half, c);
      ghosts(ctx, pts[3], outEnd, half, c);

      ctx.save();
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 2;
      cubicPath(ctx, pts);
      ctx.stroke();
      ctx.restore();

      // Dimension: the cap reaches w/2 past the end.
      var e = pts[3], tipE = { x: e.x + outEnd.x * half, y: e.y + outEnd.y * half };
      D.arrow(ctx, e, tipE, c.accent4, 1.5);
      var lp = inside({ x: tipE.x + outEnd.x * 14, y: tipE.y + outEnd.y * 14 + 4 }, w, h, 22);
      D.label(ctx, 'w/2', lp.x, lp.y, { align: 'center', size: 12, color: c.accent4, bg: c.surface });

      handles(ctx, pts, drag);

      var len = S.cubicLength(pts, 200), ext = S.capExtension(cap, width);
      out.textContent = 'Path length: ' + px(len) + ' · painted length: ' + px(len + 2 * ext) +
        (ext ? ' (' + px(len) + ' + w/2 at each end)' : ' (butt caps stop exactly at the ends)');
    }, { aspect: 0.42, minHeight: 240, maxHeight: 360 });

    pts = scaler(st, [[0.2, 0.68], [0.38, 0.18], [0.62, 0.86], [0.8, 0.36]]);
    var drag = Kit.drag(st, pts);
    var wInput = document.getElementById('caps-width');
    wInput.value = Math.round(M.clamp(st.w * 0.055, 16, 48));   // in proportion on small screens
    Kit.ui.segmented(document.getElementById('caps-mode'), function (v) { cap = v; st.redraw(); });
    Kit.ui.slider(wInput, function (v) { width = v; st.redraw(); }, function (v) { return v + 'px'; });
    st.redraw();
  })();

  /* ---------------- Figure 4: dashes ---------------- */
  (function () {
    var fig = document.getElementById('fig-dashes');
    var dash = 24, gap = 16, width = 10, cap = 'butt', offset = 0, pts;
    var out = document.getElementById('dashes-readout');
    var STRIP = 64;   // px reserved at the bottom for the unrolled strip

    function style(ctx) {
      // An all-zero pattern means "solid". Otherwise nudge zero-length dashes a hair
      // above zero so every engine draws their caps.
      ctx.setLineDash(dash + gap > 0 ? [Math.max(dash, 0.001), gap] : []);
      ctx.lineDashOffset = offset;
      ctx.lineCap = cap;
      ctx.lineWidth = width;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);

      // The path underneath, so the gaps are visible
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1.5;
      cubicPath(ctx, pts);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = c.accent2;
      style(ctx);
      cubicPath(ctx, pts);
      ctx.stroke();
      ctx.restore();

      handles(ctx, pts, drag);

      // The first stretch of the same pattern, unrolled onto a straight line,
      // with ticks where each dash officially starts and ends.
      var y = h - 24, x0 = 16, x1 = w - 16, len = x1 - x0;
      D.line(ctx, { x: 0, y: h - STRIP }, { x: w, y: h - STRIP }, c.border, 1);
      D.label(ctx, 'The first ' + Math.round(len) + 'px, unrolled', x0, h - STRIP + 17, { size: 11, color: c.muted });
      D.line(ctx, { x: x0, y: y }, { x: x1, y: y }, c.border, 1.5);
      ctx.save();
      ctx.strokeStyle = c.accent2;
      style(ctx);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.restore();
      var tick = width / 2 + 5;
      S.dashIntervals(len, dash, gap, offset).forEach(function (iv) {
        [iv[0], iv[1]].forEach(function (d) {
          D.line(ctx, { x: x0 + d, y: y - tick }, { x: x0 + d, y: y + tick }, c.ink, 1);
        });
      });

      var total = S.cubicLength(pts, 200);
      var n = S.dashIntervals(total, dash, gap, offset).length;
      var ext = 2 * S.capExtension(cap, width);
      var seenDash = dash + ext, seenGap = Math.max(0, gap - ext);
      var msg = n + ' dashes along ' + px(total) + '. ';
      if (dash + gap === 0) msg = 'A pattern of all zeros is ignored, so the line is solid. ';
      else if (cap === 'butt') msg += dash === 0 ? 'Zero-length dashes with butt caps paint nothing. Try round caps.'
        : 'Butt caps: each dash looks ' + px(dash) + ' long, each gap ' + px(gap) + '.';
      else msg += 'With ' + cap + ' caps each dash looks ' + px(seenDash) + ' long and each gap ' + px(seenGap) + (seenGap === 0 ? ', so the gaps vanish.' : '.');
      out.textContent = msg;
    }, { aspect: 0.5, minHeight: 300, maxHeight: 440 });

    pts = scaler(st, [[0.08, 0.5], [0.3, -0.12], [0.62, 0.95], [0.92, 0.12]]);
    function fit(p) { p.y = M.clamp(p.y, 8, st.h - STRIP - 10); }
    pts.forEach(fit);
    var drag = Kit.drag(st, pts, { constrain: fit });
    function fmt(v) { return v + 'px'; }
    Kit.ui.slider(document.getElementById('dash-len'), function (v) { dash = v; st.redraw(); }, fmt);
    Kit.ui.slider(document.getElementById('dash-gap'), function (v) { gap = v; st.redraw(); }, fmt);
    Kit.ui.slider(document.getElementById('dash-width'), function (v) { width = v; st.redraw(); }, fmt);
    Kit.ui.segmented(document.getElementById('dash-cap'), function (v) { cap = v; st.redraw(); });
    Kit.ui.player(document.getElementById('dash-play'), function (dt) {
      offset -= dt * 30;   // a decreasing offset marches the dashes forwards along the path
      if (offset < -1e6) offset = 0;
      st.redraw();
    });
    st.redraw();
  })();

  /* ---------------- Figure 5: stroke alignment ---------------- */
  (function () {
    var fig = document.getElementById('fig-align');
    var align = 'center', width = 24, pts;
    var out = document.getElementById('align-readout');

    function shapePath(ctx, segs) {
      ctx.moveTo(segs[0][0].x, segs[0][0].y);
      segs.forEach(function (s) { ctx.bezierCurveTo(s[1].x, s[1].y, s[2].x, s[2].y, s[3].x, s[3].y); });
      ctx.closePath();
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var segs = S.smoothClosed(pts, 1);

      ctx.save();
      ctx.fillStyle = c.fillA;
      ctx.beginPath();
      shapePath(ctx, segs);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = c.accent2;
      ctx.globalAlpha = 0.85;
      if (align === 'center') {
        ctx.lineWidth = width;
      } else if (align === 'inside') {
        // Clip to the shape, then stroke at double width: only the inner half survives.
        ctx.beginPath();
        shapePath(ctx, segs);
        ctx.clip();
        ctx.lineWidth = width * 2;
      } else {
        // Clip to everything except the shape (a big rectangle with the shape cut out).
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        shapePath(ctx, segs);
        ctx.clip('evenodd');
        ctx.lineWidth = width * 2;
      }
      ctx.beginPath();
      shapePath(ctx, segs);
      ctx.stroke();
      ctx.restore();

      // The geometry itself
      ctx.save();
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      shapePath(ctx, segs);
      ctx.stroke();
      ctx.restore();

      var b = S.cubicsBounds(segs, 48), o = S.alignOutset(align, width);
      ctx.save();
      ctx.strokeStyle = c.muted;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.strokeRect(b.x0 - o, b.y0 - o, b.x1 - b.x0 + 2 * o, b.y1 - b.y0 + 2 * o);
      ctx.restore();

      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: 'anchor', hot: drag.isHot(i) }); });

      var bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      out.textContent = 'Path box: ' + Math.round(bw) + ' × ' + Math.round(bh) + ' · painted box: ' +
        Math.round(bw + 2 * o) + ' × ' + Math.round(bh + 2 * o) +
        (o ? ' (the stroke adds ' + px(o) + ' on every side)' : ' (nothing sticks out)');
    }, { aspect: 0.5, minHeight: 280, maxHeight: 420 });

    pts = scaler(st, [[0.3, 0.2], [0.68, 0.16], [0.8, 0.62], [0.5, 0.82], [0.2, 0.64]]);
    var drag = Kit.drag(st, pts);
    Kit.ui.segmented(document.getElementById('align-mode'), function (v) { align = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('align-width'), function (v) { width = v; st.redraw(); }, function (v) { return v + 'px'; });
    st.redraw();
  })();

  /* ---------------- Challenge: match the outline ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    // The target: a 20px stroke with miter joins and a limit of 2.4. That keeps the points on the 110° and
    // 64° corners (miter length ÷ w = 1.22 and 1.89) and bevels the 40° and 26° ones (2.92 and 4.45).
    // Any limit from 1.9 to 2.9 draws the same outline.
    var GOAL = { width: 20, limit: 2.4 };
    var join = 'miter', width = 10, limit = 4;

    // A zigzag whose corners get sharper from left to right: 110°, 64°, 40° and 26°. Each segment after
    // the first climbs or drops exactly one unit, so the peaks and the valleys line up.
    var PHI = [-17, 53, -63, 77, -77];
    var UNIT = [{ x: 0, y: 0 }];
    PHI.forEach(function (deg, i) {
      var a = deg / DEG, len = i ? 1 / Math.abs(Math.sin(a)) : 1.2, q = UNIT[UNIT.length - 1];
      UNIT.push({ x: q.x + len * Math.cos(a), y: q.y + len * Math.sin(a) });
    });
    var BOX = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    UNIT.forEach(function (p) {
      BOX.x0 = Math.min(BOX.x0, p.x); BOX.y0 = Math.min(BOX.y0, p.y);
      BOX.x1 = Math.max(BOX.x1, p.x); BOX.y1 = Math.max(BOX.y1, p.y);
    });

    /** The zigzag scaled uniformly (so its angles never change) and centred in a w × h canvas. */
    function fit(w, h) {
      var bw = BOX.x1 - BOX.x0, bh = BOX.y1 - BOX.y0;
      var k = Math.min((w - 60) / bw, (h - 108) / bh);
      var ox = (w - k * bw) / 2 - k * BOX.x0, oy = (h - k * bh) / 2 - k * BOX.y0;
      return UNIT.map(function (p) { return { x: ox + p.x * k, y: oy + p.y * k }; });
    }

    /** Outline of a polyline stroked with butt caps and miter joins that fall back to bevels past `lim`. */
    function outlineOf(pts, wd, lim) {
      var h = wd / 2, n = pts.length, right = [], left = [];
      function end(a, b, at) {
        var d = M.norm(M.sub(b, a));
        right.push({ x: at.x - d.y * h, y: at.y + d.x * h });
        left.push({ x: at.x + d.y * h, y: at.y - d.x * h });
      }
      end(pts[0], pts[1], pts[0]);
      for (var i = 1; i < n - 1; i++) {
        var g = S.joinGeometry(pts[i - 1], pts[i], pts[i + 1], wd, lim);
        var outer = g.miter ? [g.o1, g.tip, g.o2] : [g.o1, g.o2];
        // side > 0: the outside of this corner is on the path's right.
        if (g.side > 0) { right.push.apply(right, outer); left.push(g.inner); }
        else { left.push.apply(left, outer); right.push(g.inner); }
      }
      end(pts[n - 2], pts[n - 1], pts[n - 1]);
      return right.concat(left.reverse());
    }

    /** What a corner with this miter ratio looks like under a join and a limit. */
    function shapeOf(ratio, j, lim) { return j === 'round' ? 'round' : j === 'bevel' || ratio > lim ? 'bevel' : 'miter'; }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C(), pts = fit(w, h);
      D.grid(ctx, w, h);

      // Your stroke, drawn by the canvas itself.
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = width;
      ctx.lineJoin = join;
      ctx.miterLimit = limit;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.stroke();
      ctx.restore();

      D.polyline(ctx, outlineOf(pts, GOAL.width, GOAL.limit), c.accent4, 1.8, true, [6, 4]);
      D.polyline(ctx, pts, c.ink, 1.2);

      // Each corner's angle, green once your corner has the same shape as the target's.
      var matched = 0;
      for (var i = 1; i < pts.length - 1; i++) {
        var g = S.joinGeometry(pts[i - 1], pts[i], pts[i + 1], GOAL.width, GOAL.limit);
        var ok = shapeOf(g.ratio, join, limit) === (g.miter ? 'miter' : 'bevel');
        if (ok) matched++;
        var outward = M.norm(M.sub(g.tip, pts[i])), reach = GOAL.width / 2 * (g.miter ? g.ratio : 1) + 18;
        var lp = inside({ x: pts[i].x + outward.x * reach, y: pts[i].y + outward.y * reach + 4 }, w, h, 26);
        D.label(ctx, Math.round(g.theta * DEG) + '°' + (ok ? ' ✓' : ''), lp.x, lp.y, { align: 'center', size: 12, mono: true, color: ok ? c.accent3 : c.danger, bg: c.surface });
      }

      var dw = width - GOAL.width, widthOk = Math.abs(dw) < 0.5;
      if (widthOk && matched === 4) {
        out.textContent = 'Width, join and miter limit all match: that’s the outline.';
        if (window.Site) Site.solve('strokes-1');
      } else {
        out.textContent = (widthOk ? 'Width matches' : 'Width: ' + Math.abs(dw) + 'px too ' + (dw < 0 ? 'thin' : 'thick')) +
          ' · Corners: ' + matched + ' of 4 match';
      }
    }, { aspect: 0.42, minHeight: 230, maxHeight: 340 });

    Kit.ui.segmented(document.getElementById('ch-join'), function (v) { join = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('ch-width'), function (v) { width = v; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.slider(document.getElementById('ch-limit'), function (v) { limit = v; st.redraw(); }, function (v) {
      return v.toFixed(1) + ' (' + (S.limitAngle(v) * DEG).toFixed(0) + '°)';
    });
  })();
})();
