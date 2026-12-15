/* Chapter 8 · Blend modes */
(function () {
  'use strict';

  /* ================================================================== */
  /* Pure colour maths. No DOM and no Kit, so it runs (and is tested) in */
  /* Node. Channels are 0–1 unless a name says 255. b = base (backdrop), */
  /* s = blend layer (source), as in the W3C Compositing spec.           */
  /* ================================================================== */

  var MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
    'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion'];

  var NAMES = {
    normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten',
    'color-dodge': 'Color dodge', 'color-burn': 'Color burn', 'hard-light': 'Hard light', 'soft-light': 'Soft light',
    difference: 'Difference', exclusion: 'Exclusion'
  };

  function multiply(b, s) { return b * s; }
  function screen(b, s) { return b + s - b * s; }
  function hardLight(b, s) { return s <= 0.5 ? multiply(b, 2 * s) : screen(b, 2 * s - 1); }
  function softLightD(b) { return b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b); }
  function softLight(b, s) {
    return s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (softLightD(b) - b);
  }

  /** The separable blend functions B(b, s) from the W3C Compositing and Blending spec. */
  var BLEND = {
    normal: function (b, s) { return s; },
    multiply: multiply,
    screen: screen,
    overlay: function (b, s) { return hardLight(s, b); },
    darken: function (b, s) { return Math.min(b, s); },
    lighten: function (b, s) { return Math.max(b, s); },
    'color-dodge': function (b, s) { return b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)); },
    'color-burn': function (b, s) { return b === 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s); },
    'hard-light': hardLight,
    'soft-light': softLight,
    difference: function (b, s) { return Math.abs(b - s); },
    exclusion: function (b, s) { return b + s - 2 * b * s; }
  };

  /**
   * A blend layer with opacity `alpha` over an opaque base, per channel (0–255 in and out):
   * result = (1 − α)·b + α·B(b, s).
   */
  function blendPixel(mode, base255, blend255, alpha) {
    var f = BLEND[mode], a = alpha == null ? 1 : alpha, out = [];
    for (var i = 0; i < 3; i++) {
      var b = base255[i] / 255, s = blend255[i] / 255;
      out.push(255 * ((1 - a) * b + a * f(b, s)));
    }
    return out;
  }

  /** Source-over with straight (unpremultiplied) colour. Returns {c, a}. */
  function over(src, as, dst, ad) {
    var ao = as + ad * (1 - as), c = [];
    for (var i = 0; i < src.length; i++) c.push(ao ? (src[i] * as + dst[i] * ad * (1 - as)) / ao : 0);
    return { c: c, a: ao };
  }

  /** Source-over with premultiplied colour: the same rule for colour and alpha. Returns {c, a}. */
  function overPremul(srcP, as, dstP, ad) {
    var c = [];
    for (var i = 0; i < srcP.length; i++) c.push(srcP[i] + dstP[i] * (1 - as));
    return { c: c, a: as + ad * (1 - as) };
  }

  function premultiply(c, a) { return c.map(function (v) { return v * a; }); }
  function unpremultiply(c, a) { return c.map(function (v) { return a ? v / a : 0; }); }

  /** sRGB transfer functions (IEC 61966-2-1), 0–1. */
  function toLinear(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function toSrgb(v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; }

  /** Mix two 0–255 colours at t, on the encoded sRGB numbers (what browsers do). */
  function mixSrgb(c1, c2, t) { return c1.map(function (v, i) { return v + (c2[i] - v) * t; }); }

  /** Mix two 0–255 colours at t in linear light, then encode back to sRGB. */
  function mixLinear(c1, c2, t) {
    return c1.map(function (v, i) {
      var a = toLinear(v / 255), b = toLinear(c2[i] / 255);
      return 255 * toSrgb(a + (b - a) * t);
    });
  }

  /** Parse '#rgb', '#rrggbb', 'rgb(…)' or 'rgba(…)' into [r, g, b, a] (0–255, alpha 0–1). */
  function parseColor(str) {
    str = String(str).trim();
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(str);
    if (m) {
      var hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
      return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1];
    }
    m = /^rgba?\(([^)]+)\)$/i.exec(str);
    if (m) {
      var p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
    return null;
  }

  /** One-line formula for each mode. */
  var FORMULA = {
    normal: 'B(b, s) = s',
    multiply: 'B(b, s) = b × s',
    screen: 'B(b, s) = 1 − (1 − b) × (1 − s)',
    overlay: 'B(b, s) = 2 × b × s if b ≤ 0.5, else 1 − 2 × (1 − b) × (1 − s)',
    darken: 'B(b, s) = min(b, s)',
    lighten: 'B(b, s) = max(b, s)',
    'color-dodge': 'B(b, s) = min(1, b ÷ (1 − s)), or 0 if b = 0',
    'color-burn': 'B(b, s) = 1 − min(1, (1 − b) ÷ s), or 1 if b = 1',
    'hard-light': 'B(b, s) = 2 × b × s if s ≤ 0.5, else 1 − 2 × (1 − b) × (1 − s)',
    'soft-light': 'B(b, s) = b − (1 − 2s) × b × (1 − b) if s ≤ 0.5, else b + (2s − 1) × (D(b) − b), where D(b) = √b (or ((16b − 12)b + 4)b when b ≤ 0.25)',
    difference: 'B(b, s) = |b − s|',
    exclusion: 'B(b, s) = b + s − 2 × b × s'
  };

  var BLURB = {
    normal: 'The blend layer simply covers the base.',
    multiply: 'Darkens. White changes nothing and black gives black, like stacking two slides on a light box.',
    screen: 'Lightens. Black changes nothing and white gives white: multiply, turned upside down.',
    overlay: 'Multiply where the base is dark, screen where it’s light. 50% grey changes nothing.',
    darken: 'Keeps the darker of the two, channel by channel.',
    lighten: 'Keeps the lighter of the two, channel by channel.',
    'color-dodge': 'Brightens the base by dividing it by the inverted blend, so it blows out to white quickly.',
    'color-burn': 'Darkens the base and adds contrast. Dark blend colours burn it to black.',
    'hard-light': 'Overlay with the roles swapped: the blend layer decides between multiply and screen.',
    'soft-light': 'A gentler cousin of overlay, steered by the blend layer. 50% grey changes nothing.',
    difference: 'How far apart the two are. Black changes nothing and white inverts.',
    exclusion: 'Like difference, but softer in the midtones.'
  };

  function f3(v) { return v.toFixed(3); }

  /** The formula for one channel with the numbers substituted in. */
  function explain(mode, b, s) {
    var B = f3(b), S = f3(s);
    switch (mode) {
      case 'normal': return S;
      case 'multiply': return B + ' × ' + S;
      case 'screen': return '1 − (1 − ' + B + ') × (1 − ' + S + ')';
      case 'overlay': return b <= 0.5 ? '2 × ' + B + ' × ' + S + ' (b ≤ 0.5)' : '1 − 2 × (1 − ' + B + ') × (1 − ' + S + ') (b > 0.5)';
      case 'hard-light': return s <= 0.5 ? '2 × ' + B + ' × ' + S + ' (s ≤ 0.5)' : '1 − 2 × (1 − ' + B + ') × (1 − ' + S + ') (s > 0.5)';
      case 'darken': return 'min(' + B + ', ' + S + ')';
      case 'lighten': return 'max(' + B + ', ' + S + ')';
      case 'color-dodge': return b === 0 ? '0 (b is 0)' : s >= 1 ? '1 (s is 1)' : 'min(1, ' + B + ' ÷ (1 − ' + S + '))';
      case 'color-burn': return b === 1 ? '1 (b is 1)' : s <= 0 ? '0 (s is 0)' : '1 − min(1, (1 − ' + B + ') ÷ ' + S + ')';
      case 'soft-light': return s <= 0.5 ? B + ' − (1 − 2 × ' + S + ') × ' + B + ' × (1 − ' + B + ')'
        : B + ' + (2 × ' + S + ' − 1) × (' + f3(softLightD(b)) + ' − ' + B + ')';
      case 'difference': return '|' + B + ' − ' + S + '|';
      case 'exclusion': return B + ' + ' + S + ' − 2 × ' + B + ' × ' + S;
    }
    return '';
  }

  var B8 = {
    MODES: MODES, NAMES: NAMES, BLEND: BLEND, FORMULA: FORMULA, BLURB: BLURB, explain: explain,
    blendPixel: blendPixel, over: over, overPremul: overPremul, premultiply: premultiply, unpremultiply: unpremultiply,
    toLinear: toLinear, toSrgb: toSrgb, mixSrgb: mixSrgb, mixLinear: mixLinear, parseColor: parseColor
  };

  if (typeof document === 'undefined') { module.exports = B8; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var M = Kit.math, D = Kit.draw, C = Kit.colors;
  var BLUE = [47, 107, 255], ORANGE = [255, 122, 26];

  function scaler(st, rel) {
    var pts = rel.map(function (p) { return { x: p[0] * st.w, y: p[1] * st.h }; });
    var prev = { w: st.w, h: st.h };
    st.onResize = function (w, h) {
      pts.forEach(function (p) { p.x = p.x / prev.w * w; p.y = p.y / prev.h * h; });
      prev = { w: w, h: h };
    };
    return pts;
  }

  function rgb(c) { return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'; }
  function triple(c) { return '(' + c.slice(0, 3).map(function (v) { return Math.round(v); }).join(', ') + ')'; }
  function swatch(c) {
    return '<span aria-hidden="true" style="display:inline-block;width:.8em;height:.8em;margin-right:.3em;border-radius:3px;' +
      'vertical-align:-.08em;border:1px solid var(--border);background:' + rgb(c) + '"></span>';
  }
  function maxDiff(a, b) { var d = 0; for (var i = 0; i < 3; i++) d = Math.max(d, Math.abs(Math.round(a[i]) - b[i])); return d; }

  /** Probe marker that stays visible on any colour, leaving the centre pixel untouched. */
  function probeMark(ctx, p, hot) {
    var c = C();
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,.55)';
    ctx.beginPath(); ctx.arc(p.x, p.y, hot ? 11 : 9, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
      D.line(ctx, { x: p.x + d[0] * 13, y: p.y + d[1] * 13 }, { x: p.x + d[0] * 20, y: p.y + d[1] * 20 }, '#fff', 2.5);
      D.line(ctx, { x: p.x + d[0] * 13, y: p.y + d[1] * 13 }, { x: p.x + d[0] * 20, y: p.y + d[1] * 20 }, c.ink, 1);
    });
    ctx.restore();
  }

  /** Read one device pixel of the stage's canvas under a CSS-pixel point. */
  function pixelAt(st, p) {
    var x = M.clamp(Math.floor(p.x * st.dpr), 0, st.canvas.width - 1), y = M.clamp(Math.floor(p.y * st.dpr), 0, st.canvas.height - 1);
    return { x: x, y: y, data: st.ctx.getImageData(x, y, 1, 1).data };
  }

  function fillModeSelect(sel, initial) {
    MODES.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m; o.textContent = NAMES[m];
      if (m === initial) o.selected = true;
      sel.appendChild(o);
    });
  }

  // The two layers used by the gallery and the probe.
  function drawBase(ctx, w, h) {
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#1b2a6b'); g.addColorStop(0.45, '#b9507e'); g.addColorStop(0.7, '#ffae66'); g.addColorStop(1, '#ffe7b0');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff3d1';
    ctx.beginPath(); ctx.arc(w * 0.66, h * 0.58, Math.min(w, h) * 0.17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5b3f8c';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.7);
    ctx.bezierCurveTo(w * 0.25, h * 0.5, w * 0.45, h * 0.82, w * 0.7, h * 0.68);
    ctx.bezierCurveTo(w * 0.85, h * 0.6, w * 0.95, h * 0.68, w, h * 0.64);
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#1d3d3a';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.86);
    ctx.bezierCurveTo(w * 0.3, h * 0.74, w * 0.62, h * 0.96, w, h * 0.8);
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
  }

  function drawBlend(ctx, w, h, kind) {
    var g = ctx.createLinearGradient(0, 0, w, 0);
    if (kind === 'ramp') {
      g.addColorStop(0, '#000'); g.addColorStop(1, '#fff');
    } else {
      g.addColorStop(0, '#00a6c8'); g.addColorStop(0.35, '#7b3cff'); g.addColorStop(0.68, '#ff4f8b'); g.addColorStop(1, '#ffd23f');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function offscreen(w, h) {
    var cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h));
    return { canvas: cv, ctx: cv.getContext('2d', { willReadFrequently: true }) };
  }

  /* ---------------- Figure 1: source-over ---------------- */
  (function () {
    var fig = document.getElementById('fig-over');
    var aBlue = 0.6, aOrange = 0.7, swapped = false, pts;
    var out = document.getElementById('over-readout');

    function layers(h) {
      var side = h * 0.46, r = h * 0.26;
      var blue = { name: 'Blue', cls: 'c1', color: BLUE, alpha: aBlue, at: pts[0],
        inside: function (q) { return Math.abs(q.x - pts[0].x) <= side / 2 && Math.abs(q.y - pts[0].y) <= side / 2; },
        edge: function (q) { return Math.abs(Math.max(Math.abs(q.x - pts[0].x), Math.abs(q.y - pts[0].y)) - side / 2) < 1.5; },
        path: function (ctx) { ctx.rect(pts[0].x - side / 2, pts[0].y - side / 2, side, side); } };
      var orange = { name: 'Orange', cls: 'c2', color: ORANGE, alpha: aOrange, at: pts[1],
        inside: function (q) { return M.dist(q, pts[1]) <= r; },
        edge: function (q) { return Math.abs(M.dist(q, pts[1]) - r) < 1.5; },
        path: function (ctx) { ctx.arc(pts[1].x, pts[1].y, r, 0, Math.PI * 2); } };
      return swapped ? [orange, blue] : [blue, orange];
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h, s) {
      if (!pts) return;
      var c = C();
      var back = (B8.parseColor(c.surface) || [255, 255, 255]).slice(0, 3);
      ctx.fillStyle = rgb(back);
      ctx.fillRect(0, 0, w, h);
      var Ls = layers(h);
      Ls.forEach(function (L) {
        ctx.save();
        ctx.globalAlpha = L.alpha;
        ctx.fillStyle = rgb(L.color);
        ctx.beginPath(); L.path(ctx); ctx.fill();
        ctx.restore();
      });

      // What did the canvas actually paint under the probe? Read it before drawing any overlays.
      var probe = pts[2], px = pixelAt(s, probe);
      var q = { x: (px.x + 0.5) / s.dpr, y: (px.y + 0.5) / s.dpr };

      Ls.forEach(function (L) { D.handle(ctx, L.at, { kind: 'anchor', r: 5, hot: drag.isHot(pts.indexOf(L.at)), color: c.ink }); });
      probeMark(ctx, probe, drag.isHot(2));

      var dst = back, lines = ['Backdrop ' + swatch(back) + triple(back)], last = null, edge = false;
      Ls.forEach(function (L) {
        if (!L.inside(q)) return;
        if (L.edge(q)) edge = true;
        var res = B8.over(L.color, L.alpha, dst, 1).c;
        lines.push('+ <span class="' + L.cls + '">' + L.name.toLowerCase() + '</span> at ' + Math.round(L.alpha * 100) + '% → ' + swatch(res) + triple(res));
        last = { L: L, dst: dst, res: res };
        dst = res;
      });
      if (last) {
        lines.push('Red channel of the last step: ' + last.L.color[0] + ' × ' + last.L.alpha.toFixed(2) + ' + ' +
          Math.round(last.dst[0]) + ' × ' + (1 - last.L.alpha).toFixed(2) + ' = ' + last.res[0].toFixed(1));
      }
      var real = [px.data[0], px.data[1], px.data[2]], diff = maxDiff(dst, real);
      lines.push('Canvas pixel: ' + swatch(real) + triple(real) + ' ' +
        (diff <= 2 ? '<span class="c3">✓ matches</span>' : edge ? '(an edge pixel, only partly covered)' : '≠ off by ' + diff));
      out.innerHTML = lines.join('<br>');
    }, { aspect: 0.45, minHeight: 260, maxHeight: 380 });

    // Place the shapes around the middle in units of the height, so they overlap at any width.
    var u = st.h / st.w;
    pts = scaler(st, [[0.5 - 0.17 * u, 0.44], [0.5 + 0.12 * u, 0.56], [0.5 - 0.02 * u, 0.5]]);
    var drag = Kit.drag(st, pts);
    function pct(v) { return Math.round(v * 100) + '%'; }
    Kit.ui.slider(document.getElementById('over-blue'), function (v) { aBlue = v; st.redraw(); }, pct);
    Kit.ui.slider(document.getElementById('over-orange'), function (v) { aOrange = v; st.redraw(); }, pct);
    Kit.ui.toggle(document.getElementById('over-swap'), function (v) { swapped = v; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Figure 2: blend mode gallery ---------------- */
  (function () {
    var fig = document.getElementById('fig-gallery');
    var mode = 'multiply', kind = 'ramp', alpha = 1, layout = [], cache = {};
    var sel = document.getElementById('gal-mode');
    var cap = document.getElementById('gal-caption');
    fillModeSelect(sel, mode);

    function layers(tw, th, dpr) {
      var key = [Math.round(tw * dpr), Math.round(th * dpr), kind].join('x');
      if (cache.key !== key) {
        var b = offscreen(tw * dpr, th * dpr), s = offscreen(tw * dpr, th * dpr);
        b.ctx.scale(dpr, dpr); drawBase(b.ctx, tw, th);
        s.ctx.scale(dpr, dpr); drawBlend(s.ctx, tw, th, kind);
        cache = { key: key, base: b.canvas, blend: s.canvas };
      }
      return cache;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h, s) {
      var c = C();
      var cols = w < 520 ? 3 : 4, rows = Math.ceil(MODES.length / cols), gap = 10, lab = 20;
      var tw = (w - gap * (cols + 1)) / cols, th = (h - gap * (rows + 1)) / rows - lab;
      var L = layers(tw, th, s.dpr);
      layout = [];
      MODES.forEach(function (m, i) {
        var x = gap + (i % cols) * (tw + gap), y = gap + Math.floor(i / cols) * (th + lab + gap);
        layout.push({ mode: m, x: x, y: y, w: tw, h: th + lab });
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, tw, th);
        ctx.clip();
        // Overdraw by a pixel (the clip trims it) so resampled edges never show the page through.
        ctx.drawImage(L.base, x - 1, y - 1, tw + 2, th + 2);
        ctx.globalCompositeOperation = m === 'normal' ? 'source-over' : m;
        ctx.globalAlpha = alpha;
        ctx.drawImage(L.blend, x - 1, y - 1, tw + 2, th + 2);
        ctx.restore();
        var on = m === mode;
        if (on) {
          ctx.save();
          ctx.strokeStyle = c.accent2;
          ctx.lineWidth = 3;
          ctx.strokeRect(x - 1.5, y - 1.5, tw + 3, th + 3);
          ctx.restore();
        }
        D.label(ctx, NAMES[m], x + tw / 2, y + th + 15, { align: 'center', size: 12, weight: on ? 800 : 600, color: on ? c.text : c.muted });
      });
      cap.innerHTML = '<strong>' + NAMES[mode] + '.</strong> ' + B8.BLURB[mode] + '<br><span class="mono">' + B8.FORMULA[mode] + '</span>';
    }, { aspect: 0.6, minHeight: 400, maxHeight: 540 });

    function select(m) { mode = m; sel.value = m; st.redraw(); }
    sel.addEventListener('change', function () { select(sel.value); });
    var cv = fig.querySelector('canvas');
    function tileAt(e) {
      var r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      for (var i = 0; i < layout.length; i++) {
        var t = layout[i];
        if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) return t;
      }
      return null;
    }
    cv.addEventListener('click', function (e) { var t = tileAt(e); if (t) select(t.mode); });
    cv.addEventListener('mousemove', function (e) { cv.style.cursor = tileAt(e) ? 'pointer' : 'default'; });
    Kit.ui.segmented(document.getElementById('gal-layer'), function (v) { kind = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('gal-alpha'), function (v) { alpha = v; st.redraw(); }, function (v) { return Math.round(v * 100) + '%'; });
  })();

  /* ---------------- Figure 3: the formula versus the canvas ---------------- */
  (function () {
    var fig = document.getElementById('fig-probe');
    var mode = 'overlay', kind = 'colour', alpha = 1, probe, cache = {};
    var sel = document.getElementById('probe-mode');
    var out = { base: document.getElementById('probe-base'), blend: document.getElementById('probe-blend'),
      formula: document.getElementById('probe-formula'), canvas: document.getElementById('probe-canvas'),
      math: document.getElementById('probe-math') };
    fillModeSelect(sel, mode);

    function layers(st) {
      var W = st.canvas.width, H = st.canvas.height, key = [W, H, kind].join('x');
      if (cache.key !== key) {
        var b = offscreen(W, H), s = offscreen(W, H);
        b.ctx.scale(st.dpr, st.dpr); drawBase(b.ctx, st.w, st.h);
        s.ctx.scale(st.dpr, st.dpr); drawBlend(s.ctx, st.w, st.h, kind);
        cache = { key: key, base: b.canvas, blend: s.canvas,
          baseData: b.ctx.getImageData(0, 0, W, H).data, blendData: s.ctx.getImageData(0, 0, W, H).data, W: W };
      }
      return cache;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h, s) {
      if (!probe) return;
      var L = layers(s);
      // Composite in device pixels, 1:1, so every canvas pixel lines up with the layer pixels.
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(L.base, 0, 0);
      ctx.globalCompositeOperation = mode === 'normal' ? 'source-over' : mode;
      ctx.globalAlpha = alpha;
      ctx.drawImage(L.blend, 0, 0);
      ctx.restore();

      var px = pixelAt(s, probe[0]), k = (px.y * L.W + px.x) * 4;
      var base = [L.baseData[k], L.baseData[k + 1], L.baseData[k + 2]];
      var blend = [L.blendData[k], L.blendData[k + 1], L.blendData[k + 2]];
      var predicted = B8.blendPixel(mode, base, blend, alpha);
      var real = [px.data[0], px.data[1], px.data[2]];
      probeMark(ctx, probe[0], drag.isHot(0));

      var diff = maxDiff(predicted, real);
      out.base.innerHTML = 'Base ' + swatch(base) + triple(base);
      out.blend.innerHTML = 'Blend ' + swatch(blend) + triple(blend);
      out.formula.innerHTML = 'Formula ' + swatch(predicted) + triple(predicted);
      out.canvas.innerHTML = 'Canvas ' + swatch(real) + triple(real) + ' ' +
        (diff <= 1 ? '<span class="c3">✓</span>' : diff <= 3 ? '<span class="c3">✓ ±' + diff + '</span>' : '<span style="color:var(--danger)">off by ' + diff + '</span>');
      var b = base[0] / 255, sv = blend[0] / 255, r = B8.BLEND[mode](b, sv);
      var txt = 'Red channel: B(' + b.toFixed(3) + ', ' + sv.toFixed(3) + ') = ' + B8.explain(mode, b, sv) + ' = ' + r.toFixed(3);
      if (alpha < 1) txt += ', then at ' + Math.round(alpha * 100) + '% opacity: ' + b.toFixed(3) + ' × ' + (1 - alpha).toFixed(2) + ' + ' + r.toFixed(3) + ' × ' + alpha.toFixed(2) + ' = ' + ((1 - alpha) * b + alpha * r).toFixed(3);
      txt += ' → × 255 = ' + predicted[0].toFixed(1);
      out.math.textContent = txt;
    }, { aspect: 0.45, minHeight: 240, maxHeight: 380 });

    probe = scaler(st, [[0.42, 0.4]]);
    var drag = Kit.drag(st, probe);
    sel.addEventListener('change', function () { mode = sel.value; st.redraw(); });
    Kit.ui.segmented(document.getElementById('probe-layer'), function (v) { kind = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('probe-alpha'), function (v) { alpha = v; st.redraw(); }, function (v) { return Math.round(v * 100) + '%'; });
    st.redraw();
  })();

  /* ---------------- Figure 4: what each mode does to a value ---------------- */
  (function () {
    var fig = document.getElementById('fig-curves');
    var mode = 'multiply', self = false, s = 0.6, knob;
    var sel = document.getElementById('curves-mode');
    var out = document.getElementById('curves-readout');
    var BASES = [0.25, 0.5, 0.75];
    fillModeSelect(sel, mode);

    function box(w, h) { return { x0: 44, x1: w - 18, y0: h - 40, y1: 16 }; }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!knob) return;
      var c = C(), b = box(w, h), f = B8.BLEND[mode];
      var cols = [c.accent, c.accent3, c.accent4];
      function X(v) { return b.x0 + (b.x1 - b.x0) * v; }
      function Y(v) { return b.y0 + (b.y1 - b.y0) * v; }

      // axes and grid
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      [0, 0.5, 1].forEach(function (v) {
        ctx.beginPath(); ctx.moveTo(X(v), b.y0); ctx.lineTo(X(v), b.y1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(b.x0, Y(v)); ctx.lineTo(b.x1, Y(v)); ctx.stroke();
        D.label(ctx, String(v), X(v), b.y0 + 16, { align: 'center', size: 11, color: c.muted, mono: true });
        D.label(ctx, String(v), b.x0 - 8, Y(v) + 4, { align: 'right', size: 11, color: c.muted, mono: true });
      });
      ctx.restore();
      D.label(ctx, 'blend value s →', b.x1, b.y0 + 32, { align: 'right', size: 11, color: c.muted });
      D.label(ctx, 'result', b.x0 + 6, b.y1 + 12, { size: 11, color: c.muted });

      BASES.forEach(function (bv, i) {
        D.line(ctx, { x: X(0), y: Y(bv) }, { x: X(1), y: Y(bv) }, cols[i], 1, [3, 4]);
        var pts = [];
        for (var k = 0; k <= 200; k++) pts.push({ x: X(k / 200), y: Y(f(bv, k / 200)) });
        D.polyline(ctx, pts, cols[i], 2.5);
      });
      if (self) {
        D.line(ctx, { x: X(0), y: Y(0) }, { x: X(1), y: Y(1) }, c.accent2, 1, [3, 4]);   // "no change" for a layer on itself
        var sp = [];
        for (var k2 = 0; k2 <= 200; k2++) sp.push({ x: X(k2 / 200), y: Y(f(k2 / 200, k2 / 200)) });
        D.polyline(ctx, sp, c.accent2, 3);
      }

      // cursor
      knob[0].x = X(s); knob[0].y = b.y0;
      D.line(ctx, { x: X(s), y: b.y0 }, { x: X(s), y: b.y1 }, c.ink, 1, [2, 3]);
      var vals = BASES.map(function (bv) { return f(bv, s); });
      vals.forEach(function (v, i) { D.handle(ctx, { x: X(s), y: Y(v) }, { kind: 'dot', r: 4.5, color: cols[i] }); });
      if (self) D.handle(ctx, { x: X(s), y: Y(f(s, s)) }, { kind: 'dot', r: 4.5, color: c.accent2 });
      D.handle(ctx, knob[0], { kind: 'handle', hot: drag.isHot(0), color: c.ink });

      var parts = vals.map(function (v, i) { return '<span class="c' + [1, 3, 4][i] + '">base ' + BASES[i] + ' → ' + v.toFixed(2) + '</span>'; });
      if (self) parts.push('<span class="c2">itself (' + s.toFixed(2) + ') → ' + f(s, s).toFixed(2) + '</span>');
      out.innerHTML = 'Blend ' + s.toFixed(2) + ': ' + parts.join(' · ');
    }, { aspect: 0.5, minHeight: 280, maxHeight: 400 });

    knob = [{ x: 0, y: 0 }];
    var drag = Kit.drag(st, knob, {
      constrain: function (p) {
        var b = box(st.w, st.h);
        s = M.clamp((p.x - b.x0) / (b.x1 - b.x0), 0, 1);
        p.x = b.x0 + (b.x1 - b.x0) * s; p.y = b.y0;
      }
    });
    sel.addEventListener('change', function () { mode = sel.value; st.redraw(); });
    Kit.ui.toggle(document.getElementById('curves-self'), function (v) { self = v; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Figure 5: sRGB versus linear light ---------------- */
  (function () {
    var fig = document.getElementById('fig-gamma');
    var PAIRS = { rg: [[255, 0, 0], [0, 255, 0]], by: [[0, 64, 255], [255, 220, 0]], kw: [[0, 0, 0], [255, 255, 255]] };
    var pair = 'rg', t = 0.5, knob;
    var out = document.getElementById('gamma-readout');

    function geo(w, h) {
      var x0 = 16, x1 = w - 16, sh = Math.max(36, (h - 112) / 2);
      return { x0: x0, x1: x1, y1: 30, y2: 30 + sh + 34, sh: sh, knobY: 30 + sh * 2 + 34 + 22 };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!knob) return;
      var c = C(), g = geo(w, h), A = PAIRS[pair][0], B = PAIRS[pair][1];
      var wide = w >= 420;
      D.label(ctx, wide ? 'Mixed as sRGB numbers (browsers and most tools)' : 'Mixed as sRGB numbers', g.x0, g.y1 - 9, { size: 12, color: c.muted });
      D.label(ctx, wide ? 'Mixed in linear light (physics)' : 'Mixed in linear light', g.x0, g.y2 - 9, { size: 12, color: c.muted });
      var span = g.x1 - g.x0;
      for (var x = 0; x < span; x++) {
        var u = x / (span - 1);
        ctx.fillStyle = rgb(B8.mixSrgb(A, B, u));
        ctx.fillRect(g.x0 + x, g.y1, 1.5, g.sh);
        ctx.fillStyle = rgb(B8.mixLinear(A, B, u));
        ctx.fillRect(g.x0 + x, g.y2, 1.5, g.sh);
      }
      var cx = g.x0 + span * t;
      knob[0].x = cx; knob[0].y = g.knobY;
      D.line(ctx, { x: cx, y: g.y1 - 4 }, { x: cx, y: g.knobY }, c.ink, 1.5);
      D.handle(ctx, knob[0], { kind: 'handle', hot: drag.isHot(0), color: c.ink });

      var sm = B8.mixSrgb(A, B, t), lm = B8.mixLinear(A, B, t);
      out.innerHTML = 'At ' + Math.round(t * 100) + '%: sRGB mix ' + swatch(sm) + triple(sm) + ' · linear-light mix ' + swatch(lm) + triple(lm);
    }, { aspect: 0.36, minHeight: 230, maxHeight: 300 });

    knob = [{ x: 0, y: 0 }];
    var drag = Kit.drag(st, knob, {
      constrain: function (p) {
        var g = geo(st.w, st.h);
        t = M.clamp((p.x - g.x0) / (g.x1 - g.x0), 0, 1);
        p.x = g.x0 + (g.x1 - g.x0) * t; p.y = g.knobY;
      }
    });
    var pairSel = document.getElementById('gamma-pair');
    pairSel.addEventListener('change', function () { pair = pairSel.value; st.redraw(); });
    st.redraw();
  })();

  /* ---------------- Challenge: match the swatch ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var sel = document.getElementById('ch-mode');
    var BASE = [240, 200, 120], BLEND = [70, 140, 220];
    // Made from BASE and BLEND with one of the twelve modes at a multiple of 5% opacity. No other
    // mode at any opacity gets within 10 levels of it, so there's exactly one answer.
    var TARGET = [118, 137, 108], TOL = 2;
    var mode = 'normal', alpha = 1;
    fillModeSelect(sel, mode);

    /** Base square, blend square overlapping its lower right, and the target swatch beside them. */
    function layout(w, h) {
      // S is a multiple of 4 and the origin is whole, so every edge lands on a whole pixel (no seams).
      var S = Math.floor(Math.min(180, (w - 56) / 2.3, (h - 52) / 1.25) / 4) * 4;
      var x0 = Math.round((w - (2.3 * S + 24)) / 2), y0 = Math.round((h - 1.25 * S) / 2 + 2);
      return {
        S: S, base: { x: x0, y: y0 }, blend: { x: x0 + 0.5 * S, y: y0 + 0.25 * S },
        overlap: { x: x0 + 0.5 * S, y: y0 + 0.25 * S, w: 0.5 * S, h: 0.75 * S },
        target: { x: x0 + 1.5 * S + 24, y: y0 + 0.25 * S, w: 0.8 * S, h: 0.75 * S }
      };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      var c = C(), L = layout(w, h), S = L.S, o = L.overlap, t = L.target;
      ctx.fillStyle = c.surface;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = rgb(BASE);
      ctx.fillRect(L.base.x, L.base.y, S, S);
      // The blend layer where it doesn't cover the base: its own colour.
      ctx.fillStyle = rgb(BLEND);
      ctx.fillRect(o.x + o.w, L.blend.y, S - o.w, S);
      ctx.fillRect(o.x, o.y + o.h, o.w, S - o.h);
      // The overlap: the browser blends the layer onto the base with the chosen mode and opacity.
      ctx.save();
      ctx.beginPath();
      ctx.rect(o.x, o.y, o.w, o.h);
      ctx.clip();
      ctx.globalCompositeOperation = mode === 'normal' ? 'source-over' : mode;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = rgb(BLEND);
      ctx.fillRect(o.x - 1, o.y - 1, o.w + 2, o.h + 2);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(o.x, o.y, o.w, o.h);
      ctx.fillStyle = rgb(TARGET);
      ctx.fillRect(t.x, t.y, t.w, t.h);
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(t.x, t.y, t.w, t.h);
      ctx.restore();
      D.label(ctx, 'Base', L.base.x, L.base.y - 8, { size: 12, color: c.muted });
      D.label(ctx, 'Blend layer', L.blend.x + S, L.blend.y + S + 18, { align: 'right', size: 12, color: c.muted });
      D.label(ctx, 'Target', t.x, t.y - 8, { size: 12, color: c.text });

      // The page's own formula decides, so the answer doesn't depend on how this browser rounds.
      var yours = B8.blendPixel(mode, BASE, BLEND, alpha), d = maxDiff(yours, TARGET);
      var text = 'Overlap ' + swatch(yours) + triple(yours) + ' · target ' + swatch(TARGET) + triple(TARGET) + ' · ';
      if (d <= TOL) {
        out.innerHTML = text + '<span class="c3">a match!</span>';
        if (window.Site) Site.solve('blend-modes-1');
      } else {
        out.innerHTML = text + 'off by ' + d + ' (out of 255)';
      }
    }, { aspect: 0.42, minHeight: 220, maxHeight: 320 });

    sel.addEventListener('change', function () { mode = sel.value; st.redraw(); });
    Kit.ui.slider(document.getElementById('ch-alpha'), function (v) { alpha = v; st.redraw(); }, function (v) { return Math.round(v * 100) + '%'; });
  })();
})();
