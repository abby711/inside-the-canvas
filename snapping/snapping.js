/* Chapter 7 · Snapping */
(function () {
  'use strict';

  /* ================================================================== */
  /* Smart-guide snapping. Pure functions: no DOM, tested in Node.       */
  /* ================================================================== */
  /*
   * Rects are { id, x, y, w, h } in canvas units. On each axis a rect has three snap lines:
   * start (left / top), center and end (right / bottom).
   *
   *   candidates(rects, axis)   every line of every other layer, sorted (once per drag)
   *   nearest(list, v)          binary search for the closest line to v
   *   snap(moving, others, o)   x and y independently: the closest line to any of the moving rect's
   *                             three lines, if it is within the threshold. The threshold is in SCREEN
   *                             pixels, so in canvas units it is threshold / zoom.
   *   spacingSnap / spacingRun  equal-spacing positions and the equal gaps to mark
   */

  var KINDS = ['start', 'center', 'end'];
  var OTHER = { x: 'y', y: 'x' }, SIZE = { x: 'w', y: 'h' };
  var EPS = 1e-6;

  function linesOf(r, axis) {
    var s = r[axis], len = r[SIZE[axis]];
    return [s, s + len / 2, s + len];
  }

  /** All snap lines of `rects` on one axis, sorted by position. */
  function candidates(rects, axis) {
    var out = [];
    rects.forEach(function (r) {
      linesOf(r, axis).forEach(function (v, k) { out.push({ v: v, kind: KINDS[k], id: r.id }); });
    });
    out.sort(function (a, b) { return a.v - b.v; });
    return out;
  }

  /**
   * Index of the line in sorted `list` closest to v, by binary search (−1 if the list is empty).
   * If `probes` is an array, every index the search looks at is pushed onto it.
   */
  function nearest(list, v, probes) {
    if (!list.length) return -1;
    var lo = 0, hi = list.length; // find the first line at or after v
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (probes) probes.push(mid);
      if (list[mid].v < v) lo = mid + 1; else hi = mid;
    }
    if (lo === 0) return 0;
    if (lo === list.length) return lo - 1;
    return v - list[lo - 1].v <= list[lo].v - v ? lo - 1 : lo; // the one before, or this one
  }

  /** The same answer by checking every line: what binary search saves us from. */
  function nearestLinear(list, v) {
    var best = -1, bd = Infinity;
    for (var i = 0; i < list.length; i++) {
      var d = Math.abs(list[i].v - v);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Best snap on one axis: { d, edge, target } for the smallest |d| within threshold, or null. */
  function snapAxis(edges, list, threshold, find) {
    find = find || nearest;
    var best = null;
    edges.forEach(function (e, k) {
      var i = find(list, e);
      if (i < 0) return;
      var d = list[i].v - e;
      if (Math.abs(d) <= threshold + EPS && (!best || Math.abs(d) < Math.abs(best.d))) best = { d: d, edge: KINDS[k], target: list[i] };
    });
    return best;
  }

  /** Every line in sorted `list` within eps of v. */
  function alignedAt(list, v, eps) {
    eps = eps == null ? EPS : eps;
    var out = [], i = nearest(list, v - eps);
    if (i < 0) return out;
    while (i > 0 && list[i - 1].v >= v - eps) i--;
    for (; i < list.length && list[i].v <= v + eps; i++) if (list[i].v >= v - eps) out.push(list[i]);
    return out;
  }

  function overlap(a0, a1, b0, b1) { return Math.min(a1, b1) - Math.max(a0, b0); }

  /** Layers in the same row (for axis 'x') or column (for 'y') as m: they overlap it on the other axis. */
  function rowOf(m, others, axis) {
    var c = OTHER[axis], cs = SIZE[c];
    return others.filter(function (o) { return o !== m && o.id !== m.id && overlap(o[c], o[c] + o[cs], m[c], m[c] + m[cs]) > 0; });
  }

  function shifted(r, axis, d) {
    var o = { id: r.id, x: r.x, y: r.y, w: r.w, h: r.h };
    o[axis] += d;
    return o;
  }

  /**
   * The run of two or more equal, consecutive gaps along `axis` that touches m, or [].
   * Each marker: { a, b, from, to, gap, c0, c1 } where [c0, c1] is where a and b overlap across the axis.
   */
  function spacingRun(m, others, axis, eps) {
    eps = eps == null ? EPS : eps;
    var S = SIZE[axis], c = OTHER[axis], cs = SIZE[c];
    var row = rowOf(m, others, axis).concat([m]).sort(function (a, b) { return a[axis] - b[axis]; });
    var k = row.indexOf(m), gaps = [], i;
    for (i = 0; i < row.length - 1; i++) gaps.push(row[i + 1][axis] - (row[i][axis] + row[i][S]));
    function run(j) {
      if (j < 0 || j >= gaps.length || gaps[j] < 0) return null;
      var lo = j, hi = j, g = gaps[j];
      while (lo > 0 && gaps[lo - 1] >= 0 && Math.abs(gaps[lo - 1] - g) <= eps) lo--;
      while (hi < gaps.length - 1 && gaps[hi + 1] >= 0 && Math.abs(gaps[hi + 1] - g) <= eps) hi++;
      return hi > lo ? [lo, hi] : null;
    }
    var best = null;
    [run(k - 1), run(k)].forEach(function (r) { if (r && (!best || r[1] - r[0] > best[1] - best[0])) best = r; });
    if (!best) return [];
    var out = [];
    for (i = best[0]; i <= best[1]; i++) {
      var a = row[i], b = row[i + 1];
      var c0 = Math.max(a[c], b[c]), c1 = Math.min(a[c] + a[cs], b[c] + b[cs]);
      if (c0 > c1) { c0 = c1 = (a[c] + a[cs] / 2 + b[c] + b[cs] / 2) / 2; }
      out.push({ a: a.id, b: b.id, from: a[axis] + a[S], to: b[axis], gap: gaps[i], c0: c0, c1: c1 });
    }
    return out;
  }

  /**
   * Positions (of m's start on `axis`) that would repeat a gap already in m's row: for each pair of
   * neighbours a, b with gap g, put m g after b, g before a, or exactly halfway between them.
   */
  function spacingCandidates(m, others, axis) {
    var S = SIZE[axis], out = [];
    var row = rowOf(m, others, axis).sort(function (a, b) { return a[axis] - b[axis]; });
    for (var i = 0; i < row.length - 1; i++) {
      var a = row[i], b = row[i + 1], aEnd = a[axis] + a[S], g = b[axis] - aEnd;
      if (g < 0) continue;
      out.push(b[axis] + b[S] + g);
      out.push(a[axis] - g - m[S]);
      if (g >= m[S]) out.push(aEnd + (g - m[S]) / 2);
    }
    return out;
  }

  /** Nearest equal-spacing position within threshold that really produces equal gaps: { d, pos } or null. */
  function spacingSnap(m, others, axis, threshold) {
    var best = null;
    spacingCandidates(m, others, axis).forEach(function (p) {
      var d = p - m[axis];
      if (Math.abs(d) > threshold + EPS || (best && Math.abs(d) >= Math.abs(best.d))) return;
      if (spacingRun(shifted(m, axis, d), others, axis).length >= 2) best = { d: d, pos: p };
    });
    return best;
  }

  /**
   * Snap a moving rect. opts:
   *   threshold  in screen pixels (default 8)       zoom     screen px per canvas unit (default 1)
   *   frame      the parent frame, also a target    enabled  false turns snapping off
   *   spacing    true to include equal spacing      lists    precomputed candidates {x, y}
   * Returns { x, y, threshold (canvas units), hits: {x, y}, guides: [...], spacing: {x: [...], y: [...]} }.
   */
  function snap(moving, others, opts) {
    opts = opts || {};
    var thr = (opts.threshold == null ? 8 : opts.threshold) / (opts.zoom || 1);
    var res = { x: moving.x, y: moving.y, threshold: thr, hits: { x: null, y: null }, guides: [], spacing: { x: [], y: [] } };
    if (opts.enabled === false) return res;
    var targets = opts.frame ? others.concat([opts.frame]) : others;
    var lists = opts.lists || { x: candidates(targets, 'x'), y: candidates(targets, 'y') };
    ['x', 'y'].forEach(function (axis) {
      var hit = snapAxis(linesOf(moving, axis), lists[axis], thr, opts.find);
      if (opts.spacing) {
        var sp = spacingSnap(moving, others, axis, thr);
        if (sp && (!hit || Math.abs(sp.d) < Math.abs(hit.d))) hit = { d: sp.d, spacing: true };
      }
      if (hit) { res[axis] = moving[axis] + hit.d; res.hits[axis] = hit; }
    });
    var done = { id: moving.id, x: res.x, y: res.y, w: moving.w, h: moving.h };
    ['x', 'y'].forEach(function (axis) {
      linesOf(done, axis).forEach(function (v, k) {
        var at = alignedAt(lists[axis], v);
        if (at.length) res.guides.push({ axis: axis, v: v, edge: KINDS[k], targets: at });
      });
      if (opts.spacing) res.spacing[axis] = spacingRun(done, others, axis);
    });
    return res;
  }

  /** Fraction of pixel (px, py) covered by rect r: what an anti-aliasing rasteriser paints. */
  function coverage(r, px, py) {
    var ox = Math.max(0, Math.min(r.x + r.w, px + 1) - Math.max(r.x, px));
    var oy = Math.max(0, Math.min(r.y + r.h, py + 1) - Math.max(r.y, py));
    return ox * oy;
  }

  /** How many pixels r covers only partly (the soft, grey ones). */
  function partialPixels(r) {
    var n = 0;
    for (var py = Math.floor(r.y); py < Math.ceil(r.y + r.h); py++) {
      for (var px = Math.floor(r.x); px < Math.ceil(r.x + r.w); px++) {
        var cv = coverage(r, px, py);
        if (cv > EPS && cv < 1 - EPS) n++;
      }
    }
    return n;
  }

  var api = {
    linesOf: linesOf, candidates: candidates, nearest: nearest, nearestLinear: nearestLinear,
    snapAxis: snapAxis, alignedAt: alignedAt, rowOf: rowOf, spacingRun: spacingRun,
    spacingCandidates: spacingCandidates, spacingSnap: spacingSnap, snap: snap,
    coverage: coverage, partialPixels: partialPixels
  };

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = api;
    return;
  }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;
  var FONT = '"Libre Franklin", Helvetica, Arial, sans-serif';
  var EDGE_WORDS = { x: { start: 'left', center: 'centre', end: 'right' }, y: { start: 'top', center: 'middle', end: 'bottom' } };

  function fmt(v, digits) {
    var k = Math.pow(10, digits == null ? 1 : digits), r = Math.round(v * k) / k;
    if (r === 0) r = 0;
    return String(r).replace('-', '−');
  }
  function signed(v) { return (v > 0 ? '+' : '') + fmt(v); }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect && w > 0 && h > 0) ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    else ctx.rect(x, y, Math.max(0, w), Math.max(0, h));
  }

  function chip(ctx, text, x, y, bg, fg, opts) {
    opts = opts || {};
    var size = opts.size || 11;
    ctx.save();
    ctx.font = '700 ' + size + 'px ' + FONT;
    var w = Math.ceil(ctx.measureText(text).width) + 10, h = size + 7;
    var bx = opts.align === 'left' ? x : opts.align === 'right' ? x - w : x - w / 2;
    ctx.fillStyle = bg;
    rr(ctx, bx, y - h / 2, w, h, 4);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + w / 2, y + 0.5);
    ctx.restore();
  }

  /** A view maps canvas units to screen pixels: screen = o + world × k. Figures 1–3 use k = 1. */
  var IDENTITY = { ox: 0, oy: 0, k: 1 };
  function sx(v, x) { return v.ox + x * v.k; }
  function sy(v, y) { return v.oy + y * v.k; }

  /**
   * Drag rectangles with mouse, touch or keyboard. Unlike Kit.drag (which drags points), this hit-tests
   * rectangles and hands the figure the *raw* position, so the figure can decide where the rect snaps.
   * opts: onStart(i), onMove(i, rawX, rawY), onEnd(i), order() (draw order), filter(i), toWorld(p), step.
   * Keyboard: Tab to the canvas, [ and ] pick a rectangle, arrows move it (Shift = 10×).
   */
  function dragRects(st, rects, opts) {
    var canvas = st.canvas, api = { active: -1, hover: -1, focused: -1, keyboard: false };
    var off = { x: 0, y: 0 }, focus = opts.initial || 0, kbRaw = null;
    var toWorld = opts.toWorld || function (p) { return p; };
    canvas.style.touchAction = 'none';
    if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '0');
    function pos(e) { var r = canvas.getBoundingClientRect(); return toWorld({ x: e.clientX - r.left, y: e.clientY - r.top }); }
    function can(i) { return !opts.filter || opts.filter(i) !== false; }
    function order() { return opts.order ? opts.order() : rects.map(function (r, i) { return i; }); }
    function hit(p, touch) {
      var ord = order(), pad = touch ? 6 / (opts.scale ? opts.scale() : 1) : 0;
      for (var k = ord.length - 1; k >= 0; k--) {
        var i = ord[k], r = rects[i];
        if (can(i) && p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad) return i;
      }
      return -1;
    }
    canvas.addEventListener('pointerdown', function (e) {
      var p = pos(e), i = hit(p, e.pointerType === 'touch');
      if (i < 0) return;
      e.preventDefault();
      api.active = i;
      api.keyboard = false;
      kbRaw = null;
      focus = i;
      off.x = rects[i].x - p.x;
      off.y = rects[i].y - p.y;
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      if (opts.onStart) opts.onStart(i);
      st.redraw();
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (api.active >= 0) { opts.onMove(api.active, p.x + off.x, p.y + off.y); st.redraw(); return; }
      var hv = hit(p, e.pointerType === 'touch');
      if (hv !== api.hover) { api.hover = hv; canvas.classList.toggle('can-drag', hv >= 0); st.redraw(); }
    });
    function end(e) {
      if (api.active < 0) return;
      var i = api.active;
      api.active = -1;
      canvas.classList.remove('dragging');
      if (e && canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (opts.onEnd) opts.onEnd(i);
      st.redraw();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', function () {
      if (api.active < 0 && api.hover !== -1) { api.hover = -1; canvas.classList.remove('can-drag'); st.redraw(); }
    });
    canvas.addEventListener('focus', function () { api.focused = focus; st.redraw(); });
    canvas.addEventListener('blur', function () {
      api.focused = -1;
      if (api.keyboard && opts.onEnd) opts.onEnd(focus);
      api.keyboard = false;
      kbRaw = null;
      st.redraw();
    });
    canvas.addEventListener('keydown', function (e) {
      var k = e.key, allowed = order().filter(can), step = (e.shiftKey ? 10 : 1) * (opts.step || 1);
      if (!allowed.length) return;
      if (k === ']' || k === 'n' || k === 'N' || k === '[' || k === 'p' || k === 'P') {
        var at = allowed.indexOf(focus), dir = (k === ']' || k === 'n' || k === 'N') ? 1 : -1;
        focus = allowed[(at + dir + allowed.length) % allowed.length];
        if (api.keyboard && opts.onEnd) opts.onEnd(focus);
        api.keyboard = false;
        kbRaw = null;
      } else if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
        if (!can(focus)) focus = allowed[0];
        if (!kbRaw) { kbRaw = { x: rects[focus].x, y: rects[focus].y }; if (opts.onStart) opts.onStart(focus); }
        api.keyboard = true;
        if (k === 'ArrowLeft') kbRaw.x -= step;
        if (k === 'ArrowRight') kbRaw.x += step;
        if (k === 'ArrowUp') kbRaw.y -= step;
        if (k === 'ArrowDown') kbRaw.y += step;
        opts.onMove(focus, kbRaw.x, kbRaw.y);
      } else return;
      e.preventDefault();
      api.focused = focus;
      st.redraw();
    });
    api.isHot = function (i) { return i === api.active || i === api.hover || i === api.focused; };
    api.moving = function () { return api.active >= 0 || api.keyboard; };
    return api;
  }

  /** Lay out rects from fractions of the frame the first time, and keep them proportional on resize. */
  function placer(st, rects, rel, inset) {
    var prev = null;
    function frameOf(w, h) {
      var fw = Math.floor((w - inset * 2) / 2) * 2, fh = Math.floor((h - inset * 2) / 2) * 2;
      return { id: 'Frame', isFrame: true, x: inset, y: inset, w: fw, h: fh };
    }
    return function (w, h) {
      var f = frameOf(w, h);
      if (!prev) {
        rects.forEach(function (r, i) { r.x = Math.round(f.x + rel[i][0] * f.w); r.y = Math.round(f.y + rel[i][1] * f.h); });
      } else if (prev.w !== f.w || prev.h !== f.h) {
        rects.forEach(function (r) {
          r.x = Math.round(f.x + (r.x - prev.x) / prev.w * f.w);
          r.y = Math.round(f.y + (r.y - prev.y) / prev.h * f.h);
        });
      }
      prev = f;
      return f;
    };
  }

  function drawFrame(ctx, f, c) {
    ctx.save();
    ctx.strokeStyle = c.border;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(f.x + 0.5, f.y + 0.5, f.w - 1, f.h - 1);
    ctx.restore();
  }

  function drawRect(ctx, r, c, o, view) {
    view = view || IDENTITY;
    var x = sx(view, r.x), y = sy(view, r.y), w = r.w * view.k, h = r.h * view.k;
    var col = o.subject ? c.accent2 : (o.color || c.accent);
    ctx.save();
    ctx.fillStyle = c.surface;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = o.subject ? c.fillB : c.fillA;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = col;
    ctx.lineWidth = o.hot ? 2.5 : 1.5;
    ctx.strokeRect(x, y, w, h);
    if (o.label !== false && w > 18 && h > 14) {
      ctx.fillStyle = c.text;
      ctx.font = '700 13px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.id, x + w / 2, y + h / 2 + 0.5);
    }
    ctx.restore();
  }

  function cross(ctx, x, y, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x - 3, y - 3); ctx.lineTo(x + 3, y + 3);
    ctx.moveTo(x + 3, y - 3); ctx.lineTo(x - 3, y + 3);
    ctx.stroke();
    ctx.restore();
  }

  /** Red guide lines through everything that lines up, × marks, and the gap to the nearest aligned layer. */
  function drawGuides(ctx, res, subject, byId, c, view) {
    view = view || IDENTITY;
    res.guides.forEach(function (g) {
      var A = g.axis, P = OTHER[A], PS = SIZE[P], inv = [subject], frame = null;
      g.targets.forEach(function (t) {
        var r = byId[t.id];
        if (!r) return;
        if (r.isFrame) frame = r; else if (inv.indexOf(r) < 0) inv.push(r);
      });
      var lo = Infinity, hi = -Infinity;
      (frame ? inv.concat([frame]) : inv).forEach(function (r) { lo = Math.min(lo, r[P]); hi = Math.max(hi, r[P] + r[PS]); });
      function at(v, p) { return A === 'x' ? { x: sx(view, v), y: sy(view, p) } : { x: sx(view, p), y: sy(view, v) }; }
      var a = at(g.v, lo), b = at(g.v, hi);
      if (A === 'x') { a.x = b.x = Math.round(a.x) + 0.5; } else { a.y = b.y = Math.round(a.y) + 0.5; }
      D.line(ctx, a, b, c.danger, 1);
      inv.forEach(function (r) {
        var p1 = at(g.v, r[P]), p2 = at(g.v, r[P] + r[PS]);
        cross(ctx, p1.x, p1.y, c.danger);
        cross(ctx, p2.x, p2.y, c.danger);
      });
      var best = null;
      inv.slice(1).forEach(function (r) {
        var s0, s1;
        if (r[P] + r[PS] <= subject[P]) { s0 = r[P] + r[PS]; s1 = subject[P]; }
        else if (r[P] >= subject[P] + subject[PS]) { s0 = subject[P] + subject[PS]; s1 = r[P]; }
        else return;
        if (!best || s1 - s0 < best[1] - best[0]) best = [s0, s1];
      });
      if (best && (best[1] - best[0]) * view.k > 14) {
        var m = at(g.v, (best[0] + best[1]) / 2);
        chip(ctx, fmt(best[1] - best[0]), m.x, m.y, c.danger, c.surface);
      }
    });
  }

  /** Gap markers along one axis. equal = true draws the pink "=" style. */
  function drawGaps(ctx, marks, axis, c, equal, view) {
    view = view || IDENTITY;
    marks.forEach(function (m) {
      var col = equal ? c.danger : c.muted, mid = (m.c0 + m.c1) / 2, x0, y0, x1, y1;
      if (axis === 'x') { x0 = sx(view, m.from); x1 = sx(view, m.to); y0 = sy(view, m.c0); y1 = sy(view, m.c1); }
      else { y0 = sy(view, m.from); y1 = sy(view, m.to); x0 = sx(view, m.c0); x1 = sx(view, m.c1); }
      if (equal) {
        ctx.save();
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = c.danger;
        ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      if (!equal) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      var p, q;
      if (axis === 'x') {
        p = { x: x0, y: Math.round(sy(view, mid)) + 0.5 }; q = { x: x1, y: p.y };
        ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
        ctx.moveTo(p.x, p.y - 4); ctx.lineTo(p.x, p.y + 4); ctx.moveTo(q.x, q.y - 4); ctx.lineTo(q.x, q.y + 4);
      } else {
        p = { x: Math.round(sx(view, mid)) + 0.5, y: y0 }; q = { x: p.x, y: y1 };
        ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
        ctx.moveTo(p.x - 4, p.y); ctx.lineTo(p.x + 4, p.y); ctx.moveTo(q.x - 4, q.y); ctx.lineTo(q.x + 4, q.y);
      }
      ctx.stroke();
      ctx.restore();
      if (Math.abs(axis === 'x' ? x1 - x0 : y1 - y0) > 4) {
        chip(ctx, (equal ? '= ' : '') + fmt(m.gap), (p.x + q.x) / 2, (p.y + q.y) / 2, equal ? c.danger : c.muted, c.surface);
      }
    });
  }

  /** The nearest neighbours of m in its row (axis 'x') or column ('y'), as gap markers. */
  function neighbourGaps(m, others, axis) {
    var S = SIZE[axis], c = OTHER[axis], cs = SIZE[c], left = null, right = null;
    rowOf(m, others, axis).forEach(function (o) {
      if (o[axis] + o[S] <= m[axis] && (!left || o[axis] + o[S] > left[axis] + left[S])) left = o;
      if (o[axis] >= m[axis] + m[S] && (!right || o[axis] < right[axis])) right = o;
    });
    var out = [];
    [[left, m], [m, right]].forEach(function (pair) {
      var a = pair[0], b = pair[1];
      if (!a || !b) return;
      var c0 = Math.max(a[c], b[c]), c1 = Math.min(a[c] + a[cs], b[c] + b[cs]);
      out.push({ a: a.id, b: b.id, from: a[axis] + a[S], to: b[axis], gap: b[axis] - a[axis] - a[S], c0: c0, c1: c1 });
    });
    return out;
  }

  function describe(res, thrPx) {
    if (!res) return '';
    return ['x', 'y'].map(function (axis) {
      var h = res.hits[axis];
      if (!h) return axis + ': nothing within ' + thrPx + 'px';
      var moved = Math.abs(h.d) < 1e-9 ? ' (already in line)' : ' (moved ' + signed(h.d) + ')';
      if (h.spacing) return axis + ': equal spacing' + moved;
      var tw = h.target.id === 'Frame' ? 'the frame’s ' : h.target.id + '’s ';
      return axis + ': ' + EDGE_WORDS[axis][h.edge] + ' → ' + tw + EDGE_WORDS[axis][h.target.kind] + moved;
    }).join(' · ');
  }

  /**
   * A figure with several draggable rects inside a frame. cfg: { fig, rects, rel, stage, spacing,
   * extra(ctx, w, h, env) for figure-specific layers, read(env) for the readout }.
   */
  function snapFigure(cfg) {
    var ready = false, subject = cfg.subject, res = null, lists = null, frame = null, drag;
    var env = { thr: 8, enabled: true };
    var st = Kit.stage(cfg.fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      D.grid(ctx, w, h);
      frame = place(w, cfg.sceneHeight ? cfg.sceneHeight(h) : h);
      drawFrame(ctx, frame, c);
      env.frame = frame;
      env.subject = cfg.rects[subject];
      env.others = cfg.rects.filter(function (r, i) { return i !== subject; });
      env.res = drag.moving() ? res : null;
      env.drag = drag;
      if (cfg.under) cfg.under(ctx, w, h, env, c);
      order().forEach(function (i) {
        drawRect(ctx, cfg.rects[i], c, { subject: i === subject, hot: drag.isHot(i) });
      });
      var byId = { Frame: frame };
      cfg.rects.forEach(function (r) { byId[r.id] = r; });
      if (env.res) drawGuides(ctx, env.res, env.subject, byId, c);
      if (cfg.over) cfg.over(ctx, w, h, env, c);
      if (cfg.read) cfg.read(env);
    }, cfg.stage);
    var place = placer(st, cfg.rects, cfg.rel, 12);
    function order() {
      var o = [];
      cfg.rects.forEach(function (r, i) { if (i !== subject) o.push(i); });
      o.push(subject);
      return o;
    }
    function others() { return cfg.rects.filter(function (r, i) { return i !== subject; }); }
    drag = dragRects(st, cfg.rects, {
      initial: subject,
      order: order,
      onStart: function (i) {
        subject = i;
        var targets = others().concat([frame]);
        lists = { x: candidates(targets, 'x'), y: candidates(targets, 'y') }; // sorted once per drag
        res = null;
      },
      onMove: function (i, rx, ry) {
        var r = cfg.rects[i];
        rx = Math.round(Math.max(frame.x - r.w / 2, Math.min(frame.x + frame.w - r.w / 2, rx)));
        ry = Math.round(Math.max(frame.y - r.h / 2, Math.min(frame.y + frame.h - r.h / 2, ry)));
        res = snap({ id: r.id, x: rx, y: ry, w: r.w, h: r.h }, others(), {
          threshold: env.thr, enabled: env.enabled, frame: frame, lists: lists, spacing: cfg.spacing
        });
        r.x = res.x;
        r.y = res.y;
      },
      onEnd: function () { st.redraw(); }
    });
    env.st = st;
    env.redraw = function () { st.redraw(); };
    ready = true;
    st.redraw();
    return env;
  }

  /* ---------------- Figure 1: smart guides ---------------- */
  (function () {
    var read = document.getElementById('snap-read');
    var last = null;
    var env = snapFigure({
      fig: document.getElementById('fig-snap'),
      rects: [
        { id: 'A', w: 72, h: 48 }, { id: 'B', w: 56, h: 56 }, { id: 'C', w: 96, h: 40 },
        { id: 'D', w: 48, h: 72 }, { id: 'E', w: 64, h: 44 }
      ],
      rel: [[0.06, 0.1], [0.66, 0.08], [0.1, 0.7], [0.8, 0.5], [0.4, 0.42]],
      subject: 4,
      stage: { aspect: 0.55, minHeight: 300, maxHeight: 420 },
      read: function (e) {
        var t = e.res ? describe(e.res, e.thr) : (e.enabled ? 'Drag a rectangle near the others. Snapping works on x and y separately.' : 'Snapping is off: rectangles go exactly where you drop them.');
        if (t !== last) { read.textContent = t; last = t; }
      }
    });
    Kit.ui.slider(document.getElementById('snap-thr'), function (v) { env.thr = v; env.redraw(); }, function (v) { return v + ' px'; });
    Kit.ui.toggle(document.getElementById('snap-on'), function (v) { env.enabled = v; env.redraw(); });
  })();

  /* ---------------- Figure 2: how the search works ---------------- */
  (function () {
    var read = document.getElementById('search-read');
    var which = 0, last = null, STRIP = 96;
    var env = snapFigure({
      fig: document.getElementById('fig-search'),
      rects: [{ id: 'A', w: 64, h: 44 }, { id: 'B', w: 48, h: 64 }, { id: 'C', w: 88, h: 36 }, { id: 'D', w: 56, h: 48 }],
      rel: [[0.08, 0.12], [0.62, 0.1], [0.2, 0.62], [0.44, 0.36]],
      subject: 3,
      stage: { aspect: 0.62, minHeight: 330, maxHeight: 460 },
      sceneHeight: function (h) { return h - STRIP; },
      under: function (ctx, w, h, e, c) {
        var targets = e.others.concat([e.frame]);
        var lx = candidates(targets, 'x'), ly = candidates(targets, 'y');
        var thr = e.thr, sub = e.subject, top = h - STRIP;
        ctx.save();
        ctx.strokeStyle = c.muted;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        lx.forEach(function (l) { var x = Math.round(l.v) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, top); });
        ly.forEach(function (l) { var y = Math.round(l.v) + 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y); });
        ctx.stroke();
        ctx.restore();
        // Threshold bands around the dragged rect's own lines
        ctx.save();
        ctx.fillStyle = c.danger;
        ctx.globalAlpha = 0.07;
        linesOf(sub, 'x').forEach(function (v) { ctx.fillRect(v - thr, 0, thr * 2, top); });
        linesOf(sub, 'y').forEach(function (v) { ctx.fillRect(0, v - thr, w, thr * 2); });
        ctx.restore();
        // Nearest line for each of its six lines: red if close enough, grey if not
        ['x', 'y'].forEach(function (axis) {
          var list = axis === 'x' ? lx : ly;
          linesOf(sub, axis).forEach(function (v) {
            var i = nearest(list, v);
            if (i < 0) return;
            var near = Math.abs(list[i].v - v) <= thr + 1e-6, p = Math.round(list[i].v) + 0.5;
            ctx.save();
            ctx.strokeStyle = near ? c.danger : c.muted;
            ctx.lineWidth = near ? 1.5 : 1;
            if (!near) ctx.setLineDash([5, 4]);
            ctx.beginPath();
            if (axis === 'x') { ctx.moveTo(p, 0); ctx.lineTo(p, top); } else { ctx.moveTo(0, p); ctx.lineTo(w, p); }
            ctx.stroke();
            ctx.restore();
          });
        });
        e.lx = lx;
      },
      over: function (ctx, w, h, e, c) {
        // The sorted list of x-lines, drawn where they are, and the binary search's probes
        var top = h - STRIP, lx = e.lx, v = linesOf(e.subject, 'x')[which];
        ctx.save();
        ctx.fillStyle = c.surface;
        ctx.fillRect(0, top, w, STRIP);
        ctx.strokeStyle = c.border;
        ctx.beginPath();
        ctx.moveTo(0, top + 0.5);
        ctx.lineTo(w, top + 0.5);
        ctx.stroke();
        ctx.restore();
        D.label(ctx, 'Sorted x-lines', 10, top + 15, { color: c.muted, size: 11 });
        var base = top + STRIP - 12;
        ctx.save();
        ctx.strokeStyle = c.muted;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, base + 0.5);
        ctx.lineTo(w, base + 0.5);
        lx.forEach(function (l) { var x = Math.round(l.v) + 0.5; ctx.moveTo(x, base - 6); ctx.lineTo(x, base + 6); });
        ctx.stroke();
        ctx.restore();
        var probes = [], i = nearest(lx, v, probes);
        var hitIt = i >= 0 && Math.abs(lx[i].v - v) <= e.thr + 1e-6;
        // the value searched for
        ctx.save();
        ctx.fillStyle = c.accent2;
        ctx.beginPath();
        ctx.moveTo(v, base + 1);
        ctx.lineTo(v - 5, base + 9);
        ctx.lineTo(v + 5, base + 9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        // Probe badges: numbered in search order, nudged onto a second row when they would overlap
        var placed = [];
        probes.forEach(function (pi, n) {
          var x = lx[pi].v, row = 0;
          while (placed.some(function (p) { return p.row === row && Math.abs(p.x - x) < 18; }) && row < 2) row++;
          placed.push({ x: x, row: row });
          var y = top + 30 + row * 16;
          ctx.save();
          ctx.strokeStyle = c.accent;
          ctx.globalAlpha = 0.6;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, y + 8);
          ctx.lineTo(Math.round(x) + 0.5, base - 6);
          ctx.stroke();
          ctx.restore();
          chip(ctx, String(n + 1), x, y, c.accent, c.surface, { size: 10 });
        });
        if (i >= 0) {
          ctx.save();
          ctx.strokeStyle = hitIt ? c.danger : c.muted;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(Math.round(lx[i].v) + 0.5, base - 8);
          ctx.lineTo(Math.round(lx[i].v) + 0.5, base + 8);
          ctx.stroke();
          ctx.restore();
        }
        e.search = { n: lx.length, probes: probes.length, v: v, near: i >= 0 ? lx[i] : null, hit: hitIt };
      },
      read: function (e) {
        var s = e.search;
        if (!s) return;
        var word = ['left edge', 'centre', 'right edge'][which];
        var t = s.n + ' sorted x-lines. Searching for the ' + word + ' (x = ' + fmt(s.v) + ') took ' + s.probes + ' looks; a linear scan takes ' + s.n + '. ';
        var dist = Math.abs(s.near ? s.near.v - s.v : 0);
        if (s.near) t += 'Nearest line: x = ' + fmt(s.near.v) + (dist < 1e-9 ? ', exactly in line.' : ', ' + fmt(dist) + 'px away, ' + (s.hit ? 'inside' : 'outside') + ' the ' + e.thr + 'px threshold.');
        if (t !== last) { read.textContent = t; last = t; }
      }
    });
    Kit.ui.segmented(document.getElementById('search-edge'), function (v) { which = +v; env.redraw(); });
    Kit.ui.slider(document.getElementById('search-thr'), function (v) { env.thr = v; env.redraw(); }, function (v) { return v + ' px'; });
  })();

  /* ---------------- Figure 3: equal spacing ---------------- */
  (function () {
    var read = document.getElementById('space-read');
    var last = null;
    snapFigure({
      fig: document.getElementById('fig-space'),
      rects: [{ id: 'A', w: 56, h: 48 }, { id: 'B', w: 56, h: 48 }, { id: 'C', w: 56, h: 48 }],
      rel: [[0.04, 0.3], [0.36, 0.3], [0.72, 0.58]],
      subject: 2,
      spacing: true,
      stage: { aspect: 0.42, minHeight: 250, maxHeight: 340 },
      over: function (ctx, w, h, e, c) {
        var shown = false;
        ['x', 'y'].forEach(function (axis) {
          var run = spacingRun(e.subject, e.others, axis);
          if (run.length) { drawGaps(ctx, run, axis, c, true); shown = true; }
        });
        if (!shown) drawGaps(ctx, neighbourGaps(e.subject, e.others, 'x'), 'x', c, false);
        var runX = spacingRun(e.subject, e.others, 'x'), runY = spacingRun(e.subject, e.others, 'y');
        var t;
        if (runX.length || runY.length) {
          var run = runX.length ? runX : runY;
          t = 'Equal spacing: ' + run.map(function (m) { return fmt(m.gap); }).join(' = ') + (runX.length ? ' across.' : ' down.');
        } else {
          var g = neighbourGaps(e.subject, e.others, 'x');
          t = g.length ? 'Gaps next to ' + e.subject.id + ': ' + g.map(function (m) { return fmt(m.gap); }).join(' and ') + '. Not equal yet.' : 'Drag a rectangle into the row of the other two.';
        }
        if (t !== last) { read.textContent = t; last = t; }
      }
    });
  })();

  /* ---------------- Figure 4: zoom ---------------- */
  (function () {
    var fig = document.getElementById('fig-zoom');
    var read = document.getElementById('zoom-read');
    var THR = 8, ready = false, zoom = 1, res = null, last = null;
    var T = { id: 'A', x: 0, y: 0, w: 80, h: 56 };
    var Mv = { id: 'B', x: 96, y: 4, w: 48, h: 48 };
    var rects = [T, Mv], lists = { x: candidates([T], 'x'), y: candidates([T], 'y') };
    var ANCHOR = { x: 80, y: 28 };
    function view(w, h) { return { ox: Math.round(w * 0.42) - ANCHOR.x * zoom, oy: Math.round(h * 0.52) - ANCHOR.y * zoom, k: zoom }; }
    var V = view(600, 300), drag;

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      V = view(w, h);
      D.grid(ctx, w, h);
      if (zoom >= 6) { // pixel grid: one line per canvas unit
        ctx.save();
        ctx.strokeStyle = c.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (var gx = Math.ceil(-V.ox / zoom); sx(V, gx) < w; gx++) { var px = Math.round(sx(V, gx)) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, h); }
        for (var gy = Math.ceil(-V.oy / zoom); sy(V, gy) < h; gy++) { var py = Math.round(sy(V, gy)) + 0.5; ctx.moveTo(0, py); ctx.lineTo(w, py); }
        ctx.stroke();
        ctx.restore();
      }
      // A's snap lines with their threshold bands: always 2 × 8 screen pixels wide
      ctx.save();
      ctx.fillStyle = c.danger;
      ctx.globalAlpha = 0.1;
      lists.x.forEach(function (l) { ctx.fillRect(sx(V, l.v) - THR, 0, THR * 2, h); });
      lists.y.forEach(function (l) { ctx.fillRect(0, sy(V, l.v) - THR, w, THR * 2); });
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = c.danger;
      ctx.globalAlpha = 0.35;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      lists.x.forEach(function (l) { var x = Math.round(sx(V, l.v)) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, h); });
      lists.y.forEach(function (l) { var y = Math.round(sy(V, l.v)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(w, y); });
      ctx.stroke();
      ctx.restore();
      drawRect(ctx, T, c, {}, V);
      drawRect(ctx, Mv, c, { subject: true, hot: drag.isHot(1) }, V);
      if (drag.moving() && res) drawGuides(ctx, res, Mv, { A: T, B: Mv }, c, V);
      // Ruler in canvas units
      var steps = [1, 2, 5, 10, 20, 50, 100, 200, 500], step = steps[0];
      for (var si = 0; si < steps.length; si++) { step = steps[si]; if (step * zoom >= 46) break; }
      ctx.save();
      ctx.fillStyle = c.surface;
      ctx.globalAlpha = 0.92;
      ctx.fillRect(0, 0, w, 22);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = c.muted;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 21.5);
      ctx.lineTo(w, 21.5);
      for (var t = Math.ceil(-V.ox / zoom / step) * step; sx(V, t) < w; t += step) {
        var tx = Math.round(sx(V, t)) + 0.5;
        ctx.moveTo(tx, 14);
        ctx.lineTo(tx, 22);
        D.label(ctx, fmt(t), tx + 3, 12, { color: c.muted, size: 10, weight: 600 });
      }
      ctx.stroke();
      ctx.restore();
      // Badge on A's right edge band
      var bx = sx(V, T.x + T.w);
      chip(ctx, '±' + THR + ' px = ±' + fmt(THR / zoom, 2) + ' units', bx, 36, c.danger, c.surface);
      // Inset chart: threshold in canvas units against zoom
      var cw = Math.min(150, w * 0.42), chh = 84, cx0 = w - cw - 10, cy0 = h - chh - 10;
      ctx.save();
      ctx.fillStyle = c.surface;
      ctx.strokeStyle = c.border;
      rr(ctx, cx0, cy0, cw, chh, 8);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      var px0 = cx0 + 10, px1 = cx0 + cw - 10, py0 = cy0 + 22, py1 = cy0 + chh - 16;
      function gxz(z) { return px0 + (Math.log(z) / Math.LN2 + 2) / 5 * (px1 - px0); }
      function gyu(u) { return py1 - u / (THR * 4) * (py1 - py0); }
      var curve = [];
      for (var zi = 0; zi <= 60; zi++) { var z = Math.pow(2, -2 + zi / 12); curve.push({ x: gxz(z), y: gyu(THR / z) }); }
      D.polyline(ctx, curve, c.accent, 2);
      D.handle(ctx, { x: gxz(zoom), y: gyu(THR / zoom) }, { kind: 'dot', r: 4, color: c.accent2 });
      D.label(ctx, 'units = ' + THR + ' ÷ zoom', cx0 + 10, cy0 + 15, { color: c.muted, size: 10 });
      D.label(ctx, '25%', px0, cy0 + chh - 4, { color: c.muted, size: 9, weight: 600 });
      D.label(ctx, '800%', px1, cy0 + chh - 4, { color: c.muted, size: 9, weight: 600, align: 'right' });
      var tline = 'Zoom ' + Math.round(zoom * 100) + '%: the ' + THR + 'px threshold is ' + fmt(THR / zoom, 2) + ' canvas units. ';
      if (drag.moving() && res) tline += res.hits.x || res.hits.y ? 'Snapped.' : 'Not close enough to snap.';
      else tline += 'Drag B toward A’s lines.';
      if (tline !== last) { read.textContent = tline; last = tline; }
    }, { aspect: 0.5, minHeight: 280, maxHeight: 400 });

    drag = dragRects(st, rects, {
      initial: 1,
      filter: function (i) { return i === 1; },
      toWorld: function (p) { return { x: (p.x - V.ox) / V.k, y: (p.y - V.oy) / V.k }; },
      scale: function () { return V.k; },
      onStart: function () { res = null; },
      onMove: function (i, rx, ry) {
        res = snap({ id: 'B', x: Math.round(rx), y: Math.round(ry), w: Mv.w, h: Mv.h }, [T], { threshold: THR, zoom: zoom, lists: lists });
        Mv.x = res.x;
        Mv.y = res.y;
      },
      onEnd: function () { st.redraw(); }
    });
    Kit.ui.slider(document.getElementById('zoom-z'), function (v) { zoom = Math.pow(2, v); st.redraw(); }, function (v) { return Math.round(Math.pow(2, v) * 100) + '%'; });
    document.getElementById('zoom-reset').addEventListener('click', function () { Mv.x = 96; Mv.y = 4; res = null; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 5: whole pixels ---------------- */
  (function () {
    var fig = document.getElementById('fig-pixel');
    var read = document.getElementById('pixel-read');
    var ready = false, round = false, cell = 20, last = null;
    var raw = { id: 'R', x: 4.3, y: 2.6, w: 9, h: 5 };
    var shown = { id: 'R', x: 0, y: 0, w: 9, h: 5 };
    var V = { ox: 0, oy: 0, k: 20 }, drag;
    function update() {
      shown.x = round ? Math.round(raw.x) : raw.x;
      shown.y = round ? Math.round(raw.y) : raw.y;
    }
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      cell = Math.max(14, Math.min(34, Math.floor(w / 22)));
      var cols = Math.floor(w / cell), rows = Math.floor(h / cell);
      V = { ox: Math.floor((w - cols * cell) / 2), oy: Math.floor((h - rows * cell) / 2), k: cell };
      raw.x = Math.max(-2, Math.min(cols - raw.w + 2, raw.x));
      raw.y = Math.max(-2, Math.min(rows - raw.h + 2, raw.y));
      update();
      ctx.fillStyle = c.bg;
      ctx.fillRect(0, 0, w, h);
      // Each pixel painted with the share of it the rectangle covers
      ctx.save();
      ctx.fillStyle = c.ink;
      var partial = 0, sample = null;
      for (var py = 0; py < rows; py++) {
        for (var px = 0; px < cols; px++) {
          var cv = coverage(shown, px, py);
          if (cv <= 1e-6) continue;
          if (cv < 1 - 1e-6) {
            partial++;
            if (!sample && py === Math.floor(shown.y + shown.h / 2) && px === Math.floor(shown.x)) sample = { px: px, py: py, cv: cv };
          }
          ctx.globalAlpha = cv * 0.9;
          ctx.fillRect(sx(V, px), sy(V, py), cell, cell);
        }
      }
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var gx = 0; gx <= cols; gx++) { ctx.moveTo(sx(V, gx) + 0.5, V.oy); ctx.lineTo(sx(V, gx) + 0.5, sy(V, rows)); }
      for (var gy = 0; gy <= rows; gy++) { ctx.moveTo(V.ox, sy(V, gy) + 0.5); ctx.lineTo(sx(V, cols), sy(V, gy) + 0.5); }
      ctx.stroke();
      ctx.restore();
      // The geometric rectangle
      ctx.save();
      ctx.strokeStyle = c.accent2;
      ctx.lineWidth = drag.isHot(0) ? 3 : 2;
      ctx.strokeRect(sx(V, shown.x), sy(V, shown.y), shown.w * cell, shown.h * cell);
      ctx.restore();
      if (sample) chip(ctx, Math.round(sample.cv * 100) + '%', sx(V, sample.px + 0.5), sy(V, sample.py + 0.5), c.accent2, c.surface, { size: 10 });
      var t = 'x = ' + fmt(shown.x, 2) + ', y = ' + fmt(shown.y, 2) + ': ' + (partial ? partial + ' pixels are only partly covered, so they’re painted grey and the edges look soft.' : 'every pixel is either fully covered or empty, so the edges are crisp.');
      if (t !== last) { read.textContent = t; last = t; }
    }, { aspect: 0.42, minHeight: 220, maxHeight: 320 });

    drag = dragRects(st, [shown], {
      toWorld: function (p) { return { x: (p.x - V.ox) / V.k, y: (p.y - V.oy) / V.k }; },
      scale: function () { return V.k; },
      step: 0.1,
      onStart: function () { raw.x = shown.x; raw.y = shown.y; },
      onMove: function (i, rx, ry) { raw.x = rx; raw.y = ry; update(); }
    });
    Kit.ui.toggle(document.getElementById('pixel-round'), function (v) { round = v; update(); st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Challenge: slot C into the row ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var THR = 8, ready = false, res = null, lists = null, frame = null, prev = null, last = null, drag;
    // All three are 56 tall and B sits 14px lower than A. Then every way C could snap to B (top, middle
    // or bottom against any of B's lines) is at least 14px from A's top, so the right spot has room
    // around it. The slot between A and B is off-centre, so its equal-spacing position never competes
    // with the frame's centre line.
    var A = { id: 'A', x: 0, y: 0, w: 64, h: 56 }, B = { id: 'B', x: 0, y: 0, w: 72, h: 56 }, Cr = { id: 'C', x: 0, y: 0, w: 56, h: 56 };
    var rects = [A, B, Cr];

    /** A and B are pinned to the frame. C keeps its place proportionally when the canvas resizes. */
    function place(w, h) {
      var f = { id: 'Frame', isFrame: true, x: 12, y: 12, w: Math.floor((w - 24) / 2) * 2, h: Math.floor((h - 24) / 2) * 2 };
      A.x = f.x + Math.round(f.w * 0.04); A.y = f.y + Math.round(f.h * 0.16);
      B.x = f.x + Math.round(f.w * 0.6); B.y = A.y + 14;
      if (!prev) {
        Cr.x = f.x + Math.round(f.w * 0.7); Cr.y = f.y + Math.round(f.h * 0.6);
      } else if (prev.w !== f.w || prev.h !== f.h) {
        Cr.x = Math.round(f.x + (Cr.x - prev.x) / prev.w * f.w);
        Cr.y = Math.round(f.y + (Cr.y - prev.y) / prev.h * f.h);
      }
      prev = f;
      return f;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      D.grid(ctx, w, h);
      frame = place(w, h);
      drawFrame(ctx, frame, c);
      // The target line: A's top, carried across the row.
      var ty = Math.round(A.y) + 0.5;
      D.line(ctx, { x: A.x, y: ty }, { x: B.x + B.w, y: ty }, c.accent4, 1.5, [6, 4]);
      D.label(ctx, 'A’s top', B.x + B.w, A.y - 7, { align: 'right', size: 11, color: c.accent4 });
      drawRect(ctx, A, c, {});
      drawRect(ctx, B, c, {});
      drawRect(ctx, Cr, c, { subject: true, hot: drag.isHot(2) });
      if (drag.moving() && res) drawGuides(ctx, res, Cr, { Frame: frame, A: A, B: B, C: Cr }, c);
      var run = spacingRun(Cr, [A, B], 'x');
      if (run.length) drawGaps(ctx, run, 'x', c, true);
      else drawGaps(ctx, neighbourGaps(Cr, [A, B], 'x'), 'x', c, false);

      var gl = Cr.x - (A.x + A.w), gr = B.x - (Cr.x + Cr.w), dy = Cr.y - A.y, t;
      if (gl < 0 || gr < 0) {
        t = 'Drag C into the gap between A and B.';
      } else {
        var equal = Math.abs(gl - gr) < 0.01, inLine = Math.abs(dy) < 0.01;
        if (equal && inLine) {
          t = 'Equal gaps of ' + fmt(gl) + ', and C’s top is in line with A’s. Spot on.';
          if (window.Site) Site.solve('snapping-1');
        } else {
          t = (equal ? 'Gaps equal (' + fmt(gl) + ' = ' + fmt(gr) + ')' : 'Gaps ' + fmt(gl) + ' and ' + fmt(gr) + ': ' + fmt(Math.abs(gl - gr)) + 'px apart') +
            ' · ' + (inLine ? 'tops in line' : 'C’s top is ' + fmt(Math.abs(dy)) + 'px ' + (dy > 0 ? 'below' : 'above') + ' A’s');
        }
      }
      if (t !== last) { out.textContent = t; last = t; }
    }, { aspect: 0.42, minHeight: 240, maxHeight: 320 });

    drag = dragRects(st, rects, {
      initial: 2,
      filter: function (i) { return i === 2; },
      onStart: function () {
        if (!frame) frame = place(st.w, st.h);
        var targets = [A, B, frame];
        lists = { x: candidates(targets, 'x'), y: candidates(targets, 'y') }; // sorted once per drag
        res = null;
      },
      onMove: function (i, rx, ry) {
        rx = Math.round(Math.max(frame.x - Cr.w / 2, Math.min(frame.x + frame.w - Cr.w / 2, rx)));
        ry = Math.round(Math.max(frame.y - Cr.h / 2, Math.min(frame.y + frame.h - Cr.h / 2, ry)));
        res = snap({ id: 'C', x: rx, y: ry, w: Cr.w, h: Cr.h }, [A, B], { threshold: THR, frame: frame, lists: lists, spacing: true });
        Cr.x = res.x;
        Cr.y = res.y;
      },
      onEnd: function () { st.redraw(); }
    });
    ready = true;
    st.redraw();
  })();
})();
