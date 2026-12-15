/* Chapter 10 · Transforms */
(function () {
  'use strict';

  /* ================================================================== */
  /* 2D affine matrices. Pure functions: no DOM, tested in Node.         */
  /* ================================================================== */
  /*
   * A matrix is { a, b, c, d, e, f }: the same six numbers, in the same order, as canvas
   * setTransform(a, b, c, d, e, f) and CSS / SVG matrix(a, b, c, d, e, f).
   *
   *   [ a  c  e ]      x′ = a·x + c·y + e
   *   [ b  d  f ]      y′ = b·x + d·y + f
   *   [ 0  0  1 ]
   *
   * (a, b) is where the local x axis's unit arrow lands, (c, d) the y axis's, (e, f) the origin.
   * multiply(m, n) = m · n means "n first, then m", so compose(T, R, S) scales, rotates, then moves.
   * Angles are radians, clockwise on screen (y points down), like canvas and CSS.
   */

  function mat(a, b, c, d, e, f) { return { a: a, b: b, c: c, d: d, e: e, f: f }; }
  function identity() { return mat(1, 0, 0, 1, 0, 0); }
  function translate(x, y) { return mat(1, 0, 0, 1, x, y); }
  function rotate(rad) { var cs = Math.cos(rad), sn = Math.sin(rad); return mat(cs, sn, -sn, cs, 0, 0); }
  function scale(sx, sy) { return mat(sx, 0, 0, sy == null ? sx : sy, 0, 0); }
  function skewX(rad) { return mat(1, 0, Math.tan(rad), 1, 0, 0); }
  function skewY(rad) { return mat(1, Math.tan(rad), 0, 1, 0, 0); }

  /** m · n: apply n first, then m. */
  function multiply(m, n) {
    return mat(
      m.a * n.a + m.c * n.b,
      m.b * n.a + m.d * n.b,
      m.a * n.c + m.c * n.d,
      m.b * n.c + m.d * n.d,
      m.a * n.e + m.c * n.f + m.e,
      m.b * n.e + m.d * n.f + m.f
    );
  }

  /** compose(A, B, C) = A · B · C, so C acts first. */
  function compose() {
    var out = identity();
    for (var i = 0; i < arguments.length; i++) out = multiply(out, arguments[i]);
    return out;
  }

  function apply(m, p) { return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }; }
  /** Directions and sizes ignore the translation. */
  function applyVector(m, v) { return { x: m.a * v.x + m.c * v.y, y: m.b * v.x + m.d * v.y }; }

  /** How much areas grow. Negative means the shape is mirrored; zero means it's squashed flat. */
  function det(m) { return m.a * m.d - m.b * m.c; }

  /** The matrix that undoes m, or null if m squashes the plane flat. */
  function invert(m) {
    var k = det(m);
    if (!isFinite(k) || Math.abs(k) < 1e-12) return null;
    return mat(m.d / k, -m.b / k, -m.c / k, m.a / k, (m.c * m.f - m.d * m.e) / k, (m.b * m.e - m.a * m.f) / k);
  }

  /** Rotation around pivot p: move p to the origin, rotate, move it back. */
  function rotateAround(rad, p) { return compose(translate(p.x, p.y), rotate(rad), translate(-p.x, -p.y)); }

  /**
   * Split a matrix into the numbers a properties panel shows: m = translate · rotate · skew · scale.
   * edge 'x' measures the rotation along the local x axis (the top edge) and puts any shear in a
   * skewX; edge 'y' measures it along the local y axis (the left edge) and uses a skewY.
   * Both rebuild exactly the same matrix (see recompose). A mirror image ends up as a negative
   * scale on the other axis: scaleY for edge 'x', scaleX for edge 'y'.
   */
  function decompose(m, edge) {
    var k = det(m), out = { x: m.e, y: m.f, edge: edge === 'y' ? 'y' : 'x', det: k };
    var shear = k ? (m.a * m.c + m.b * m.d) / k : 0;
    if (out.edge === 'y') {
      var sy = Math.hypot(m.c, m.d);
      out.rotation = Math.atan2(-m.c, m.d);
      out.scaleY = sy;
      out.scaleX = sy ? k / sy : 0;
    } else {
      var sx = Math.hypot(m.a, m.b);
      out.rotation = Math.atan2(m.b, m.a);
      out.scaleX = sx;
      out.scaleY = sx ? k / sx : 0;
    }
    out.skew = Math.atan(shear);
    return out;
  }

  /** Build the matrix back from decompose()'s numbers. */
  function recompose(p) {
    var sk = p.edge === 'y' ? skewY(p.skew || 0) : skewX(p.skew || 0);
    return compose(translate(p.x || 0, p.y || 0), rotate(p.rotation || 0), sk, scale(p.scaleX, p.scaleY));
  }

  function rectCorners(w, h, x0, y0) {
    x0 = x0 || 0; y0 = y0 || 0;
    return [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }];
  }

  /** The largest distance between where m and n send the same points (e.g. a shape's corners). */
  function maxDistance(m, n, pts) {
    var worst = 0;
    pts.forEach(function (p) {
      var q = apply(m, p), r = apply(n, p);
      worst = Math.max(worst, Math.hypot(q.x - r.x, q.y - r.y));
    });
    return worst;
  }

  function nearlyEqual(m, n, eps) {
    eps = eps == null ? 1e-9 : eps;
    return ['a', 'b', 'c', 'd', 'e', 'f'].every(function (k) { return Math.abs(m[k] - n[k]) <= eps; });
  }

  /** Is local point q inside a leaf's own box (0..w, 0..h), or the ellipse inscribed in it? */
  function insideShape(node, q) {
    if (node.shape === 'ellipse') {
      var rx = node.w / 2, ry = node.h / 2, dx = (q.x - rx) / rx, dy = (q.y - ry) / ry;
      return dx * dx + dy * dy <= 1;
    }
    return q.x >= 0 && q.x <= node.w && q.y >= 0 && q.y <= node.h;
  }

  /**
   * Hit-test a layer tree at world point p. A node is { id, matrix (relative to its parent),
   * children } for a group, or { id, matrix, w, h, shape } for a leaf. Children are tested top-most
   * first, and each leaf is tested in its own local space: one inverse matrix per layer instead of
   * transforming the shape. Returns { node, local, world } or null.
   */
  function hitTest(node, p, parentWorld) {
    var world = multiply(parentWorld || identity(), node.matrix || identity());
    if (node.children) {
      for (var i = node.children.length - 1; i >= 0; i--) {
        var hit = hitTest(node.children[i], p, world);
        if (hit) return hit;
      }
      return null;
    }
    var inv = invert(world);
    if (!inv) return null;
    var q = apply(inv, p);
    return insideShape(node, q) ? { node: node, local: q, world: world } : null;
  }

  var api = {
    mat: mat, identity: identity, translate: translate, rotate: rotate, scale: scale, skewX: skewX, skewY: skewY,
    multiply: multiply, compose: compose, apply: apply, applyVector: applyVector, det: det, invert: invert,
    rotateAround: rotateAround, decompose: decompose, recompose: recompose, rectCorners: rectCorners,
    maxDistance: maxDistance, nearlyEqual: nearlyEqual, insideShape: insideShape, hitTest: hitTest
  };
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = api;
    return;
  }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;
  var DEG = Math.PI / 180;
  var FONT = '"Libre Franklin", Helvetica, Arial, sans-serif';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /** Display a number with d decimals, a real minus sign, and no "−0". */
  function fmt(v, d) {
    d = d == null ? 2 : d;
    var s = v.toFixed(d);
    if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
    return s.replace('-', '−');
  }
  function fmtDeg(rad, d) { return fmt(rad / DEG, d || 0) + '°'; }
  function wrapAngle(a) {
    a = a % (2 * Math.PI);
    if (a > Math.PI) a -= 2 * Math.PI;
    if (a <= -Math.PI) a += 2 * Math.PI;
    return a;
  }
  /** Keep a scale factor away from zero (a flat shape has nothing left to grab), but let it flip. */
  function limitScale(v, lo, hi) {
    var s = v < 0 ? -1 : 1, a = Math.abs(v);
    return s * clamp(a, lo || 0.25, hi || 3);
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function padL(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  function padR(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }

  /** One matrix as two rows of text, columns coloured like the axes in the figures. */
  function matRows(m) {
    var cols = [[fmt(m.a), fmt(m.b)], [fmt(m.c), fmt(m.d)], [fmt(m.e, 0), fmt(m.f, 0)]];
    var cls = ['c1', 'c3', 'c4'];
    var wd = cols.map(function (k) { return Math.max(k[0].length, k[1].length); });
    var rows = [0, 1].map(function (r) {
      return '[ ' + cols.map(function (k, i) { return '<span class="' + cls[i] + '">' + padL(k[r], wd[i]) + '</span>'; }).join('  ') + ' ]';
    });
    return { width: 8 + wd[0] + wd[1] + wd[2], rows: rows };
  }

  /** Labelled matrices side by side (HTML for a .formula). seps[i] goes between item i and i + 1. */
  function matricesHTML(items, seps) {
    var lines = ['', '', ''];
    items.forEach(function (it, i) {
      if (i) {
        var s = seps && seps[i - 1] != null ? seps[i - 1] : '   ';
        lines[0] += padR('', s.length);
        lines[1] += esc(s);
        lines[2] += padR('', s.length);
      }
      var r = matRows(it.m), w = Math.max(r.width, it.label.length);
      lines[0] += '<span class="mx-label">' + esc(padR(it.label, w)) + '</span>';
      lines[1] += r.rows[0] + padR('', w - r.width);
      lines[2] += r.rows[1] + padR('', w - r.width);
    });
    return lines.map(function (l) { return l.replace(/\s+$/, ''); }).join('\n');
  }

  function setHTML(el, html) { if (el && el.__html !== html) { el.innerHTML = html; el.__html = html; } }

  /** Let a stage's height follow its layout. Kit.stage re-reads opts.height whenever the canvas resizes. */
  function fitHeight(st, opts, need) {
    need = Math.ceil(need);
    if (opts.height === need) return;
    opts.height = need;
    st.canvas.style.height = need + 'px';
  }
  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }

  function path(ctx, pts) {
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.closePath();
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect && w > 0 && h > 0) ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    else ctx.rect(x, y, Math.max(0, w), Math.max(0, h));
  }

  /** A small filled label centred on (x, y), like a design tool's measurement badge. */
  function chip(ctx, text, x, y, bg, fg, opts) {
    opts = opts || {};
    var size = opts.size || 11;
    ctx.save();
    ctx.font = '700 ' + size + 'px ' + FONT;
    var w = Math.ceil(ctx.measureText(text).width) + 10, h = size + 7;
    var bx = opts.align === 'left' ? x : opts.align === 'right' ? x - w : x - w / 2;
    if (opts.keepIn) bx = clamp(bx, 4, opts.keepIn - w - 4);
    ctx.fillStyle = bg;
    rr(ctx, bx, y - h / 2, w, h, 4);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + w / 2, y + 0.5);
    ctx.restore();
    return { x: bx, y: y - h / 2, w: w, h: h };
  }

  /** An arc around p from angle a0 to a1 (radians, clockwise on screen) with an arrowhead at a1. */
  function arcArrow(ctx, p, r, a0, a1, color, width, dash) {
    if (Math.abs(a1 - a0) < 0.03 || r < 4) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1.5;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, a0, a1, a1 < a0);
    ctx.stroke();
    ctx.restore();
    var back = a1 - (a1 > a0 ? 1 : -1) * Math.min(Math.abs(a1 - a0) / 2, 9 / r);
    D.arrow(ctx, { x: p.x + r * Math.cos(back), y: p.y + r * Math.sin(back) }, { x: p.x + r * Math.cos(a1), y: p.y + r * Math.sin(a1) }, color, width || 1.5);
  }

  function dashedArrow(ctx, a, b, color) {
    if (Math.hypot(b.x - a.x, b.y - a.y) < 12) return;
    var ang = Math.atan2(b.y - a.y, b.x - a.x), back = { x: b.x - 9 * Math.cos(ang), y: b.y - 9 * Math.sin(ang) };
    D.line(ctx, a, back, color, 1.5, [5, 5]);
    D.arrow(ctx, back, b, color, 1.5);
  }

  /** The canvas origin: e and f are measured from here. */
  function canvasOrigin(ctx, c) {
    D.arrow(ctx, { x: 6, y: 6 }, { x: 40, y: 6 }, c.muted, 1.5);
    D.arrow(ctx, { x: 6, y: 6 }, { x: 6, y: 40 }, c.muted, 1.5);
    D.label(ctx, 'x', 45, 10, { color: c.muted, size: 11 });
    D.label(ctx, 'y', 3, 54, { color: c.muted, size: 11 });
  }

  /** A crosshair for an origin or pivot, with a label. */
  function crosshair(ctx, p, color, label, r) {
    r = r || 9;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 0.55, 0, Math.PI * 2);
    ctx.moveTo(p.x - r, p.y); ctx.lineTo(p.x + r, p.y);
    ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x, p.y + r);
    ctx.stroke();
    ctx.restore();
    if (label) D.label(ctx, label, p.x + r + 4, p.y + r + 10, { color: color, size: 11 });
  }

  // An "F", so turns and mirror images are easy to tell apart. Fractions of the card's box.
  var F_MARK = [[0.3, 0.2], [0.72, 0.2], [0.72, 0.34], [0.46, 0.34], [0.46, 0.45], [0.64, 0.45],
    [0.64, 0.58], [0.46, 0.58], [0.46, 0.8], [0.3, 0.8]];

  /**
   * A card with an F on it, drawn through matrix m. Local box: (0, 0)–(w, h), or centred on the origin
   * when o.centered. The geometry is transformed point by point, so strokes stay crisp at any scale.
   */
  function drawCard(ctx, m, w, h, o) {
    o = o || {};
    var c = C(), x0 = o.centered ? -w / 2 : 0, y0 = o.centered ? -h / 2 : 0;
    var loc = function (q) { return apply(m, { x: x0 + q[0] * w, y: y0 + q[1] * h }); };
    var box = [[0, 0], [1, 0], [1, 1], [0, 1]].map(loc), mark = F_MARK.map(loc);
    var col = o.color || c.accent2;
    ctx.save();
    if (o.alpha != null) ctx.globalAlpha = o.alpha;
    ctx.lineJoin = 'round';
    path(ctx, box);
    if (!o.ghost) {
      ctx.fillStyle = c.surface;
      ctx.fill();
      ctx.fillStyle = o.fill || c.fillB;
      ctx.fill();
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = o.lineWidth || 2;
    if (o.dash) ctx.setLineDash(o.dash);
    ctx.stroke();
    path(ctx, mark);
    if (o.ghost) { ctx.lineWidth = 1.25; ctx.stroke(); } else { ctx.fillStyle = col; ctx.fill(); }
    ctx.restore();
    return box;
  }

  /** The images of the local unit axes, drawn len px long from the local origin. */
  function drawAxes(ctx, m, len, c, labels) {
    var o = apply(m, { x: 0, y: 0 });
    var u = Math.hypot(m.a, m.b) || 1, v = Math.hypot(m.c, m.d) || 1;
    var ax = { x: o.x + m.a / u * len * Math.min(u, 1.6), y: o.y + m.b / u * len * Math.min(u, 1.6) };
    var ay = { x: o.x + m.c / v * len * Math.min(v, 1.6), y: o.y + m.d / v * len * Math.min(v, 1.6) };
    D.arrow(ctx, o, ax, c.accent, 2.5);
    D.arrow(ctx, o, ay, c.accent3, 2.5);
    if (labels) {
      D.label(ctx, labels[0], ax.x + (ax.x - o.x) * 0.18, ax.y + (ax.y - o.y) * 0.18 + 4, { align: 'center', color: c.accent, size: 12, bg: c.surface });
      D.label(ctx, labels[1], ay.x + (ay.x - o.x) * 0.18, ay.y + (ay.y - o.y) * 0.18 + 4, { align: 'center', color: c.accent3, size: 12, bg: c.surface });
    }
  }

  /** A card size that suits the canvas. */
  function cardSize(w, h, k) {
    k = k || 1;
    var base = Math.min(w, h * 1.7);
    return { w: Math.round(clamp(base * 0.22 * k, 84, 150)), h: Math.round(clamp(base * 0.15 * k, 56, 100)) };
  }

  /**
   * Move / rotate / scale handles for a card stored as s = { cx, cy (fractions of the canvas), rot, sx, sy }.
   * Handle 0 moves (the centre), 1 rotates (the knob above the top edge), 2 scales (bottom-right corner;
   * drag it across the middle to mirror the card).
   */
  function cardRig(st, s, sizeOf, onChange) {
    var hd = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
    function centre() { return { x: s.cx * st.w, y: s.cy * st.h }; }
    function frame() { var o = centre(); return compose(translate(o.x, o.y), rotate(s.rot)); }
    function matrix() { return multiply(frame(), scale(s.sx, s.sy)); }
    function place() {
      var sz = sizeOf(st.w, st.h), f = frame(), m = matrix();
      var o = centre(), k = apply(f, { x: 0, y: -(Math.abs(s.sy) * sz.h / 2 + 30) }), cr = apply(m, { x: sz.w / 2, y: sz.h / 2 });
      hd[0].x = o.x; hd[0].y = o.y;
      hd[1].x = k.x; hd[1].y = k.y;
      hd[2].x = cr.x; hd[2].y = cr.y;
    }
    var drag = Kit.drag(st, hd, {
      onDrag: function (p, i) {
        var sz = sizeOf(st.w, st.h), o = centre();
        if (i === 0) {
          s.cx = p.x / st.w;
          s.cy = p.y / st.h;
        } else if (i === 1) {
          var a = Math.atan2(p.x - o.x, -(p.y - o.y)), snap = Math.round(a / (15 * DEG)) * 15 * DEG;
          s.rot = wrapAngle(Math.abs(a - snap) < 1.5 * DEG ? snap : a);
        } else {
          var q = apply(rotate(-s.rot), { x: p.x - o.x, y: p.y - o.y });
          s.sx = limitScale(q.x / (sz.w / 2));
          s.sy = limitScale(q.y / (sz.h / 2));
        }
        if (onChange) onChange(i);
      }
    });
    function drawHandles(ctx) {
      var c = C(), sz = sizeOf(st.w, st.h);
      place();
      var top = apply(frame(), { x: 0, y: -Math.abs(s.sy) * sz.h / 2 });
      D.line(ctx, top, hd[1], c.accent, 1.5);
      D.handle(ctx, hd[1], { kind: 'handle', hot: drag.isHot(1) });
      D.handle(ctx, hd[2], { kind: 'anchor', r: 5, hot: drag.isHot(2) });
      D.handle(ctx, hd[0], { kind: 'anchor', r: 5, color: c.accent4, hot: drag.isHot(0) });
    }
    return { handles: hd, drag: drag, matrix: matrix, frame: frame, place: place, drawHandles: drawHandles };
  }

  /* ---------------- Figure 1: six numbers ---------------- */
  (function () {
    var fig = document.getElementById('fig-matrix');
    if (!fig) return;
    var out = document.getElementById('mx-out'), how = document.getElementById('mx-how');
    var START = { cx: 0.55, cy: 0.54, rot: -20 * DEG, sx: 1, sy: 1 };
    var s = JSON.parse(JSON.stringify(START)), ready = false, rig;
    var size = function (w, h) { return cardSize(w, h); };

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), sz = size(w, h), m = rig.matrix();
      D.grid(ctx, w, h);
      canvasOrigin(ctx, c);
      drawCard(ctx, m, sz.w, sz.h, { centered: true });
      drawAxes(ctx, m, 48, c, ['(a, b)', '(c, d)']);
      rig.drawHandles(ctx);
      // "(e, f)" goes opposite both axis arrows, so it never sits on them or their labels.
      var ua = Math.hypot(m.a, m.b) || 1, uc = Math.hypot(m.c, m.d) || 1;
      var ox = -(m.a / ua + m.c / uc), oy = -(m.b / ua + m.d / uc), ol = Math.hypot(ox, oy) || 1;
      D.label(ctx, '(e, f)', m.e + ox / ol * 34, m.f + oy / ol * 34 + 4, { align: 'center', color: c.accent4, size: 12, bg: c.surface });

      var rows = matRows(m);
      setHTML(out, rows.rows[0] + '    x′ = ' + fmt(m.a) + '·x + ' + fmt(m.c) + '·y + ' + fmt(m.e, 0) + '\n' +
        rows.rows[1] + '    y′ = ' + fmt(m.b) + '·x + ' + fmt(m.d) + '·y + ' + fmt(m.f, 0));
      var k = det(m);
      setText(how, 'Rotation ' + fmtDeg(s.rot) + ', scale ' + fmt(s.sx) + ' × ' + fmt(s.sy) + ', centre at (' + fmt(m.e, 0) + ', ' + fmt(m.f, 0) +
        '). So a = sx·cos θ = ' + fmt(m.a) + ', b = sx·sin θ = ' + fmt(m.b) + ', c = −sy·sin θ = ' + fmt(m.c) + ', d = sy·cos θ = ' + fmt(m.d) +
        '. Determinant ad − bc = ' + fmt(k) + (k < 0 ? ': negative, so the card is mirrored.' : '.'));
    }, { aspect: 0.5, minHeight: 300, maxHeight: 400 });

    rig = cardRig(st, s, size);
    document.getElementById('mx-reset').addEventListener('click', function () {
      Object.keys(START).forEach(function (k) { s[k] = START[k]; });
      st.redraw();
    });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 2: order matters ---------------- */
  (function () {
    var fig = document.getElementById('fig-order');
    if (!fig) return;
    var out = document.getElementById('order-out'), codeOut = document.getElementById('order-code');
    var order = 'rt', ang = 40 * DEG, u = 2, ready = false, drag, progress;
    var REL = { ox: 0.17, oy: 0.3, tx: 0.38, ty: 0.06 };
    var tip = { x: 0, y: 0 };
    var NAMES = { rt: ['rotate', 'move'], tr: ['move', 'rotate'] };

    function origin(w, h) { return { x: Math.max(64, REL.ox * w), y: Math.max(56, REL.oy * h) }; }
    function move(w, h) { return { x: REL.tx * w, y: REL.ty * h }; }
    /** The card's matrix relative to the origin, part-way through the two steps (prog from 0 to 2). */
    function at(prog, w, h) {
      var f1 = clamp(prog, 0, 1), f2 = clamp(prog - 1, 0, 1), t = move(w, h);
      if (order === 'rt') return compose(translate(t.x * f2, t.y * f2), rotate(ang * f1));
      return compose(rotate(ang * f2), translate(t.x * f1, t.y * f1));
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), o = origin(w, h), t = move(w, h), sz = cardSize(w, h, 0.72);
      var base = translate(o.x, o.y);
      D.grid(ctx, w, h);
      tip.x = o.x + t.x;
      tip.y = o.y + t.y;

      // Where each step goes, as dashed guides.
      if (order === 'rt') {
        arcArrow(ctx, o, sz.w * 0.62, -Math.PI / 2, -Math.PI / 2 + ang, c.accent4, 1.5);
        dashedArrow(ctx, o, tip, c.accent);
      } else {
        dashedArrow(ctx, o, tip, c.accent);
        var r = Math.hypot(t.x, t.y), a0 = Math.atan2(t.y, t.x);
        arcArrow(ctx, o, r, a0, a0 + ang, c.accent4, 1.5, [5, 5]);
        var now = apply(compose(base, at(u, w, h)), { x: 0, y: 0 });
        if (u > 1) D.line(ctx, o, now, c.accent4, 1, [2, 4]);
      }

      var ghost = { centered: true, ghost: true, dash: [5, 4], color: c.muted, alpha: 0.9 };
      drawCard(ctx, compose(base, at(0, w, h)), sz.w, sz.h, ghost);
      var g1 = compose(base, at(1, w, h));
      drawCard(ctx, g1, sz.w, sz.h, { centered: true, ghost: true, dash: [5, 4], color: c.accent4, alpha: 0.9 });
      var g1c = apply(g1, { x: 0, y: 0 });
      D.label(ctx, 'after ' + NAMES[order][0], g1c.x, g1c.y - sz.h * 0.75 - 6, { align: 'center', color: c.accent4, size: 11, bg: c.surface });

      var m = compose(base, at(u, w, h));
      drawCard(ctx, m, sz.w, sz.h, { centered: true });
      if (u >= 2) {
        var mc = apply(m, { x: 0, y: 0 });
        D.label(ctx, 'result', mc.x, mc.y + sz.h * 0.75 + 16, { align: 'center', color: c.accent2, size: 11, bg: c.surface });
      }
      crosshair(ctx, o, c.ink, 'origin');
      D.handle(ctx, tip, { kind: 'dot', r: 6, color: c.accent, hot: drag.isHot(0) });

      // Matrices for the whole thing, with the step that happens first on the right.
      var T = translate(t.x, t.y), R = rotate(ang), M = order === 'rt' ? multiply(T, R) : multiply(R, T);
      var tl = 'translate(' + fmt(t.x, 0) + ', ' + fmt(t.y, 0) + ')', rl = 'rotate(' + fmtDeg(ang) + ')';
      setHTML(out, order === 'rt'
        ? matricesHTML([{ label: tl, m: T }, { label: rl, m: R }, { label: 'T · R', m: M }], [' · ', ' = '])
        : matricesHTML([{ label: rl, m: R }, { label: tl, m: T }, { label: 'R · T', m: M }], [' · ', ' = ']));
      var rad = fmt(ang, 3);
      setHTML(codeOut, 'In canvas code: <code>' + (order === 'rt'
        ? 'ctx.translate(' + fmt(t.x, 0) + ', ' + fmt(t.y, 0) + '); ctx.rotate(' + rad + ');'
        : 'ctx.rotate(' + rad + '); ctx.translate(' + fmt(t.x, 0) + ', ' + fmt(t.y, 0) + ');') +
        '</code> The last call is the first to touch the points. (' + rad + ' radians is ' + fmtDeg(ang) + '.) Measured from the origin, not the canvas corner.');
    }, { aspect: 0.52, minHeight: 300, maxHeight: 420 });

    drag = Kit.drag(st, [tip], {
      onDrag: function (p) {
        var o = origin(st.w, st.h);
        REL.tx = (p.x - o.x) / st.w;
        REL.ty = (p.y - o.y) / st.h;
      }
    });

    function stepName(v) {
      if (v >= 2) return 'done';
      var k = v < 1 ? 0 : 1, f = v < 1 ? v : v - 1;
      return (k + 1) + ': ' + NAMES[order][k] + ' ' + Math.round(f * 100) + '%';
    }
    progress = Kit.ui.slider(document.getElementById('order-u'), function (v) { u = v; st.redraw(); }, stepName);
    Kit.ui.slider(document.getElementById('order-angle'), function (v) { ang = v * DEG; st.redraw(); }, function (v) { return Math.round(v) + '°'; });
    Kit.ui.segmented(document.getElementById('order-mode'), function (v) { order = v; progress.set(u); st.redraw(); });
    var playBtn = document.getElementById('order-play');
    var player = Kit.ui.player(playBtn, function (dt) {
      var v = Math.min(2, u + dt * 0.8);
      progress.set(v);
      if (v >= 2) player.set(false);
    });
    playBtn.addEventListener('click', function () { if (player.playing && u >= 1.999) progress.set(0); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 3: rotating around a pivot ---------------- */
  (function () {
    var fig = document.getElementById('fig-pivot');
    if (!fig) return;
    var out = document.getElementById('pivot-out'), note = document.getElementById('pivot-note');
    var ang = 35 * DEG, u = 3, ready = false, drag, progress;
    var REL = { ox: 0.13, oy: 0.2, x: 0.5, y: 0.34 };       // origin and the card's top-left corner
    var pivotRel = null;                                      // pivot relative to the origin, fractions
    var pivot = { x: 0, y: 0 };
    var NAMES = ['move pivot to origin', 'rotate', 'move back'];

    function origin(w, h) { return { x: Math.max(70, REL.ox * w), y: Math.max(62, REL.oy * h) }; }
    function corner(w, h) { var o = origin(w, h); return { x: REL.x * w - o.x, y: REL.y * h - o.y }; }
    function sizeOf(w, h) { return cardSize(w, h, 0.9); }
    function pivotAt(w, h) {
      if (!pivotRel) {
        var k = corner(w, h), sz = sizeOf(w, h);
        pivotRel = { x: (k.x + sz.w / 2) / w, y: (k.y + sz.h / 2) / h };
      }
      return { x: pivotRel.x * w, y: pivotRel.y * h };
    }
    /** Relative to the origin: the card's placement, then the three steps, each part-way (prog 0–3). */
    function at(prog, w, h) {
      var p = pivotAt(w, h), k = corner(w, h);
      var f1 = clamp(prog, 0, 1), f2 = clamp(prog - 1, 0, 1), f3 = clamp(prog - 2, 0, 1);
      return compose(translate(p.x * f3, p.y * f3), rotate(ang * f2), translate(-p.x * f1, -p.y * f1), translate(k.x, k.y));
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), o = origin(w, h), sz = sizeOf(w, h), p = pivotAt(w, h), base = translate(o.x, o.y);
      D.grid(ctx, w, h);
      pivot.x = o.x + p.x;
      pivot.y = o.y + p.y;

      // ghosts of the finished steps
      for (var k = 0; k < 3; k++) {
        if (u <= k + 0.001) break;
        drawCard(ctx, compose(base, at(k, w, h)), sz.w, sz.h, { ghost: true, dash: [5, 4], color: k ? c.accent4 : c.muted, alpha: 0.85 });
      }
      var m = compose(base, at(u, w, h));
      drawCard(ctx, m, sz.w, sz.h, {});

      // where the pivot travels, and the turn around it
      var carried = apply(compose(base, at(u, w, h), invert(compose(at(0, w, h)))), p);
      if (u >= 2.999) arcArrow(ctx, pivot, Math.min(sz.w, sz.h) * 0.7, -Math.PI / 2, -Math.PI / 2 + ang, c.accent4, 1.5);
      else if (u > 0) dashedArrow(ctx, pivot, o, c.muted);
      crosshair(ctx, o, c.ink, 'origin');
      crosshair(ctx, carried, c.accent2, null, 6);
      D.handle(ctx, pivot, { kind: 'dot', r: 6, color: c.accent4, hot: drag.isHot(0) });
      D.label(ctx, 'pivot', pivot.x + 10, pivot.y - 10, { color: c.accent4, size: 12, bg: c.surface });
      var tl = apply(m, { x: 0, y: 0 });
      D.handle(ctx, tl, { kind: 'dot', r: 3.5, color: c.accent });

      var M = rotateAround(ang, p);
      var rows = matRows(M);
      setHTML(out, '<span class="mx-label">translate(' + fmt(p.x, 0) + ', ' + fmt(p.y, 0) + ') · rotate(' + fmtDeg(ang) + ') · translate(' + fmt(-p.x, 0) + ', ' + fmt(-p.y, 0) + ') =</span>\n' +
        rows.rows[0] + '    e = ' + fmt(p.x, 0) + ' − ' + fmt(p.x, 0) + '·cos θ + ' + fmt(p.y, 0) + '·sin θ = ' + fmt(M.e, 1) + '\n' +
        rows.rows[1] + '    f = ' + fmt(p.y, 0) + ' − ' + fmt(p.x, 0) + '·sin θ − ' + fmt(p.y, 0) + '·cos θ = ' + fmt(M.f, 1));
      var k0 = corner(w, h), k1 = apply(at(3, w, h), { x: 0, y: 0 });
      setText(note, 'The card’s top-left corner (blue dot), its origin, moves from (' + fmt(k0.x, 0) + ', ' + fmt(k0.y, 0) + ') to (' + fmt(k1.x, 0) + ', ' + fmt(k1.y, 0) +
        '), even though you only rotated. Coordinates are measured from the origin crosshair.');
    }, { aspect: 0.5, minHeight: 300, maxHeight: 400 });

    drag = Kit.drag(st, [pivot], {
      onDrag: function (pt) {
        var o = origin(st.w, st.h);
        pivotRel = { x: (pt.x - o.x) / st.w, y: (pt.y - o.y) / st.h };
      }
    });
    function stepName(v) {
      if (v >= 3) return 'done';
      var k = Math.floor(v), f = v - k;
      return (k + 1) + ': ' + NAMES[k] + ' ' + Math.round(f * 100) + '%';
    }
    progress = Kit.ui.slider(document.getElementById('pivot-u'), function (v) { u = v; st.redraw(); }, stepName);
    Kit.ui.slider(document.getElementById('pivot-angle'), function (v) { ang = v * DEG; st.redraw(); }, function (v) { return Math.round(v) + '°'; });
    var playBtn = document.getElementById('pivot-play');
    var player = Kit.ui.player(playBtn, function (dt) {
      var v = Math.min(3, u + dt * 0.9);
      progress.set(v);
      if (v >= 3) player.set(false);
    });
    playBtn.addEventListener('click', function () { if (player.playing && u >= 2.999) progress.set(0); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 4: groups and nested transforms ---------------- */
  (function () {
    var fig = document.getElementById('fig-group');
    if (!fig) return;
    var out = document.getElementById('group-out'), probeOut = document.getElementById('group-probe');
    var g = { cx: 0.5, cy: 0.52, rot: 14 * DEG };
    var kids = [
      { id: 'Card', shape: 'rect', u: 0.32, v: 0.44, rot: -16 * DEG, fw: 0.36, fh: 0.42 },
      { id: 'Dot', shape: 'ellipse', u: 0.74, v: 0.6, rot: 0, fw: 0.22, fh: 0.22 * 1.6 }
    ];
    var hd = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
    var probe = null, ready = false, drag;

    function groupSize(w, h) { var gw = clamp(Math.min(w * 0.46, h * 0.95), 170, 300); return { w: gw, h: Math.round(gw * 0.62) }; }
    function G(w, h) { var gs = groupSize(w, h); return compose(translate(g.cx * w, g.cy * h), rotate(g.rot), translate(-gs.w / 2, -gs.h / 2)); }
    function kidSize(k, gs) { return { w: k.fw * gs.w, h: k.fh * gs.h }; }
    function L(k, gs) { var ks = kidSize(k, gs); return compose(translate(k.u * gs.w, k.v * gs.h), rotate(k.rot), translate(-ks.w / 2, -ks.h / 2)); }
    function scene(w, h) {
      var gs = groupSize(w, h);
      return { id: 'Group', matrix: G(w, h), children: kids.map(function (k) { var ks = kidSize(k, gs); return { id: k.id, matrix: L(k, gs), w: ks.w, h: ks.h, shape: k.shape }; }) };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), gs = groupSize(w, h), Gm = G(w, h), sc = scene(w, h);
      D.grid(ctx, w, h);
      var hit = probe ? hitTest(sc, probe) : null;

      // The group's own coordinate grid, clipped to its box.
      var box = rectCorners(gs.w, gs.h).map(function (q) { return apply(Gm, q); });
      ctx.save();
      path(ctx, box);
      ctx.fillStyle = c.surface;
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var gx = 20; gx < gs.w; gx += 20) { var a1 = apply(Gm, { x: gx, y: 0 }), a2 = apply(Gm, { x: gx, y: gs.h }); ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y); }
      for (var gy = 20; gy < gs.h; gy += 20) { var b1 = apply(Gm, { x: 0, y: gy }), b2 = apply(Gm, { x: gs.w, y: gy }); ctx.moveTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y); }
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = c.accent4;
      ctx.lineWidth = 1.5;
      path(ctx, box);
      ctx.stroke();
      ctx.restore();
      D.label(ctx, 'Group', box[0].x + 4, box[0].y - 8, { color: c.accent4, size: 12 });

      sc.children.forEach(function (n) {
        var wm = multiply(Gm, n.matrix), on = hit && hit.node.id === n.id;
        ctx.save();
        if (n.shape === 'ellipse') {
          ctx.transform(wm.a, wm.b, wm.c, wm.d, wm.e, wm.f);
          ctx.beginPath();
          ctx.ellipse(n.w / 2, n.h / 2, n.w / 2, n.h / 2, 0, 0, Math.PI * 2);
          ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
        } else {
          path(ctx, rectCorners(n.w, n.h).map(function (q) { return apply(wm, q); }));
        }
        ctx.fillStyle = on ? c.accent2 : c.fillB;
        ctx.globalAlpha = on ? 0.35 : 1;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = c.accent2;
        ctx.lineWidth = on ? 3 : 1.75;
        ctx.stroke();
        ctx.restore();
        var mid = apply(wm, { x: n.w / 2, y: n.h / 2 });
        D.label(ctx, n.id, mid.x, mid.y + (n.shape === 'ellipse' ? n.h * 0.5 + 16 : -n.h * 0.5 - 6), { align: 'center', color: c.accent2, size: 12, bg: c.surface });
      });
      drawAxes(ctx, Gm, 34, c);

      // handles: group move (centre), group rotate (knob), and one per child
      var gc = { x: g.cx * w, y: g.cy * h }, knob = apply(compose(translate(gc.x, gc.y), rotate(g.rot)), { x: 0, y: -gs.h / 2 - 28 });
      var top = apply(compose(translate(gc.x, gc.y), rotate(g.rot)), { x: 0, y: -gs.h / 2 });
      hd[0].x = gc.x; hd[0].y = gc.y;
      hd[1].x = knob.x; hd[1].y = knob.y;
      kids.forEach(function (k, i) { var p = apply(Gm, { x: k.u * gs.w, y: k.v * gs.h }); hd[2 + i].x = p.x; hd[2 + i].y = p.y; });
      D.line(ctx, top, knob, c.accent4, 1.5);
      D.handle(ctx, hd[1], { kind: 'handle', color: c.accent4, hot: drag.isHot(1) });
      D.handle(ctx, hd[0], { kind: 'anchor', r: 5, color: c.accent4, hot: drag.isHot(0) });
      D.handle(ctx, hd[2], { kind: 'dot', r: 4.5, color: c.accent2, hot: drag.isHot(2) });
      D.handle(ctx, hd[3], { kind: 'dot', r: 4.5, color: c.accent2, hot: drag.isHot(3) });

      // The pointer, and its journey into each space.
      var card = sc.children[0], cardWorld = multiply(Gm, card.matrix);
      if (probe) {
        ctx.save();
        ctx.strokeStyle = c.ink;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(probe.x - 8, probe.y); ctx.lineTo(probe.x + 8, probe.y);
        ctx.moveTo(probe.x, probe.y - 8); ctx.lineTo(probe.x, probe.y + 8);
        ctx.stroke();
        ctx.restore();
        var gl = apply(invert(Gm), probe), cl = apply(invert(cardWorld), probe);
        var who = hit ? hit.node : null;
        var s = 'Pointer (' + fmt(probe.x, 0) + ', ' + fmt(probe.y, 0) + ') in the canvas → (' + fmt(gl.x, 0) + ', ' + fmt(gl.y, 0) + ') in the group → (' +
          fmt(cl.x, 0) + ', ' + fmt(cl.y, 0) + ') in Card, whose box is 0–' + fmt(card.w, 0) + ' × 0–' + fmt(card.h, 0) + '. ';
        if (who) s += 'Hit: ' + who.id + ', at (' + fmt(hit.local.x, 0) + ', ' + fmt(hit.local.y, 0) + ') in its own space.';
        else s += 'No child is hit.';
        setText(probeOut, s);
      } else {
        setText(probeOut, 'Point at the canvas (or tap it) to follow the pointer through each coordinate space.');
      }
      setHTML(out, matricesHTML([{ label: 'group', m: Gm }, { label: 'Card (local)', m: card.matrix }, { label: 'Card (world)', m: cardWorld }], [' · ', ' = ']));
    }, { aspect: 0.56, minHeight: 330, maxHeight: 440 });

    drag = Kit.drag(st, hd, {
      onDrag: function (p, i) {
        var w = st.w, h = st.h, gs = groupSize(w, h);
        if (i === 0) { g.cx = p.x / w; g.cy = p.y / h; }
        else if (i === 1) {
          var a = Math.atan2(p.x - g.cx * w, -(p.y - g.cy * h)), snap = Math.round(a / (15 * DEG)) * 15 * DEG;
          g.rot = wrapAngle(Math.abs(a - snap) < 1.5 * DEG ? snap : a);
        } else {
          // The pointer is in canvas space; the child lives in the group's. One inverse matrix converts it.
          var q = apply(invert(G(w, h)), p), k = kids[i - 2];
          k.u = clamp(q.x / gs.w, 0, 1);
          k.v = clamp(q.y / gs.h, 0, 1);
        }
        probe = { x: p.x, y: p.y };
      }
    });

    var canvas = st.canvas;
    function local(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    canvas.addEventListener('pointermove', function (e) { probe = local(e); st.redraw(); });
    canvas.addEventListener('pointerdown', function (e) { probe = local(e); st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 5: scale vs resize ---------------- */
  (function () {
    var fig = document.getElementById('fig-resize');
    if (!fig) return;
    var out = document.getElementById('resize-out');
    var fx = 2, fy = 0.8, stroke = 8, radius = 16, ready = false, drag;
    var hd = [{ x: 0, y: 0 }, { x: 0, y: 0 }], sopts = { height: 280 };

    function panels(w, h) {
      var side = w >= 560;
      var pw = side ? w / 2 : w, ph = side ? h : h / 2;
      return [{ x: 0, y: 0, w: pw, h: ph }, side ? { x: pw, y: 0, w: pw, h: ph } : { x: 0, y: ph, w: pw, h: ph }];
    }
    function base(p) { var bw = Math.round(clamp(p.w * 0.3, 78, 120)); return { w: bw, h: Math.round(bw * 0.5) }; }
    function origin(p) { return { x: p.x + 26, y: p.y + 84 }; }
    function limits(p, b) { return { x: (p.w - 26 - 84) / b.w, y: (p.h - 84 - 28) / b.h }; }

    function roundRect(ctx, x, y, w, h, r) {
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    function shape(ctx, c, x, y, w, h, scaled) {
      roundRect(ctx, x, y, w, h, radius);
      ctx.fillStyle = c.fillB;
      ctx.fill();
      ctx.lineWidth = stroke;
      ctx.strokeStyle = c.accent2;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.fillStyle = c.text;
      ctx.font = '700 15px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Button', x + w / 2, y + h / 2 + (scaled ? 0 : 1));
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      // Side by side the panels share one row; on phones they stack, so the canvas needs twice the height.
      fitHeight(st, sopts, w >= 560 ? 270 : 400);
      h = sopts.height;
      var c = C(), ps = panels(w, h);
      D.grid(ctx, w, h);
      if (ps[1].x > 0) D.line(ctx, { x: ps[1].x, y: 12 }, { x: ps[1].x, y: h - 12 }, c.border, 1);
      else D.line(ctx, { x: 12, y: ps[1].y }, { x: w - 12, y: ps[1].y }, c.border, 1);

      ps.forEach(function (p, i) {
        var b = base(p), o = origin(p), lim = limits(p, b);
        fx = clamp(fx, 0.4, lim.x);
        fy = clamp(fy, 0.4, lim.y);
        var W = b.w * fx, H = b.h * fy;
        D.label(ctx, i ? 'Resize: new geometry' : 'Scale: the matrix stretches it', p.x + 16, p.y + 26, { size: 13, color: c.text });
        D.label(ctx, i ? 'size ' + fmt(W, 0) + ' × ' + fmt(H, 0) + ', matrix unchanged' : 'size ' + b.w + ' × ' + b.h + ', matrix scale(' + fmt(fx) + ', ' + fmt(fy) + ')',
          p.x + 16, p.y + 43, { size: 11, color: c.muted, weight: 600 });
        // the original size, for reference
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.strokeRect(o.x, o.y, b.w, b.h);
        ctx.restore();
        ctx.save();
        if (i === 0) {
          ctx.translate(o.x, o.y);
          ctx.scale(fx, fy);
          shape(ctx, c, 0, 0, b.w, b.h, true);
        } else {
          shape(ctx, c, o.x, o.y, W, H, false);
        }
        ctx.restore();
        var sideW = i ? stroke : stroke * fx, topW = i ? stroke : stroke * fy;
        chip(ctx, fmt(sideW, sideW % 1 ? 1 : 0) + 'px', o.x + W + stroke * (i ? 0.5 : fx / 2) + 6, o.y + H / 2, c.accent2, c.surface, { align: 'left' });
        chip(ctx, fmt(topW, topW % 1 ? 1 : 0) + 'px', o.x + W / 2, o.y - stroke * (i ? 0.5 : fy / 2) - 12, c.accent2, c.surface);
        hd[i].x = o.x + W;
        hd[i].y = o.y + H;
        D.handle(ctx, hd[i], { kind: 'anchor', r: 5, hot: drag.isHot(i) });
      });
      var r1 = fmt(radius * fx, 1), r2 = fmt(radius * fy, 1);
      setText(out, 'Scale: the ' + stroke + 'px stroke is ' + fmt(stroke * fx, 1) + 'px on the sides and ' + fmt(stroke * fy, 1) + 'px top and bottom, the corners are ' + r1 + ' × ' + r2 +
        ' ellipses, and the label is squashed to ' + Math.round(fx * 100) + '% × ' + Math.round(fy * 100) + '%. Resize: stroke ' + stroke + 'px and radius ' + radius + 'px everywhere; only W and H changed.');
    }, sopts);

    drag = Kit.drag(st, hd, {
      onDrag: function (pt, i) {
        var p = panels(st.w, st.h)[i], b = base(p), o = origin(p), lim = limits(p, b);
        fx = clamp((pt.x - o.x) / b.w, 0.4, lim.x);
        fy = clamp((pt.y - o.y) / b.h, 0.4, lim.y);
      }
    });
    Kit.ui.slider(document.getElementById('resize-stroke'), function (v) { stroke = v; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.slider(document.getElementById('resize-radius'), function (v) { radius = v; st.redraw(); }, function (v) { return v + 'px'; });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 6: back to the properties panel ---------------- */
  (function () {
    var fig = document.getElementById('fig-decompose');
    if (!fig) return;
    var out = document.getElementById('dec-out');
    var panelEls = { x: document.getElementById('dec-x'), y: document.getElementById('dec-y') };
    var gx = 2, gy = 1.1, childRot = 30 * DEG, edge = 'x', noSkew = false, ready = false, drag;
    var handle = { x: 0, y: 0 };

    function origin(w, h) { return { x: 28, y: Math.max(44, h * 0.14) }; }
    function groupBase(w, h) { var bw = clamp(Math.min(w * 0.34, h * 0.7), 110, 240); return { w: bw, h: Math.round(bw * 0.56) }; }
    function childSize(gb) { return { w: gb.w * 0.5, h: gb.w * 0.3 }; }
    function limits(w, h, gb) { var o = origin(w, h); return { x: (w - o.x - 30) / gb.w, y: (h - o.y - 30) / gb.h }; }
    /** The child's matrix relative to the origin: the group's scale, then the child's own place and turn. */
    function childMatrix(w, h) {
      var gb = groupBase(w, h), cs = childSize(gb);
      return compose(scale(gx, gy), translate(gb.w / 2, gb.h / 2), rotate(childRot), translate(-cs.w / 2, -cs.h / 2));
    }

    function panelHTML(dc, cs, ok) {
      var rows = [['X', fmt(dc.x, 1)], ['Y', fmt(dc.y, 1)], ['W', fmt(dc.scaleX * cs.w, 1)], ['H', fmt(dc.scaleY * cs.h, 1)], ['Rotation', fmtDeg(dc.rotation, 1)], ['Skew', fmtDeg(dc.skew, 1)]];
      return '<dl>' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>' +
        '<p class="props-check">' + (ok ? 'Rebuilds the exact same matrix ✓' : 'Doesn’t rebuild the matrix ✗') + '</p>';
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), o = origin(w, h), gb = groupBase(w, h), cs = childSize(gb), lim = limits(w, h, gb);
      gx = clamp(gx, 0.4, lim.x);
      gy = clamp(gy, 0.4, lim.y);
      D.grid(ctx, w, h);
      var base = translate(o.x, o.y), M = childMatrix(w, h), world = multiply(base, M);

      // the group, stretched
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = c.accent4;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(o.x, o.y, gb.w * gx, gb.h * gy);
      ctx.restore();
      D.label(ctx, 'Group · scale(' + fmt(gx) + ', ' + fmt(gy) + ')', o.x, o.y - 10, { color: c.accent4, size: 12 });

      var dc = decompose(M, edge), corners = rectCorners(cs.w, cs.h).map(function (q) { return apply(world, q); });
      if (noSkew) {
        var flat = multiply(base, recompose({ x: dc.x, y: dc.y, rotation: dc.rotation, scaleX: dc.scaleX, scaleY: dc.scaleY, skew: 0, edge: edge }));
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = c.danger;
        ctx.lineWidth = 1.75;
        path(ctx, rectCorners(cs.w, cs.h).map(function (q) { return apply(flat, q); }));
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      path(ctx, corners);
      ctx.fillStyle = c.fillB;
      ctx.fill();
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();

      // What the chosen convention measures: the rotation along one edge, the size, and the leftover skew.
      var p0 = corners[0], along = edge === 'x' ? corners[1] : corners[3], other = edge === 'x' ? corners[3] : corners[1];
      var dir = Math.atan2(along.y - p0.y, along.x - p0.x);
      var ref = edge === 'x' ? 0 : Math.PI / 2;
      D.line(ctx, p0, { x: p0.x + 70 * Math.cos(ref), y: p0.y + 70 * Math.sin(ref) }, c.muted, 1, [3, 3]);
      arcArrow(ctx, p0, 46, ref, dir, c.accent, 1.75);
      D.line(ctx, p0, along, c.accent, 3.5);
      // the perpendicular from the far corner back to the measured edge: that's the other size
      var ux = Math.cos(dir), uy = Math.sin(dir), vx = other.x - p0.x, vy = other.y - p0.y, dotp = vx * ux + vy * uy;
      var foot = { x: p0.x + ux * dotp, y: p0.y + uy * dotp };
      D.line(ctx, foot, other, c.accent3, 1.5, [4, 3]);
      var perpDir = Math.atan2(other.y - foot.y, other.x - foot.x), sideDir = Math.atan2(other.y - p0.y, other.x - p0.x);
      if (Math.abs(dc.skew) > 0.5 * DEG) arcArrow(ctx, p0, 30, wrapAngle(perpDir - sideDir) + sideDir, sideDir, c.danger, 1.5);
      D.label(ctx, edge === 'x' ? 'W' : 'H', (p0.x + along.x) / 2 + 10 * Math.sin(dir), (p0.y + along.y) / 2 - 10 * Math.cos(dir) + 4, { align: 'center', color: c.accent, size: 12, bg: c.surface });
      D.label(ctx, edge === 'x' ? 'H' : 'W', (foot.x + other.x) / 2 + 8, (foot.y + other.y) / 2 + 4, { color: c.accent3, size: 12, bg: c.surface });

      handle.x = o.x + gb.w * gx;
      handle.y = o.y + gb.h * gy;
      D.handle(ctx, handle, { kind: 'anchor', r: 5, color: c.accent4, hot: drag.isHot(0) });

      var dx = decompose(M, 'x'), dy = decompose(M, 'y'), pts = rectCorners(cs.w, cs.h);
      setHTML(panelEls.x.querySelector('.props-body'), panelHTML(dx, cs, maxDistance(recompose(dx), M, pts) < 1e-6));
      setHTML(panelEls.y.querySelector('.props-body'), panelHTML(dy, cs, maxDistance(recompose(dy), M, pts) < 1e-6));
      panelEls.x.classList.toggle('on', edge === 'x');
      panelEls.y.classList.toggle('on', edge === 'y');
      setHTML(out, matricesHTML([{ label: 'child’s matrix (relative to the group’s top-left corner)', m: M }]));
    }, { aspect: 0.4, minHeight: 270, maxHeight: 340 });

    drag = Kit.drag(st, [handle], {
      onDrag: function (p) {
        var o = origin(st.w, st.h), gb = groupBase(st.w, st.h), lim = limits(st.w, st.h, gb);
        gx = clamp((p.x - o.x) / gb.w, 0.4, lim.x);
        gy = clamp((p.y - o.y) / gb.h, 0.4, lim.y);
      }
    });
    Kit.ui.slider(document.getElementById('dec-rot'), function (v) { childRot = v * DEG; st.redraw(); }, function (v) { return Math.round(v) + '°'; });
    Kit.ui.segmented(document.getElementById('dec-edge'), function (v) { edge = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('dec-flat'), function (v) { noSkew = v; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Challenge: hit the target ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-out'), mx = document.getElementById('ch-matrices');
    var START = { cx: 0.25, cy: 0.5, rot: 0, sx: 1, sy: 1 };
    var TARGET = { cx: 0.67, cy: 0.5, rot: -20 * DEG, sx: -1.45, sy: 0.75 };
    var TOL = 6;
    var s = JSON.parse(JSON.stringify(START)), ready = false, rig, solved = false;
    var size = function (w, h) { return cardSize(w, h, 0.85); };

    function targetMatrix(w, h) { return compose(translate(TARGET.cx * w, TARGET.cy * h), rotate(TARGET.rot), scale(TARGET.sx, TARGET.sy)); }
    function localCorners(sz) { return rectCorners(sz.w, sz.h, -sz.w / 2, -sz.h / 2); }

    /** Snap onto the target, keeping whichever of the two equivalent parameter sets is closer. */
    function snap() {
      var flip = Math.abs(wrapAngle(s.rot - TARGET.rot)) > Math.PI / 2;
      s.cx = TARGET.cx; s.cy = TARGET.cy;
      s.rot = flip ? wrapAngle(TARGET.rot + Math.PI) : TARGET.rot;
      s.sx = flip ? -TARGET.sx : TARGET.sx;
      s.sy = flip ? -TARGET.sy : TARGET.sy;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), sz = size(w, h), T = targetMatrix(w, h), m = rig.matrix(), lc = localCorners(sz);
      D.grid(ctx, w, h);
      drawCard(ctx, T, sz.w, sz.h, { centered: true, ghost: true, dash: [6, 5], color: c.accent4 });
      drawCard(ctx, m, sz.w, sz.h, { centered: true, alpha: solved ? 1 : 0.92 });
      // corner-by-corner feedback
      var worst = 0;
      lc.forEach(function (q) {
        var a = apply(m, q), b = apply(T, q), d = Math.hypot(a.x - b.x, a.y - b.y);
        worst = Math.max(worst, d);
        D.handle(ctx, b, { kind: 'dot', r: 4, color: d <= TOL ? c.accent3 : c.accent4 });
        if (d > TOL && d < 60) D.line(ctx, a, b, c.danger, 1, [2, 3]);
      });
      rig.drawHandles(ctx);

      var mirrored = det(m) * det(T) < 0, msg;
      if (worst <= TOL) {
        if (!solved) { solved = true; if (window.Site) Site.solve('transforms-1'); }
        msg = 'Spot on: every corner is within ' + TOL + 'px of the target, and the two matrices match.';
      } else {
        msg = (worst < 20 ? 'Close! ' : '') + 'The furthest corner is off by ' + Math.round(worst) + 'px; it needs to be within ' + TOL + 'px.' +
          (mirrored ? ' And your F faces the other way: drag the corner handle across the middle of the card to mirror it.' : '');
      }
      setText(out, msg);
      setHTML(mx, matricesHTML([{ label: 'yours', m: m }, { label: 'target', m: T }], ['   ']));
    }, { aspect: 0.5, minHeight: 300, maxHeight: 400 });

    rig = cardRig(st, s, size);
    var canvas = st.canvas;
    function settle() {
      var sz = size(st.w, st.h);
      if (maxDistance(rig.matrix(), targetMatrix(st.w, st.h), localCorners(sz)) <= TOL) { snap(); st.redraw(); }
    }
    canvas.addEventListener('pointerup', settle);
    canvas.addEventListener('keyup', settle);
    document.getElementById('ch-reset').addEventListener('click', function () {
      Object.keys(START).forEach(function (k) { s[k] = START[k]; });
      solved = false;
      st.redraw();
    });
    ready = true;
    st.redraw();
  })();
})();
