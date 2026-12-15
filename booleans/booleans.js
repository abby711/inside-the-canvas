/* Chapter 4 · Booleans */
(function (root) {
  'use strict';
  // In Node (tests) there is no page: load the toolkit through a window shim so Kit.math exists.
  if (!root.Kit && typeof require === 'function') { root.window = root; require('../assets/kit.js'); }
  var Kit = root.Kit, M = Kit.math;

  /* ================================================================== */
  /* Pure geometry, no DOM. Shapes, then the boolean operation itself.   */
  /* ================================================================== */

  var KAPPA = 0.5523;
  var EPS = 1e-7;        // "on the line" tolerance used to detect degenerate input (px)
  var NUDGE = 1e-4;      // how far B moves when the input is degenerate (px)

  function pt(x, y) { return { x: x, y: y }; }
  function copy(p) { return { x: p.x, y: p.y }; }

  /** Make a polygon clockwise on screen (positive area in Kit.math.area). */
  function orient(poly) { return M.area(poly) < 0 ? poly.slice().reverse() : poly; }

  /** Circle built from four cubic arcs (chapter 1), flattened to within tol px. */
  function circlePoly(c, r, tol) {
    var out = [];
    for (var i = 0; i < 4; i++) {
      var a0 = i * Math.PI / 2, a1 = a0 + Math.PI / 2;
      var p0 = pt(c.x + r * Math.cos(a0), c.y + r * Math.sin(a0));
      var p3 = pt(c.x + r * Math.cos(a1), c.y + r * Math.sin(a1));
      var p1 = pt(p0.x - KAPPA * r * Math.sin(a0), p0.y + KAPPA * r * Math.cos(a0));
      var p2 = pt(p3.x + KAPPA * r * Math.sin(a1), p3.y - KAPPA * r * Math.cos(a1));
      var f = M.flatten([p0, p1, p2, p3], tol);
      for (var j = 0; j < f.length - 1; j++) out.push(copy(f[j])); // each arc's end is the next arc's start
    }
    return out;
  }

  /** Star with `points` tips; the first tip points along angle `ang`. */
  function starPoly(c, R, ang, points, inner) {
    var out = [], n = points * 2;
    for (var i = 0; i < n; i++) {
      var a = ang + i * Math.PI / points, r = i % 2 ? R * inner : R;
      out.push(pt(c.x + r * Math.cos(a), c.y + r * Math.sin(a)));
    }
    return out;
  }

  /** Rounded square of half-size h, rotated by ang, with cubic corners flattened to tol px. */
  function roundSquarePoly(c, h, ang, tol) {
    var rr = h * 0.34, k = KAPPA * rr, out = [];
    var corners = [[1, -1, 1, 0, 0, 1], [1, 1, 0, 1, -1, 0], [-1, 1, -1, 0, 0, -1], [-1, -1, 0, -1, 1, 0]];
    var cos = Math.cos(ang), sin = Math.sin(ang);
    corners.forEach(function (q) {
      var cn = pt(q[0] * h, q[1] * h), din = pt(q[2], q[3]), dout = pt(q[4], q[5]);
      var p0 = pt(cn.x - din.x * rr, cn.y - din.y * rr), p3 = pt(cn.x + dout.x * rr, cn.y + dout.y * rr);
      var p1 = pt(p0.x + din.x * k, p0.y + din.y * k), p2 = pt(p3.x - dout.x * k, p3.y - dout.y * k);
      M.flatten([p0, p1, p2, p3], tol).forEach(function (p) {
        out.push(pt(c.x + p.x * cos - p.y * sin, c.y + p.x * sin + p.y * cos));
      });
    });
    return out;
  }

  /** Closest distance from p to the outline of poly. */
  function distToOutline(p, poly) {
    var best = Infinity;
    for (var i = 0, n = poly.length; i < n; i++) best = Math.min(best, M.distToSegment(p, poly[i], poly[(i + 1) % n]));
    return best;
  }

  /** True if any vertex of one polygon sits on (within EPS of) the other's outline:
   *  shared edges, touching corners and crossings exactly at a vertex all show up this way. */
  function degenerate(A, B) {
    var i;
    for (i = 0; i < B.length; i++) if (distToOutline(B[i], A) < EPS) return true;
    for (i = 0; i < A.length; i++) if (distToOutline(A[i], B) < EPS) return true;
    return false;
  }

  /** If the input is degenerate, grow B by a ten-thousandth of a pixel around its centre (and, if that
   *  is not enough, also slide it a little) until every crossing is a clean X in the middle of two edges.
   *  Growing rather than sliding means touching shapes merge in a union and a cutter that shares an
   *  edge cuts all the way through, instead of leaving a hairline gap or strip. */
  function nudge(A, B) {
    if (!degenerate(A, B)) return { B: B, offset: null };
    var cx = 0, cy = 0, R = 0, b = B, off = null;
    B.forEach(function (p) { cx += p.x / B.length; cy += p.y / B.length; });
    B.forEach(function (p) { R = Math.max(R, Math.hypot(p.x - cx, p.y - cy)); });
    var s = 1 + NUDGE / (R || 1);
    for (var k = 0; k < 12; k++) {
      var ang = 0.6 + k * 2.39996; // golden-angle steps never repeat a direction
      off = k ? pt(NUDGE * Math.cos(ang), NUDGE * Math.sin(ang)) : pt(0, 0);
      b = B.map(function (p) { return pt(cx + (p.x - cx) * s + off.x, cy + (p.y - cy) * s + off.y); });
      if (!degenerate(A, b)) break;
    }
    return { B: b, offset: off };
  }

  /** Step 1: test every edge of A against every edge of B (with a cheap bounding-box reject first). */
  function findCrossings(A, B) {
    var list = [], tested = 0, boxed = 0;
    for (var i = 0, n = A.length; i < n; i++) {
      var a0 = A[i], a1 = A[(i + 1) % n];
      for (var j = 0, m = B.length; j < m; j++) {
        var b0 = B[j], b1 = B[(j + 1) % m];
        tested++;
        if (Math.max(a0.x, a1.x) < Math.min(b0.x, b1.x) || Math.min(a0.x, a1.x) > Math.max(b0.x, b1.x) ||
            Math.max(a0.y, a1.y) < Math.min(b0.y, b1.y) || Math.min(a0.y, a1.y) > Math.max(b0.y, b1.y)) continue;
        boxed++;
        var hit = M.segIntersect(a0, a1, b0, b1);
        if (!hit) continue;
        var c = { x: hit.x, y: hit.y, i: i, j: j, t: hit.t, u: hit.u, id: list.length };
        // Flags for the "why it's hard" figure: crossings at a vertex, or found twice.
        c.atVertex = hit.t < 1e-9 || hit.t > 1 - 1e-9 || hit.u < 1e-9 || hit.u > 1 - 1e-9;
        c.dup = list.some(function (o) { return Math.abs(o.x - c.x) < 1e-9 && Math.abs(o.y - c.y) < 1e-9; });
        list.push(c);
      }
    }
    return { list: list, tested: tested, boxed: boxed };
  }

  /** Point halfway along a polyline (by length), with the direction of travel there. */
  function halfway(pts, closed) {
    var n = pts.length, segs = closed ? n : n - 1, total = 0, i;
    for (i = 0; i < segs; i++) total += M.dist(pts[i], pts[(i + 1) % n]);
    var half = total / 2, acc = 0;
    for (i = 0; i < segs; i++) {
      var a = pts[i], b = pts[(i + 1) % n], l = M.dist(a, b);
      if (acc + l >= half && l > 0) {
        var t = (half - acc) / l;
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dir: M.norm(M.sub(b, a)), len: total };
      }
      acc += l;
    }
    return { x: pts[0].x, y: pts[0].y, dir: pt(1, 0), len: total };
  }

  /** Step 2a: cut one outline at its crossings. Each piece runs from one crossing to the next. */
  function splitOutline(P, crossings, owner) {
    var key = owner === 'A' ? 'i' : 'j', par = owner === 'A' ? 't' : 'u';
    var byEdge = P.map(function () { return []; });
    crossings.forEach(function (c) { byEdge[c[key]].push(c); });
    var ring = [], k, first = -1;
    for (k = 0; k < P.length; k++) {
      ring.push({ x: P[k].x, y: P[k].y, id: -1 });
      byEdge[k].sort(function (a, b) { return a[par] - b[par]; }).forEach(function (c) { ring.push({ x: c.x, y: c.y, id: c.id }); });
    }
    for (k = 0; k < ring.length; k++) if (ring[k].id >= 0) { first = k; break; }
    var name = owner.toLowerCase();
    if (first < 0) return [{ owner: owner, name: name + '1', pts: P.map(copy), from: -1, to: -1, closed: true }];
    var pieces = [], cur = null;
    for (var s = 0; s <= ring.length; s++) {
      var node = ring[(first + s) % ring.length];
      if (cur) cur.pts.push(pt(node.x, node.y));
      if (node.id < 0) continue;
      if (cur) { cur.to = node.id; pieces.push(cur); }
      if (s < ring.length) cur = { owner: owner, name: name + (pieces.length + 1), pts: [pt(node.x, node.y)], from: node.id, to: -1, closed: false };
    }
    return pieces;
  }

  /** Step 2b: is each piece inside the other shape? Test the point halfway along it. */
  function classify(pieces, other) {
    pieces.forEach(function (p) {
      var m = halfway(p.pts, p.closed);
      p.mid = m;
      p.len = m.len;
      p.inside = M.winding(m, other) !== 0;
      p.onEdge = distToOutline(m, other) < 1e-6; // the test point sits on the other outline: in or out is a coin toss
    });
  }

  /** Which pieces each operation keeps. B's pieces are walked backwards for subtract. */
  var RULES = {
    union: { A: false, B: false, rev: false },     // keep pieces OUTSIDE the other shape
    intersect: { A: true, B: true, rev: false },   // keep pieces INSIDE the other shape
    subtract: { A: false, B: true, rev: true }     // A outside B, plus B inside A reversed
  };

  function select(pa, pb, op, reverseAll) {
    var r = RULES[op], out = [];
    pa.forEach(function (p) { if (p.inside === r.A) out.push({ piece: p, rev: !!reverseAll }); });
    pb.forEach(function (p) { if (p.inside === r.B) out.push({ piece: p, rev: reverseAll ? !r.rev : r.rev }); });
    return out;
  }

  function fromOf(e) { return e.rev ? e.piece.to : e.piece.from; }
  function toOf(e) { return e.rev ? e.piece.from : e.piece.to; }
  function ptsOf(e) { return e.rev ? e.piece.pts.slice().reverse() : e.piece.pts; }

  /** Step 3: walk the kept pieces. From the end of a piece, continue with the kept piece that starts
   *  at the same crossing, until you are back where you began. */
  function stitch(sel) {
    var contours = [], errors = [], starts = {}, forked = {};
    sel.forEach(function (e) {
      e.used = false;
      if (!e.piece.closed) (starts[fromOf(e)] = starts[fromOf(e)] || []).push(e);
    });
    sel.forEach(function (e) {
      if (e.used) return;
      e.used = true;
      if (e.piece.closed) { contours.push({ pts: ptsOf(e).map(copy), chain: [e], closed: true }); return; }
      var chain = [e], begin = fromOf(e), node = toOf(e), pts = ptsOf(e).map(copy), closed = false;
      for (var guard = 0; guard <= sel.length; guard++) {
        if (node === begin) { closed = true; break; }
        var all = starts[node] || [];
        var free = all.filter(function (x) { return !x.used; });
        if (all.length > 1 && !forked[node]) { forked[node] = true; errors.push({ type: 'fork', at: copy(pts[pts.length - 1]) }); }
        if (!free.length) { errors.push({ type: 'dead end', at: copy(pts[pts.length - 1]) }); break; }
        var nx = free[0];
        nx.used = true;
        chain.push(nx);
        pts = pts.concat(ptsOf(nx).slice(1).map(copy));
        node = toOf(nx);
      }
      if (closed) pts.pop(); // the last point is the first one again
      contours.push({ pts: pts, chain: chain, closed: closed });
    });
    return { contours: contours, errors: errors };
  }

  /** Remove duplicate and collinear points (the microscopic zig-zags a nudge can leave). */
  function clean(pts) {
    var out = [];
    pts.forEach(function (p) { if (!out.length || M.dist(p, out[out.length - 1]) > 1e-6) out.push(p); });
    while (out.length > 1 && M.dist(out[0], out[out.length - 1]) <= 1e-6) out.pop();
    var changed = true;
    while (changed && out.length > 2) {
      changed = false;
      for (var i = 0; i < out.length && out.length > 2; i++) {
        var a = out[(i - 1 + out.length) % out.length], b = out[i], d = out[(i + 1) % out.length];
        var base = M.dist(a, d);
        var off = base > 1e-9 ? Math.abs(M.cross(M.sub(d, a), M.sub(b, a))) / base : M.dist(a, b);
        if (off < 1e-5) { out.splice(i, 1); changed = true; i--; }
      }
    }
    return out;
  }

  function signedArea(contours) {
    return contours.reduce(function (s, c) { return s + M.area(c.pts); }, 0);
  }

  /**
   * The whole operation on two polygons. op: 'union' | 'subtract' | 'intersect' | 'exclude'.
   * opts.robust (default true): nudge degenerate input and clean up the result.
   * Returns every intermediate step so the figures can draw them.
   */
  function boolean(A, B, op, opts) {
    opts = opts || {};
    var robust = opts.robust !== false;
    A = orient(A);
    B = orient(B);
    var nud = robust ? nudge(A, B) : { B: B, offset: null };
    B = nud.B;
    var cr = findCrossings(A, B);
    var pa = splitOutline(A, cr.list, 'A'), pb = splitOutline(B, cr.list, 'B');
    classify(pa, B);
    classify(pb, A);
    // Exclude = union minus intersect: the union's outline plus the intersection's outline, reversed.
    var groups = op === 'exclude' ? [select(pa, pb, 'union', false), select(pa, pb, 'intersect', true)] : [select(pa, pb, op, false)];
    var contours = [], errors = [], kept = [];
    groups.forEach(function (g) {
      kept = kept.concat(g);
      var s = stitch(g);
      contours = contours.concat(s.contours);
      errors = errors.concat(s.errors);
    });
    if (robust) {
      // Tidy up. Only when we nudged, also drop the hairline slivers (< 0.05 px²) the nudge created.
      contours = contours.map(function (c) { c.pts = clean(c.pts); return c; })
        .filter(function (c) { return c.pts.length >= 3 && (!nud.offset || Math.abs(M.area(c.pts)) > 0.05); });
    }
    return {
      op: op, A: A, B: B, offset: nud.offset,
      crossings: cr.list, tested: cr.tested, boxed: cr.boxed,
      piecesA: pa, piecesB: pb, kept: kept,
      contours: contours, errors: errors, area: signedArea(contours)
    };
  }

  var api = {
    circlePoly: circlePoly, starPoly: starPoly, roundSquarePoly: roundSquarePoly, orient: orient,
    degenerate: degenerate, nudge: nudge, findCrossings: findCrossings, splitOutline: splitOutline,
    classify: classify, halfway: halfway, select: select, stitch: stitch, clean: clean, boolean: boolean,
    signedArea: signedArea, RULES: RULES
  };
  if (typeof document === 'undefined') { module.exports = api; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;
  var OP_NAMES = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };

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

  /** Starting layout for the circle (A) and the star (B): centre + size handle for each.
   *  One tip of the star points into the circle, like a Venn diagram. B's handle sits on a tip. */
  function shapeLayout(w, h) {
    var R = Math.min((w - 40) / 2.96, h * 0.36), ra = 0.85 * R, y = h / 2;
    var ax = w / 2 - 1.48 * R + ra, bx = ax + 1.3 * R, tip = -Math.PI / 5;
    return [[ax / w, y / h], [(ax + ra * Math.cos(-2.3)) / w, (y + ra * Math.sin(-2.3)) / h],
      [bx / w, y / h], [(bx + R * Math.cos(tip)) / w, (y + R * Math.sin(tip)) / h]];
  }

  /** Drag rig: 0 = A centre, 1 = A size handle, 2 = B centre, 3 = B size/rotation handle.
   *  Moving a centre carries its handle along (we track the offset ourselves, so clamping at
   *  the canvas edge can't stretch the shape). */
  function shapeRig(st, pts) {
    var off = [M.sub(pts[1], pts[0]), M.sub(pts[3], pts[2])];
    var resize = st.onResize;
    st.onResize = function (w, h) { resize(w, h); off = [M.sub(pts[1], pts[0]), M.sub(pts[3], pts[2])]; };
    return Kit.drag(st, pts, {
      onDrag: function (p, i) {
        if (i === 0 || i === 2) {
          pts[i + 1].x = p.x + off[i / 2].x;
          pts[i + 1].y = p.y + off[i / 2].y;
        } else {
          var c = pts[i - 1], d = M.sub(p, c), l = M.len(d), lo = 18, hi = Math.min(st.w, st.h) * 0.48;
          if (l < lo || l > hi) {
            var k = M.clamp(l, lo, hi) / (l || 1);
            p.x = c.x + (l ? d.x * k : lo); p.y = c.y + d.y * k;
          }
          off[(i - 1) / 2] = M.sub(p, c);
        }
      }
    });
  }

  function shapesFrom(pts, kind, tol) {
    var A = circlePoly(pts[0], M.dist(pts[0], pts[1]), tol);
    var d = M.sub(pts[3], pts[2]), rb = M.len(d), ang = Math.atan2(d.y, d.x);
    var B = kind === 'square' ? roundSquarePoly(pts[2], rb / Math.SQRT2, ang + Math.PI / 4, tol) : starPoly(pts[2], rb, ang, 5, 0.42);
    return { A: A, B: B };
  }

  function tracePolys(ctx, polys) {
    ctx.beginPath();
    polys.forEach(function (p) {
      if (!p.length) return;
      ctx.moveTo(p[0].x, p[0].y);
      for (var i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
      ctx.closePath();
    });
  }
  function fillPolys(ctx, polys, color, alpha) {
    ctx.save();
    ctx.fillStyle = color;
    if (alpha != null) ctx.globalAlpha = alpha;
    tracePolys(ctx, polys);
    ctx.fill('nonzero');
    ctx.restore();
  }
  function strokePolys(ctx, polys, color, width, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    tracePolys(ctx, polys);
    ctx.stroke();
    ctx.restore();
  }
  function contourPts(r) { return r.contours.map(function (c) { return c.pts; }); }

  function shapeHandles(ctx, pts, drag) {
    var c = C();
    D.line(ctx, pts[0], pts[1], c.accent, 1, [3, 3]);
    D.line(ctx, pts[2], pts[3], c.accent4, 1, [3, 3]);
    D.handle(ctx, pts[0], { kind: 'anchor', color: c.accent, hot: drag.isHot(0), label: 'A', labelColor: c.accent });
    D.handle(ctx, pts[1], { kind: 'handle', r: 5, color: c.accent, hot: drag.isHot(1) });
    D.handle(ctx, pts[2], { kind: 'anchor', color: c.accent4, hot: drag.isHot(2), label: 'B', labelColor: c.accent4 });
    D.handle(ctx, pts[3], { kind: 'handle', r: 5, color: c.accent4, hot: drag.isHot(3) });
  }

  function crossingDot(ctx, p, color) {
    var c = C();
    ctx.save();
    ctx.fillStyle = c.surface;
    ctx.beginPath(); ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color || c.ink;
    ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function arrowHead(ctx, p, dir, color, size) {
    var s = size || 7, a = Math.atan2(dir.y, dir.x);
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(p.x + Math.cos(a) * s, p.y + Math.sin(a) * s);
    ctx.lineTo(p.x + Math.cos(a + 2.5) * s, p.y + Math.sin(a + 2.5) * s);
    ctx.lineTo(p.x + Math.cos(a - 2.5) * s, p.y + Math.sin(a - 2.5) * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /** Piece label just outside the outline (both shapes run clockwise, so "outside" is to the left). */
  function pieceLabel(ctx, piece, color, w, h) {
    var m = piece.mid, n = M.perp(m.dir);
    var x = M.clamp(m.x - n.x * 15, 18, w - 18), y = M.clamp(m.y - n.y * 15 + 4, 18, h - 6);
    D.label(ctx, piece.name, x, y, { align: 'center', size: 11, color: color, bg: C().surface, mono: true });
  }

  function fmt(v) { return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function polyLen(pts) {
    var l = 0;
    for (var i = 1; i < pts.length; i++) l += M.dist(pts[i - 1], pts[i]);
    return l;
  }

  /** The first `dist` px of a polyline, plus the point and direction where it stops. */
  function along(pts, dist) {
    var out = [pts[0]], acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var l = M.dist(pts[i - 1], pts[i]);
      if (acc + l >= dist) {
        var t = l ? (dist - acc) / l : 0, p = M.lerpP(pts[i - 1], pts[i], t);
        out.push(p);
        return { pts: out, at: p, dir: M.norm(M.sub(pts[i], pts[i - 1])) };
      }
      acc += l;
      out.push(pts[i]);
    }
    var n = pts.length;
    return { pts: out, at: pts[n - 1], dir: M.norm(M.sub(pts[n - 1], pts[Math.max(0, n - 2)])) };
  }

  /* ---------------- Figure 1: the four operations ---------------- */
  (function () {
    var fig = document.getElementById('fig-ops');
    var op = 'union', kind = 'star', pts, drag;
    var out = document.getElementById('ops-area');
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = shapesFrom(pts, kind, 0.35);
      var r = boolean(s.A, s.B, op);
      fillPolys(ctx, contourPts(r), c.fillB);
      fillPolys(ctx, contourPts(r), c.accent2, 0.3);
      strokePolys(ctx, contourPts(r), c.accent2, 2.5);
      strokePolys(ctx, [s.A], c.accent, 1.5, [6, 5]);
      strokePolys(ctx, [s.B], c.accent4, 1.5, [6, 5]);
      shapeHandles(ctx, pts, drag);

      // Inclusion–exclusion, computed with this page's own boolean code.
      var a = M.area(s.A), b = M.area(s.B), both = boolean(s.A, s.B, 'intersect').area;
      var holes = r.contours.filter(function (k) { return M.area(k.pts) < 0; }).length;
      var shape = r.contours.length + (r.contours.length === 1 ? ' contour' : ' contours') + (holes ? ' (' + holes + (holes === 1 ? ' hole)' : ' holes)') : '');
      var sum = op === 'union' ? 'A + B − overlap = ' + fmt(a) + ' + ' + fmt(b) + ' − ' + fmt(both)
        : op === 'subtract' ? 'A − overlap = ' + fmt(a) + ' − ' + fmt(both)
        : op === 'intersect' ? 'the overlap'
        : 'A + B − 2 × overlap = ' + fmt(a) + ' + ' + fmt(b) + ' − 2 × ' + fmt(both);
      out.textContent = OP_NAMES[op] + ': ' + fmt(r.area) + ' px² = ' + sum + ' · ' + shape;
    }, { aspect: 0.55, minHeight: 300, maxHeight: 430 });
    pts = scaler(st, shapeLayout(st.w, st.h));
    drag = shapeRig(st, pts);
    Kit.ui.segmented(document.getElementById('ops-mode'), function (v) { op = v; st.redraw(); });
    Kit.ui.segmented(document.getElementById('ops-shape'), function (v) { kind = v; st.redraw(); });
  })();

  /* ---------------- Figure 2: find the crossings ---------------- */
  (function () {
    var fig = document.getElementById('fig-cross');
    var tolV = 0.4, showVerts = true, pts, drag;
    var out = document.getElementById('cross-count');
    function tolPx(v) { return Math.pow(10, 1 - 2 * v); } // 10px … 0.1px
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = shapesFrom(pts, 'star', tolPx(tolV));
      var A = orient(s.A), B = orient(nudge(orient(s.A), orient(s.B)).B);
      var cr = findCrossings(A, B);
      fillPolys(ctx, [A], c.fillA, 0.45);
      fillPolys(ctx, [B], c.accent4, 0.08);
      // the edges that actually cross get drawn heavier
      var hitA = {}, hitB = {};
      cr.list.forEach(function (k) { hitA[k.i] = hitB[k.j] = true; });
      strokePolys(ctx, [A], c.accent, 1.5);
      strokePolys(ctx, [B], c.accent4, 1.5);
      [[A, hitA, c.accent], [B, hitB, c.accent4]].forEach(function (g) {
        var P = g[0];
        Object.keys(g[1]).forEach(function (k) { D.line(ctx, P[+k], P[(+k + 1) % P.length], g[2], 4); });
      });
      if (showVerts) {
        A.forEach(function (p) { D.handle(ctx, p, { kind: 'dot', r: 2.2, color: c.accent }); });
        B.forEach(function (p) { D.handle(ctx, p, { kind: 'dot', r: 2.2, color: c.accent4 }); });
      }
      cr.list.forEach(function (k) { crossingDot(ctx, k); });
      shapeHandles(ctx, pts, drag);
      out.textContent = A.length + ' × ' + B.length + ' edges = ' + cr.tested + ' pairs · ' + cr.boxed + ' pass the box test · ' + cr.list.length + (cr.list.length === 1 ? ' crossing' : ' crossings');
    }, { aspect: 0.5, minHeight: 290, maxHeight: 400 });
    pts = scaler(st, shapeLayout(st.w, st.h));
    drag = shapeRig(st, pts);
    Kit.ui.slider(document.getElementById('cross-tol'), function (v) { tolV = v; st.redraw(); }, function (v) {
      var px = tolPx(v);
      return px >= 1 ? px.toFixed(1) + 'px' : px.toFixed(2) + 'px';
    });
    Kit.ui.toggle(document.getElementById('cross-verts'), function (v) { showVerts = v; st.redraw(); });
  })();

  /* ---------------- Figure 3: split and classify ---------------- */
  (function () {
    var fig = document.getElementById('fig-classify');
    var showLabels = true, pts, drag;
    var out = document.getElementById('classify-count');
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = shapesFrom(pts, 'star', 1);
      var r = boolean(s.A, s.B, 'union');
      fillPolys(ctx, [r.A], c.fillA, 0.4);
      fillPolys(ctx, [r.B], c.accent4, 0.07);
      var all = r.piecesA.concat(r.piecesB);
      function color(p) { return p.inside ? c.accent3 : p.owner === 'A' ? c.accent : c.accent4; }
      all.forEach(function (p) { D.polyline(ctx, p.pts, color(p), 4, p.closed); });
      r.crossings.forEach(function (k) { crossingDot(ctx, k); });
      all.forEach(function (p) {
        D.handle(ctx, p.mid, { kind: 'handle', r: 4, color: color(p) });
        if (showLabels) pieceLabel(ctx, p, color(p), w, h);
      });
      shapeHandles(ctx, pts, drag);
      function count(list, other) {
        var n = list.filter(function (p) { return p.inside; }).length;
        return list.length + (list.length === 1 ? ' piece, ' : ' pieces, ') + n + ' inside ' + other;
      }
      out.textContent = 'A: ' + count(r.piecesA, 'B') + ' · B: ' + count(r.piecesB, 'A');
    }, { aspect: 0.5, minHeight: 290, maxHeight: 400 });
    pts = scaler(st, shapeLayout(st.w, st.h));
    drag = shapeRig(st, pts);
    Kit.ui.toggle(document.getElementById('classify-labels'), function (v) { showLabels = v; st.redraw(); });
  })();

  /* ---------------- Figure 4: stitch ---------------- */
  (function () {
    var fig = document.getElementById('fig-stitch');
    var op = 'union', pts, drag, walk = null, prog = Infinity;
    var out = document.getElementById('stitch-walk');
    var playBtn = document.getElementById('stitch-play');

    function buildWalk(r) {
      var seq = [], total = 0;
      r.contours.forEach(function (ct, ci) {
        ct.chain.forEach(function (e, k) {
          var p = e.rev ? e.piece.pts.slice().reverse() : e.piece.pts.slice();
          if (e.piece.closed) p.push(p[0]);
          var len = polyLen(p);
          seq.push({ e: e, pts: p, len: len, start: total, contour: ci, last: k === ct.chain.length - 1 });
          total += len;
        });
      });
      return { r: r, seq: seq, total: total };
    }

    function pieceName(e) { return e.piece.name + (e.rev ? ' (backwards)' : ''); }

    function describe() {
      var seq = walk.seq, n = walk.r.contours.length;
      if (!seq.length) return 'Nothing is kept, so the result is empty.';
      if (prog >= walk.total) {
        return 'Done: ' + n + (n === 1 ? ' contour. ' : ' contours. ') + walk.r.contours.map(function (ct, i) {
          return (n > 1 ? (i + 1) + ': ' : '') + ct.chain.map(pieceName).join(' → ') + (ct.closed ? ', back to the start.' : '.');
        }).join(' ');
      }
      var cur = 0;
      while (cur < seq.length - 1 && prog >= seq[cur].start + seq[cur].len) cur++;
      var ci = seq[cur].contour;
      var names = seq.filter(function (q, k) { return q.contour === ci && k <= cur; }).map(function (q) { return pieceName(q.e); });
      return 'Contour ' + (ci + 1) + ' of ' + n + ': ' + names.join(' → ') + ' …';
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var s = shapesFrom(pts, 'star', 1);
      var r = boolean(s.A, s.B, op);
      // A finished walk stays finished while you drag; a walk in progress keeps its place.
      var wasDone = !walk || prog >= walk.total;
      walk = buildWalk(r);
      prog = wasDone ? walk.total : Math.min(prog, walk.total);

      fillPolys(ctx, [r.A], c.fillA, 0.25);
      fillPolys(ctx, [r.B], c.accent4, 0.05);
      // discarded pieces
      var keptSet = r.kept.map(function (e) { return e.piece; });
      r.piecesA.concat(r.piecesB).forEach(function (p) {
        if (keptSet.indexOf(p) < 0) D.polyline(ctx, p.pts, c.muted, 1.5, p.closed, [4, 5]);
      });
      // finished contours get filled
      var done = [];
      r.contours.forEach(function (ct, ci) {
        var lastSeg = walk.seq.filter(function (q) { return q.contour === ci; }).pop();
        if (lastSeg && prog >= lastSeg.start + lastSeg.len - 1e-6) done.push(ct.pts);
      });
      fillPolys(ctx, done, c.fillB);
      fillPolys(ctx, done, c.accent2, 0.3);
      // kept pieces: faint until walked
      var head = null;
      walk.seq.forEach(function (q) {
        D.polyline(ctx, q.pts, c.accent2, 2, false, [6, 5]);
        var m = along(q.pts, q.len / 2);
        if (q.len > 24) arrowHead(ctx, m.at, m.dir, c.accent2, 6);
        if (prog > q.start) {
          var a = along(q.pts, Math.min(q.len, prog - q.start));
          D.polyline(ctx, a.pts, c.accent2, 4.5);
        }
        // the walker: on the piece it's walking, or waiting at the start of the next one
        if (!head && prog < walk.total && prog >= q.start && prog < q.start + q.len) head = along(q.pts, Math.max(0.01, prog - q.start));
      });
      r.crossings.forEach(function (k) { crossingDot(ctx, k); });
      walk.seq.forEach(function (q) { pieceLabel(ctx, q.e.piece, c.accent2, w, h); });
      if (head) {
        D.handle(ctx, head.at, { kind: 'dot', r: 7, color: c.accent2 });
        arrowHead(ctx, M.add(head.at, M.scale(head.dir, 13)), head.dir, c.ink, 7);
      }
      shapeHandles(ctx, pts, drag);
      out.textContent = describe();
    }, { aspect: 0.5, minHeight: 290, maxHeight: 400 });
    pts = scaler(st, shapeLayout(st.w, st.h));
    drag = shapeRig(st, pts);

    function boundaries() { return walk.seq.map(function (q) { return q.start + q.len; }); }
    var hold = 0;
    // Runs before the player's own click handler: pressing Play on a finished walk starts over.
    playBtn.addEventListener('click', function () { if (walk && !player.playing && prog >= walk.total) prog = 0; });
    var player = Kit.ui.player(playBtn, function (dt) {
      if (!walk) return;
      if (Kit.prefersReducedMotion) {
        // Jump a whole piece at a time instead of gliding.
        hold += dt;
        if (hold < 0.7) return;
        hold = 0;
        var b = boundaries().filter(function (x) { return x > prog + 1e-6; });
        prog = b.length ? b[0] : walk.total;
      } else {
        prog += dt * 260;
      }
      if (prog >= walk.total) { prog = walk.total; player.set(false); }
      st.redraw();
    });
    document.getElementById('stitch-step').addEventListener('click', function () {
      player.set(false);
      if (!walk) return;
      if (prog >= walk.total - 1e-6) prog = 0;
      var b = boundaries().filter(function (x) { return x > prog + 1e-6; });
      prog = b.length ? b[0] : walk.total;
      st.redraw();
    });
    document.getElementById('stitch-reset').addEventListener('click', function () { player.set(false); prog = 0; st.redraw(); });
    Kit.ui.segmented(document.getElementById('stitch-op'), function (v) { op = v; prog = Infinity; player.set(false); st.redraw(); });
  })();

  /* ---------------- Figure 5: a shared edge ---------------- */
  (function () {
    var fig = document.getElementById('fig-degen');
    var op = 'union', robust = false, pts, drag, snap = { x: null, y: null };
    var out = document.getElementById('degen-status');
    var SNAP = 7;

    function boxA(w, h) {
      var s = Math.round(Math.min(h * 0.5, w * 0.34));
      var x0 = Math.round(w / 2 - s * 0.95), y0 = Math.round((h - s) / 2 - s * 0.12);
      return { x0: x0, y0: y0, x1: x0 + s, y1: y0 + s, s: s };
    }
    /** B's rectangle from its centre handle, snapped exactly onto A's edges when close. */
    function boxB(a, p) {
      var bw = Math.round(a.s * 0.62), bh = Math.round(a.s * 0.74);
      var b = { x0: p.x - bw / 2, y0: p.y - bh / 2 };
      b.x1 = b.x0 + bw; b.y1 = b.y0 + bh;
      var sx = null, sy = null, best = SNAP;
      [['x0', 'x1'], ['x1', 'x0'], ['x0', 'x0'], ['x1', 'x1']].forEach(function (q) {
        var d = Math.abs(b[q[0]] - a[q[1]]);
        if (d < best) { best = d; sx = q; }
      });
      best = SNAP;
      [['y0', 'y1'], ['y1', 'y0'], ['y0', 'y0'], ['y1', 'y1']].forEach(function (q) {
        var d = Math.abs(b[q[0]] - a[q[1]]);
        if (d < best) { best = d; sy = q; }
      });
      // Snapped edges take A's coordinate exactly, so the edges really coincide.
      if (sx) { if (sx[0] === 'x0') { b.x0 = a[sx[1]]; b.x1 = b.x0 + bw; } else { b.x1 = a[sx[1]]; b.x0 = b.x1 - bw; } }
      if (sy) { if (sy[0] === 'y0') { b.y0 = a[sy[1]]; b.y1 = b.y0 + bh; } else { b.y1 = a[sy[1]]; b.y0 = b.y1 - bh; } }
      b.snapX = sx ? a[sx[1]] : null;
      b.snapY = sy ? a[sy[1]] : null;
      return b;
    }
    function poly(r) { return [pt(r.x0, r.y0), pt(r.x1, r.y0), pt(r.x1, r.y1), pt(r.x0, r.y1)]; }
    function exactArea(a, b) {
      var ov = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
      var aa = (a.x1 - a.x0) * (a.y1 - a.y0), bb = (b.x1 - b.x0) * (b.y1 - b.y0);
      return op === 'union' ? aa + bb - ov : op === 'subtract' ? aa - ov : ov;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C();
      D.grid(ctx, w, h);
      var a = boxA(w, h), b = boxB(a, pts[0]);
      snap = { x: b.snapX, y: b.snapY };
      var A = poly(a), B = poly(b);
      var r = boolean(A, B, op, { robust: robust });
      var degen = degenerate(A, B);

      // smart-guide style snap lines
      if (snap.x !== null) D.line(ctx, pt(snap.x, 0), pt(snap.x, h), c.accent3, 1, [5, 4]);
      if (snap.y !== null) D.line(ctx, pt(0, snap.y), pt(w, snap.y), c.accent3, 1, [5, 4]);

      fillPolys(ctx, contourPts(r), c.fillB);
      fillPolys(ctx, contourPts(r), c.accent2, 0.3);
      strokePolys(ctx, [A], c.accent, 1.2, [4, 5]);
      strokePolys(ctx, [B], c.accent4, 1.2, [4, 5]);
      // The result's own outline goes on top, so anything extra in it shows.
      var slivers = r.contours.filter(function (k) { return Math.abs(M.area(k.pts)) < 0.5; });
      strokePolys(ctx, contourPts(r).filter(function (p, i) { return slivers.indexOf(r.contours[i]) < 0; }), c.accent2, 2.5);
      slivers.forEach(function (k) {
        strokePolys(ctx, [k.pts], c.danger, 3.5);
        var m = halfway(k.pts, false);
        D.label(ctx, 'zero-width contour', m.x - 10, m.y + 26, { align: 'right', size: 11, color: c.danger, bg: c.surface });
      });

      var lines = [];
      if (!robust && degen) {
        // What went wrong, step by step.
        r.crossings.forEach(function (k) {
          if (!k.atVertex) return;
          ctx.save(); ctx.strokeStyle = c.danger; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(k.x, k.y, k.dup ? 12 : 8, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
        });
        r.crossings.forEach(function (k) { crossingDot(ctx, k, c.danger); });
        var onEdge = r.piecesA.concat(r.piecesB).filter(function (p) { return p.onEdge; });
        onEdge.forEach(function (p) {
          var isA = p.owner === 'A';
          D.label(ctx, p.name + ': ' + (p.inside ? 'in?' : 'out?'), p.mid.x + (isA ? -10 : 10), p.mid.y + 4, { align: isA ? 'right' : 'left', size: 11, mono: true, color: c.danger, bg: c.surface });
        });
        var refY = onEdge.length ? onEdge[0].mid.y : -Infinity;
        r.errors.forEach(function (e) {
          var s = 6, below = e.at.y > refY + 1;
          D.line(ctx, pt(e.at.x - s, e.at.y - s), pt(e.at.x + s, e.at.y + s), c.danger, 3);
          D.line(ctx, pt(e.at.x - s, e.at.y + s), pt(e.at.x + s, e.at.y - s), c.danger, 3);
          // on B's side, away from the piece labels in the middle of the seam
          D.label(ctx, e.type, e.at.x + 12, e.at.y + (below ? 20 : -10), { size: 11, color: c.danger, bg: c.surface });
        });
        var dups = r.crossings.filter(function (k) { return k.dup; }).length;
        var atV = r.crossings.filter(function (k) { return k.atVertex; }).length;
        lines.push('Naive: ' + r.crossings.length + ' crossings found, ' + atV + ' of them exactly at a corner' + (dups ? ', ' + dups + ' found twice' : '') + '.');
        if (onEdge.length) {
          var verdicts = onEdge.map(function (p) { return p.name + ' says ' + (p.inside ? 'inside' : 'outside'); });
          lines.push(onEdge.length + ' pieces lie on the other outline (' + verdicts.join(', ') + ').');
        }
        var dead = r.errors.filter(function (e) { return e.type === 'dead end'; }).length;
        var forks = r.errors.length - dead;
        if (r.errors.length) lines.push('The walk hit ' + (dead ? dead + (dead === 1 ? ' dead end' : ' dead ends') : '') + (dead && forks ? ' and ' : '') + (forks ? forks + (forks === 1 ? ' fork' : ' forks') : '') + '.');
        var open = r.contours.filter(function (k) { return !k.closed; }).length;
        lines.push('Result: ' + r.contours.length + (r.contours.length === 1 ? ' contour' : ' contours') + (open ? ', ' + open + ' never closed' : '') + '.');
      } else {
        r.crossings.forEach(function (k) { crossingDot(ctx, k); });
        if (!degen) lines.push('No shared edges or touching corners here, so the naive and nudged versions agree. Drag B against A: it snaps.');
        else lines.push('Nudged: B grew by 0.0001 px, so every crossing is a clean X. ' + r.crossings.length + ' crossings.');
        lines.push('Result: ' + r.contours.length + (r.contours.length === 1 ? ' contour' : ' contours') + ', area ' + fmt(r.area) + ' px² (exact: ' + fmt(exactArea(a, b)) + ' px²).');
      }
      D.handle(ctx, pts[0], { kind: 'anchor', color: c.accent4, hot: drag.isHot(0) });
      D.label(ctx, 'A', a.x0 + 8, a.y0 + 18, { color: c.accent });
      D.label(ctx, 'B', b.x1 - 8, b.y0 + 18, { color: c.accent4, align: 'right' });
      out.textContent = lines.join(' ');
    }, { aspect: 0.48, minHeight: 280, maxHeight: 380 });

    // Start flush against A's right edge, lower down so the edges only partly overlap.
    var a0 = boxA(st.w, st.h), bw0 = Math.round(a0.s * 0.62), bh0 = Math.round(a0.s * 0.74);
    pts = scaler(st, [[(a0.x1 + bw0 / 2) / st.w, (a0.y0 + a0.s * 0.5 + bh0 / 2) / st.h]]);
    drag = Kit.drag(st, pts, {
      constrain: function (p) {
        var b = boxB(boxA(st.w, st.h), p);
        p.x = (b.x0 + b.x1) / 2; p.y = (b.y0 + b.y1) / 2;
      }
    });
    Kit.ui.segmented(document.getElementById('degen-op'), function (v) { op = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('degen-robust'), function (v) { robust = v; st.redraw(); });
  })();

  /* ---------------- Challenge: cut out the moon ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var op = 'union', pts, drag;
    // The moon: a circle of radius R with a bite of radius 0.82R taken out, up and to the right.
    var BITE = { dx: 0.46, dy: -0.3, r: 0.82 }, MAGNET = 8, GOAL = 0.95;

    function geom(w, h) {
      var R = Math.round(Math.min(w * 0.17, h * 0.3)), body = pt(w / 2, h / 2);
      return { R: R, r: BITE.r * R, body: body, bite: pt(body.x + BITE.dx * R, body.y + BITE.dy * R) };
    }

    function boxOf(poly) {
      var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      poly.forEach(function (p) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); });
      return b;
    }

    /** How well the result matches the moon: overlap ÷ combined area (intersection over union), on a sample grid. */
    function match(g, polys) {
      var all = { x0: g.body.x - g.R, y0: g.body.y - g.R, x1: g.body.x + g.R, y1: g.body.y + g.R };
      var boxes = polys.map(boxOf);
      boxes.forEach(function (b) { all.x0 = Math.min(all.x0, b.x0); all.y0 = Math.min(all.y0, b.y0); all.x1 = Math.max(all.x1, b.x1); all.y1 = Math.max(all.y1, b.y1); });
      var step = Math.max(2, g.R / 28), both = 0, either = 0;
      for (var y = all.y0 + step / 2; y < all.y1; y += step) {
        for (var x = all.x0 + step / 2; x < all.x1; x += step) {
          var p = pt(x, y), inMoon = M.dist(p, g.body) < g.R && M.dist(p, g.bite) >= g.r, wn = 0;
          for (var i = 0; i < polys.length; i++) {
            var b = boxes[i];
            if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) wn += M.winding(p, polys[i]);
          }
          if (inMoon && wn !== 0) both++;
          if (inMoon || wn !== 0) either++;
        }
      }
      return either ? both / either : 0;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!drag) return;
      var c = C(), g = geom(w, h);
      D.grid(ctx, w, h);

      // The silhouette: the body's edge outside the bite, then the bite's edge inside the body.
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.moveTo(g.bite.x + g.r, g.bite.y);
      ctx.arc(g.bite.x, g.bite.y, g.r, 0, Math.PI * 2);
      ctx.clip('evenodd');
      ctx.beginPath();
      ctx.arc(g.body.x, g.body.y, g.R, 0, Math.PI * 2);
      ctx.fillStyle = c.ink;
      ctx.globalAlpha = 0.07;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.arc(g.body.x, g.body.y, g.R, 0, Math.PI * 2);
      ctx.clip();
      ctx.beginPath();
      ctx.arc(g.bite.x, g.bite.y, g.r, 0, Math.PI * 2);
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.restore();

      var A = circlePoly(pts[0], g.R, 0.35), B = circlePoly(pts[1], g.r, 0.35);
      var polys = contourPts(boolean(A, B, op));
      fillPolys(ctx, polys, c.fillB);
      fillPolys(ctx, polys, c.accent2, 0.3);
      strokePolys(ctx, polys, c.accent2, 2.5);
      strokePolys(ctx, [A], c.accent, 1.5, [6, 5]);
      strokePolys(ctx, [B], c.accent4, 1.5, [6, 5]);
      D.handle(ctx, pts[0], { kind: 'anchor', color: c.accent, hot: drag.isHot(0), label: 'A', labelColor: c.accent });
      D.handle(ctx, pts[1], { kind: 'anchor', color: c.accent4, hot: drag.isHot(1), label: 'B', labelColor: c.accent4 });

      var m = match(g, polys), shown = Math.floor(m * 100) + '%';
      if (m >= GOAL) {
        out.textContent = 'Match: ' + shown + '. That’s the moon.';
        if (window.Site) Site.solve('booleans-1');
      } else {
        out.textContent = 'Match: ' + shown + ' (95% needed)';
      }
    }, { aspect: 0.5, minHeight: 280, maxHeight: 400 });

    pts = scaler(st, [[0.2, 0.6], [0.8, 0.38]]);
    var free = [false, false];
    drag = Kit.drag(st, pts, {
      // A magnet: within a few pixels of where it belongs, a circle clicks exactly into place. An arrow key
      // can step off that spot, and the magnet stays off until the circle has left its radius, so
      // keyboard nudges (1px each) don't keep snapping back.
      onDrag: function (p, i, dx, dy) {
        var g = geom(st.w, st.h), goal = i === 0 ? g.body : g.bite, d = M.dist(p, goal);
        if (drag.active < 0 && M.dist({ x: p.x - dx, y: p.y - dy }, goal) < 1e-6) free[i] = true;
        if (d > MAGNET) free[i] = false;
        if (!free[i] && d <= MAGNET) { p.x = goal.x; p.y = goal.y; }
      }
    });
    Kit.ui.segmented(document.getElementById('ch-op'), function (v) { op = v; st.redraw(); });
    st.redraw();
  })();
})(typeof window !== 'undefined' ? window : global);
