/* Chapter 9 · Text */
(function () {
  'use strict';

  /* ================================================================== */
  /* Line breaking, alignment, text boxes and arc length.               */
  /* Pure functions: no DOM, tested in Node.                             */
  /* ================================================================== */
  /*
   * A paragraph is a list of items: words, or pieces of words where hyphenation may split them.
   *   { text, w, after: 'space' | 'hyphen' }
   * `after` says what sits between an item and the next one: a space (the line may break there), or
   * a hyphenation point (it may break there too when hyphenation is on, and then needs a hyphen).
   * Spacing options o = { space, hyphen, hyphenate }: the width of a space, the width of a hyphen,
   * and whether hyphenation points may be used. A line is { start, end }: items [start, end).
   * Any unit works, as long as everything agrees.
   */

  var EPS = 1e-9;

  /** Split text into items. A "·" inside a word marks a place where it may be hyphenated. */
  function itemsOf(text, measure) {
    var out = [];
    String(text).split(/\s+/).forEach(function (word) {
      if (!word) return;
      var parts = word.split('·');
      parts.forEach(function (p, i) {
        out.push({ text: p, w: measure(p), after: i < parts.length - 1 ? 'hyphen' : 'space' });
      });
    });
    return out;
  }

  function canBreakAfter(items, i, o) {
    var a = items[i].after;
    return a === 'space' || (a === 'hyphen' && !!o.hyphenate);
  }

  /** Width of items [start, end) set on one line, spaces at their natural width, without a final hyphen. */
  function coreWidth(items, start, end, o) {
    var w = 0;
    for (var i = start; i < end; i++) {
      w += items[i].w;
      if (i < end - 1 && items[i].after === 'space') w += o.space;
    }
    return w;
  }

  /** The same, plus a hyphen if the line ends in the middle of a word. */
  function lineWidth(items, start, end, o) {
    var w = coreWidth(items, start, end, o);
    if (end < items.length && items[end - 1].after === 'hyphen') w += o.hyphen || 0;
    return w;
  }

  /**
   * Greedy (first-fit) line breaking: put items on the line until the next break would overflow,
   * then start a new line. A piece too wide for any line goes on a line of its own and overflows.
   */
  function breakGreedy(items, width, o) {
    var lines = [], start = 0, n = items.length;
    while (start < n) {
      var best = -1, first = -1;
      for (var j = start + 1; j <= n; j++) {
        if (j < n && !canBreakAfter(items, j - 1, o)) continue;
        if (first < 0) first = j;
        if (coreWidth(items, start, j, o) > width + EPS) break;
        if (lineWidth(items, start, j, o) <= width + EPS) best = j;
      }
      if (best < 0) best = first;
      lines.push({ start: start, end: best });
      start = best;
    }
    return lines;
  }

  /** The cost of one line: its leftover space squared. The last line is free, and so is a forced overflow. */
  function lineCost(slack, isLast) { return isLast || slack <= 0 ? 0 : slack * slack; }

  /**
   * Optimal line breaking ("minimum raggedness", a simplified Knuth–Plass): choose the breaks that
   * minimise the sum of squared leftover space over every line but the last. Dynamic programming over
   * break opportunities: best[j] = min over earlier breaks i of best[i] + cost(line i…j).
   * Lines must fit, except the shortest possible line from a break, which is allowed to overflow
   * (exactly what greedy does), so greedy's breaks are always a candidate and optimal ≤ greedy.
   */
  function breakOptimal(items, width, o) {
    var n = items.length, ends = [0];
    if (!n) return [];
    for (var j = 1; j <= n; j++) if (j === n || canBreakAfter(items, j - 1, o)) ends.push(j);
    var cost = [0], prev = [-1];
    for (var b = 1; b < ends.length; b++) {
      cost[b] = Infinity;
      prev[b] = -1;
      var end = ends[b], last = end === n;
      for (var a = b - 1; a >= 0; a--) {
        var start = ends[a], forced = a === b - 1;
        if (!forced && coreWidth(items, start, end, o) > width + EPS) break; // longer lines only get wider
        var lw = lineWidth(items, start, end, o);
        if (!forced && lw > width + EPS) continue;
        var c = cost[a] + lineCost(width - lw, last);
        if (c < cost[b] - 1e-9) { cost[b] = c; prev[b] = a; }
      }
    }
    var lines = [], k = ends.length - 1;
    while (k > 0) { lines.unshift({ start: ends[prev[k]], end: ends[k] }); k = prev[k]; }
    return lines;
  }

  /** Measure a layout: each line's width, leftover and cost, the total cost and how many lines overflow. */
  function describe(items, lines, width, o) {
    var total = 0, overflow = 0;
    var out = lines.map(function (ln, k) {
      var w = lineWidth(items, ln.start, ln.end, o), slack = width - w, last = k === lines.length - 1;
      var cost = lineCost(slack, last);
      if (slack < -1e-6) overflow++;
      total += cost;
      return {
        start: ln.start, end: ln.end, width: w, slack: slack, cost: cost, last: last,
        hyphen: !last && items[ln.end - 1].after === 'hyphen'
      };
    });
    return { lines: out, cost: total, overflow: overflow };
  }

  /** Which line each item lands on. */
  function lineIndex(lines, n) {
    var out = new Array(n);
    lines.forEach(function (ln, k) { for (var i = ln.start; i < ln.end; i++) out[i] = k; });
    return out;
  }

  /** How many line starts differ between two layouts of the same items. */
  function breakDiff(a, b) {
    var sa = {}, d = 0;
    a.forEach(function (ln) { sa[ln.start] = true; });
    b.forEach(function (ln) { if (!sa[ln.start]) d++; });
    return d;
  }

  /**
   * Place the items of one line for an alignment. Returns item x offsets from the column's left edge
   * and the width of every space. Left, center and right move the whole line by 0, half or all of its
   * leftover; justify shares the leftover between the line's spaces. The last line, and lines without
   * spaces, stay left-aligned when justified.
   */
  function alignLine(items, line, width, align, isLast, o) {
    var natural = lineWidth(items, line.start, line.end, o), slack = width - natural, gaps = 0, i;
    for (i = line.start; i < line.end - 1; i++) if (items[i].after === 'space') gaps++;
    var x = 0, stretch = 0;
    if (align === 'center') x = slack / 2;
    else if (align === 'right') x = slack;
    else if (align === 'justify' && !isLast && gaps > 0 && slack > 0) stretch = slack / gaps;
    var xs = [], spaces = [];
    for (i = line.start; i < line.end; i++) {
      xs.push(x);
      x += items[i].w;
      if (i < line.end - 1 && items[i].after === 'space') {
        var g = o.space + stretch;
        spaces.push({ x: x, w: g, after: i });
        x += g;
      }
    }
    return { xs: xs, spaces: spaces, stretch: stretch, slack: slack, end: x };
  }

  /** The column width (in the items' units, as a multiple of `em`) where greedy and optimal differ most
   *  instructively: same number of lines, a clearly better optimum, and only a couple of breaks apart. */
  function pickChallengeWidth(items, o, em, lo, hi, step) {
    var best = null;
    for (var k = lo; k <= hi + 1e-9; k += step) {
      var W = k * em, g = breakGreedy(items, W, o), b = breakOptimal(items, W, o);
      if (g.length !== b.length || g.length < 4 || g.length > 9) continue;
      var dg = describe(items, g, W, o), db = describe(items, b, W, o);
      if (dg.overflow || db.overflow || db.cost <= 0) continue;
      var ratio = dg.cost / db.cost, diff = breakDiff(g, b);
      if (ratio < 1.2 || diff < 1 || diff > 3) continue;
      var score = Math.min(ratio, 2.5) - Math.abs(diff - 2) * 0.6 - Math.abs(g.length - 6) * 0.1;
      if (!best || score > best.score) best = { ems: k, score: score, ratio: ratio, diff: diff, lines: g.length };
    }
    return best;
  }

  /* ---------------- Text boxes ---------------- */

  /**
   * Wrap one paragraph greedily at spaces. A word wider than the box is split between letters, so
   * nothing pokes out sideways. measure(str) → width.
   */
  function wrapParagraph(text, width, measure) {
    var words = text.split(/ +/), lines = [], line = '';
    words.forEach(function (word) {
      if (!word) return;
      var cand = line ? line + ' ' + word : word;
      if (measure(cand) <= width + EPS) { line = cand; return; }
      if (line) lines.push(line);
      line = '';
      while (word && measure(word) > width + EPS) {
        var k = 1;
        while (k < word.length && measure(word.slice(0, k + 1)) <= width + EPS) k++;
        lines.push(word.slice(0, k));
        word = word.slice(k);
      }
      line = word;
    });
    lines.push(line);
    return lines;
  }

  /**
   * Lay out a text layer. mode: 'auto-width' (grows sideways, only hard returns make new lines),
   * 'auto-height' (fixed width, wraps, height follows) or 'fixed' (both fixed; extra lines overflow,
   * or the last visible line ends in an ellipsis when `truncate` is on).
   * Returns { lines, w, h, visible, overflow, truncated }.
   */
  function textBox(text, mode, box, measure, lineHeight, truncate) {
    var paras = String(text).split('\n'), lines = [];
    if (mode === 'auto-width') {
      lines = paras.map(function (p) { return p.replace(/\s+$/, ''); });
      var widest = 0;
      lines.forEach(function (l) { widest = Math.max(widest, measure(l)); });
      return { lines: lines, w: widest, h: lines.length * lineHeight, visible: lines.length, overflow: 0, truncated: false };
    }
    paras.forEach(function (p) { lines = lines.concat(wrapParagraph(p, box.w, measure)); });
    if (mode === 'auto-height') {
      return { lines: lines, w: box.w, h: lines.length * lineHeight, visible: lines.length, overflow: 0, truncated: false };
    }
    var visible = Math.max(1, Math.floor(box.h / lineHeight + 1e-6)), overflow = Math.max(0, lines.length - visible);
    var out = { lines: lines, w: box.w, h: box.h, visible: Math.min(visible, lines.length), overflow: overflow, truncated: false };
    if (truncate && overflow > 0) {
      var kept = lines.slice(0, visible), lastLine = kept[visible - 1];
      while (lastLine.length && measure(lastLine.replace(/\s+$/, '') + '…') > box.w + EPS) lastLine = lastLine.slice(0, -1);
      kept[visible - 1] = lastLine.replace(/\s+$/, '') + '…';
      out.lines = kept;
      out.overflow = 0;
      out.truncated = true;
      out.hidden = overflow;
    }
    return out;
  }

  /** Spread label positions apart so they are at least `gap` apart, between top and bottom. Same order in and out. */
  function spreadLabels(ys, gap, top, bottom) {
    var idx = ys.map(function (y, i) { return i; }).sort(function (a, b) { return ys[a] - ys[b]; });
    var out = ys.slice(), prev = -Infinity, next = Infinity, k;
    idx.forEach(function (i) { out[i] = Math.max(ys[i], prev + gap, top); prev = out[i]; });
    for (k = idx.length - 1; k >= 0; k--) { var i = idx[k]; out[i] = Math.min(out[i], next - gap, bottom); next = out[i]; }
    return out;
  }

  /* ---------------- Curves and arc length ---------------- */

  function cubicAt(p, t) {
    var u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return { x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x, y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y };
  }
  function cubicDeriv(p, t) {
    var u = 1 - t;
    return {
      x: 3 * u * u * (p[1].x - p[0].x) + 6 * u * t * (p[2].x - p[1].x) + 3 * t * t * (p[3].x - p[2].x),
      y: 3 * u * u * (p[1].y - p[0].y) + 6 * u * t * (p[2].y - p[1].y) + 3 * t * t * (p[3].y - p[2].y)
    };
  }
  /** Direction of travel at t, nudging off the ends when a handle sits on its anchor (zero derivative). */
  function cubicAngle(p, t) {
    var d = cubicDeriv(p, t);
    if (Math.hypot(d.x, d.y) < 1e-6) d = cubicDeriv(p, Math.min(1, Math.max(0, t < 0.5 ? t + 1e-3 : t - 1e-3)));
    if (Math.hypot(d.x, d.y) < 1e-9) d = { x: p[3].x - p[0].x, y: p[3].y - p[0].y };
    return Math.atan2(d.y, d.x);
  }

  /**
   * Arc-length table: the distance travelled along the curve at n + 1 evenly spaced values of t,
   * measured along a fine polyline. There's no closed form for a cubic's length, so this is the usual answer.
   */
  function arcTable(p, n) {
    n = n || 256;
    var ts = [0], ls = [0], prevPt = cubicAt(p, 0), total = 0;
    for (var i = 1; i <= n; i++) {
      var t = i / n, q = cubicAt(p, t);
      total += Math.hypot(q.x - prevPt.x, q.y - prevPt.y);
      ts.push(t);
      ls.push(total);
      prevPt = q;
    }
    return { t: ts, len: ls, total: total };
  }

  /** Invert the table: the t at which the curve has travelled distance s (clamped to the ends). */
  function tAtLength(tab, s) {
    var L = tab.len, n = L.length - 1;
    if (s <= 0) return 0;
    if (s >= L[n]) return 1;
    var lo = 0, hi = n;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (L[mid] < s) lo = mid; else hi = mid; }
    var span = L[hi] - L[lo], f = span > 0 ? (s - L[lo]) / span : 0;
    return tab.t[lo] + f * (tab.t[hi] - tab.t[lo]);
  }

  /** Distance travelled along the curve by parameter t. */
  function lengthAtT(tab, t) {
    var n = tab.len.length - 1, x = Math.max(0, Math.min(1, t)) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i;
    return tab.len[i] + f * (tab.len[i + 1] - tab.len[i]);
  }

  /**
   * Put glyphs along a cubic, SVG textPath style: each glyph's midpoint goes at its distance along the
   * path, turned to face the tangent. mode 'arc' converts distance to t with the table; 'naive' pretends
   * t is distance (t = s / length). Glyphs whose midpoint falls off either end are marked on: false.
   */
  function placeOnPath(p, advances, offset, mode, tab) {
    tab = tab || arcTable(p);
    var out = [], s = offset;
    advances.forEach(function (adv) {
      var mid = s + adv / 2;
      var t = mode === 'naive' ? mid / (tab.total || 1) : tAtLength(tab, mid);
      var on = mid >= 0 && mid <= tab.total, tc = Math.max(0, Math.min(1, t)), q = cubicAt(p, tc);
      out.push({ t: t, x: q.x, y: q.y, angle: cubicAngle(p, tc), s: mid, on: on });
      s += adv;
    });
    return out;
  }

  var api = {
    itemsOf: itemsOf, canBreakAfter: canBreakAfter, coreWidth: coreWidth, lineWidth: lineWidth,
    breakGreedy: breakGreedy, breakOptimal: breakOptimal, lineCost: lineCost, describe: describe,
    lineIndex: lineIndex, breakDiff: breakDiff, alignLine: alignLine, pickChallengeWidth: pickChallengeWidth,
    wrapParagraph: wrapParagraph, textBox: textBox, spreadLabels: spreadLabels,
    cubicAt: cubicAt, cubicDeriv: cubicDeriv, cubicAngle: cubicAngle, arcTable: arcTable,
    tAtLength: tAtLength, lengthAtT: lengthAtT, placeOnPath: placeOnPath
  };
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = api;
    return;
  }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;
  var SANS = '"Libre Franklin", Helvetica, Arial, sans-serif';
  var SERIF = '"Zilla Slab", Georgia, "Times New Roman", serif';
  var MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
  var REF = 100; // paragraphs are measured at 100px and scaled, so line breaks don't depend on the canvas size
  var mctx = document.createElement('canvas').getContext('2d');

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function fmt(v, d) {
    d = d == null ? 2 : d;
    var s = v.toFixed(d);
    if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
    return s.replace('-', '−');
  }
  function thousands(v) { return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function setText(el, text) { if (el && el.textContent !== text) el.textContent = text; }
  function measureWith(font) { return function (s) { mctx.font = font; return mctx.measureText(s).width; }; }

  /* Canvas text uses a web font only once it has loaded, so re-measure and redraw when fonts arrive. */
  var fontHooks = [];
  function onFonts(fn) { fontHooks.push(fn); }
  (function () {
    if (!document.fonts) return;
    var fire = function () { fontHooks.forEach(function (f) { f(); }); };
    if (document.fonts.ready) document.fonts.ready.then(fire, function () {});
    if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', fire);
    if (document.fonts.load) {
      ['400 16px "Libre Franklin"', '600 16px "Libre Franklin"', '700 16px "Zilla Slab"', '400 16px "JetBrains Mono"'].forEach(function (f) {
        document.fonts.load(f).then(fire, function () {});
      });
    }
  })();

  /** Let a stage's height follow its content. Kit.stage re-reads opts.height whenever the canvas resizes. */
  function fitHeight(st, opts, need) {
    need = Math.max(140, Math.ceil(need));
    if (opts.height === need) return;
    opts.height = need;
    st.canvas.style.height = need + 'px';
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
    ctx.font = '700 ' + size + 'px ' + SANS;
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

  function band(ctx, x, y, w, h, color, alpha) {
    if (w <= 0.5 || h <= 0.5) return;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 0.2 : alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  function hatch(ctx, x, y, w, h, color, alpha) {
    if (w <= 0.5 || h <= 0.5) return;
    alpha = alpha || 0.1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = Math.min(1, alpha * 3);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var k = -h; k < w; k += 6) { ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); }
    ctx.stroke();
    ctx.restore();
  }

  /** A dashed vertical column edge (the figures draw its grab handle). */
  function columnEdge(ctx, x, y0, y1, c) {
    D.line(ctx, { x: x, y: y0 }, { x: x, y: y1 }, c.accent, 1.5, [4, 3]);
  }

  /* ---------------- Figure 1: font metrics ---------------- */
  (function () {
    var fig = document.getElementById('fig-metrics');
    if (!fig) return;
    var out = document.getElementById('metrics-out');
    var size = 72, lh = 1.2, fam = 'sans', ready = false;
    var FAM = {
      sans: { css: SANS, weight: 400, name: 'Libre Franklin' },
      serif: { css: SERIF, weight: 700, name: 'Zilla Slab' },
      mono: { css: MONO, weight: 400, name: 'JetBrains Mono' }
    };
    var FIRST = 'Typography', SECOND = 'and leading';
    function fontAt(px) { var f = FAM[fam]; return f.weight + ' ' + px + 'px ' + f.css; }

    /** Everything canvas can tell us about the font at px, with sensible guesses where it can't. */
    function metrics(px) {
      mctx.font = fontAt(px);
      mctx.textBaseline = 'alphabetic';
      var a = mctx.measureText(FIRST), b = mctx.measureText(SECOND);
      var H = mctx.measureText('H'), x = mctx.measureText('x'), d = mctx.measureText('d'), p = mctx.measureText('p');
      var glyphs = typeof H.actualBoundingBoxAscent === 'number';
      var box = typeof a.fontBoundingBoxAscent === 'number' && a.fontBoundingBoxAscent > 0;
      var r = {
        cap: glyphs ? H.actualBoundingBoxAscent : 0.7 * px,
        xh: glyphs ? x.actualBoundingBoxAscent : 0.52 * px,
        asc: glyphs ? d.actualBoundingBoxAscent : 0.74 * px,
        desc: glyphs ? p.actualBoundingBoxDescent : 0.21 * px,
        ascent: box ? a.fontBoundingBoxAscent : 0.92 * px,
        descent: box ? a.fontBoundingBoxDescent : 0.25 * px,
        width: Math.max(a.width, b.width),
        estimated: !glyphs || !box
      };
      var em = typeof a.emHeightAscent === 'number' && a.emHeightAscent > 0 && typeof a.emHeightDescent === 'number';
      // Without emHeight*, use the CSS fallback: share the em between ascent and descent in proportion.
      r.emTop = em ? a.emHeightAscent : px * r.ascent / (r.ascent + r.descent);
      return r;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), M0 = metrics(size);
      var narrow = w < 540, labelW = narrow ? 76 : 150, left = 44, top = 18, bottom = 18;
      var content = M0.ascent + M0.descent, LB = lh * size, HL = (LB - content) / 2;
      var needH = 2 * LB + 2 * Math.max(0, -HL);
      var zoom = Math.min(1, (w - left - labelW - 34) / M0.width, (h - top - bottom) / needH);
      var px = size * zoom, m = metrics(px);
      var lb = LB * zoom, hl = (lb - (m.ascent + m.descent)) / 2, used = 2 * lb + 2 * Math.max(0, -hl);
      var y0 = top + Math.max(0, -hl) + Math.max(0, (h - top - bottom - used) / 2);
      var base1 = y0 + hl + m.ascent, base2 = base1 + lb;
      var x0 = left, gx0 = x0 - 8, gx1 = x0 + m.width + 10;
      D.grid(ctx, w, h);

      // Line boxes, with the half-leading hatched above and below each content area.
      for (var i = 0; i < 2; i++) {
        var ty = y0 + i * lb;
        band(ctx, gx0, ty, gx1 - gx0, lb, c.accent3, 0.06);
        if (hl > 0.5) {
          hatch(ctx, gx0, ty, gx1 - gx0, hl, c.accent3, 0.07);
          hatch(ctx, gx0, ty + lb - hl, gx1 - gx0, hl, c.accent3, 0.07);
        }
        D.line(ctx, { x: gx0, y: ty }, { x: gx1, y: ty }, c.accent3, 1, [4, 3]);
      }
      D.line(ctx, { x: gx0, y: y0 + 2 * lb }, { x: gx1, y: y0 + 2 * lb }, c.accent3, 1, [4, 3]);

      // The em square, on the first letter: one font size tall and one font size wide.
      var emTop = base1 - m.emTop;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = c.accent4;
      ctx.lineWidth = 1.25;
      ctx.strokeRect(x0, emTop, px, px);
      ctx.restore();

      var guides = [
        { y: base1 - m.ascent, color: c.accent4, name: 'ascent', v: M0.ascent },
        { y: base1 - m.asc, color: c.accent, name: 'ascender', v: M0.asc },
        { y: base1 - m.cap, color: c.accent, name: 'cap height', v: M0.cap },
        { y: base1 - m.xh, color: c.accent, name: 'x-height', v: M0.xh },
        { y: base1, color: c.accent2, name: 'baseline', v: null, strong: true },
        { y: base1 + m.desc, color: c.accent, name: 'descender', v: -M0.desc },
        { y: base1 + m.descent, color: c.accent4, name: 'descent', v: -M0.descent }
      ];
      guides.forEach(function (g) { D.line(ctx, { x: gx0, y: g.y }, { x: gx1, y: g.y }, g.color, g.strong ? 2 : 1); });
      D.line(ctx, { x: gx0, y: base2 }, { x: gx1, y: base2 }, c.accent2, 1.25, [3, 3]);

      ctx.save();
      ctx.font = fontAt(px);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = c.text;
      ctx.fillText(FIRST, x0, base1);
      ctx.fillStyle = c.muted;
      ctx.fillText(SECOND, x0, base2);
      ctx.restore();
      D.label(ctx, '1 em', x0 + px + 4, emTop + 11, { color: c.accent4, size: 10 });

      // Labels on the right, nudged apart so they never collide, with leaders back to their lines.
      var lx = gx1 + 22, ys = spreadLabels(guides.map(function (g) { return g.y; }), 15, 12, h - 8);
      guides.forEach(function (g, k) {
        D.line(ctx, { x: gx1, y: g.y }, { x: lx - 4, y: ys[k] }, g.color, 1);
        var text = g.name + (narrow || g.v == null ? '' : '  ' + fmt(g.v / size) + ' em');
        D.label(ctx, text, lx, ys[k] + 4, { color: g.color, size: 11 });
      });

      // Line height: baseline to baseline, on the left.
      var dx = 20;
      ctx.save();
      ctx.strokeStyle = c.accent3;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(dx, base1); ctx.lineTo(dx, base2);
      ctx.moveTo(dx - 5, base1); ctx.lineTo(dx + 5, base1);
      ctx.moveTo(dx - 5, base2); ctx.lineTo(dx + 5, base2);
      ctx.stroke();
      if (lb > 70) {
        ctx.translate(dx - 6, (base1 + base2) / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.font = '700 11px ' + SANS;
        ctx.textAlign = 'center';
        ctx.fillStyle = c.accent3;
        ctx.fillText('line height', 0, 0);
      }
      ctx.restore();

      var em = function (v) { return fmt(v / size) + 'em'; };
      setText(out, FAM[fam].name + ' at ' + size + 'px: ascent ' + em(M0.ascent) + ' + descent ' + em(M0.descent) + ' = a content area of ' + fmt(content, 1) +
        'px. Line height ' + fmt(lh) + ' × ' + size + ' = ' + fmt(LB, 1) + 'px, so the half-leading is ' + fmt(HL, 1) + 'px above and below. Cap height ' + em(M0.cap) +
        ', x-height ' + em(M0.xh) + '.' + (zoom < 0.995 ? ' Drawn at ' + Math.round(zoom * 100) + '% to fit.' : '') +
        (M0.estimated ? ' (This browser doesn’t give canvas every metric, so some lines are estimates.)' : ''));
    }, { aspect: 0.5, minHeight: 320, maxHeight: 420 });

    Kit.ui.slider(document.getElementById('metrics-size'), function (v) { size = v; st.redraw(); }, function (v) { return v + 'px'; });
    Kit.ui.slider(document.getElementById('metrics-lh'), function (v) { lh = v; st.redraw(); }, function (v) { return v.toFixed(2); });
    Kit.ui.segmented(document.getElementById('metrics-font'), function (v) { fam = v; st.redraw(); });
    onFonts(st.redraw);
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 2: glyphs, advances and kerning ---------------- */
  (function () {
    var fig = document.getElementById('fig-kern');
    if (!fig) return;
    var out = document.getElementById('kern-out');
    var word = 'AVATAR', kerning = true, showBoxes = true, track = 0, ready = false;
    var canToggle = 'fontKerning' in mctx;
    function font(px) { return '600 ' + px + 'px ' + SANS; }
    function kernMode(ctx, on) { if (canToggle) ctx.fontKerning = on ? 'normal' : 'none'; }

    /** Per-glyph advances and ink, plus the kerning between each pair (pair width − both advances). */
    function glyphs(px) {
      mctx.font = font(px);
      kernMode(mctx, true);
      var g = [];
      for (var i = 0; i < word.length; i++) {
        var ch = word.charAt(i), m = mctx.measureText(ch);
        var k = i ? mctx.measureText(word.charAt(i - 1) + ch).width - g[i - 1].adv - m.width : 0;
        g.push({
          ch: ch, adv: m.width, kern: Math.abs(k) < 0.02 ? 0 : k,
          inkL: typeof m.actualBoundingBoxLeft === 'number' ? m.actualBoundingBoxLeft : 0,
          inkR: typeof m.actualBoundingBoxRight === 'number' ? m.actualBoundingBoxRight : m.width,
          inkA: typeof m.actualBoundingBoxAscent === 'number' ? m.actualBoundingBoxAscent : 0.7 * px,
          inkD: typeof m.actualBoundingBoxDescent === 'number' ? m.actualBoundingBoxDescent : 0
        });
      }
      var whole = mctx.measureText(word);
      var asc = typeof whole.fontBoundingBoxAscent === 'number' && whole.fontBoundingBoxAscent > 0 ? whole.fontBoundingBoxAscent : 0.92 * px;
      var desc = typeof whole.fontBoundingBoxDescent === 'number' && whole.fontBoundingBoxAscent > 0 ? whole.fontBoundingBoxDescent : 0.25 * px;
      return { list: g, ascent: asc, descent: desc };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), ref = glyphs(REF), sum = 0;
      ref.list.forEach(function (g) { sum += g.adv; });
      var n = word.length, per = sum / REF + (n - 1) * track / 100;
      var px = Math.floor(clamp(Math.min((w - 56) / per, (h - 110) / 1.3), 30, 150));
      var G = glyphs(px), list = G.list, tr = track / 100 * px;
      // pen positions
      var x = 0;
      list.forEach(function (g, i) {
        if (i) x += tr + (kerning ? g.kern : 0);
        g.x = x;
        x += g.adv;
      });
      var total = x, x0 = Math.round((w - total) / 2), base = Math.round(h / 2 + px * 0.28);
      D.grid(ctx, w, h);
      var top = base - G.ascent, bottom = base + G.descent;

      if (showBoxes) {
        list.forEach(function (g, i) {
          var col = i % 2 ? c.accent4 : c.accent;
          band(ctx, x0 + g.x, top, g.adv, bottom - top, col, 0.1);
          ctx.save();
          ctx.strokeStyle = col;
          ctx.globalAlpha = 0.7;
          ctx.lineWidth = 1;
          ctx.strokeRect(x0 + g.x + 0.5, top + 0.5, g.adv - 1, bottom - top - 1);
          ctx.restore();
          // the ink's own bounds, which may hang outside the advance
          ctx.save();
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = c.muted;
          ctx.lineWidth = 1;
          ctx.strokeRect(x0 + g.x - g.inkL, base - g.inkA, g.inkL + g.inkR, g.inkA + g.inkD);
          ctx.restore();
          D.handle(ctx, { x: x0 + g.x, y: base }, { kind: 'dot', r: 3, color: col });
        });
        // overlaps where kerning pulled a box into its neighbour
        list.forEach(function (g, i) {
          if (!i) return;
          var prevEnd = list[i - 1].x + list[i - 1].adv, ov = prevEnd - g.x;
          if (ov > 0.5) hatch(ctx, x0 + g.x, top, ov, bottom - top, c.danger, 0.12);
        });
      }
      D.line(ctx, { x: 12, y: base }, { x: w - 12, y: base }, c.accent2, 1.5);
      // Label the baseline wherever the word leaves room for it.
      if (x0 > 66) D.label(ctx, 'baseline', 14, base - 6, { color: c.accent2, size: 11 });
      else if (w - x0 - total > 66) D.label(ctx, 'baseline', w - 14, base - 6, { color: c.accent2, size: 11, align: 'right' });
      else D.label(ctx, 'baseline', 14, base + 16, { color: c.accent2, size: 11 });

      ctx.save();
      ctx.font = font(px);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = c.text;
      kernMode(ctx, false);
      list.forEach(function (g) { ctx.fillText(g.ch, x0 + g.x, base); });
      ctx.restore();

      // the kerning value of each pair, under the gap
      list.forEach(function (g, i) {
        if (!i || !g.kern) return;
        var col = !kerning ? c.muted : g.kern < 0 ? c.danger : c.accent3;
        chip(ctx, fmt(g.kern, 1), x0 + g.x, bottom + 16, col, c.surface, { size: 10 });
      });
      if (showBoxes) D.label(ctx, 'advance', x0 + list[0].x + list[0].adv / 2, top - 8, { align: 'center', color: c.accent, size: 11 });

      // Whole-word widths, measured by the browser with kerning on and off.
      mctx.font = font(px);
      kernMode(mctx, true);
      var wk = mctx.measureText(word).width, wn = 0;
      if (canToggle) { kernMode(mctx, false); wn = mctx.measureText(word).width; kernMode(mctx, true); }
      else list.forEach(function (g) { wn += g.adv; });
      var diff = wk - wn, pairs = list.filter(function (g) { return g.kern; }).length;
      setText(out, '“' + word + '” at ' + px + 'px measures ' + fmt(wk, 1) + 'px with kerning and ' + fmt(wn, 1) + 'px without: ' +
        (Math.abs(diff) < 0.05 ? 'no difference.' : 'kerning ' + (diff < 0 ? 'saves ' : 'adds ') + fmt(Math.abs(diff), 1) + 'px (' + fmt(Math.abs(diff) / wn * 100, 1) + '%) across ' + pairs + (pairs === 1 ? ' pair.' : ' pairs.')) +
        (track ? ' Tracking adds ' + fmt(tr, 1) + 'px after every letter but the last: ' + fmt(tr * (n - 1), 1) + 'px in all.' : '') +
        (canToggle ? '' : ' (This browser can’t switch kerning off in canvas, so the unkerned width adds up single-letter advances.)'));
    }, { aspect: 0.42, minHeight: 250, maxHeight: 340 });

    Kit.ui.segmented(document.getElementById('kern-word'), function (v) { word = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('kern-on'), function (v) { kerning = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('kern-boxes'), function (v) { showBoxes = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('kern-track'), function (v) { track = v; st.redraw(); }, function (v) { return (v > 0 ? '+' : '') + fmt(v, 0) + '%'; });
    onFonts(st.redraw);
    ready = true;
    st.redraw();
  })();

  /* Shared by the line-breaking figures: words measured once at 100px, laid out in ems. */
  function paragraphModel(text) {
    var model = { items: [], o: { space: 0, hyphen: 0, hyphenate: false } };
    model.load = function () {
      var ms = measureWith('400 ' + REF + 'px ' + SANS);
      model.items = itemsOf(text, ms);
      model.o.space = ms(' ');
      model.o.hyphen = ms('-');
    };
    model.load();
    return model;
  }
  function paraFont(px) { return '400 ' + px + 'px ' + SANS; }

  /* ---------------- Figure 3: where should the line break? ---------------- */
  (function () {
    var fig = document.getElementById('fig-break');
    if (!fig) return;
    var out = document.getElementById('break-out');
    var PARA = 'Breaking a paragraph into lines sounds easy: put as many words on each line as will fit, then start the next one. That greedy rule is quick and never looks back, so an extraordinarily long word can leave a gaping hole that a different choice a line or two earlier would have avoided. An optimal breaker weighs every possible break in the paragraph before it commits to any of them.';
    var P = paragraphModel(PARA), sopts = { height: 360 }, ems = 17, ready = false, drag, touched = false, picked = false;
    var hd = [{ x: 0, y: 0 }, { x: 0, y: 0 }];

    /** Open on the width where greedy loses most clearly (same number of lines), whatever font metrics we got. */
    function pickDefault(maxEms) {
      var best = null, items = P.items, o = P.o;
      for (var k = 13; k <= Math.min(21, maxEms) + 1e-9; k += 0.25) {
        var W = k * REF, gl = breakGreedy(items, W, o), ol = breakOptimal(items, W, o);
        if (gl.length !== ol.length) continue;
        var r = describe(items, gl, W, o).cost / (describe(items, ol, W, o).cost || 1);
        if (!best || r > best.r) best = { k: k, r: r };
      }
      return best ? best.k : 17;
    }

    function geometry(w) {
      var side = w >= 620, fpx = w < 480 ? 13 : 14.5, pad = 16, gap = 44;
      var colMax = side ? (w - pad * 2 - gap) / 2 : w - pad * 2 - 18;
      return { side: side, fpx: fpx, pad: pad, gap: gap, colMax: colMax, lh: Math.round(fpx * 1.55), head: 40 };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w) {
      if (!ready) return;
      var c = C(), g = geometry(w), k = g.fpx / REF, items = P.items, o = P.o;
      if (!touched && !picked) { ems = pickDefault(g.colMax / g.fpx); picked = true; }
      ems = clamp(ems, 7, g.colMax / g.fpx);
      var W = ems * REF, Wpx = ems * g.fpx;
      var gl = describe(items, breakGreedy(items, W, o), W, o), ol = describe(items, breakOptimal(items, W, o), W, o);
      var gi = lineIndex(gl.lines, items.length), oi = lineIndex(ol.lines, items.length);
      var moved = items.map(function (it, i) { return gi[i] !== oi[i]; });
      var colA = { x: g.pad, y: g.head }, colB;
      if (g.side) colB = { x: g.pad + g.colMax + g.gap, y: g.head };
      else colB = { x: g.pad, y: g.head + gl.lines.length * g.lh + 26 + g.head - 10 };
      var bottom = g.side ? g.head + Math.max(gl.lines.length, ol.lines.length) * g.lh : colB.y + ol.lines.length * g.lh;
      fitHeight(st, sopts, bottom + 22);
      D.grid(ctx, w, sopts.height);

      function column(col, lay, name, color) {
        D.label(ctx, name, col.x, col.y - 22, { size: 13, color: color });
        D.label(ctx, lay.lines.length + ' lines · raggedness ' + thousands(lay.cost * k * k), col.x, col.y - 8, { size: 11, color: c.muted, weight: 600 });
        lay.lines.forEach(function (ln, i) {
          var top = col.y + i * g.lh, base = top + g.lh * 0.72;
          if (!ln.last && ln.slack > 0) {
            band(ctx, col.x + ln.width * k + 3, top + 3, ln.slack * k - 3, g.lh - 6, c.danger, 0.05 + 0.5 * Math.min(1, ln.slack / W * 2.5));
          }
          var al = alignLine(items, ln, W, 'left', ln.last, o);
          ctx.save();
          ctx.font = paraFont(g.fpx);
          ctx.textBaseline = 'alphabetic';
          for (var j = ln.start; j < ln.end; j++) {
            ctx.fillStyle = moved[j] ? c.accent2 : c.text;
            ctx.fillText(items[j].text, col.x + al.xs[j - ln.start] * k, base);
          }
          ctx.restore();
        });
        columnEdge(ctx, col.x + Wpx, col.y - 2, col.y + lay.lines.length * g.lh + 2, c);
      }
      column(colA, gl, 'Greedy (first fit)', c.text);
      column(colB, ol, 'Optimal (minimum raggedness)', c.text);
      [colA, colB].forEach(function (col, i) {
        var n = (i ? ol : gl).lines.length;
        hd[i].x = col.x + Wpx;
        hd[i].y = col.y + Math.min(n, 4) * g.lh / 2;
        D.handle(ctx, hd[i], { kind: 'handle', r: 6, hot: drag.isHot(i) });
      });

      var gc = gl.cost * k * k, oc = ol.cost * k * k, s;
      if (gc - oc < 0.5) s = 'At this width both breakers choose the same lines (raggedness ' + thousands(gc) + '). Drag the edge to find a width where they don’t.';
      else {
        var dl = ol.lines.length - gl.lines.length;
        s = 'Greedy scores ' + thousands(gc) + ', optimal ' + thousands(oc) + ': ' + Math.round((1 - oc / gc) * 100) + '% less ragged, ' +
          (dl === 0 ? 'with the same number of lines.' : 'using ' + Math.abs(dl) + (dl > 0 ? ' more line' : ' fewer line') + (Math.abs(dl) === 1 ? '.' : 's.')) +
          ' Orange words sit on different lines in the two layouts.';
      }
      setText(out, s + ' Column: ' + fmt(ems, 1) + ' em (' + Math.round(Wpx) + 'px).');
    }, sopts);

    drag = Kit.drag(st, hd, {
      onDrag: function (p, i) {
        var g = geometry(st.w), x0 = i === 0 || !g.side ? g.pad : g.pad + g.colMax + g.gap;
        ems = clamp((p.x - x0) / g.fpx, 7, g.colMax / g.fpx);
        touched = true;
      }
    });
    onFonts(function () { P.load(); if (!touched) picked = false; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 4: alignment and justification ---------------- */
  (function () {
    var fig = document.getElementById('fig-align');
    if (!fig) return;
    var out = document.getElementById('align-out');
    var PARA = 'Jus·ti·fied text looks tidy from a dis·tance, but every line has to hide its left·over space some·where. When a long word like in·ter·na·tion·al·i·sa·tion won’t fit, the line be·fore it keeps only a few gaps to stretch, and wide gaps on neigh·bour·ing lines can join up into rivers.';
    var P = paragraphModel(PARA), sopts = { height: 300 }, ems = 15, align = 'justify', ready = false, drag;
    var hd = [{ x: 0, y: 0 }];

    function geometry(w) {
      var fpx = w < 480 ? 14 : 16;
      return { fpx: fpx, x: 20, y: 22, lh: Math.round(fpx * 1.6), maxEms: (w - 20 - 36) / fpx };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w) {
      if (!ready) return;
      var c = C(), g = geometry(w), k = g.fpx / REF, items = P.items, o = P.o;
      ems = clamp(ems, 6, g.maxEms);
      var W = ems * REF, Wpx = ems * g.fpx;
      var lay = describe(items, breakGreedy(items, W, o), W, o);
      fitHeight(st, sopts, g.y + lay.lines.length * g.lh + 18);
      D.grid(ctx, w, sopts.height);
      band(ctx, g.x, g.y, Wpx, lay.lines.length * g.lh, c.accent, 0.035);

      mctx.font = paraFont(g.fpx);
      var xh = typeof mctx.measureText('x').actualBoundingBoxAscent === 'number' ? mctx.measureText('x').actualBoundingBoxAscent : g.fpx * 0.52;
      var widest = { ratio: 1, line: 0 }, prevGaps = [], hyph = 0, rivers = 0;
      lay.lines.forEach(function (ln, i) {
        var top = g.y + i * g.lh, base = top + g.lh * 0.72;
        var al = alignLine(items, ln, W, align, ln.last, o);
        var gaps = al.spaces.map(function (sp) {
          var r = sp.w / o.space;
          return { x0: g.x + sp.x * k, x1: g.x + (sp.x + sp.w) * k, ratio: r, top: base - xh, bottom: base };
        });
        // Spaces, tinted by how far they've stretched. Wide gaps that touch wide gaps on the line above form rivers.
        gaps.forEach(function (gp) {
          if (gp.ratio > widest.ratio) widest = { ratio: gp.ratio, line: i + 1 };
          var wide = gp.ratio >= 2;
          band(ctx, gp.x0, gp.top, gp.x1 - gp.x0, gp.bottom - gp.top, wide ? c.danger : c.accent3, wide ? clamp(0.12 + (gp.ratio - 2) * 0.08, 0.12, 0.45) : 0.16);
          if (!wide) return;
          prevGaps.forEach(function (pg) {
            if (pg.ratio < 2 || pg.x1 < gp.x0 || pg.x0 > gp.x1) return;
            rivers++;
            ctx.save();
            ctx.globalAlpha = 0.22;
            ctx.fillStyle = c.danger;
            ctx.beginPath();
            ctx.moveTo(pg.x0, pg.bottom); ctx.lineTo(pg.x1, pg.bottom); ctx.lineTo(gp.x1, gp.top); ctx.lineTo(gp.x0, gp.top);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          });
        });
        prevGaps = gaps;
        ctx.save();
        ctx.font = paraFont(g.fpx);
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = c.text;
        for (var j = ln.start; j < ln.end; j++) ctx.fillText(items[j].text, g.x + al.xs[j - ln.start] * k, base);
        if (ln.hyphen) {
          hyph++;
          ctx.fillStyle = c.accent2;
          ctx.fillText('-', g.x + (al.xs[al.xs.length - 1] + items[ln.end - 1].w) * k, base);
        }
        ctx.restore();
        if (align !== 'justify' && !ln.last && ln.slack > 0) {
          // where the leftover went: at the end, split, or at the start
          var lead = al.xs[0] * k;
          if (lead > 1) hatch(ctx, g.x, top + 4, lead, g.lh - 8, c.muted, 0.06);
          var tail = Wpx - al.end * k;
          if (tail > 1) hatch(ctx, g.x + al.end * k, top + 4, tail, g.lh - 8, c.muted, 0.06);
        }
      });
      D.line(ctx, { x: g.x, y: g.y - 4 }, { x: g.x, y: g.y + lay.lines.length * g.lh + 4 }, c.accent, 1, [4, 3]);
      columnEdge(ctx, g.x + Wpx, g.y - 4, g.y + lay.lines.length * g.lh + 4, c);
      hd[0].x = g.x + Wpx;
      hd[0].y = g.y + Math.min(lay.lines.length, 4) * g.lh / 2;
      D.handle(ctx, hd[0], { kind: 'handle', r: 6, hot: drag.isHot(0) });

      var s;
      if (align === 'justify') {
        s = 'Widest space: ' + fmt(widest.ratio, 1) + '× a normal one' + (widest.ratio > 1.05 ? ' (line ' + widest.line + ').' : '.') +
          (rivers ? ' Red bridges join wide gaps on neighbouring lines: the start of a river.' : '');
      } else {
        s = 'Every space keeps its natural width. The leftover on each line (hatched) goes ' +
          (align === 'left' ? 'at the end, so the right edge is ragged.' : align === 'right' ? 'at the start, so the left edge is ragged.' : 'half at each end.');
      }
      s += P.o.hyphenate ? ' Hyphenation is on' + (hyph ? ': ' + hyph + (hyph === 1 ? ' word is split.' : ' words are split.') : ', but no line needs it at this width.') : ' Hyphenation is off.';
      setText(out, s);
    }, sopts);

    drag = Kit.drag(st, hd, {
      onDrag: function (p) { var g = geometry(st.w); ems = clamp((p.x - g.x) / g.fpx, 6, g.maxEms); }
    });
    Kit.ui.segmented(document.getElementById('align-mode'), function (v) { align = v; st.redraw(); });
    Kit.ui.toggle(document.getElementById('align-hyph'), function (v) { P.o.hyphenate = v; st.redraw(); });
    onFonts(function () { P.load(); st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 5: text boxes ---------------- */
  (function () {
    var fig = document.getElementById('fig-box');
    if (!fig) return;
    var ta = document.getElementById('box-text'), out = document.getElementById('box-out'), truncBtn = document.getElementById('box-trunc');
    var PX = 17, LH = 24, FONT = '400 ' + PX + 'px ' + SANS, ORIGIN = { x: 24, y: 40 };
    var mode = 'auto-width', truncate = false, box = { w: 240, h: 72 }, last = null, ready = false, drag, seg;
    var hd = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
    var measure = measureWith(FONT);
    var NAMES = { 'auto-width': 'Auto width', 'auto-height': 'Auto height', fixed: 'Fixed size' };

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      box.w = clamp(box.w, 40, w - ORIGIN.x - 24);
      var r = textBox(ta.value, mode, box, measure, LH, truncate && mode === 'fixed');
      last = r;
      var bx = ORIGIN.x, by = ORIGIN.y, bw = Math.max(2, r.w), bh = Math.max(LH * 0.5, r.h);
      D.grid(ctx, w, h);
      ctx.save();
      ctx.fillStyle = c.surface;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(bx, by, bw, bh);
      ctx.restore();

      if (r.overflow > 0) hatch(ctx, bx, by + bh, bw, r.lines.length * LH - bh, c.danger, 0.08);
      ctx.save();
      ctx.font = FONT;
      ctx.textBaseline = 'middle';
      r.lines.forEach(function (line, i) {
        var spill = mode === 'fixed' && i >= r.visible;
        ctx.globalAlpha = spill ? 0.4 : 1;
        ctx.fillStyle = spill ? c.danger : c.text;
        ctx.fillText(line, bx, by + i * LH + LH / 2 + 1);
      });
      ctx.restore();

      // the selection box, like a design tool's
      ctx.save();
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = c.surface;
      [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]].forEach(function (q) {
        ctx.fillRect(q[0] - 3.5, q[1] - 3.5, 7, 7);
        ctx.strokeRect(q[0] - 3.5, q[1] - 3.5, 7, 7);
      });
      ctx.restore();
      // An auto-width box can run off the canvas; keep its side handle reachable.
      hd[0].x = Math.min(bx + bw, w - 10); hd[0].y = by + bh / 2;
      hd[1].x = bx + bw / 2; hd[1].y = by + bh;
      D.handle(ctx, hd[0], { kind: 'handle', r: 5, hot: drag.isHot(0) });
      D.handle(ctx, hd[1], { kind: 'handle', r: 5, hot: drag.isHot(1) });
      var below = by + Math.max(bh, mode === 'fixed' ? r.lines.length * LH : 0) + 18;
      chip(ctx, NAMES[mode] + ' · ' + Math.round(r.w) + ' × ' + Math.round(r.h), bx, Math.min(h - 14, below), c.accent, c.surface, { align: 'left' });
      if (r.overflow > 0) chip(ctx, 'Overflow: ' + r.overflow + (r.overflow === 1 ? ' line' : ' lines'), bx + bw, by - 14, c.danger, c.surface, { align: 'right', keepIn: w });

      var n = r.lines.length, s;
      if (mode === 'auto-width') s = 'Auto width: the box is as wide as its longest line (' + Math.round(r.w) + 'px) and ' + n + (n === 1 ? ' line' : ' lines') + ' × ' + LH + 'px tall. Nothing wraps; only Return starts a new line.';
      else if (mode === 'auto-height') s = 'Auto height: the width is fixed at ' + Math.round(r.w) + 'px, the text wraps into ' + n + (n === 1 ? ' line' : ' lines') + ', and the height follows: ' + n + ' × ' + LH + ' = ' + Math.round(r.h) + 'px.';
      else if (r.truncated) s = 'Fixed size, truncated: ' + r.visible + (r.visible === 1 ? ' line fits' : ' lines fit') + ' in ' + Math.round(r.h) + 'px, so the last one ends in an ellipsis and ' + r.hidden + ' more ' + (r.hidden === 1 ? 'is' : 'are') + ' hidden.';
      else if (r.overflow) s = 'Fixed size: ' + n + ' lines need ' + n * LH + 'px but the box is ' + Math.round(r.h) + 'px tall, so ' + r.overflow + (r.overflow === 1 ? ' line spills' : ' lines spill') + ' out of the bottom.';
      else s = 'Fixed size: ' + Math.round(r.w) + ' × ' + Math.round(r.h) + ', and the text fits, with room to spare.';
      setText(out, s);
    }, { aspect: 0.34, minHeight: 240, maxHeight: 290 });

    drag = Kit.drag(st, hd, {
      onDrag: function (p, i) {
        if (i === 0) {
          if (mode === 'auto-width') seg.select('auto-height');
          box.w = clamp(p.x - ORIGIN.x, 40, st.w - ORIGIN.x - 24);
        } else {
          if (mode !== 'fixed') seg.select('fixed');
          box.h = clamp(p.y - ORIGIN.y, LH * 0.75, st.h - ORIGIN.y - 34);
        }
      }
    });
    seg = Kit.ui.segmented(document.getElementById('box-mode'), function (v) {
      // Switching modes keeps the box where it is, as design tools do.
      if (last && v !== mode) { box.w = Math.max(40, last.w); box.h = Math.max(LH * 0.75, last.h); }
      mode = v;
      truncBtn.disabled = mode !== 'fixed';
      st.redraw();
    });
    Kit.ui.toggle(truncBtn, function (v) { truncate = v; st.redraw(); });
    ta.addEventListener('input', function () { st.redraw(); });
    onFonts(st.redraw);
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 6: text on a path ---------------- */
  (function () {
    var fig = document.getElementById('fig-path');
    if (!fig) return;
    var out = document.getElementById('path-out');
    var TEXT = 'Letters follow the curve, spaced by distance along it, not by t.';
    var mode = 'naive', offset = 0.02, pts, drag;

    function scaler(st, rel) {
      var p = rel.map(function (q) { return { x: q[0] * st.w, y: q[1] * st.h }; });
      var prev = { w: st.w, h: st.h };
      st.onResize = function (w, h) {
        p.forEach(function (q) { q.x = q.x / prev.w * w; q.y = q.y / prev.h * h; });
        prev = { w: w, h: h };
      };
      return p;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!pts) return;
      var c = C(), px = Math.round(clamp(w / 40, 13, 21)), fnt = '600 ' + px + 'px ' + SANS;
      D.grid(ctx, w, h);
      var tab = arcTable(pts, 256);

      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 3;
      D.cubicPath(ctx, pts[0], [{ c1: pts[1], c2: pts[2], p: pts[3] }]);
      ctx.stroke();
      ctx.restore();
      D.line(ctx, pts[0], pts[1], c.accent, 1.2);
      D.line(ctx, pts[3], pts[2], c.accent, 1.2);

      // Equal steps in t (dots) against equal steps in distance (ticks).
      for (var i = 0; i <= 10; i++) {
        var tq = cubicAt(pts, i / 10);
        var tl = tAtLength(tab, tab.total * i / 10), q = cubicAt(pts, tl), a = cubicAngle(pts, tl) + Math.PI / 2;
        D.line(ctx, { x: q.x - 7 * Math.cos(a), y: q.y - 7 * Math.sin(a) }, { x: q.x + 7 * Math.cos(a), y: q.y + 7 * Math.sin(a) }, c.accent3, 2);
        D.handle(ctx, tq, { kind: 'dot', r: 3.5, color: c.accent4 });
      }

      mctx.font = fnt;
      var chars = TEXT.split(''), adv = chars.map(function (ch) { return mctx.measureText(ch).width; });
      var placed = placeOnPath(pts, adv, offset * tab.total, mode, tab);
      ctx.save();
      ctx.font = fnt;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = c.text;
      var shown = 0;
      placed.forEach(function (g, k) {
        if (!g.on) return;
        shown++;
        ctx.save();
        ctx.translate(g.x, g.y);
        ctx.rotate(g.angle);
        ctx.fillText(chars[k], 0, -5);
        ctx.restore();
      });
      ctx.restore();

      pts.forEach(function (p, k) { D.handle(ctx, p, { kind: k === 0 || k === 3 ? 'anchor' : 'handle', hot: drag.isHot(k) }); });

      // How far apart neighbouring letters really are, along the curve, versus what the font asked for.
      var lo = Infinity, hi = 0;
      for (var j = 0; j + 1 < placed.length; j++) {
        if (!placed[j].on || !placed[j + 1].on || chars[j] === ' ' || chars[j + 1] === ' ') continue;
        var want = (adv[j] + adv[j + 1]) / 2;
        var got = lengthAtT(tab, placed[j + 1].t) - lengthAtT(tab, placed[j].t);
        if (want > 0.5) { lo = Math.min(lo, got / want); hi = Math.max(hi, got / want); }
      }
      var dropped = chars.length - shown, s;
      if (lo === Infinity) s = 'Drag the points to give the text some room.';
      else if (mode === 'naive') s = 'Equal t steps: letters end up between ' + Math.round(lo * 100) + '% and ' + Math.round(hi * 100) + '% of their intended spacing, squeezed where the curve is slow and stretched where it’s fast.';
      else s = 'Arc length: every letter is ' + (Math.max(1 - lo, hi - 1) < 0.015 ? 'within 1.5%' : 'between ' + Math.round(lo * 100) + '% and ' + Math.round(hi * 100) + '%') + ' of its intended spacing, measured along the curve.';
      if (dropped > 0) s += ' ' + dropped + (dropped === 1 ? ' letter runs' : ' letters run') + ' off the end and ' + (dropped === 1 ? 'isn’t' : 'aren’t') + ' drawn.';
      setText(out, s + ' The curve is ' + Math.round(tab.total) + 'px long.');
    }, { aspect: 0.48, minHeight: 280, maxHeight: 400 });

    pts = scaler(st, [[0.06, 0.78], [0.3, -0.05], [0.42, 1.12], [0.94, 0.26]]);
    pts.forEach(function (p) { p.y = clamp(p.y, 10, st.h - 10); });
    drag = Kit.drag(st, pts);
    Kit.ui.segmented(document.getElementById('path-mode'), function (v) { mode = v; st.redraw(); });
    Kit.ui.slider(document.getElementById('path-offset'), function (v) { offset = v / 100; st.redraw(); }, function (v) { return v + '%'; });
    onFonts(st.redraw);
    st.redraw();
  })();

  /* ---------------- Challenge: break it better ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-out');
    var PARA = 'Greedy line breaking fills each line as far as it can and never looks back. When a particularly unwieldy word arrives, the line before it is left half empty. Push a short word down a line or two earlier and the holes even out. The computer can find that by itself, and so can you.';
    var P = paragraphModel(PARA), sopts = { height: 300 }, ems = 16, breaks = [], hd = [], best = 0, greedyCost = 0;
    var ready = false, touched = false, solved = false, drag, geo = null;

    function setup() {
      var items = P.items, o = P.o;
      if (!touched) {
        var pick = pickChallengeWidth(items, o, REF, 12, 26, 0.25);
        ems = pick ? pick.ems : 16;
      }
      var W = ems * REF, g = breakGreedy(items, W, o);
      if (!touched || breaks.length !== g.length - 1) {
        breaks = g.slice(1).map(function (ln) { return ln.start; });
        touched = false;
      }
      hd = breaks.map(function () { return { x: 0, y: 0 }; });
      best = describe(items, breakOptimal(items, W, o), W, o).cost;
      greedyCost = describe(items, g, W, o).cost;
    }
    function lines() {
      var starts = [0].concat(breaks), n = P.items.length;
      return starts.map(function (s, i) { return { start: s, end: i + 1 < starts.length ? starts[i + 1] : n }; });
    }
    function geometry(w) {
      var pad = 16, fpx = clamp((w - pad * 2 - 34) / ems, 11, 17);
      return { pad: pad, fpx: fpx, k: fpx / REF, x: pad, y: 66, lh: Math.round(fpx * 1.75) };
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w) {
      if (!ready) return;
      var c = C(), g = geometry(w), items = P.items, o = P.o, W = ems * REF, Wpx = W * g.k;
      geo = g;
      var lay = describe(items, lines(), W, o);
      fitHeight(st, sopts, g.y + lay.lines.length * g.lh + 20);
      D.grid(ctx, w, sopts.height);

      // The score meter: your raggedness against the best possible one.
      var k2 = g.k * g.k, yours = lay.cost * k2, target = best * k2, greedy = greedyCost * k2;
      var mx = g.pad, mw = w - g.pad * 2, my = 34, top = Math.max(greedy, yours) * 1.08 || 1;
      var ok = !lay.overflow && lay.cost <= best * (1 + 1e-9) + 1e-6;
      D.label(ctx, 'Raggedness', mx, my - 12, { size: 12, color: c.text });
      D.label(ctx, lay.overflow ? 'a line overflows' : thousands(yours) + (ok ? ' · optimal' : ' · best is ' + thousands(target)), mx + mw, my - 12, { size: 12, align: 'right', color: ok ? c.accent3 : lay.overflow ? c.danger : c.muted });
      band(ctx, mx, my - 4, mw, 9, c.muted, 0.15);
      if (lay.overflow) hatch(ctx, mx, my - 4, mw, 9, c.danger, 0.2);
      else band(ctx, mx, my - 4, mw * Math.min(1, yours / top), 9, ok ? c.accent3 : c.accent2, 0.9);
      var tx = mx + mw * target / top, gx = mx + mw * greedy / top;
      D.line(ctx, { x: tx, y: my - 8 }, { x: tx, y: my + 9 }, c.accent3, 2.5);
      D.line(ctx, { x: gx, y: my - 8 }, { x: gx, y: my + 9 }, c.muted, 1.5, [2, 2]);
      D.label(ctx, 'best', tx, my + 21, { size: 10, align: 'center', color: c.accent3 });
      if (gx - tx > 40) D.label(ctx, 'greedy', gx, my + 21, { size: 10, align: 'center', color: c.muted });

      lay.lines.forEach(function (ln, i) {
        var t = g.y + i * g.lh, base = t + g.lh * 0.7, al = alignLine(items, ln, W, 'left', ln.last, o);
        if (ln.slack < -1e-6) band(ctx, g.x + Wpx, t + 3, -ln.slack * g.k, g.lh - 6, c.danger, 0.25);
        else if (!ln.last) band(ctx, g.x + ln.width * g.k + 3, t + 3, ln.slack * g.k - 3, g.lh - 6, c.danger, 0.05 + 0.5 * Math.min(1, ln.slack / W * 2.5));
        else {
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = c.border;
          ctx.strokeRect(g.x + ln.width * g.k + 4, t + 4, Math.max(0, ln.slack * g.k - 5), g.lh - 8);
          ctx.restore();
          if (ln.slack * g.k > 60) D.label(ctx, 'last line: free', g.x + Wpx - 6, base, { size: 10, align: 'right', color: c.muted, weight: 600 });
        }
        ctx.save();
        ctx.font = paraFont(g.fpx);
        ctx.textBaseline = 'alphabetic';
        for (var j = ln.start; j < ln.end; j++) {
          var xx = al.xs[j - ln.start];
          ctx.fillStyle = xx + items[j].w > W + 1e-6 ? c.danger : c.text;
          ctx.fillText(items[j].text, g.x + xx * g.k, base);
        }
        ctx.restore();
        if (i < hd.length) {
          hd[i].x = g.x + ln.width * g.k + 10;
          hd[i].y = t + g.lh / 2;
        }
      });
      columnEdge(ctx, g.x + Wpx, g.y - 4, g.y + lay.lines.length * g.lh + 4, c);
      hd.forEach(function (p, i) {
        var bad = lay.lines[i].slack < -1e-6;
        D.handle(ctx, p, { kind: 'handle', r: 5, color: bad ? c.danger : c.accent, hot: drag.isHot(i) });
      });

      var s;
      if (ok) {
        s = 'That’s optimal: ' + thousands(yours) + ', the same score as the dynamic program. Greedy managed ' + thousands(greedy) + '.';
        if (!solved && touched) { solved = true; if (window.Site) Site.solve('text-1'); }
      } else if (lay.overflow) {
        var bad = 0;
        lay.lines.forEach(function (ln, i) { if (!bad && ln.slack < -1e-6) bad = i + 1; });
        s = 'Line ' + bad + ' is wider than the column. Push its last word down, or pull fewer words up.';
      } else {
        var over = (yours - target) / target;
        s = (over < 0.12 ? 'So close: your' : 'Your') + ' raggedness is ' + thousands(yours) + ', ' + Math.round(over * 100) + '% above the best possible ' + thousands(target) + '.' +
          (yours > greedy + 0.5 ? ' That’s worse than greedy’s ' + thousands(greedy) + '.' : '');
      }
      setText(out, s);
    }, sopts);

    var canvas = st.canvas;
    function nudge(i, dir) {
      var lo = (i ? breaks[i - 1] : 0) + 1, hi = (i + 1 < breaks.length ? breaks[i + 1] : P.items.length) - 1;
      var v = clamp(breaks[i] + dir, lo, hi);
      if (v !== breaks[i]) { breaks[i] = v; touched = true; }
    }
    // Arrow keys move a break one word at a time (registered before Kit.drag, which would move it a pixel).
    canvas.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var i = drag ? drag.focused : -1;
      if (i < 0 || i >= breaks.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      nudge(i, e.key === 'ArrowLeft' ? -1 : 1);
      st.redraw();
    });
    drag = Kit.drag(st, function () { return hd; }, {
      onDrag: function (p, i) {
        if (!geo) return;
        // Snap the break to the word boundary nearest the pointer.
        var items = P.items, o = P.o, start = i ? breaks[i - 1] : 0;
        var hi = (i + 1 < breaks.length ? breaks[i + 1] : items.length) - 1, bestJ = breaks[i], bestD = Infinity;
        for (var j = start + 1; j <= hi; j++) {
          var d = Math.abs(geo.x + lineWidth(items, start, j, o) * geo.k + 10 - p.x);
          if (d < bestD) { bestD = d; bestJ = j; }
        }
        if (bestJ !== breaks[i]) { breaks[i] = bestJ; touched = true; }
      }
    });
    document.getElementById('ch-reset').addEventListener('click', function () {
      touched = false;
      solved = false;
      breaks = [];
      setup();
      st.redraw();
    });
    onFonts(function () { P.load(); setup(); st.redraw(); });
    setup();
    ready = true;
    st.redraw();
  })();
})();
