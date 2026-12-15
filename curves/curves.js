/* Chapter 1 · Curves */
(function () {
  'use strict';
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

  function animateT(slider, playBtn, speed) {
    var dir = 1;
    return Kit.ui.player(playBtn, function (dt) {
      var v = parseFloat(slider.input.value) + dir * dt * (speed || 0.35);
      if (v >= 1) { v = 1; dir = -1; }
      if (v <= 0) { v = 0; dir = 1; }
      slider.set(v);
    });
  }

  function sliderOf(id, fn) {
    var input = document.getElementById(id);
    var s = Kit.ui.slider(input, fn, function (v) { return v.toFixed(2); });
    s.input = input;
    return s;
  }

  var LEVEL_COLORS = function () { var c = C(); return [c.muted, c.accent3, c.accent4, c.accent2]; };

  /* ---------------- Figure 1: lerp ---------------- */
  (function () {
    var fig = document.getElementById('fig-lerp');
    var t = 0.35, pts;
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C();
      D.grid(ctx, w, h);
      var b = M.lerpP(pts[0], pts[1], t);
      D.line(ctx, pts[0], pts[1], c.border, 3);
      D.line(ctx, pts[0], b, c.accent2, 3);
      D.handle(ctx, pts[0], { kind: 'anchor', hot: drag.isHot(0), label: 'P₀' });
      D.handle(ctx, pts[1], { kind: 'anchor', hot: drag.isHot(1), label: 'P₁' });
      D.handle(ctx, b, { kind: 'dot', r: 7, color: c.accent2 });
      D.label(ctx, 'B(' + t.toFixed(2) + ')', b.x, b.y + 26, { align: 'center', color: c.accent2, mono: true });
    }, { aspect: 0.32, minHeight: 170, maxHeight: 260 });
    pts = scaler(st, [[0.15, 0.7], [0.85, 0.32]]);
    var drag = Kit.drag(st, pts);
    var s = sliderOf('lerp-t', function (v) { t = v; st.redraw(); });
    animateT(s, document.getElementById('lerp-play'));
  })();

  /* ---------------- Figure 2: quadratic ---------------- */
  (function () {
    var fig = document.getElementById('fig-quad');
    var t = 0.5, showCurve = true, pts;
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C(), lc = LEVEL_COLORS();
      D.grid(ctx, w, h);
      if (showCurve) D.polyline(ctx, M.sample(pts, 80), c.border, 3);
      // traced part of the curve
      var traced = [];
      for (var i = 0; i <= 80; i++) traced.push(M.bezier(pts, (i / 80) * t));
      D.polyline(ctx, traced, c.accent2, 3.5);
      var lv = M.casteljau(pts, t);
      D.polyline(ctx, lv[0], lc[0], 1.5, false, [5, 5]);
      D.line(ctx, lv[1][0], lv[1][1], lc[1], 2);
      lv[1].forEach(function (p) { D.handle(ctx, p, { kind: 'dot', r: 4.5, color: lc[1] }); });
      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: i === 1 ? 'handle' : 'anchor', hot: drag.isHot(i), label: 'P' + '₀₁₂'[i] }); });
      D.handle(ctx, lv[2][0], { kind: 'dot', r: 7, color: c.accent2 });
    }, { aspect: 0.45, minHeight: 240, maxHeight: 380 });
    pts = scaler(st, [[0.12, 0.82], [0.45, 0.12], [0.88, 0.78]]);
    var drag = Kit.drag(st, pts);
    var s = sliderOf('quad-t', function (v) { t = v; st.redraw(); });
    animateT(s, document.getElementById('quad-play'));
    Kit.ui.toggle(document.getElementById('quad-trail'), function (v) { showCurve = v; st.redraw(); });
  })();

  /* ---------------- Figure 3: cubic ---------------- */
  (function () {
    var fig = document.getElementById('fig-cubic');
    var t = 0.5, hull = false, weights = false, pts;
    var caption = document.getElementById('cubic-caption');

    function convexHull(points) {
      var p = points.slice().sort(function (a, b) { return a.x - b.x || a.y - b.y; });
      var cross = function (o, a, b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
      var lower = [], upper = [];
      p.forEach(function (q) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); });
      p.slice().reverse().forEach(function (q) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); });
      return lower.slice(0, -1).concat(upper.slice(0, -1));
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C(), lc = LEVEL_COLORS();
      D.grid(ctx, w, h);
      if (hull) {
        var hp = convexHull(pts);
        ctx.save();
        ctx.fillStyle = c.fillA;
        ctx.beginPath();
        hp.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      D.polyline(ctx, M.sample(pts, 120), c.border, 3);
      var traced = [];
      for (var i = 0; i <= 120; i++) traced.push(M.bezier(pts, (i / 120) * t));
      D.polyline(ctx, traced, c.accent2, 3.5);
      var lv = M.casteljau(pts, t);
      D.line(ctx, pts[0], pts[1], c.accent, 1.5);
      D.line(ctx, pts[2], pts[3], c.accent, 1.5);
      D.line(ctx, pts[1], pts[2], lc[0], 1.5, [5, 5]);
      D.polyline(ctx, lv[1], lc[1], 2);
      D.line(ctx, lv[2][0], lv[2][1], lc[2], 2);
      lv[1].forEach(function (p) { D.handle(ctx, p, { kind: 'dot', r: 4, color: lc[1] }); });
      lv[2].forEach(function (p) { D.handle(ctx, p, { kind: 'dot', r: 4.5, color: lc[2] }); });
      pts.forEach(function (p, i) {
        var isAnchor = i === 0 || i === 3;
        D.handle(ctx, p, { kind: isAnchor ? 'anchor' : 'handle', hot: drag.isHot(i), label: 'P' + '₀₁₂₃'[i] });
      });
      D.handle(ctx, lv[3][0], { kind: 'dot', r: 7, color: c.accent2 });

      if (weights) {
        var u = 1 - t, wts = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        var bw = 18, gap = 8, x0 = w - (bw + gap) * 4 - 12, base = h - 18, maxH = Math.min(110, h * 0.35);
        ctx.save();
        ctx.fillStyle = c.surface;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(x0 - 10, base - maxH - 26, (bw + gap) * 4 + 12, maxH + 40);
        ctx.restore();
        wts.forEach(function (v, i) {
          var x = x0 + i * (bw + gap);
          ctx.fillStyle = i === 0 || i === 3 ? c.accent : c.accent4;
          ctx.fillRect(x, base - v * maxH, bw, v * maxH);
          D.label(ctx, 'P' + '₀₁₂₃'[i], x + bw / 2, base + 14, { align: 'center', size: 11, color: c.muted });
          D.label(ctx, v.toFixed(2), x + bw / 2, base - v * maxH - 5, { align: 'center', size: 10, mono: true, color: c.text });
        });
      }
      var b = lv[3][0];
      caption.textContent = 'B(' + t.toFixed(2) + ') = (' + Math.round(b.x) + ', ' + Math.round(b.y) + '). Coloured lines are each round of lerping: 4 points → 3 → 2 → 1.';
    }, { aspect: 0.5, minHeight: 260, maxHeight: 420 });
    pts = scaler(st, [[0.1, 0.8], [0.24, 0.14], [0.7, 0.12], [0.9, 0.74]]);
    var drag = Kit.drag(st, pts);
    var s = sliderOf('cubic-t', function (v) { t = v; st.redraw(); });
    animateT(s, document.getElementById('cubic-play'), 0.3);
    Kit.ui.toggle(document.getElementById('cubic-hull'), function (v) { hull = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('cubic-weights'), function (v) { weights = v; st.redraw(); });
  })();

  /* ---------------- Figure 4: pen tool ---------------- */
  (function () {
    var fig = document.getElementById('fig-pen');
    var mode = 'mirrored', pts;
    var angleOut = document.getElementById('pen-angle');
    // 0: A0, 1: h0out, 2: h1in, 3: A1 (middle), 4: h1out, 5: h2in, 6: A2
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C();
      D.grid(ctx, w, h);
      ctx.save();
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 3;
      D.cubicPath(ctx, pts[0], [{ c1: pts[1], c2: pts[2], p: pts[3] }, { c1: pts[4], c2: pts[5], p: pts[6] }]);
      ctx.stroke();
      ctx.restore();
      [[0, 1], [3, 2], [3, 4], [6, 5]].forEach(function (pair) { D.line(ctx, pts[pair[0]], pts[pair[1]], c.accent, 1.5); });
      pts.forEach(function (p, i) {
        var isAnchor = i % 3 === 0;
        D.handle(ctx, p, { kind: isAnchor ? 'anchor' : 'handle', hot: drag.isHot(i), color: i === 3 ? c.accent2 : c.accent });
      });
      var a = M.sub(pts[2], pts[3]), b = M.sub(pts[4], pts[3]);
      var ang = Math.abs(Math.atan2(M.cross(a, b), M.dot(a, b))) * 180 / Math.PI;
      angleOut.textContent = 'Angle between handles: ' + ang.toFixed(0) + '°' + (Math.abs(ang - 180) < 0.5 ? ' (smooth)' : ' (kink)');
    }, { aspect: 0.48, minHeight: 260, maxHeight: 400 });
    pts = scaler(st, [[0.08, 0.72], [0.14, 0.2], [0.34, 0.2], [0.5, 0.5], [0.66, 0.8], [0.86, 0.82], [0.92, 0.3]]);

    function enforce(movedHandle) {
      if (mode === 'corner') return;
      var other = movedHandle === 2 ? 4 : 2;
      var anchor = pts[3];
      var dir = M.norm(M.sub(anchor, pts[movedHandle]));
      var len = mode === 'mirrored' ? M.dist(anchor, pts[movedHandle]) : M.dist(anchor, pts[other]);
      pts[other].x = anchor.x + dir.x * len;
      pts[other].y = anchor.y + dir.y * len;
    }

    var drag = Kit.drag(st, pts, {
      onDrag: function (p, i, dx, dy) {
        if (i % 3 === 0) {
          // Moving an anchor carries its handles with it, like every design tool.
          var hs = i === 0 ? [1] : i === 3 ? [2, 4] : [5];
          hs.forEach(function (k) { pts[k].x += dx; pts[k].y += dy; });
        } else if (i === 2 || i === 4) {
          enforce(i);
        }
      }
    });
    Kit.ui.segmented(document.getElementById('pen-mode'), function (v) { mode = v; enforce(2); st.redraw(); });
  })();

  /* ---------------- Figure 5: circle ---------------- */
  (function () {
    var fig = document.getElementById('fig-circle');
    var k = 0.5523;
    var errOut = document.getElementById('circle-err');
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C();
      D.grid(ctx, w, h);
      var cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.34;
      // true circle
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 8;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      // four cubic arcs
      var q = [];
      for (var i = 0; i < 4; i++) {
        var a0 = i * Math.PI / 2, a1 = a0 + Math.PI / 2;
        var p0 = { x: cx + r * Math.cos(a0), y: cy + r * Math.sin(a0) };
        var p3 = { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1) };
        var p1 = { x: p0.x - k * r * Math.sin(a0), y: p0.y + k * r * Math.cos(a0) };
        var p2 = { x: p3.x + k * r * Math.sin(a1), y: p3.y - k * r * Math.cos(a1) };
        q.push([p0, p1, p2, p3]);
      }
      ctx.save();
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 2.5;
      D.cubicPath(ctx, q[0][0], q.map(function (s) { return { c1: s[1], c2: s[2], p: s[3] }; }), true);
      ctx.stroke();
      ctx.restore();
      // magnified radial error
      var maxErr = 0, errPts = [];
      q.forEach(function (s) {
        for (var j = 0; j <= 60; j++) {
          var p = M.bezier(s, j / 60);
          var d = Math.hypot(p.x - cx, p.y - cy) - r;
          if (Math.abs(d) > Math.abs(maxErr)) maxErr = d;
          var ang = Math.atan2(p.y - cy, p.x - cx);
          var rr = r + d * 50;
          errPts.push({ x: cx + rr * Math.cos(ang), y: cy + rr * Math.sin(ang) });
        }
      });
      D.polyline(ctx, errPts, c.danger, 1.5, true);
      q.forEach(function (s) {
        D.line(ctx, s[0], s[1], c.accent, 1.2);
        D.line(ctx, s[3], s[2], c.accent, 1.2);
        D.handle(ctx, s[1], { kind: 'handle', r: 4 });
        D.handle(ctx, s[2], { kind: 'handle', r: 4 });
        D.handle(ctx, s[0], { kind: 'anchor', r: 5 });
      });
      errOut.textContent = 'Worst error: ' + (Math.abs(maxErr) / r * 100).toFixed(3) + '% of the radius';
    }, { aspect: 0.55, minHeight: 280, maxHeight: 420 });
    var s = Kit.ui.slider(document.getElementById('circle-k'), function (v) { k = v; st.redraw(); }, function (v) { return v.toFixed(4); });
    document.getElementById('circle-reset').addEventListener('click', function () { s.set(0.5523); });
  })();

  /* ---------------- Figure 6: flattening ---------------- */
  (function () {
    var fig = document.getElementById('fig-flatten');
    var tolSlider = 0.55, pts;
    var count = document.getElementById('flat-count');
    function tolPx(v) { return Math.pow(10, 1.4 - v * 2.6); } // 25px … 0.06px
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C();
      D.grid(ctx, w, h);
      D.polyline(ctx, M.sample(pts, 200), c.border, 6);
      var flat = M.flatten(pts, tolPx(tolSlider));
      D.polyline(ctx, flat, c.ink, 2);
      flat.forEach(function (p) { D.handle(ctx, p, { kind: 'dot', r: 3, color: c.accent2 }); });
      D.line(ctx, pts[0], pts[1], c.accent, 1.2);
      D.line(ctx, pts[3], pts[2], c.accent, 1.2);
      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: i === 0 || i === 3 ? 'anchor' : 'handle', hot: drag.isHot(i) }); });
      count.textContent = (flat.length - 1) + ' straight segments';
    }, { aspect: 0.45, minHeight: 240, maxHeight: 380 });
    pts = scaler(st, [[0.08, 0.8], [0.3, -0.05], [0.42, 1.1], [0.92, 0.2]]);
    pts.forEach(function (p) { p.y = Math.max(8, Math.min(st.h - 8, p.y)); });
    var drag = Kit.drag(st, pts);
    Kit.ui.slider(document.getElementById('flat-tol'), function (v) { tolSlider = v; st.redraw(); }, function (v) {
      var px = tolPx(v);
      return px >= 1 ? px.toFixed(1) + 'px' : px.toFixed(2) + 'px';
    });
  })();

  /* ---------------- Challenge: thread the rings ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var RING = 11, HIT = 8;   // ring radius, and how close the curve's centre line has to pass (px)
    var START = [[0.07, 0.5], [0.28, 0.1], [0.72, 0.1], [0.93, 0.5]];
    // The rings sit on this hidden S-curve at t = 0.21 and t = 0.79, so a solution with both handles
    // inside the canvas always exists. Béziers are affine-invariant, so it survives any resize.
    var GOAL = [[0.07, 0.5], [0.62, 0.96], [0.38, 0.04], [0.93, 0.5]];
    var RING_T = [0.21, 0.79];
    var pts, drag;

    function rings(w, h) {
      var g = GOAL.map(function (p) { return { x: p[0] * w, y: p[1] * h }; });
      return RING_T.map(function (t) { return M.bezier(g, t); });
    }

    /** Closest point to p on a polyline: {d, at}. */
    function closest(line, p) {
      var best = { d: Infinity, at: line[0] };
      for (var i = 0; i < line.length - 1; i++) {
        var a = line[i], ab = M.sub(line[i + 1], a), l2 = M.dot(ab, ab);
        var t = l2 ? M.clamp(M.dot(M.sub(p, a), ab) / l2, 0, 1) : 0;
        var q = { x: a.x + ab.x * t, y: a.y + ab.y * t }, d = M.dist(p, q);
        if (d < best.d) best = { d: d, at: q };
      }
      return best;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C();
      D.grid(ctx, w, h);
      var curve = M.sample(pts, 240), rs = rings(w, h);
      var near = rs.map(function (r) { return closest(curve, r); });
      var ok = near.map(function (n) { return n.d <= HIT; });

      // The rings, with a dotted line from each one to the nearest point of the curve while it misses.
      rs.forEach(function (r, i) {
        var col = ok[i] ? c.accent3 : c.accent4;
        if (!ok[i]) D.line(ctx, r, near[i].at, c.muted, 1.2, [2, 3]);
        ctx.save();
        ctx.fillStyle = col;
        ctx.globalAlpha = ok[i] ? 0.22 : 0.1;
        ctx.beginPath(); ctx.arc(r.x, r.y, RING, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
        D.label(ctx, String(i + 1), r.x, r.y - RING - 7, { align: 'center', size: 12, color: col, bg: c.surface });
      });

      D.line(ctx, pts[0], pts[1], c.accent, 1.5);
      D.line(ctx, pts[3], pts[2], c.accent, 1.5);
      D.polyline(ctx, curve, c.ink, 3);
      D.handle(ctx, pts[0], { kind: 'anchor', color: c.muted });
      D.handle(ctx, pts[3], { kind: 'anchor', color: c.muted });
      D.handle(ctx, pts[1], { kind: 'handle', hot: drag.isHot(0) });
      D.handle(ctx, pts[2], { kind: 'handle', hot: drag.isHot(1) });
      // Point names above and to the right, flipped away from the canvas edges.
      ['P₀', 'P₁', 'P₂', 'P₃'].forEach(function (name, i) {
        var p = pts[i], right = p.x < w - 40, up = p.y > 26;
        D.label(ctx, name, p.x + (right ? 12 : -12), p.y + (up ? -10 : 24), { align: right ? 'left' : 'right', color: c.muted });
      });

      if (ok[0] && ok[1]) {
        out.textContent = 'Threaded through both rings.';
        if (window.Site) Site.solve('curves-1');
      } else {
        out.textContent = near.map(function (n, i) {
          return 'Ring ' + (i + 1) + ': ' + (ok[i] ? 'threaded' : Math.ceil(n.d - HIT) + 'px away');
        }).join(' · ');
      }
    }, { aspect: 0.5, minHeight: 280, maxHeight: 420 });

    pts = scaler(st, START);
    // Only the handles are draggable (so keyboard users can't move the anchors either).
    drag = Kit.drag(st, [pts[1], pts[2]]);
    document.getElementById('ch-reset').addEventListener('click', function () {
      START.forEach(function (r, i) { pts[i].x = r[0] * st.w; pts[i].y = r[1] * st.h; });
      st.redraw();
    });
    st.redraw();
  })();
})();
