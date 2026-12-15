/* Chapter 11 · Selection */
(function (root) {
  'use strict';
  // In Node (tests) there is no page: load the toolkit through a window shim so Kit.math exists.
  if (!root.Kit && typeof require === 'function') { root.window = root; require('../assets/kit.js'); }
  var Kit = root.Kit, M = Kit.math;

  /* ================================================================== */
  /* Pure geometry, no DOM: shapes, hit tests, groups, a quadtree,       */
  /* marquee selection and affine matrices.                              */
  /* ================================================================== */

  function pt(x, y) { return { x: x, y: y }; }

  /* ---------------- Boxes ---------------- */

  /** Axis-aligned bounding box {x0, y0, x1, y1} of a list of points. */
  function boxOf(pts) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.x < b.x0) b.x0 = p.x;
      if (p.x > b.x1) b.x1 = p.x;
      if (p.y < b.y0) b.y0 = p.y;
      if (p.y > b.y1) b.y1 = p.y;
    }
    return b;
  }
  /** Is p inside box b, grown by pad on every side? (Edges count as inside.) */
  function boxHas(b, p, pad) {
    pad = pad || 0;
    return p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;
  }
  function boxesTouch(a, b) { return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0; }
  /** Is box a entirely inside box b? */
  function boxInside(a, b) { return a.x0 >= b.x0 && a.x1 <= b.x1 && a.y0 >= b.y0 && a.y1 <= b.y1; }
  function boxUnion(a, b) {
    if (!a) return b;
    if (!b) return a;
    return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
  }
  /** The rectangle spanned by two corners, in any order. */
  function rectFrom(p, q) { return { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) }; }

  /* ---------------- Shapes ---------------- */

  /**
   * A shape is a flattened outline plus paint (curves are flattened first, as in chapter 1):
   *   pts     outline points
   *   closed  true for shapes, false for open lines
   *   fill    a palette colour name, or null for no fill
   *   stroke  a palette colour name; sw is the stroke width in document units (0 = no stroke)
   */
  function shape(o) {
    o.closed = o.closed !== false;
    o.sw = o.sw || 0;
    o.box = boxOf(o.pts);
    return o;
  }

  /** How far outside its outline a shape can be hit: half its stroke plus the tolerance. Fills alone: 0. */
  function reach(s, tol) { return s.sw > 0 ? s.sw / 2 + (tol || 0) : 0; }

  /** Distance from p to the nearest segment of a polyline (or polygon, if closed). */
  function distToPath(p, pts, closed) {
    var n = pts.length, best = Infinity, segs = closed ? n : n - 1;
    if (n === 1) return M.dist(p, pts[0]);
    for (var i = 0; i < segs; i++) {
      var d = M.distToSegment(p, pts[i], pts[(i + 1) % n]);
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * The narrow phase: is p really part of shape s?
   *   fill    the winding number of the outline around p is nonzero (chapter 3)
   *   stroke  p is within half the stroke width, plus the tolerance, of the outline
   * tol is in document units (screen pixels ÷ zoom). Returns { part: 'fill' | 'stroke' | null,
   * dist (to the outline, if measured), winding, edges (segments examined: the cost) }.
   */
  function exactHit(s, p, tol) {
    var n = s.pts.length, r = { part: null, dist: Infinity, winding: 0, edges: 0 };
    if (s.fill && s.closed) {
      r.edges += n;
      r.winding = M.winding(p, s.pts);
      if (r.winding !== 0) { r.part = 'fill'; return r; }
    }
    if (s.sw > 0) {
      r.edges += s.closed ? n : n - 1;
      r.dist = distToPath(p, s.pts, s.closed);
      if (r.dist <= s.sw / 2 + (tol || 0)) r.part = 'stroke';
    }
    return r;
  }

  /**
   * Walk the layers from the top of the stack down and return the first one under p.
   * shapes is in drawing order (index 0 is drawn first, so the last one is on top).
   *   opts.tol    stroke tolerance in document units
   *   opts.exact  false: treat every bounding box as solid (no clicking through empty areas)
   *   opts.broad  false: skip the bounding-box check and run the exact test on every layer
   *   opts.order  only test these indices (candidates from a spatial index), still top first
   * Returns { index (-1 for none), part, steps: [{index, box, part, dist}], boxChecks, exactTests, edges }.
   */
  function hitTest(shapes, p, opts) {
    opts = opts || {};
    var tol = opts.tol || 0, exact = opts.exact !== false, broad = opts.broad !== false || !exact;
    var order = opts.order ? opts.order.slice().sort(function (a, b) { return b - a; }) : null;
    var count = order ? order.length : shapes.length;
    var res = { index: -1, part: null, steps: [], boxChecks: 0, exactTests: 0, edges: 0 };
    for (var k = 0; k < count; k++) {
      var i = order ? order[k] : shapes.length - 1 - k, s = shapes[i];
      var step = { index: i, box: null, part: null, dist: Infinity };
      res.steps.push(step);
      if (broad) {
        res.boxChecks++;
        step.box = boxHas(s.box, p, reach(s, tol));
        if (!step.box) continue;
      }
      if (!exact) {
        step.part = 'box';
      } else {
        var h = exactHit(s, p, tol);
        res.exactTests++;
        res.edges += h.edges;
        step.part = h.part;
        step.dist = h.dist;
      }
      if (step.part) { res.index = i; res.part = step.part; break; }
    }
    return res;
  }

  /* ---------------- Groups ---------------- */

  /** Flatten a layer tree (each level in drawing order) into its leaf shapes, in drawing order.
   *  Each leaf gets .path: the ids from the top level down to itself, e.g. ['badge', 'star']. */
  function flattenTree(nodes, path, out) {
    out = out || [];
    path = path || [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], p = path.concat(n.id);
      if (n.children) flattenTree(n.children, p, out);
      else { n.path = p; out.push(n); }
    }
    return out;
  }

  /**
   * What a single click selects, given the hit leaf's path and the group you're inside (scope, or null).
   * At the top level a click selects the outermost group. Inside a group it selects that group's child.
   * Clicking something outside the group you're in takes you back out to the top level.
   */
  function pickTarget(path, scope) {
    var k = scope ? path.indexOf(scope) : -1;
    if (scope && k < 0) return { target: path[0], scope: null };
    return { target: path[Math.min(k + 1, path.length - 1)], scope: scope };
  }

  /** What a double-click selects: one level deeper than a single click, entering that group. */
  function enterTarget(path, scope) {
    var cur = pickTarget(path, scope), k = path.indexOf(cur.target);
    return k < path.length - 1 ? { target: path[k + 1], scope: cur.target } : cur;
  }

  /** Find a layer by id: { list (its siblings, drawing order), index, node } or null. */
  function findLayer(nodes, id) {
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].id === id) return { list: nodes, index: i, node: nodes[i] };
      if (nodes[i].children) {
        var f = findLayer(nodes[i].children, id);
        if (f) return f;
      }
    }
    return null;
  }

  /** Move a layer up (+1, towards the top) or down (-1) among its siblings. Returns true if it moved. */
  function moveLayer(nodes, id, delta) {
    var f = findLayer(nodes, id);
    if (!f) return false;
    var j = f.index + delta;
    if (j < 0 || j >= f.list.length) return false;
    f.list[f.index] = f.list[j];
    f.list[j] = f.node;
    return true;
  }

  /** Bounding box of a layer: a shape's own box, or the union of a group's children. */
  function layerBox(node) {
    if (!node.children) return node.box;
    var b = null;
    node.children.forEach(function (k) { b = boxUnion(b, layerBox(k)); });
    return b;
  }

  /* ---------------- A quadtree ---------------- */

  /**
   * A region quadtree over items with a .box. A cell that holds more than `capacity` items splits into
   * four quarters, and each item moves down into every quarter its box overlaps, so an item that
   * straddles a dividing line is stored on both sides (queries skip the copies). An item bigger than a
   * quarter stays in the bigger cell instead, which caps the copies at four and stops big items from
   * multiplying all the way down. Items not entirely inside the bounds go in a list that is always checked.
   */
  function Quadtree(bounds, opts) {
    opts = opts || {};
    this.capacity = opts.capacity || 8;
    this.maxDepth = opts.maxDepth == null ? 8 : opts.maxDepth;
    this.root = qnode(bounds, 0);
    this.outside = [];
    this.size = 0;
  }
  // Each query gets a fresh stamp, shared by every tree, so an item seen twice in one query is skipped.
  var queryStamp = 0;
  function qnode(b, depth) { return { box: b, depth: depth, items: [], kids: null }; }

  /** Small enough to go down into node's quarters? */
  function fitsQuarter(node, b) {
    return b.x1 - b.x0 <= (node.box.x1 - node.box.x0) / 2 && b.y1 - b.y0 <= (node.box.y1 - node.box.y0) / 2;
  }

  Quadtree.prototype.insert = function (item) {
    this.size++;
    if (!boxInside(item.box, this.root.box)) this.outside.push(item);
    else this._add(this.root, item);
    return this;
  };

  Quadtree.prototype._add = function (node, item) {
    if (node.kids && fitsQuarter(node, item.box)) {
      for (var i = 0; i < 4; i++) if (boxesTouch(node.kids[i].box, item.box)) this._add(node.kids[i], item);
      return;
    }
    node.items.push(item);
    if (!node.kids && node.items.length > this.capacity && node.depth < this.maxDepth) this._split(node);
  };

  Quadtree.prototype._split = function (node) {
    var b = node.box, mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2, d = node.depth + 1;
    node.kids = [
      qnode({ x0: b.x0, y0: b.y0, x1: mx, y1: my }, d), qnode({ x0: mx, y0: b.y0, x1: b.x1, y1: my }, d),
      qnode({ x0: b.x0, y0: my, x1: mx, y1: b.y1 }, d), qnode({ x0: mx, y0: my, x1: b.x1, y1: b.y1 }, d)
    ];
    var items = node.items;
    node.items = [];
    for (var i = 0; i < items.length; i++) this._add(node, items[i]);
  };

  /** Run a query: visit the cells `enter` accepts, check the items stored there once each with `test`. */
  Quadtree.prototype._query = function (enter, test, stats) {
    stats = stats || {};
    stats.nodes = stats.nodes || [];
    stats.boxChecks = stats.boxChecks || 0;
    var out = [], stamp = ++queryStamp;
    function check(it) {
      if (it._qt === stamp) return; // a copy of an item already seen in this query
      it._qt = stamp;
      stats.boxChecks++;
      if (test(it.box)) out.push(it);
    }
    this.outside.forEach(check);
    (function visit(n) {
      if (!enter(n.box)) return;
      stats.nodes.push(n);
      n.items.forEach(check);
      if (n.kids) n.kids.forEach(visit);
    })(this.root);
    return out;
  };

  /** Items whose box (grown by pad) contains p. stats gets .nodes (cells visited) and .boxChecks. */
  Quadtree.prototype.queryPoint = function (p, stats, pad) {
    pad = pad || 0;
    var inBox = function (b) { return boxHas(b, p, pad); };
    return this._query(inBox, inBox, stats);
  };

  /** Items whose box touches rectangle r. Same stats as queryPoint. */
  Quadtree.prototype.queryRect = function (r, stats) {
    var touch = function (b) { return boxesTouch(b, r); };
    return this._query(touch, touch, stats);
  };

  /** Call fn(node) for every cell, parents before children. */
  Quadtree.prototype.forEach = function (fn) {
    (function visit(n) { fn(n); if (n.kids) n.kids.forEach(visit); })(this.root);
  };

  /* ---------------- Marquee selection ---------------- */

  function segTouchesRect(a, b, r) {
    if (boxHas(r, a) || boxHas(r, b)) return true;
    var c = [pt(r.x0, r.y0), pt(r.x1, r.y0), pt(r.x1, r.y1), pt(r.x0, r.y1)];
    for (var i = 0; i < 4; i++) if (M.segIntersect(a, b, c[i], c[(i + 1) % 4])) return true;
    return false;
  }

  /** Does rectangle r touch the shape itself (not just its box)? True if any part of the outline is in r,
   *  or if r sits wholly inside a filled shape. The empty middle of an unfilled shape doesn't count. */
  function rectTouches(s, r) {
    if (!boxesTouch(s.box, r)) return false;
    var n = s.pts.length, segs = s.closed ? n : n - 1;
    if (n === 1) return boxHas(r, s.pts[0]);
    for (var i = 0; i < segs; i++) if (segTouchesRect(s.pts[i], s.pts[(i + 1) % n], r)) return true;
    return !!(s.fill && s.closed && M.winding(pt(r.x0, r.y0), s.pts) !== 0);
  }

  /**
   * Which shapes a marquee r selects. mode: 'touch' (anything it touches) or 'inside' (only shapes
   * entirely within it). exact: in touch mode, test the outline (true) or just the box (false).
   * index: optional Quadtree holding the shapes (each with .index) to find candidates quickly.
   * Returns { selected: [indices, drawing order], candidates: [indices], stats }.
   */
  function marquee(shapes, r, mode, exact, index) {
    var stats = { nodes: [], boxChecks: 0 }, cand;
    if (index) cand = index.queryRect(r, stats).map(function (it) { return it.index; });
    else {
      cand = [];
      shapes.forEach(function (s, i) { stats.boxChecks++; if (boxesTouch(s.box, r)) cand.push(i); });
    }
    cand.sort(function (a, b) { return a - b; });
    var selected = cand.filter(function (i) {
      var s = shapes[i];
      if (mode === 'inside') return boxInside(s.box, r);
      return exact ? rectTouches(s, r) : true; // every candidate's box touches r already
    });
    return { selected: selected, candidates: cand, stats: stats };
  }

  /* ---------------- Affine matrices ---------------- */
  // [a, b, c, d, e, f] as in canvas setTransform: x' = a·x + c·y + e,  y' = b·x + d·y + f.

  /** m · n: apply n first, then m. */
  function matMul(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
    ];
  }
  function matApply(m, p) { return pt(m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]); }
  /** The inverse matrix, or null if m squashes everything onto a line (determinant 0). */
  function matInvert(m) {
    var det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-12) return null;
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  }
  /** Translate · rotate · skew (along x) · scale: scale happens first, translation last. Angles in radians. */
  function compose(tx, ty, rot, sx, sy, skew) {
    var c = Math.cos(rot), s = Math.sin(rot);
    return matMul([1, 0, 0, 1, tx, ty], matMul([c, s, -s, c, 0, 0], matMul([1, 0, Math.tan(skew || 0), 1, 0, 0], [sx, 0, 0, sy, 0, 0])));
  }

  /* ---------------- Outlines for the figures ---------------- */

  function circlePts(c, r, n) {
    var out = [];
    for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2; out.push(pt(c.x + r * Math.cos(a), c.y + r * Math.sin(a))); }
    return out;
  }
  function ellipsePts(c, rx, ry, n) {
    var out = [];
    for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2; out.push(pt(c.x + rx * Math.cos(a), c.y + ry * Math.sin(a))); }
    return out;
  }
  /** Regular polygon; rot 0 puts a corner straight up. */
  function polyPts(c, r, sides, rot) {
    var out = [];
    for (var i = 0; i < sides; i++) { var a = (rot || 0) - Math.PI / 2 + i * 2 * Math.PI / sides; out.push(pt(c.x + r * Math.cos(a), c.y + r * Math.sin(a))); }
    return out;
  }
  /** Star with k tips of radius R and inner radius r; rot 0 puts a tip straight up. */
  function starPts(c, R, r, k, rot) {
    var out = [];
    for (var i = 0; i < 2 * k; i++) {
      var a = (rot || 0) - Math.PI / 2 + i * Math.PI / k, rr = i % 2 ? r : R;
      out.push(pt(c.x + rr * Math.cos(a), c.y + rr * Math.sin(a)));
    }
    return out;
  }
  function roundRectPts(x0, y0, x1, y1, rad, seg) {
    var out = [], n = seg || 6;
    rad = Math.max(0, Math.min(rad, (x1 - x0) / 2, (y1 - y0) / 2));
    [[x1 - rad, y0 + rad, -90], [x1 - rad, y1 - rad, 0], [x0 + rad, y1 - rad, 90], [x0 + rad, y0 + rad, 180]].forEach(function (q) {
      for (var i = 0; i <= n; i++) {
        var a = (q[2] + i * 90 / n) * Math.PI / 180;
        out.push(pt(q[0] + rad * Math.cos(a), q[1] + rad * Math.sin(a)));
      }
    });
    return out;
  }

  /** Small seeded random generator (mulberry32), so the scattered scenes look the same on every visit. */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /** One shape of a given kind for the scattered scenes. Uses exactly one random number. */
  var KIND_NAMES = { star: 'star', tri: 'triangle', circle: 'circle', line: 'line', ring: 'unfilled circle', rrect: 'rounded square' };
  function makeKind(kind, c, s, u) {
    var rot = u * Math.PI * 2, o;
    if (kind === 'star') o = { pts: starPts(c, s, s * 0.42, 5, rot * 0.2), fill: 'muted', alpha: 0.42 };
    else if (kind === 'tri') o = { pts: polyPts(c, s, 3, rot), fill: 'muted', alpha: 0.42 };
    else if (kind === 'circle') o = { pts: circlePts(c, s * 0.72, 36), fill: 'muted', alpha: 0.42 };
    else if (kind === 'ring') o = { pts: circlePts(c, s * 0.72, 36), fill: null, stroke: 'ink', sw: 2 };
    else if (kind === 'rrect') {
      var h = s * 0.62;
      o = { pts: roundRectPts(c.x - h, c.y - h, c.x + h, c.y + h, h * 0.35, 5), fill: 'muted', alpha: 0.42 };
    } else {
      var a = (u < 0.5 ? 1 : -1) * (Math.PI / 4 + (u % 0.5) * 0.6), l = s * 1.15;
      o = { pts: [pt(c.x - l * Math.cos(a), c.y - l * Math.sin(a)), pt(c.x + l * Math.cos(a), c.y + l * Math.sin(a))], closed: false, fill: null, stroke: 'ink', sw: 1.5 };
    }
    o.kind = kind;
    return shape(o);
  }

  /** A jittered grid of mixed shapes, big enough that neighbouring boxes overlap, then scaled
   *  (uniformly, so circles stay round) to fit inside w × h with a margin. */
  function scatter(w, h, seed, cellW, cellH, kinds, sizeK, margin) {
    var rnd = mulberry32(seed), cols = Math.max(4, Math.round(w / cellW)), rows = Math.max(3, Math.round(h / cellH));
    var cw = w / cols, ch = h / rows, out = [], all = null;
    margin = margin == null ? 8 : margin;
    for (var r = 0; r < rows; r++) {
      for (var q = 0; q < cols; q++) {
        var c = pt((q + 0.5) * cw + (rnd() - 0.5) * cw * 0.3, (r + 0.5) * ch + (rnd() - 0.5) * ch * 0.3);
        var s = Math.min(cw, ch) * (sizeK || 0.5) * (0.8 + rnd() * 0.4);
        var kind = kinds[Math.floor(rnd() * kinds.length)];
        var sh = makeKind(kind, c, s, rnd());
        sh.index = out.length;
        all = boxUnion(all, sh.box);
        out.push(sh);
      }
    }
    var k = Math.min((w - 2 * margin) / (all.x1 - all.x0), (h - 2 * margin) / (all.y1 - all.y0));
    var ax = (all.x0 + all.x1) / 2, ay = (all.y0 + all.y1) / 2;
    out.forEach(function (sh) {
      sh.pts = sh.pts.map(function (p) { return pt(w / 2 + (p.x - ax) * k, h / 2 + (p.y - ay) * k); });
      shape(sh);
    });
    return out;
  }

  var api = {
    boxOf: boxOf, boxHas: boxHas, boxesTouch: boxesTouch, boxInside: boxInside, boxUnion: boxUnion, rectFrom: rectFrom,
    shape: shape, reach: reach, distToPath: distToPath, exactHit: exactHit, hitTest: hitTest,
    flattenTree: flattenTree, pickTarget: pickTarget, enterTarget: enterTarget, findLayer: findLayer, moveLayer: moveLayer, layerBox: layerBox,
    Quadtree: Quadtree, rectTouches: rectTouches, marquee: marquee,
    matMul: matMul, matApply: matApply, matInvert: matInvert, compose: compose,
    circlePts: circlePts, ellipsePts: ellipsePts, polyPts: polyPts, starPts: starPts, roundRectPts: roundRectPts,
    mulberry32: mulberry32, makeKind: makeKind, scatter: scatter
  };
  if (typeof document === 'undefined') { module.exports = api; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;

  function paint(name) { return C()[name] || name; }
  function fmt(v) { return Math.abs(v) < 10 ? v.toFixed(1) : String(Math.round(v)); }
  function big(v) { return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  /** Chain a resize callback, with the previous size, so several helpers can rescale their state. */
  function onResize(st, fn) {
    var prev = st.onResize, last = { w: st.w, h: st.h };
    st.onResize = function (w, h) {
      if (prev) prev(w, h);
      fn(w, h, last.w, last.h);
      last = { w: w, h: h };
    };
  }

  /** A view maps document units to screen pixels: zoom z about the point (cx, cy). Null = identity. */
  function toScreen(v, p) { return v ? pt(v.cx + (p.x - v.cx) * v.z, v.cy + (p.y - v.cy) * v.z) : p; }
  function toDoc(v, p) { return v ? pt(v.cx + (p.x - v.cx) / v.z, v.cy + (p.y - v.cy) / v.z) : p; }

  function trace(ctx, s, view) {
    ctx.beginPath();
    for (var i = 0; i < s.pts.length; i++) {
      var q = toScreen(view, s.pts[i]);
      if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
    }
    if (s.closed) ctx.closePath();
  }

  /** Paint a shape: fill, then stroke (strokes use round joins and caps, like the distance test). */
  function drawShape(ctx, s, view, override) {
    var z = view ? view.z : 1;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (s.fill) {
      trace(ctx, s, view);
      ctx.globalAlpha = override && override.alpha != null ? override.alpha : (s.alpha == null ? 1 : s.alpha);
      ctx.fillStyle = paint(override && override.fill || s.fill);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (s.sw) {
      trace(ctx, s, view);
      ctx.lineWidth = s.sw * z;
      ctx.strokeStyle = paint(override && override.stroke || s.stroke || 'ink');
      ctx.stroke();
    }
    ctx.restore();
  }

  function outlineShape(ctx, s, color, width, view, alpha, dash) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (alpha != null) ctx.globalAlpha = alpha;
    if (dash) ctx.setLineDash(dash);
    trace(ctx, s, view);
    ctx.stroke();
    ctx.restore();
  }

  function strokeBox(ctx, b, color, width, alpha, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1;
    if (alpha != null) ctx.globalAlpha = alpha;
    if (dash) ctx.setLineDash(dash);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.restore();
  }

  /** Design-tool selection: a blue box with square handles on the corners. */
  function selectionBox(ctx, b, opts) {
    var c = C();
    opts = opts || {};
    var pad = opts.pad == null ? 3 : opts.pad;
    var x0 = Math.round(b.x0 - pad) + 0.5, y0 = Math.round(b.y0 - pad) + 0.5;
    var x1 = Math.round(b.x1 + pad) + 0.5, y1 = Math.round(b.y1 + pad) + 0.5;
    ctx.save();
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = opts.dash ? 1 : 1.5;
    if (opts.dash) ctx.setLineDash(opts.dash);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    if (opts.handles !== false && !opts.dash) {
      ctx.fillStyle = c.surface;
      [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].forEach(function (q) {
        ctx.fillRect(q[0] - 3.5, q[1] - 3.5, 7, 7);
        ctx.strokeRect(q[0] - 3.5, q[1] - 3.5, 7, 7);
      });
    }
    ctx.restore();
    if (opts.label) D.label(ctx, opts.label, x0, y0 - 7, { size: 11, color: c.accent, bg: c.surface });
  }

  /** The probe: a small crosshair marking the point being tested. */
  function drawProbe(ctx, p) {
    var c = C();
    ctx.save();
    ctx.lineCap = 'round';
    [[c.surface, 4], [c.ink, 1.5]].forEach(function (pass) {
      ctx.strokeStyle = pass[0];
      ctx.lineWidth = pass[1];
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      ctx.moveTo(p.x - 12, p.y); ctx.lineTo(p.x - 8, p.y);
      ctx.moveTo(p.x + 8, p.y); ctx.lineTo(p.x + 12, p.y);
      ctx.moveTo(p.x, p.y - 12); ctx.lineTo(p.x, p.y - 8);
      ctx.moveTo(p.x, p.y + 8); ctx.lineTo(p.x, p.y + 12);
      ctx.stroke();
    });
    ctx.fillStyle = c.ink;
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function local(canvas, e) { var r = canvas.getBoundingClientRect(); return pt(e.clientX - r.left, e.clientY - r.top); }

  /**
   * A pointer probe for the hover figures. A mouse or pen moves it just by hovering; a tap or click puts
   * it down (so swiping over the figure still scrolls the page on touch screens); arrow keys nudge it
   * when the canvas has focus. opts: onClick(p, isDouble), onEscape(), touchAction.
   * Keyboard: arrows move (Shift = 10px), Enter clicks, Shift+Enter double-clicks, Escape.
   */
  function probe(st, opts) {
    opts = opts || {};
    var canvas = st.canvas, api = { p: null }, down = null, lastClick = null;
    if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '0');
    if (opts.touchAction) canvas.style.touchAction = opts.touchAction;
    onResize(st, function (w, h, pw, ph) {
      if (api.p && pw && ph) { api.p.x *= w / pw; api.p.y *= h / ph; }
    });
    function set(p) { api.p = p; st.redraw(); }
    function click(p, t) {
      var dbl = !!(lastClick && t - lastClick.t < 450 && M.dist(p, lastClick) < 12);
      lastClick = dbl ? null : { x: p.x, y: p.y, t: t };
      set(p);
      if (opts.onClick) opts.onClick(p, dbl);
    }
    canvas.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch') return;
      set(local(canvas, e));
    });
    canvas.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down = local(canvas, e);
      if (e.pointerType === 'touch') set(pt(down.x, down.y));
    });
    canvas.addEventListener('pointerup', function (e) {
      if (!down) return;
      var p = local(canvas, e), d = down;
      down = null;
      if (M.dist(p, d) <= 8) click(p, e.timeStamp || Date.now());
    });
    canvas.addEventListener('pointercancel', function () { down = null; });
    canvas.addEventListener('keydown', function (e) {
      var k = e.key, step = e.shiftKey ? 10 : 2;
      var p = api.p ? pt(api.p.x, api.p.y) : pt(st.w / 2, st.h / 2);
      if (k === 'ArrowLeft') p.x -= step;
      else if (k === 'ArrowRight') p.x += step;
      else if (k === 'ArrowUp') p.y -= step;
      else if (k === 'ArrowDown') p.y += step;
      else if (k === 'Enter') {
        e.preventDefault();
        set(p);
        if (opts.onClick) opts.onClick(p, e.shiftKey);
        return;
      } else if (k === 'Escape' && opts.onEscape) {
        opts.onEscape();
        st.redraw();
        return;
      } else return;
      e.preventDefault();
      set(pt(M.clamp(p.x, 0, st.w), M.clamp(p.y, 0, st.h)));
    });
    return api;
  }

  /**
   * Drag out a rectangle (a marquee). Touching the canvas draws, so it doesn't scroll the page.
   * opts: onChange(), onDone(). api.rect is the current rectangle (or null), api.dragging, api.dir
   * (+1 dragged rightwards, -1 leftwards). Keyboard: arrows grow or shrink the marquee from its
   * far corner (Shift = 10px), Escape clears it.
   */
  function marqueeRig(st, opts) {
    opts = opts || {};
    var canvas = st.canvas, api = { rect: null, dragging: false, dir: 1 }, start = null, end = null, id = null;
    canvas.style.touchAction = 'none';
    if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '0');
    function clampP(p) { return pt(M.clamp(p.x, 0, st.w), M.clamp(p.y, 0, st.h)); }
    function update() {
      api.rect = rectFrom(start, end);
      api.dir = end.x >= start.x ? 1 : -1;
    }
    api.set = function (a, b) { start = a; end = b; update(); st.redraw(); };
    onResize(st, function (w, h, pw, ph) {
      if (!start || !pw || !ph) return;
      [start, end].forEach(function (p) { p.x *= w / pw; p.y *= h / ph; });
      update();
    });
    canvas.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      id = e.pointerId;
      if (canvas.setPointerCapture) canvas.setPointerCapture(id);
      start = clampP(local(canvas, e));
      end = pt(start.x, start.y);
      api.dragging = true;
      update();
      if (opts.onChange) opts.onChange();
      st.redraw();
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!api.dragging || e.pointerId !== id) return;
      end = clampP(local(canvas, e));
      update();
      if (opts.onChange) opts.onChange();
      st.redraw();
    });
    function finish(e) {
      if (!api.dragging || (e && e.pointerId !== id)) return;
      api.dragging = false;
      if (e && canvas.hasPointerCapture && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      // A click without a drag clears the selection, as in design tools.
      if (api.rect && api.rect.x1 - api.rect.x0 < 3 && api.rect.y1 - api.rect.y0 < 3) { api.rect = null; start = end = null; }
      if (opts.onDone) opts.onDone();
      st.redraw();
    }
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('keydown', function (e) {
      var k = e.key, step = e.shiftKey ? 10 : 2;
      if (k === 'Escape') { api.rect = null; start = end = null; if (opts.onDone) opts.onDone(); st.redraw(); return; }
      var dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
      var dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
      if (!dx && !dy) return;
      e.preventDefault();
      if (!start) { start = pt(st.w * 0.3, st.h * 0.3); end = pt(st.w * 0.5, st.h * 0.6); }
      end = clampP(pt(end.x + dx, end.y + dy));
      update();
      if (opts.onDone) opts.onDone();
      st.redraw();
    });
    return api;
  }

  /* ---------------- Figure 1: fill and stroke ---------------- */
  (function () {
    var fig = document.getElementById('fig-hit');
    if (!fig) return;
    var tol = 4, zoom = 1, areas = true, shapes = null, pr = null;
    var out = document.getElementById('hit-read');
    var LABELS = ['Fill, no stroke', 'Stroke only, 2px', 'Line, 1px'];
    var NAMES = ['the filled shape', 'the outline', 'the 1px line'];

    function build(w, h) {
      var cy = h * 0.45, R = Math.max(18, Math.min(w / 7.4, h * 0.3));
      var x1 = w / 6, x2 = w / 2, x3 = w * 5 / 6, blob = [];
      for (var i = 0; i < 120; i++) {
        var a = i / 120 * Math.PI * 2, r = R * (1 + 0.12 * Math.sin(3 * a + 0.6) + 0.05 * Math.cos(2 * a));
        blob.push(pt(x1 + r * Math.cos(a), cy + r * Math.sin(a)));
      }
      var line = M.flatten([pt(x3 - R * 0.85, cy + R * 0.9), pt(x3 - R * 0.1, cy - R * 1.7), pt(x3 + R * 0.1, cy + R * 1.7), pt(x3 + R * 0.85, cy - R * 0.9)], 0.15);
      return [
        shape({ pts: blob, fill: 'accent2', alpha: 0.9 }),
        shape({ pts: circlePts(pt(x2, cy), R * 0.92, 120), fill: null, stroke: 'accent4', sw: 2 }),
        shape({ pts: line, closed: false, fill: null, stroke: 'ink', sw: 1 })
      ];
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!shapes || !pr || !pr.p) return;
      var c = C(), view = { cx: w / 2, cy: h / 2, z: zoom };
      D.grid(ctx, w, h);
      var p = toDoc(view, pr.p), res = hitTest(shapes, p, { tol: tol / zoom });

      if (areas) {
        shapes.forEach(function (s) {
          if (s.sw) outlineShape(ctx, s, c.accent, s.sw * zoom + 2 * tol, view, 0.2);
          else outlineShape(ctx, s, c.accent, 1.2, view, 0.9, [4, 4]);
        });
      }
      shapes.forEach(function (s) { drawShape(ctx, s, view); });
      if (res.index >= 0) {
        var s = shapes[res.index];
        if (res.part === 'fill') outlineShape(ctx, s, c.accent, 2, view);
        else outlineShape(ctx, s, c.accent, Math.max(2, s.sw * zoom + 1), view);
      }
      shapes.forEach(function (s, i) {
        var b = s.box, q = toScreen(view, pt((b.x0 + b.x1) / 2, b.y1));
        var y = Math.min(h - 10, q.y + (s.sw ? s.sw * zoom / 2 + tol : 0) + 18);
        if (q.x > -40 && q.x < w + 40 && y > 14) D.label(ctx, LABELS[i], q.x, y, { align: 'center', size: 12, color: c.muted, bg: c.surface });
      });
      drawProbe(ctx, pr.p);

      // Explain the verdict in screen pixels.
      var limit = function (s) { return s.sw * zoom / 2 + tol; };
      var dist = function (s) { return distToPath(p, s.pts, s.closed) * zoom; };
      var text;
      if (res.part === 'fill') {
        text = 'Hit: ' + NAMES[res.index] + '. The pointer is inside its outline (winding number ' + exactHit(shapes[res.index], p, 0).winding + '), so the fill test says yes.';
      } else if (res.part === 'stroke') {
        var hs = shapes[res.index];
        text = 'Hit: ' + NAMES[res.index] + '. The pointer is ' + fmt(dist(hs)) + 'px from it, within half the stroke (' + fmt(hs.sw * zoom / 2) + 'px) plus the tolerance (' + fmt(tol) + 'px) = ' + fmt(limit(hs)) + 'px.';
      } else if (M.winding(p, shapes[1].pts) !== 0) {
        text = 'Miss: inside the outline, but it has no fill, so the click goes straight through. Its stroke is ' + fmt(dist(shapes[1])) + 'px away (it needs to be within ' + fmt(limit(shapes[1])) + 'px).';
      } else {
        var near = dist(shapes[1]) - limit(shapes[1]) < dist(shapes[2]) - limit(shapes[2]) ? 1 : 2;
        if (dist(shapes[0]) < dist(shapes[near])) {
          text = 'Miss: nothing here. The filled shape is ' + fmt(dist(shapes[0])) + 'px away, and on this page only strokes get a tolerance.';
        } else {
          text = 'Miss: nothing here. The nearest stroke is ' + NAMES[near] + ', ' + fmt(dist(shapes[near])) + 'px away (it needs to be within ' + fmt(limit(shapes[near])) + 'px).';
        }
      }
      out.textContent = text;
    }, { aspect: 0.42, minHeight: 250, maxHeight: 360 });

    shapes = build(st.w, st.h);
    onResize(st, function (w, h) { shapes = build(w, h); });
    pr = probe(st);
    // Start just beside the 1px line, so the tolerance is what makes it a hit.
    var mid = shapes[2].pts[Math.floor(shapes[2].pts.length / 2)];
    pr.p = pt(mid.x + 2.5, mid.y);
    Kit.ui.slider(document.getElementById('hit-tol'), function (v) { tol = v; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.slider(document.getElementById('hit-zoom'), function (v) { zoom = v / 100; st.redraw(); }, function (v) { return v + '%'; });
    Kit.ui.toggle(document.getElementById('hit-areas'), function (v) { areas = v; st.redraw(); });
  })();

  /* ---------------- Figure 2: z-order and groups ---------------- */
  (function () {
    var fig = document.getElementById('fig-z');
    if (!fig) return;
    var exact = true, sel = null, scope = null, pr = null, tree, leaves, lay = null;
    var out = document.getElementById('z-read');
    var fwd = document.getElementById('z-fwd'), back = document.getElementById('z-back');

    // The layer tree, each level in drawing order (first = bottom). Geometry is relative to the scene area.
    tree = [
      { id: 'card', name: 'Card', spec: ['rrect', 0.05, 0.1, 0.6, 0.9, 0.07], fill: 'accent3', alpha: 0.3 },
      { id: 'photo', name: 'Photo', spec: ['circle', 0.33, 0.43, 0.2], fill: 'accent2', alpha: 0.92 },
      { id: 'frame', name: 'Frame', spec: ['rrect', 0.19, 0.2, 0.8, 0.7, 0.04], fill: null, stroke: 'accent4', sw: 2.5 },
      { id: 'badge', name: 'Badge', children: [
        { id: 'star', name: 'Star', spec: ['star', 0.77, 0.29, 0.15], fill: 'accent4', alpha: 0.92 },
        { id: 'dot', name: 'Dot', spec: ['circle', 0.77, 0.3, 0.045], fill: 'surface' }
      ] },
      { id: 'rule', name: 'Rule', spec: ['line', 0.1, 0.82, 0.93, 0.6], fill: null, stroke: 'ink', sw: 1 }
    ];

    function layout(w, h) {
      var side = w >= 560, rows = 7, ph = 34 + rows * 24 + 6;
      if (side) { var pw = Math.min(230, Math.round(w * 0.36)); return { side: true, scene: { x: 0, y: 0, w: w - pw, h: h }, panel: { x: w - pw, y: 0, w: pw, h: h } }; }
      return { side: false, scene: { x: 0, y: 0, w: w, h: h - ph }, panel: { x: 0, y: h - ph, w: w, h: ph } };
    }

    function build(w, h) {
      lay = layout(w, h);
      var S = lay.scene, u = Math.min(S.w, S.h);
      function X(v) { return S.x + v * S.w; }
      function Y(v) { return S.y + v * S.h; }
      leaves = flattenTree(tree);
      leaves.forEach(function (n) {
        var sp = n.spec, pts, closed = true;
        if (sp[0] === 'rrect') pts = roundRectPts(X(sp[1]), Y(sp[2]), X(sp[3]), Y(sp[4]), sp[5] * u, 6);
        else if (sp[0] === 'circle') pts = circlePts(pt(X(sp[1]), Y(sp[2])), sp[3] * u, 64);
        else if (sp[0] === 'star') pts = starPts(pt(X(sp[1]), Y(sp[2])), sp[3] * u, sp[3] * u * 0.48, 5, 0);
        else { pts = [pt(X(sp[1]), Y(sp[2])), pt(X(sp[3]), Y(sp[4]))]; closed = false; }
        n.pts = pts;
        n.closed = closed;
        shape(n);
      });
    }

    function hitAt(p) { return hitTest(leaves, p, { tol: 3, exact: exact }); }

    function displayRows() {
      var rows = [];
      (function add(nodes, depth) {
        for (var i = nodes.length - 1; i >= 0; i--) {
          rows.push({ node: nodes[i], depth: depth });
          if (nodes[i].children) add(nodes[i].children, depth + 1);
        }
      })(tree, 0);
      return rows;
    }

    function updateButtons() {
      var f = sel ? findLayer(tree, sel) : null;
      fwd.disabled = !f || f.index >= f.list.length - 1;
      back.disabled = !f || f.index <= 0;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!lay || !pr || !pr.p) return;
      var c = C(), S = lay.scene, P = lay.panel;
      ctx.save();
      ctx.beginPath(); ctx.rect(S.x, S.y, S.w, S.h); ctx.clip();
      D.grid(ctx, w, h);
      leaves.forEach(function (s) { drawShape(ctx, s, null); });

      var inScene = boxHas({ x0: S.x, y0: S.y, x1: S.x + S.w, y1: S.y + S.h }, pr.p);
      var res = inScene ? hitAt(pr.p) : { index: -1, steps: [], boxChecks: 0, exactTests: 0 };
      var hitLeaf = res.index >= 0 ? leaves[res.index] : null;
      var hover = hitLeaf ? pickTarget(hitLeaf.path, scope).target : null;

      if (scope) {
        var sb = layerBox(findLayer(tree, scope).node);
        selectionBox(ctx, sb, { pad: 8, dash: [5, 4], label: 'Inside ' + findLayer(tree, scope).node.name });
      }
      if (hover && hover !== sel) {
        var hn = findLayer(tree, hover).node;
        if (hn.children) strokeBox(ctx, layerBox(hn), c.accent, 1.5);
        else outlineShape(ctx, hn, c.accent, 2);
      }
      if (sel) {
        var sn = findLayer(tree, sel).node;
        if (!sn.children) outlineShape(ctx, sn, c.accent, 1.5);
        selectionBox(ctx, layerBox(sn));
      }
      if (inScene) drawProbe(ctx, pr.p);
      ctx.restore();

      // The layers panel, top first, annotated with what the walk did.
      ctx.save();
      ctx.fillStyle = c.surface;
      ctx.fillRect(P.x, P.y, P.w, P.h);
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (lay.side) { ctx.moveTo(P.x + 0.5, P.y); ctx.lineTo(P.x + 0.5, P.y + P.h); }
      else { ctx.moveTo(P.x, P.y + 0.5); ctx.lineTo(P.x + P.w, P.y + 0.5); }
      ctx.stroke();
      ctx.restore();
      var top = P.y + (lay.side ? Math.max(14, (P.h - (34 + 7 * 24)) / 2) : 6);
      D.label(ctx, 'LAYERS, TOP FIRST', P.x + 14, top + 16, { size: 11, weight: 800, color: c.muted });
      D.label(ctx, 'WALK', P.x + P.w - 14, top + 16, { size: 11, weight: 800, color: c.muted, align: 'right' });
      var stepOf = {};
      res.steps.forEach(function (s) { stepOf[leaves[s.index].id] = s; });
      displayRows().forEach(function (r, k) {
        var y = top + 34 + k * 24, n = r.node, isSel = n.id === sel, isHover = n.id === hover;
        if (isSel || isHover) {
          ctx.save();
          ctx.fillStyle = c.accent;
          ctx.globalAlpha = isSel ? 0.16 : 0.07;
          ctx.fillRect(P.x + 6, y, P.w - 12, 22);
          ctx.restore();
        }
        var name = (n.children ? '▾ ' : '') + n.name;
        D.label(ctx, name, P.x + 14 + r.depth * 14, y + 15, { size: 12, weight: n.children || isSel ? 700 : 600, color: c.text });
        var label = '', color = c.muted;
        if (n.children) {
          label = scope === n.id ? 'inside' : 'group';
          color = scope === n.id ? c.accent : c.muted;
        } else {
          var s = stepOf[n.id];
          if (!s) { label = '—'; color = c.border; }
          else if (s.box === false) label = 'box ✗';
          else if (!s.part) label = 'box ✓, missed';
          else { label = '✓ ' + s.part; color = c.accent2; }
        }
        D.label(ctx, label, P.x + P.w - 14, y + 15, { size: 12, weight: 700, color: color, align: 'right', mono: true });
      });

      // What's selected, and what a click would do here.
      var nameOf = function (id) { return findLayer(tree, id).node.name; };
      var text = sel ? 'Selected: ' + nameOf(sel) + (findLayer(tree, sel).node.children ? ' (the group)' : '') + '. ' : '';
      if (!hitLeaf) text += inScene ? 'Nothing under the pointer: a click here clears the selection' + (scope ? ' and leaves the group.' : '.') : 'Point at the canvas to see the walk.';
      else {
        var hn2 = findLayer(tree, hover).node, part = res.part === 'box' ? 'bounding box' : res.part;
        if (hn2.children) text += 'Under the pointer: the ' + hitLeaf.name + ' (its ' + part + '), inside the ' + hn2.name + ' group. A click selects the whole group; double-click to select just the ' + hitLeaf.name + '.';
        else if (scope && hitLeaf.path.indexOf(scope) >= 0) text += 'You’re inside the ' + nameOf(scope) + ' group, so a click selects the ' + hitLeaf.name + ' directly. Press Esc or click outside the group to leave it.';
        else text += 'A click here selects the ' + hitLeaf.name + ' (its ' + part + ').';
        text += ' The walk ran ' + plural(res.boxChecks, 'box check') + (exact ? ' and ' + plural(res.exactTests, 'exact test') : '') + '.';
      }
      out.textContent = text;
    }, { aspect: 0.5, minHeight: 440, maxHeight: 460 });

    build(st.w, st.h);
    onResize(st, function (w, h) { build(w, h); });
    pr = probe(st, {
      touchAction: 'manipulation',
      onClick: function (p, dbl) {
        var res = boxHas({ x0: lay.scene.x, y0: lay.scene.y, x1: lay.scene.x + lay.scene.w, y1: lay.scene.y + lay.scene.h }, p) ? hitAt(p) : null;
        if (!res) return;
        if (res.index < 0) { sel = null; scope = null; }
        else {
          var r = (dbl ? enterTarget : pickTarget)(leaves[res.index].path, scope);
          sel = r.target;
          scope = r.scope;
        }
        updateButtons();
        st.redraw();
      },
      onEscape: function () {
        if (scope) { sel = scope; scope = null; } else sel = null;
        updateButtons();
      }
    });
    // Start over the photo, inside the frame's empty middle: the frame's box says maybe, its exact test says no.
    var S0 = lay.scene;
    pr.p = pt(S0.x + 0.41 * S0.w, S0.y + 0.48 * S0.h);

    function move(delta) {
      if (sel && moveLayer(tree, sel, delta)) { leaves = flattenTree(tree); updateButtons(); st.redraw(); }
    }
    fwd.addEventListener('click', function () { move(1); });
    back.addEventListener('click', function () { move(-1); });
    updateButtons();
    Kit.ui.toggle(document.getElementById('z-exact'), function (v) { exact = v; st.redraw(); });
  })();

  /* ---------------- Figure 3: broad phase, then narrow phase ---------------- */
  (function () {
    var fig = document.getElementById('fig-broad');
    if (!fig) return;
    var broad = true, boxes = true, shapes = null, pr = null, TOL = 3;
    var out = document.getElementById('broad-read');
    var KINDS = ['star', 'tri', 'circle', 'line', 'ring', 'rrect', 'star', 'line'];

    function build(w, h) { shapes = scatter(w, h, 11, 96, 84, KINDS, 0.6); }

    /** A starting point where a box says maybe but the exact test says no, above a real hit. */
    function interesting(w, h) {
      var best = null, bestScore = -Infinity;
      for (var y = 12; y < h - 12; y += 7) {
        for (var x = 12; x < w - 12; x += 7) {
          var p = pt(x, y), r = hitTest(shapes, p, { tol: TOL });
          // Best: a box said maybe, its exact test said no, and a shape further down was really hit.
          var score = r.exactTests * 2 + (r.index >= 0 ? 3 : 0) + (r.index >= 0 && r.exactTests >= 2 ? 6 : 0) -
            Math.abs(x - w * 0.55) / w * 6 - Math.abs(y - h / 2) / h * 4;
          if (score > bestScore) { bestScore = score; best = p; }
        }
      }
      return best;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!shapes || !pr || !pr.p) return;
      var c = C(), p = pr.p;
      D.grid(ctx, w, h);
      var on = hitTest(shapes, p, { tol: TOL }), off = hitTest(shapes, p, { tol: TOL, broad: false });
      var res = broad ? on : off;
      shapes.forEach(function (s) { drawShape(ctx, s, null); });
      if (boxes) shapes.forEach(function (s) { strokeBox(ctx, grow(s.box, reach(s, TOL)), c.muted, 1, 0.35); });
      res.steps.forEach(function (sp) {
        var s = shapes[sp.index];
        if (broad && sp.box) strokeBox(ctx, grow(s.box, reach(s, TOL)), c.accent, 1.5);
        if (sp.box !== false) outlineShape(ctx, s, c.accent, 2, null, sp.part ? 1 : 0.75);
      });
      if (res.index >= 0) {
        var hs = shapes[res.index];
        if (hs.fill) {
          drawShape(ctx, hs, null, { fill: 'accent2', alpha: 0.95, stroke: 'accent2' });
          outlineShape(ctx, hs, c.accent, 2);
        } else {
          outlineShape(ctx, hs, c.accent2, hs.sw + 2.5);
        }
      }
      drawProbe(ctx, p);

      var hit = res.index >= 0 ? 'Hit: a ' + KIND_NAMES[shapes[res.index].kind] + ', after ' + plural(res.steps.length, 'layer') + ' from the top.' : 'Nothing here: every layer was checked.';
      var withBoxes = 'Boxes first: ' + plural(on.boxChecks, 'box check') + ' (4 comparisons each), then ' + plural(on.exactTests, 'exact test') + ' over ' + plural(on.edges, 'edge') + '.';
      var without = 'Without the broad phase: ' + plural(off.exactTests, 'exact test') + ' over ' + plural(off.edges, 'edge') + '.';
      out.textContent = hit + ' ' + withBoxes + ' ' + without;
    }, { aspect: 0.5, minHeight: 280, maxHeight: 400 });

    function grow(b, d) { return { x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d }; }

    build(st.w, st.h);
    onResize(st, function (w, h) { build(w, h); });
    pr = probe(st);
    pr.p = interesting(st.w, st.h);
    Kit.ui.segmented(document.getElementById('broad-mode'), function (v) { broad = v === 'on'; st.redraw(); });
    Kit.ui.toggle(document.getElementById('broad-boxes'), function (v) { boxes = v; st.redraw(); });
  })();

  /* ---------------- Figure 4: a quadtree ---------------- */
  (function () {
    var fig = document.getElementById('fig-quad');
    if (!fig) return;
    var n = 400, show = true, shapes = [], tree = null, pr = null, cells = 0, deepest = 0;
    var out = document.getElementById('quad-read');

    function build(w, h) {
      // One random stream, six numbers per shape: changing the count adds or removes shapes at the end
      // and leaves the others where they were.
      var rnd = mulberry32(7);
      shapes = [];
      for (var i = 0; i < n; i++) {
        var large = rnd() < 0.04, r = large ? 16 + rnd() * 20 : 4 + rnd() * 7;
        var cx = r + rnd() * (w - 2 * r), cy = r + rnd() * (h - 2 * r), k = Math.floor(rnd() * 4), rot = rnd() * Math.PI * 2;
        var c = pt(cx, cy);
        var pts = k === 0 ? circlePts(c, r * 0.9, 14) : k === 1 ? polyPts(c, r, 3, rot) : k === 2 ? polyPts(c, r, 4, rot) : starPts(c, r, r * 0.45, 5, rot);
        var s = shape({ pts: pts, fill: 'muted', alpha: 0.4 });
        s.index = i;
        shapes.push(s);
      }
      tree = new Quadtree({ x0: 0, y0: 0, x1: w, y1: h }, { capacity: 6, maxDepth: 8 });
      shapes.forEach(function (s) { tree.insert(s); });
      cells = 0;
      deepest = 0;
      tree.forEach(function (node) { cells++; deepest = Math.max(deepest, node.depth); });
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!tree || !pr || !pr.p) return;
      var c = C(), p = pr.p;
      D.grid(ctx, w, h);
      // All shapes in one path: thousands of small fills stay fast.
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = c.muted;
      ctx.beginPath();
      shapes.forEach(function (s) {
        s.pts.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
        ctx.closePath();
      });
      ctx.fill();
      ctx.restore();

      var stats = { nodes: [], boxChecks: 0 };
      var cand = tree.queryPoint(p, stats);
      var res = hitTest(shapes, p, { order: cand.map(function (s) { return s.index; }), broad: false });
      var list = hitTest(shapes, p, {});

      if (show) {
        ctx.save();
        ctx.strokeStyle = c.muted;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.beginPath();
        tree.forEach(function (node) {
          if (!node.kids) return;
          var b = node.box, mx = Math.round((b.x0 + b.x1) / 2) + 0.5, my = Math.round((b.y0 + b.y1) / 2) + 0.5;
          ctx.moveTo(mx, b.y0); ctx.lineTo(mx, b.y1);
          ctx.moveTo(b.x0, my); ctx.lineTo(b.x1, my);
        });
        ctx.stroke();
        ctx.restore();
      }
      stats.nodes.forEach(function (node, i) {
        var b = node.box, leaf = i === stats.nodes.length - 1;
        ctx.save();
        ctx.fillStyle = c.accent;
        ctx.globalAlpha = leaf ? 0.12 : 0.05;
        ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.restore();
        strokeBox(ctx, b, c.accent, leaf ? 2 : 1.2, leaf ? 1 : 0.7);
        node.items.forEach(function (s) { strokeBox(ctx, s.box, c.accent, 1, 0.8); });
      });
      cand.forEach(function (s) { outlineShape(ctx, s, c.accent, 1.5); });
      if (res.index >= 0) {
        drawShape(ctx, shapes[res.index], null, { fill: 'accent2', alpha: 0.95 });
        outlineShape(ctx, shapes[res.index], c.accent, 1.5);
      }
      drawProbe(ctx, p);

      var bigOnes = 0;
      stats.nodes.forEach(function (node) { if (node.kids) bigOnes += node.items.length; });
      out.textContent = 'Quadtree: ' + plural(stats.nodes.length, 'cell') + ' visited, ' + plural(stats.boxChecks, 'box', 'boxes') + ' checked' +
        (bigOnes ? ' (' + bigOnes + ' of them too big for a smaller cell)' : '') +
        ', ' + plural(res.exactTests, 'exact test') + '. A plain list, walked from the top: ' + big(list.boxChecks) + ' boxes checked' +
        (list.index >= 0 ? ' before the hit' : ', all of them, to be sure of a miss') + '. The tree has ' + big(cells) + ' cells, ' + (deepest + 1) + ' levels deep.';
    }, { aspect: 0.5, minHeight: 300, maxHeight: 420 });

    function aim() {
      var target = pt(st.w * 0.6, st.h * 0.45), best = null, bd = Infinity;
      shapes.forEach(function (s) {
        var cx = (s.box.x0 + s.box.x1) / 2, cy = (s.box.y0 + s.box.y1) / 2, d = M.dist(target, pt(cx, cy));
        if (d < bd && s.box.x1 - s.box.x0 < 30) { bd = d; best = pt(cx, cy); }
      });
      return best || target;
    }

    build(st.w, st.h);
    onResize(st, function (w, h) { build(w, h); });
    pr = probe(st);
    pr.p = aim();
    Kit.ui.slider(document.getElementById('quad-n'), function (v) { n = v; build(st.w, st.h); st.redraw(); }, function (v) { return big(v); });
    Kit.ui.toggle(document.getElementById('quad-tree'), function (v) { show = v; st.redraw(); });
  })();

  /* ---------------- Figure 5: marquee selection ---------------- */
  (function () {
    var fig = document.getElementById('fig-marquee');
    if (!fig) return;
    var mode = 'touch', exact = true, showTree = false, shapes = null, tree = null, mq = null;
    var out = document.getElementById('mq-read');
    var KINDS = ['circle', 'star', 'ring', 'line', 'rrect', 'tri', 'circle', 'ring'];

    function build(w, h) {
      shapes = scatter(w, h, 23, 118, 96, KINDS, 0.5);
      tree = new Quadtree({ x0: 0, y0: 0, x1: w, y1: h }, { capacity: 3, maxDepth: 6 });
      shapes.forEach(function (s) { tree.insert(s); });
    }
    function effectiveMode() { return mode === 'direction' ? (mq.dir < 0 ? 'touch' : 'inside') : mode; }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!shapes || !mq) return;
      var c = C();
      D.grid(ctx, w, h);
      var r = mq.rect, m = r ? marquee(shapes, r, effectiveMode(), exact, tree) : null;
      if (showTree) {
        tree.forEach(function (node) { strokeBox(ctx, node.box, c.muted, 1, 0.4); });
        if (m) m.stats.nodes.forEach(function (node) { strokeBox(ctx, node.box, c.accent, 1.2, 0.8); });
      }
      shapes.forEach(function (s) { drawShape(ctx, s, null); });
      if (m) {
        // Candidates the quadtree handed over but the mode rejected: a faint dashed box.
        m.candidates.forEach(function (i) { if (m.selected.indexOf(i) < 0) strokeBox(ctx, shapes[i].box, c.muted, 1, 0.8, [3, 3]); });
        var all = null;
        m.selected.forEach(function (i) { outlineShape(ctx, shapes[i], c.accent, 2); all = boxUnion(all, shapes[i].box); });
        if (all && !mq.dragging) selectionBox(ctx, all, { pad: 4 });
        var crossing = effectiveMode() === 'touch';
        ctx.save();
        ctx.fillStyle = c.accent;
        ctx.globalAlpha = 0.08;
        ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        ctx.restore();
        strokeBox(ctx, r, c.accent, 1, 1, mode === 'direction' && crossing ? [5, 4] : null);
      }

      if (!m) { out.textContent = 'Drag across the canvas to draw a marquee.'; return; }
      var how = mode === 'direction' ? 'Dragged ' + (mq.dir < 0 ? 'right to left, so it selects anything it touches. ' : 'left to right, so it selects only what fits inside. ') : '';
      var rejected = m.candidates.length - m.selected.length;
      var why = effectiveMode() === 'inside' ? ' poke out of the marquee' : ' touch it only with their bounding boxes';
      out.textContent = how + 'Selected ' + plural(m.selected.length, 'shape') + '. The quadtree visited ' + plural(m.stats.nodes.length, 'cell') +
        ' and handed over ' + plural(m.candidates.length, 'candidate') + ' out of ' + shapes.length + ' shapes' +
        (rejected ? '. The ' + (rejected === 1 ? 'dashed one' : rejected + ' dashed ones') + why + '.' : '.');
    }, { aspect: 0.5, minHeight: 290, maxHeight: 400 });

    build(st.w, st.h);
    onResize(st, function (w, h) { build(w, h); });
    mq = marqueeRig(st, { onChange: st.redraw, onDone: st.redraw });
    mq.set(pt(st.w * 0.2, st.h * 0.22), pt(st.w * 0.56, st.h * 0.7));
    Kit.ui.segmented(document.getElementById('mq-mode'), function (v) { mode = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('mq-exact'), function (v) { exact = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('mq-tree'), function (v) { showTree = v; st.redraw(); });
  })();

  /* ---------------- Figure 6: transformed shapes ---------------- */
  (function () {
    var fig = document.getElementById('fig-xform');
    if (!fig) return;
    var rot = 25, sx = 1.6, skew = 15, localTol = false, pr = null, ready = false;
    var HW = 60, HH = 40, SW = 2, TOL = 5;
    var out = document.getElementById('xf-read');
    var RECT = [pt(-HW, -HH), pt(HW, -HH), pt(HW, HH), pt(-HW, HH)];

    function panels(w, h) {
      if (w >= 560) return { a: { x: 0, y: 0, w: w * 0.58, h: h }, b: { x: w * 0.58, y: 0, w: w * 0.42, h: h }, side: true };
      var ha = Math.round(h * 0.58);
      return { a: { x: 0, y: 0, w: w, h: ha }, b: { x: 0, y: ha, w: w, h: h - ha }, side: false };
    }
    /** Shape matrix (its own transform, in document units) and the view that fits it on screen. */
    function matrices(P) {
      var base = Math.min(P.a.w, P.a.h) / 290;
      var shapeM = compose(0, 0, rot * Math.PI / 180, sx, 1, skew * Math.PI / 180);
      var view = [base, 0, 0, base, P.a.x + P.a.w / 2, P.a.y + P.a.h / 2];
      return { base: base, full: matMul(view, shapeM) };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready || !pr || !pr.p) return;
      var c = C(), P = panels(w, h), m = matrices(P), inv = matInvert(m.full), p = pr.p;
      var corners = RECT.map(function (q) { return matApply(m.full, q); });
      var outline = shape({ pts: corners, fill: 'accent2' });
      var q = inv ? matApply(inv, p) : pt(NaN, NaN);
      var inA = boxHas({ x0: P.a.x, y0: P.a.y, x1: P.a.x + P.a.w, y1: P.a.y + P.a.h }, p);

      // Tests. Fill: two comparisons in the shape's own space. Stroke: measured on screen (right),
      // or naively in the shape's own space (wrong once the shape is stretched or skewed).
      var inside = Math.abs(q.x) <= HW && Math.abs(q.y) <= HH;
      var screenD = distToPath(p, corners, true);
      var localD = distToPath(q, RECT, true);
      var band = SW / 2 + TOL;
      var strokeScreen = screenD <= band, strokeLocal = localD <= band / m.base;
      var strokeHit = localTol ? strokeLocal : strokeScreen;

      // Panel A: the canvas.
      ctx.save();
      ctx.beginPath(); ctx.rect(P.a.x, P.a.y, P.a.w, P.a.h); ctx.clip();
      D.grid(ctx, w, h);
      if (localTol) {
        // The band you get by measuring in the shape's space, carried onto the screen by the matrix.
        ctx.save();
        ctx.transform(m.full[0], m.full[1], m.full[2], m.full[3], m.full[4], m.full[5]);
        ctx.strokeStyle = c.danger;
        ctx.globalAlpha = 0.2;
        ctx.lineWidth = 2 * band / m.base;
        ctx.lineJoin = 'round';
        ctx.beginPath(); RECT.forEach(function (k, i) { if (i) ctx.lineTo(k.x, k.y); else ctx.moveTo(k.x, k.y); }); ctx.closePath();
        ctx.stroke();
        ctx.restore();
      } else {
        outlineShape(ctx, outline, c.accent, 2 * band, null, 0.18);
      }
      drawShape(ctx, outline, null, { alpha: inside && inA ? 0.95 : 0.55 });
      ctx.save();
      ctx.strokeStyle = strokeHit && inA ? c.accent : c.ink;
      ctx.lineWidth = SW;
      ctx.lineJoin = 'round';
      trace(ctx, outline, null);
      ctx.stroke();
      ctx.restore();
      // the shape's own axes, carried along by the matrix
      var o = matApply(m.full, pt(0, 0));
      D.arrow(ctx, o, matApply(m.full, pt(HW * 0.7, 0)), c.accent3, 1.5);
      D.arrow(ctx, o, matApply(m.full, pt(0, HH * 0.7)), c.accent4, 1.5);
      if (inA) drawProbe(ctx, p);
      ctx.restore();
      D.label(ctx, 'Canvas', P.a.x + 12, P.a.y + P.a.h - 12, { size: 11, weight: 800, color: c.muted });

      // Panel B: the shape's own space.
      var B = P.b, k = Math.min(B.w / 190, (B.h - 30) / 120), cx = B.x + B.w / 2, cy = B.y + B.h / 2 + 4;
      function L(v) { return pt(cx + v.x * k, cy + v.y * k); }
      ctx.save();
      ctx.fillStyle = c.bg;
      ctx.fillRect(B.x, B.y, B.w, B.h);
      ctx.strokeStyle = c.border;
      ctx.beginPath();
      if (P.side) { ctx.moveTo(B.x + 0.5, B.y); ctx.lineTo(B.x + 0.5, B.y + B.h); } else { ctx.moveTo(B.x, B.y + 0.5); ctx.lineTo(B.x + B.w, B.y + 0.5); }
      ctx.stroke();
      ctx.beginPath(); ctx.rect(B.x, B.y, B.w, B.h); ctx.clip();
      D.line(ctx, pt(B.x, cy), pt(B.x + B.w, cy), c.border, 1);
      D.line(ctx, pt(cx, B.y), pt(cx, B.y + B.h), c.border, 1);
      var lr = shape({ pts: RECT.map(L), fill: 'accent2' });
      if (localTol) outlineShape(ctx, lr, c.danger, 2 * band / m.base * k, null, 0.2);
      drawShape(ctx, lr, null, { alpha: inside && inA ? 0.95 : 0.55 });
      outlineShape(ctx, lr, c.ink, 1.5);
      D.arrow(ctx, L(pt(0, 0)), L(pt(HW * 0.7, 0)), c.accent3, 1.5);
      D.arrow(ctx, L(pt(0, 0)), L(pt(0, HH * 0.7)), c.accent4, 1.5);
      if (inA && isFinite(q.x)) {
        var lq = L(q), onPanel = boxHas({ x0: B.x + 6, y0: B.y + 6, x1: B.x + B.w - 6, y1: B.y + B.h - 6 }, lq);
        if (onPanel) {
          D.line(ctx, L(pt(q.x, 0)), lq, c.accent, 1, [3, 3]);
          D.line(ctx, L(pt(0, q.y)), lq, c.accent, 1, [3, 3]);
          drawProbe(ctx, lq);
        } else {
          var e = pt(M.clamp(lq.x, B.x + 14, B.x + B.w - 14), M.clamp(lq.y, B.y + 14, B.y + B.h - 14));
          D.arrow(ctx, pt(cx + (e.x - cx) * 0.8, cy + (e.y - cy) * 0.8), e, c.ink, 1.5);
        }
      }
      ctx.restore();
      D.label(ctx, 'The shape’s own space', B.x + 12, B.y + 20, { size: 11, weight: 800, color: c.muted });
      D.label(ctx, '±' + HW + ' × ±' + HH, B.x + B.w - 12, B.y + 20, { size: 11, color: c.muted, mono: true, align: 'right' });

      if (!inA) { out.textContent = 'Point at the left-hand canvas to map the pointer into the shape’s space.'; return; }
      var txt = 'Pointer in the shape’s space: (' + fmt(q.x) + ', ' + fmt(q.y) + '). ';
      txt += inside ? '|x| ≤ ' + HW + ' and |y| ≤ ' + HH + ', so it’s inside the fill.' :
        (Math.abs(q.x) > HW ? '|x| = ' + fmt(Math.abs(q.x)) + ' > ' + HW : '|y| = ' + fmt(Math.abs(q.y)) + ' > ' + HH) + ', so it misses the fill.';
      txt += ' The edge is ' + fmt(screenD) + 'px away on screen (stroke hit within ' + fmt(band) + 'px: ' + (strokeScreen ? 'yes' : 'no') + ').';
      if (localTol) {
        txt += ' Measured in the shape’s own space it looks ' + fmt(localD * m.base) + 'px away (hit: ' + (strokeLocal ? 'yes' : 'no') + ')' + (strokeLocal !== strokeScreen ? '. The two tests disagree here!' : '.');
      }
      out.textContent = txt;
    }, { aspect: 0.5, minHeight: 380, maxHeight: 420 });

    pr = probe(st);
    var P0 = panels(st.w, st.h), m0 = matrices(P0);
    pr.p = matApply(m0.full, pt(HW * 0.55, HH * 0.3));
    Kit.ui.slider(document.getElementById('xf-rot'), function (v) { rot = v; st.redraw(); }, function (v) { return v + '°'; });
    Kit.ui.slider(document.getElementById('xf-sx'), function (v) { sx = v; st.redraw(); }, function (v) { return v.toFixed(2) + '×'; });
    Kit.ui.slider(document.getElementById('xf-skew'), function (v) { skew = v; st.redraw(); }, function (v) { return v + '°'; });
    Kit.ui.toggle(document.getElementById('xf-local'), function (v) { localTol = v; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Challenge: five orange shapes, one marquee ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var mode = 'inside', shapes = null, mq = null, result = null, released = false;
    var out = document.getElementById('ch-read');
    var ID = 'selection-1';

    /** Five orange targets in a loose row, decoys above, below and in between. x is a fraction of the
     *  width; y offsets and sizes are in units of u, so the gaps keep their proportions at any width. */
    function build(w, h) {
      var u = Math.min(h, w / 2.2), cy = h / 2;
      function P(x, dy) { return pt(x * w, cy + dy * u); }
      var list = [
        // decoys first (drawn underneath)
        { pts: roundRectPts(0.24 * w, cy - 0.47 * u, 0.76 * w, cy - 0.37 * u, 0.04 * u, 4), fill: null, stroke: 'accent4', sw: 2 },
        { pts: [P(0.08, 0.4), P(0.92, 0.34)], closed: false, fill: null, stroke: 'ink', sw: 1 },
        { pts: circlePts(P(0.215, -0.24), 0.06 * u, 40), fill: 'accent4', alpha: 0.85 },
        { pts: roundRectPts(0.405 * w - 0.045 * u, cy + 0.08 * u, 0.405 * w + 0.045 * u, cy + 0.17 * u, 0.015 * u, 3), fill: 'accent3', alpha: 0.85 },
        { pts: polyPts(P(0.595, -0.215), 0.06 * u, 3, Math.PI), fill: 'accent4', alpha: 0.85 },
        { pts: circlePts(P(0.785, 0.135), 0.04 * u, 32), fill: 'accent3', alpha: 0.85 },
        // the five targets
        { pts: circlePts(P(0.12, -0.03), 0.1 * u, 48), fill: 'accent2', alpha: 0.92, target: true },
        { pts: starPts(P(0.31, 0.07), 0.13 * u, 0.06 * u, 5, 0), fill: 'accent2', alpha: 0.92, target: true },
        { pts: roundRectPts(0.5 * w - 0.09 * u, cy - 0.15 * u, 0.5 * w + 0.09 * u, cy + 0.03 * u, 0.03 * u, 4), fill: 'accent2', alpha: 0.92, target: true },
        { pts: polyPts(P(0.69, 0.06), 0.12 * u, 3, 0), fill: 'accent2', alpha: 0.92, target: true },
        { pts: ellipsePts(P(0.88, -0.02), 0.075 * u, 0.1 * u, 40), fill: 'accent2', alpha: 0.92, target: true }
      ];
      shapes = list.map(function (o, i) { var s = shape(o); s.index = i; return s; });
    }

    function evaluate() {
      if (!mq.rect) { result = null; return; }
      var sel = marquee(shapes, mq.rect, mode, true, null).selected;
      var hits = sel.filter(function (i) { return shapes[i].target; }).length;
      result = { sel: sel, hits: hits, extra: sel.length - hits };
    }

    function check() {
      evaluate();
      if (!result) { out.textContent = 'Drag a marquee across the canvas.'; return; }
      var msg = 'Orange: ' + result.hits + ' of 5 · Others: ' + result.extra + '.';
      if (released && result.hits === 5 && result.extra === 0) {
        msg = 'All five orange shapes and nothing else. ' + (mode === 'touch' ? 'Touching mode let you graze them without enclosing the decoys.' : 'Nicely done.');
        if (window.Site) Site.solve(ID);
      } else if (released) {
        if (result.hits === 5 && mode === 'inside') msg += ' Every shape fully inside the marquee comes along, including the ones sitting between the targets.';
        else if (result.extra > 0 && mode === 'touch') msg += ' In touching mode, even a corner of the marquee is enough to pick something up.';
        else if (result.hits < 5) msg += ' The marquee has to reach all five.';
      }
      out.textContent = msg;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!shapes || !mq) return;
      var c = C();
      D.grid(ctx, w, h);
      shapes.forEach(function (s) { drawShape(ctx, s, null); });
      // goal markers: a dashed ring around each target
      shapes.forEach(function (s) {
        if (!s.target) return;
        var b = s.box, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, r = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2 + 7;
        ctx.save();
        ctx.strokeStyle = c.accent2;
        ctx.globalAlpha = 0.7;
        ctx.setLineDash([3, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      });
      if (result) {
        result.sel.forEach(function (i) {
          var s = shapes[i];
          outlineShape(ctx, s, s.target ? c.accent : c.danger, 2.5);
          if (!s.target) D.label(ctx, '✗', s.box.x1 + 3, s.box.y0 + 2, { size: 14, weight: 800, color: c.danger });
        });
      }
      if (mq.rect) {
        var r = mq.rect;
        ctx.save();
        ctx.fillStyle = c.accent;
        ctx.globalAlpha = 0.08;
        ctx.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
        ctx.restore();
        strokeBox(ctx, r, c.accent, 1, 1, mode === 'touch' ? [5, 4] : null);
      }
    }, { aspect: 0.5, minHeight: 280, maxHeight: 380 });

    build(st.w, st.h);
    onResize(st, function (w, h) { build(w, h); evaluate(); });
    mq = marqueeRig(st, {
      onChange: function () { released = false; check(); },
      onDone: function () { released = true; check(); }
    });
    Kit.ui.segmented(document.getElementById('ch-mode'), function (v) {
      mode = v;
      // Switching mode re-judges the marquee that's already there, as one marquee.
      released = !mq.dragging;
      if (mq.rect) check();
      st.redraw();
    });
    check();
  })();
})(typeof window !== 'undefined' ? window : global);
