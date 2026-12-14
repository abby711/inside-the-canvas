/*
 * Inside the Canvas · shared toolkit for the interactive figures.
 * No dependencies. Exposes a single global: window.Kit
 *
 *   Kit.stage(canvas, draw, opts)    → crisp, responsive canvas (handles devicePixelRatio + resizing)
 *   Kit.drag(stage, points, opts)    → draggable points with mouse, touch and keyboard
 *   Kit.colors()                     → palette read from CSS variables (follows light/dark theme)
 *   Kit.draw.*                       → drawing helpers (grid, handle, line, label, arrow…)
 *   Kit.math.*                       → vectors, lerp, Bézier evaluation/splitting/flattening, intersections
 *   Kit.ui.*                         → small helpers for sliders, toggles, segmented controls, readouts
 *   Kit.onTheme(fn)                  → call fn when the colour scheme flips
 *   Kit.prefersReducedMotion          → boolean
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Colours                                                             */
  /* ------------------------------------------------------------------ */

  var NAMES = ['bg', 'surface', 'text', 'muted', 'border', 'grid', 'ink', 'accent', 'accent2', 'accent3', 'accent4', 'danger', 'fillA', 'fillB'];
  var cache = null;

  function colors() {
    if (cache) return cache;
    var cs = getComputedStyle(document.documentElement);
    cache = {};
    NAMES.forEach(function (n) { cache[n] = cs.getPropertyValue('--' + n).trim() || '#888'; });
    return cache;
  }

  var themeListeners = [];
  function onTheme(fn) { themeListeners.push(fn); }
  if (window.matchMedia) {
    var mq = matchMedia('(prefers-color-scheme: dark)');
    var flip = function () { cache = null; themeListeners.forEach(function (f) { f(); }); };
    if (mq.addEventListener) mq.addEventListener('change', flip); else if (mq.addListener) mq.addListener(flip);
  }

  var prefersReducedMotion = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  /* ------------------------------------------------------------------ */
  /* Stage: a canvas that stays sharp and fills its container's width    */
  /* ------------------------------------------------------------------ */

  /**
   * @param {HTMLCanvasElement} canvas  Canvas inside a .figure. Its CSS height comes from opts.height
   *                                     (number, px) or opts.aspect (height = width * aspect).
   * @param {(ctx: CanvasRenderingContext2D, w: number, h: number, stage: object) => void} draw
   *        Called on every redraw with a context already scaled to CSS pixels.
   * @param {{height?: number, aspect?: number, minHeight?: number, maxHeight?: number}} [opts]
   */
  function stage(canvas, draw, opts) {
    opts = opts || {};
    var ctx = canvas.getContext('2d');
    var s = { canvas: canvas, ctx: ctx, w: 0, h: 0, dpr: 1, redraw: null, onResize: null };
    var pending = false;

    function size() {
      var w = canvas.parentElement.clientWidth;
      var h = opts.height || Math.round(w * (opts.aspect || 0.6));
      if (opts.minHeight) h = Math.max(h, opts.minHeight);
      if (opts.maxHeight) h = Math.min(h, opts.maxHeight);
      var dpr = Math.min(window.devicePixelRatio || 1, 3);
      var changed = w !== s.w || h !== s.h || dpr !== s.dpr;
      s.w = w; s.h = h; s.dpr = dpr;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (changed && s.onResize) s.onResize(w, h);
    }

    function render() {
      pending = false;
      ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
      ctx.clearRect(0, 0, s.w, s.h);
      draw(ctx, s.w, s.h, s);
    }

    s.redraw = function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(render);
    };
    s.redrawNow = render;

    size();
    if (window.ResizeObserver) {
      new ResizeObserver(function () { size(); render(); }).observe(canvas.parentElement);
    } else {
      window.addEventListener('resize', function () { size(); render(); });
    }
    onTheme(s.redraw);
    // First paint happens on the next frame, so callers can finish setting up their state
    // (points, drag handlers…) after Kit.stage() returns.
    s.redraw();
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Dragging points                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Makes points draggable. Points are plain objects {x, y} in CSS pixels, mutated in place.
   * @param {object} st       A stage from Kit.stage.
   * @param {Array<{x:number,y:number}>|(() => Array)} points  Array, or a function returning the current array.
   * @param {object} [opts]
   *   radius   hit radius in px (default 16; touch gets 24)
   *   onDrag(point, index, dx, dy)  called after each move (return nothing). Use for linked points.
   *   onStart(point, index) / onEnd(point, index)
   *   constrain(point, index)       clamp or snap a point after it moves
   *   filter(point, index)          return false to make a point not draggable
   * Keyboard: Tab focuses the canvas, [ and ] (or N/P) cycle points, arrow keys nudge (Shift = 10px).
   */
  function drag(st, points, opts) {
    opts = opts || {};
    var canvas = st.canvas;
    var get = typeof points === 'function' ? points : function () { return points; };
    var active = -1;
    var hover = -1;
    var focusIndex = 0;
    var offset = { x: 0, y: 0 };
    var api = { hover: -1, active: -1, focused: -1 };

    // Let people scroll the page by swiping over a figure, except when the touch starts on a point.
    canvas.style.touchAction = 'pan-y pinch-zoom';
    canvas.addEventListener('touchstart', function (e) {
      var t = e.touches[0];
      if (!t) return;
      var r = canvas.getBoundingClientRect();
      if (hit({ x: t.clientX - r.left, y: t.clientY - r.top }, true) >= 0) e.preventDefault();
    }, { passive: false });
    if (!canvas.hasAttribute('tabindex')) canvas.setAttribute('tabindex', '0');

    function pos(e) {
      var r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    function hit(p, touch) {
      var pts = get();
      var rad = opts.radius || (touch ? 24 : 16);
      var best = -1, bestD = rad * rad;
      for (var i = pts.length - 1; i >= 0; i--) {
        if (opts.filter && opts.filter(pts[i], i) === false) continue;
        var dx = pts[i].x - p.x, dy = pts[i].y - p.y, d = dx * dx + dy * dy;
        if (d <= bestD) { best = i; bestD = d; }
      }
      return best;
    }

    function clamp(pt) {
      pt.x = Math.max(4, Math.min(st.w - 4, pt.x));
      pt.y = Math.max(4, Math.min(st.h - 4, pt.y));
    }

    function move(i, x, y) {
      var pts = get();
      var pt = pts[i];
      var dx = x - pt.x, dy = y - pt.y;
      pt.x = x; pt.y = y;
      clamp(pt);
      if (opts.constrain) opts.constrain(pt, i);
      if (opts.onDrag) opts.onDrag(pt, i, dx, dy);
      st.redraw();
    }

    canvas.addEventListener('pointerdown', function (e) {
      var p = pos(e);
      var i = hit(p, e.pointerType === 'touch');
      if (i < 0) return;
      e.preventDefault();
      active = i; api.active = i; focusIndex = i;
      var pt = get()[i];
      offset.x = pt.x - p.x; offset.y = pt.y - p.y;
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      if (opts.onStart) opts.onStart(pt, i);
      st.redraw();
    });

    canvas.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (active >= 0) {
        move(active, p.x + offset.x, p.y + offset.y);
        return;
      }
      var h = hit(p, e.pointerType === 'touch');
      if (h !== hover) {
        hover = h; api.hover = h;
        canvas.classList.toggle('can-drag', h >= 0);
        st.redraw();
      }
    });

    function end(e) {
      if (active < 0) return;
      var i = active;
      active = -1; api.active = -1;
      canvas.classList.remove('dragging');
      if (e && canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (opts.onEnd) opts.onEnd(get()[i], i);
      st.redraw();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', function () {
      if (active < 0 && hover !== -1) { hover = -1; api.hover = -1; canvas.classList.remove('can-drag'); st.redraw(); }
    });

    // Keyboard access
    canvas.addEventListener('focus', function () { api.focused = focusIndex; st.redraw(); });
    canvas.addEventListener('blur', function () { api.focused = -1; st.redraw(); });
    canvas.addEventListener('keydown', function (e) {
      var pts = get();
      if (!pts.length) return;
      var step = e.shiftKey ? 10 : 1;
      var k = e.key;
      if (k === ']' || k === 'n' || k === 'N') { focusIndex = (focusIndex + 1) % pts.length; }
      else if (k === '[' || k === 'p' || k === 'P') { focusIndex = (focusIndex - 1 + pts.length) % pts.length; }
      else if (k === 'ArrowLeft') move(focusIndex, pts[focusIndex].x - step, pts[focusIndex].y);
      else if (k === 'ArrowRight') move(focusIndex, pts[focusIndex].x + step, pts[focusIndex].y);
      else if (k === 'ArrowUp') move(focusIndex, pts[focusIndex].x, pts[focusIndex].y - step);
      else if (k === 'ArrowDown') move(focusIndex, pts[focusIndex].x, pts[focusIndex].y + step);
      else return;
      e.preventDefault();
      api.focused = focusIndex;
      st.redraw();
    });

    /** True if point i should be drawn highlighted (hovered, dragged or keyboard-focused). */
    api.isHot = function (i) { return i === active || i === hover || i === api.focused; };
    return api;
  }

  /* ------------------------------------------------------------------ */
  /* Maths                                                               */
  /* ------------------------------------------------------------------ */

  var M = {};
  M.lerp = function (a, b, t) { return a + (b - a) * t; };
  M.lerpP = function (p, q, t) { return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }; };
  M.add = function (p, q) { return { x: p.x + q.x, y: p.y + q.y }; };
  M.sub = function (p, q) { return { x: p.x - q.x, y: p.y - q.y }; };
  M.scale = function (p, k) { return { x: p.x * k, y: p.y * k }; };
  M.len = function (p) { return Math.hypot(p.x, p.y); };
  M.dist = function (p, q) { return Math.hypot(p.x - q.x, p.y - q.y); };
  M.norm = function (p) { var l = Math.hypot(p.x, p.y) || 1; return { x: p.x / l, y: p.y / l }; };
  M.perp = function (p) { return { x: -p.y, y: p.x }; };
  M.dot = function (p, q) { return p.x * q.x + p.y * q.y; };
  M.cross = function (p, q) { return p.x * q.y - p.y * q.x; };
  M.clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };
  M.round = function (v, d) { var k = Math.pow(10, d || 0); return Math.round(v * k) / k; };

  /** Point on a Bézier of any degree (array of control points) at t, via de Casteljau. */
  M.bezier = function (pts, t) {
    var a = pts.slice();
    while (a.length > 1) {
      var b = [];
      for (var i = 0; i < a.length - 1; i++) b.push(M.lerpP(a[i], a[i + 1], t));
      a = b;
    }
    return a[0];
  };

  /** All intermediate levels of de Casteljau's construction: [[P0..Pn], [n points], …, [B(t)]]. */
  M.casteljau = function (pts, t) {
    var levels = [pts.slice()];
    var a = pts.slice();
    while (a.length > 1) {
      var b = [];
      for (var i = 0; i < a.length - 1; i++) b.push(M.lerpP(a[i], a[i + 1], t));
      levels.push(b);
      a = b;
    }
    return levels;
  };

  /** Split a Bézier at t into two Béziers of the same degree. */
  M.split = function (pts, t) {
    var lv = M.casteljau(pts, t);
    return [lv.map(function (l) { return l[0]; }), lv.map(function (l) { return l[l.length - 1]; }).reverse()];
  };

  /** Derivative (tangent vector) of a cubic at t. */
  M.cubicTangent = function (p0, p1, p2, p3, t) {
    var u = 1 - t;
    return {
      x: 3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
      y: 3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y)
    };
  };

  /** Uniformly sample a Bézier into n+1 points. */
  M.sample = function (pts, n) {
    var out = [];
    for (var i = 0; i <= n; i++) out.push(M.bezier(pts, i / n));
    return out;
  };

  /** Adaptive flattening (recursive subdivision) to within `tol` px. Returns points including both ends. */
  M.flatten = function (pts, tol, out, depth) {
    out = out || [pts[0]];
    depth = depth || 0;
    var first = pts[0], last = pts[pts.length - 1];
    var flat = true;
    for (var i = 1; i < pts.length - 1; i++) {
      if (M.distToSegment(pts[i], first, last) > tol) { flat = false; break; }
    }
    if (flat || depth > 16) { out.push(last); return out; }
    var halves = M.split(pts, 0.5);
    M.flatten(halves[0], tol, out, depth + 1);
    M.flatten(halves[1], tol, out, depth + 1);
    return out;
  };

  M.distToSegment = function (p, a, b) {
    var ab = M.sub(b, a), ap = M.sub(p, a);
    var l2 = M.dot(ab, ab);
    var t = l2 ? M.clamp(M.dot(ap, ab) / l2, 0, 1) : 0;
    return M.dist(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
  };

  /** Intersection of segments ab and cd → {x, y, t, u} or null. */
  M.segIntersect = function (a, b, c, d) {
    var r = M.sub(b, a), s = M.sub(d, c);
    var den = M.cross(r, s);
    if (Math.abs(den) < 1e-12) return null;
    var qp = M.sub(c, a);
    var t = M.cross(qp, s) / den, u = M.cross(qp, r) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return { x: a.x + r.x * t, y: a.y + r.y * t, t: t, u: u };
  };

  /** Signed area of a polygon (positive = clockwise in screen coordinates, y down). */
  M.area = function (poly) {
    var a = 0;
    for (var i = 0, n = poly.length; i < n; i++) {
      var p = poly[i], q = poly[(i + 1) % n];
      a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
  };

  /** Winding number of point p with respect to a closed polygon (y-down screen space). */
  M.winding = function (p, poly) {
    var w = 0;
    for (var i = 0, n = poly.length; i < n; i++) {
      var a = poly[i], b = poly[(i + 1) % n];
      if (a.y <= p.y) {
        if (b.y > p.y && M.cross(M.sub(b, a), M.sub(p, a)) > 0) w++;
      } else if (b.y <= p.y && M.cross(M.sub(b, a), M.sub(p, a)) < 0) w--;
    }
    return w;
  };

  /* ------------------------------------------------------------------ */
  /* Drawing helpers                                                     */
  /* ------------------------------------------------------------------ */

  var D = {};

  /** Light dotted grid like a design-tool canvas. */
  D.grid = function (ctx, w, h, step) {
    var c = colors();
    step = step || 24;
    ctx.save();
    ctx.fillStyle = c.grid;
    for (var x = step / 2; x < w; x += step) {
      for (var y = step / 2; y < h; y += step) ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
    }
    ctx.restore();
  };

  D.line = function (ctx, a, b, color, width, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1.5;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  };

  D.polyline = function (ctx, pts, color, width, close, dash) {
    if (!pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    if (close) ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  /** A point marker. kind: 'anchor' (square), 'handle' (circle), 'dot' (small filled). */
  D.handle = function (ctx, p, opts) {
    opts = opts || {};
    var c = colors();
    var hot = !!opts.hot;
    var r = (opts.r || (opts.kind === 'dot' ? 4 : 6)) + (hot ? 2 : 0);
    ctx.save();
    if (hot) {
      ctx.fillStyle = opts.color || c.accent;
      ctx.globalAlpha = 0.18;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + 8, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = opts.color || c.accent;
    ctx.fillStyle = opts.kind === 'dot' ? (opts.color || c.accent) : c.surface;
    ctx.beginPath();
    if (opts.kind === 'anchor') ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
    else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    if (opts.label) D.label(ctx, opts.label, p.x + r + 6, p.y - r - 4, { color: opts.labelColor || c.muted });
  };

  /** Small text label. align: 'left' | 'center' | 'right'. */
  D.label = function (ctx, text, x, y, opts) {
    opts = opts || {};
    var c = colors();
    ctx.save();
    ctx.font = (opts.weight || 600) + ' ' + (opts.size || 12) + 'px ' + (opts.mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : '"Libre Franklin", Helvetica, Arial, sans-serif');
    ctx.textAlign = opts.align || 'left';
    ctx.textBaseline = opts.baseline || 'alphabetic';
    if (opts.bg) {
      var m = ctx.measureText(text);
      var pad = 4, wdt = m.width + pad * 2, hgt = (opts.size || 12) + pad * 2;
      var bx = opts.align === 'center' ? x - wdt / 2 : opts.align === 'right' ? x - wdt + pad : x - pad;
      ctx.fillStyle = opts.bg;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(bx, y - (opts.size || 12) - pad + 2, wdt, hgt, 4); else ctx.rect(bx, y - (opts.size || 12) - pad + 2, wdt, hgt);
      ctx.fill();
    }
    ctx.fillStyle = opts.color || c.text;
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  D.arrow = function (ctx, a, b, color, width) {
    var c = color || colors().ink;
    D.line(ctx, a, b, c, width || 1.5);
    var ang = Math.atan2(b.y - a.y, b.x - a.x), s = 7;
    ctx.save();
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - s * Math.cos(ang - 0.45), b.y - s * Math.sin(ang - 0.45));
    ctx.lineTo(b.x - s * Math.cos(ang + 0.45), b.y - s * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  /** Build a canvas path from a cubic Bézier path description [{x,y}, {c1,c2,p}, …]. */
  D.cubicPath = function (ctx, start, segs, close) {
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    segs.forEach(function (s) { ctx.bezierCurveTo(s.c1.x, s.c1.y, s.c2.x, s.c2.y, s.p.x, s.p.y); });
    if (close) ctx.closePath();
  };

  /* ------------------------------------------------------------------ */
  /* UI helpers                                                          */
  /* ------------------------------------------------------------------ */

  var U = {};

  /** Wire a range input; calls fn(value as number) now and on every change. Updates an optional readout. */
  U.slider = function (input, fn, format) {
    var out = input.id ? document.querySelector('output[for="' + input.id + '"]') : null;
    function update() {
      var v = parseFloat(input.value);
      if (out) out.textContent = format ? format(v) : v;
      fn(v);
    }
    input.addEventListener('input', update);
    update();
    return { set: function (v) { input.value = v; update(); } };
  };

  /** Segmented control: a container of <button data-value>. Calls fn(value) on change. */
  U.segmented = function (el, fn) {
    var btns = Array.prototype.slice.call(el.querySelectorAll('button[data-value]'));
    el.setAttribute('role', 'radiogroup');
    function select(v) {
      btns.forEach(function (b) {
        var on = b.dataset.value === v;
        b.setAttribute('aria-checked', String(on));
        b.setAttribute('role', 'radio');
        b.classList.toggle('on', on);
      });
      fn(v);
    }
    btns.forEach(function (b) { b.addEventListener('click', function () { select(b.dataset.value); }); });
    var initial = (btns.find(function (b) { return b.classList.contains('on'); }) || btns[0]);
    if (initial) select(initial.dataset.value);
    return { select: select };
  };

  /** Toggle switch: <button class="toggle" aria-pressed>. */
  U.toggle = function (btn, fn) {
    function set(v) { btn.setAttribute('aria-pressed', String(v)); fn(v); }
    btn.addEventListener('click', function () { set(btn.getAttribute('aria-pressed') !== 'true'); });
    set(btn.getAttribute('aria-pressed') === 'true');
    return { set: set };
  };

  /** Play/pause animation loop. fn(dtSeconds) is called each frame while playing. */
  U.player = function (btn, fn) {
    var playing = false, last = 0, raf = 0;
    function frame(t) {
      if (!playing) return;
      var dt = last ? Math.min(0.05, (t - last) / 1000) : 0;
      last = t;
      fn(dt);
      raf = requestAnimationFrame(frame);
    }
    function set(v) {
      playing = v;
      btn.setAttribute('aria-pressed', String(v));
      btn.textContent = v ? 'Pause' : 'Play';
      last = 0;
      cancelAnimationFrame(raf);
      if (v) raf = requestAnimationFrame(frame);
    }
    btn.addEventListener('click', function () { set(!playing); });
    set(false);
    return { set: set, get playing() { return playing; } };
  };

  /** Set text of an element by id. */
  U.text = function (id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  window.Kit = {
    stage: stage,
    drag: drag,
    colors: colors,
    onTheme: onTheme,
    prefersReducedMotion: prefersReducedMotion,
    math: M,
    draw: D,
    ui: U
  };
})();
