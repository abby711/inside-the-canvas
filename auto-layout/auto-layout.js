/* Chapter 6 · Auto-layout */
(function () {
  'use strict';

  /* ================================================================== */
  /* A small auto-layout engine. Pure functions: no DOM, tested in Node. */
  /* ================================================================== */
  /*
   * A node is a leaf or a frame (a node with `children`).
   *   id          a name
   *   sizing      { w, h }: 'fixed' | 'hug' | 'fill' per axis (default 'fixed')
   *   size        { w, h }: the fixed size
   *   content     { w, h }: a leaf's intrinsic size (its text, its image…), used when it hugs
   *   min, max    { w?, h? }: optional limits, applied to whatever size the node ends up with
   * Frames also have:
   *   direction   'horizontal' | 'vertical'
   *   padding     { t, r, b, l }
   *   gap         spacing between children (ignored by space-between)
   *   distribute  'start' | 'center' | 'end' | 'space-between'   (primary axis)
   *   align       'start' | 'center' | 'end' | 'stretch'         (counter axis)
   *
   * layout(root) runs two passes:
   *   measure  bottom-up: every node works out the size it would like (hug sizes come from children)
   *   arrange  top-down:  every frame knows its final size, shares leftover space among fill
   *                       children, then positions each child and recurses into it
   */

  var AXES = {
    horizontal: { main: 'w', cross: 'h', mPos: 'x', cPos: 'y', mStart: 'l', mEnd: 'r', cStart: 't', cEnd: 'b' },
    vertical: { main: 'h', cross: 'w', mPos: 'y', cPos: 'x', mStart: 't', mEnd: 'b', cStart: 'l', cEnd: 'r' }
  };

  function axesOf(n) { return n.direction === 'vertical' ? AXES.vertical : AXES.horizontal; }
  function isFrame(n) { return Object.prototype.toString.call(n.children) === '[object Array]'; }
  function sizingOf(n, a) { return (n.sizing && n.sizing[a]) || 'fixed'; }
  function padOf(n, side) { return (n.padding && n.padding[side]) || 0; }
  function gapOf(n) { return n.distribute === 'space-between' ? 0 : (n.gap || 0); }
  function limitOf(n, kind, a) { var o = n[kind]; return o && o[a] != null ? o[a] : null; }

  /** Effective min on axis a: the node's own min, and a frame is never smaller than its padding. */
  function minOf(n, a) {
    var lo = limitOf(n, 'min', a);
    if (isFrame(n)) {
      var pad = a === 'w' ? padOf(n, 'l') + padOf(n, 'r') : padOf(n, 't') + padOf(n, 'b');
      if (pad > 0) lo = lo == null ? pad : Math.max(lo, pad);
    }
    return lo;
  }

  /** Clamp a size to the node's min/max on axis a ('w' | 'h'). Min wins over max, as in CSS. */
  function limit(n, a, v) {
    var lo = minOf(n, a), hi = limitOf(n, 'max', a);
    if (hi != null && v > hi) v = hi;
    if (lo != null && v < lo) v = lo;
    return v;
  }
  function fixedSize(n, a) { return limit(n, a, (n.size && n.size[a]) || 0); }

  /**
   * Measure pass (bottom-up). Returns a tree of
   *   { node, kids, content, hug, natural }
   * content  size from the contents (a leaf's intrinsic size, or padding + children + gaps)
   * hug      content clamped to min/max
   * natural  the size this node asks its parent for: fixed → size, hug → hug,
   *          fill → hug (only used when the parent has to hug it; otherwise fill gets a share)
   */
  function measure(n) {
    var m = { node: n, kids: [], content: { w: 0, h: 0 } };
    if (isFrame(n)) {
      var A = axesOf(n), sum = 0, most = 0;
      m.kids = n.children.map(measure);
      m.kids.forEach(function (k) {
        sum += k.natural[A.main];
        // A child that will be stretched across has no fixed size on that axis: it offers its hug size.
        most = Math.max(most, n.align === 'stretch' ? k.hug[A.cross] : k.natural[A.cross]);
      });
      m.content[A.main] = padOf(n, A.mStart) + sum + gapOf(n) * Math.max(0, m.kids.length - 1) + padOf(n, A.mEnd);
      m.content[A.cross] = padOf(n, A.cStart) + most + padOf(n, A.cEnd);
    } else {
      var c = n.content || n.size || {};
      m.content.w = c.w || 0;
      m.content.h = c.h || 0;
    }
    m.hug = { w: limit(n, 'w', m.content.w), h: limit(n, 'h', m.content.h) };
    m.natural = {
      w: sizingOf(n, 'w') === 'fixed' ? fixedSize(n, 'w') : m.hug.w,
      h: sizingOf(n, 'h') === 'fixed' ? fixedSize(n, 'h') : m.hug.h
    };
    return m;
  }

  /**
   * Share `space` equally between fill children, honouring min/max the way CSS flexbox does:
   * give everyone an equal share, clamp, freeze the ones that hit a limit, and share what's left
   * again among the rest. items: [{min, max}]. Returns { sizes, rounds } (rounds explain each step).
   */
  function shareSpace(space, items) {
    var n = items.length, sizes = [], frozen = [], rounds = [], i;
    for (i = 0; i < n; i++) { sizes.push(0); frozen.push(false); }
    for (var guard = 0; guard <= n; guard++) {
      var open = [], left = space;
      for (i = 0; i < n; i++) { if (frozen[i]) left -= sizes[i]; else open.push(i); }
      if (!open.length) break;
      var share = Math.max(0, left) / open.length, total = 0, viol = {}, hits = [];
      open.forEach(function (j) {
        var it = items[j], v = share, hit = null;
        if (it.max != null && v > it.max) { v = it.max; hit = 'max'; }
        if (it.min != null && v < it.min) { v = it.min; hit = 'min'; }
        sizes[j] = v;
        viol[j] = v - share;
        total += v - share;
        if (hit) hits.push({ index: j, limit: hit, value: v });
      });
      var round = { left: left, share: share, open: open, frozen: [] };
      rounds.push(round);
      if (Math.abs(total) < 1e-9) { round.frozen = hits; break; } // every clamp is final
      // Positive total: some shares were too small, so freeze the min-clamped ones; negative: the max-clamped.
      hits.forEach(function (hcl) {
        if (total > 0 ? viol[hcl.index] > 0 : viol[hcl.index] < 0) { frozen[hcl.index] = true; round.frozen.push(hcl); }
      });
    }
    return { sizes: sizes, rounds: rounds };
  }

  /** Arrange pass (top-down): place measured node m in the box (x, y, w, h). Returns a box tree. */
  function arrange(m, x, y, w, h) {
    var n = m.node, box = { id: n.id, node: n, x: x, y: y, w: w, h: h, children: [] };
    if (!isFrame(n)) return box;
    var A = axesOf(n), kids = m.kids, N = kids.length, size = { w: w, h: h }, at = { x: x, y: y };
    var innerMain = size[A.main] - padOf(n, A.mStart) - padOf(n, A.mEnd);
    var innerCross = size[A.cross] - padOf(n, A.cStart) - padOf(n, A.cEnd);
    var hugsMain = sizingOf(n, A.main) === 'hug';
    var gapTotal = gapOf(n) * Math.max(0, N - 1);

    // 1. Primary-axis sizes. Fixed and hug children take their natural size; fill children wait.
    //    (A fill child of a frame that hugs it has nothing to fill, so it hugs instead.)
    var main = [], fills = [], asHug = [], taken = 0;
    kids.forEach(function (k, i) {
      var s = sizingOf(k.node, A.main);
      if (s === 'fill' && !hugsMain) { fills.push(i); main.push(0); return; }
      if (s === 'fill') asHug.push(i);
      main.push(k.natural[A.main]);
      taken += k.natural[A.main];
    });

    // 2. Fill children share what's left.
    var free = innerMain - taken - gapTotal;
    var shared = shareSpace(free, fills.map(function (i) {
      var kn = kids[i].node;
      return { min: minOf(kn, A.main), max: limitOf(kn, 'max', A.main) };
    }));
    fills.forEach(function (i, j) { main[i] = shared.sizes[j]; });

    // 3. Distribution: whatever is still left (negative = overflow) moves the children or spaces them.
    var used = gapTotal;
    main.forEach(function (s) { used += s; });
    var leftover = innerMain - used;
    var spacing = gapOf(n), offset = 0;
    if (n.distribute === 'space-between') spacing = N > 1 && leftover > 0 ? leftover / (N - 1) : 0;
    else offset = leftover * (n.distribute === 'center' ? 0.5 : n.distribute === 'end' ? 1 : 0);

    // 4. Counter axis: stretch/fill children take the inner size (clamped), the rest keep theirs; then align.
    var cAlign = n.align === 'center' ? 0.5 : n.align === 'end' ? 1 : 0;
    var cursor = at[A.mPos] + padOf(n, A.mStart) + offset;
    var crossStart = at[A.cPos] + padOf(n, A.cStart);
    var crossOverflow = 0;
    kids.forEach(function (k, i) {
      var kn = k.node;
      var stretch = n.align === 'stretch' || sizingOf(kn, A.cross) === 'fill';
      var cs = stretch ? limit(kn, A.cross, Math.max(0, innerCross)) : k.natural[A.cross];
      var p = {}, s = {};
      p[A.mPos] = cursor;
      p[A.cPos] = crossStart + (innerCross - cs) * cAlign;
      s[A.main] = main[i];
      s[A.cross] = cs;
      crossOverflow = Math.max(crossOverflow, cs - innerCross);
      box.children.push(arrange(k, p.x, p.y, s.w, s.h));
      cursor += main[i] + spacing;
    });

    box.info = {
      axes: A, innerMain: innerMain, innerCross: innerCross, taken: taken, gapTotal: gapTotal,
      free: free, fills: fills, rounds: shared.rounds, asHug: asHug, used: used, leftover: leftover,
      spacing: spacing, offset: offset,
      overflow: Math.max(0, -leftover), crossOverflow: Math.max(0, crossOverflow)
    };
    return box;
  }

  /** Lay out a whole tree. The root uses its fixed size, or its hug size on axes where it hugs. */
  function layout(root) {
    var m = measure(root);
    var w = sizingOf(root, 'w') === 'hug' ? m.hug.w : fixedSize(root, 'w');
    var h = sizingOf(root, 'h') === 'hug' ? m.hug.h : fixedSize(root, 'h');
    var box = arrange(m, root.x || 0, root.y || 0, w, h);
    box.measured = m;
    return box;
  }

  function walk(box, fn, parent, depth) {
    depth = depth || 0;
    fn(box, parent || null, depth);
    box.children.forEach(function (c) { walk(c, fn, box, depth + 1); });
  }

  function findBox(box, id) {
    var hit = null;
    walk(box, function (b) { if (!hit && b.id === id) hit = b; });
    return hit;
  }

  /* ---------------- The CSS flexbox equivalent ---------------- */

  var JUSTIFY = { start: 'flex-start', center: 'center', end: 'flex-end', 'space-between': 'space-between' };
  var ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' };
  var PROP = { w: 'width', h: 'height' };

  function cssPx(v) { return v === 0 ? '0' : (Math.round(v * 100) / 100) + 'px'; }
  function cssPadding(p) {
    p = p || {};
    var t = p.t || 0, r = p.r || 0, b = p.b || 0, l = p.l || 0;
    if (t === r && r === b && b === l) return cssPx(t);
    if (t === b && l === r) return cssPx(t) + ' ' + cssPx(r);
    return [t, r, b, l].map(cssPx).join(' ');
  }
  function pushLimits(d, n, a, skipMin) {
    if (!skipMin && limitOf(n, 'min', a) != null) d.push(['min-' + PROP[a], cssPx(limitOf(n, 'min', a))]);
    if (limitOf(n, 'max', a) != null) d.push(['max-' + PROP[a], cssPx(limitOf(n, 'max', a))]);
  }

  /**
   * Flexbox declarations for a frame and its (leaf) children: { frame: [decl], children: [{id, decls}] }.
   * A decl is [property, value, comment?]; a null property is a comment-only line.
   * naive = true gives the "obvious" translation, without the fixes that make it match the engine.
   */
  function toCSS(frame, naive) {
    var A = axesOf(frame);
    var f = [
      ['display', 'flex'],
      ['flex-direction', frame.direction === 'vertical' ? 'column' : 'row'],
      ['justify-content', JUSTIFY[frame.distribute] || 'flex-start'],
      ['align-items', ALIGN[frame.align] || 'flex-start']
    ];
    if (frame.distribute === 'space-between' && !naive) f.push(['gap', '0', 'auto spacing replaces the gap']);
    else f.push(['gap', cssPx(frame.gap || 0)]);
    f.push(['padding', cssPadding(frame.padding)]);
    f.push(['box-sizing', 'border-box', 'sizes include padding']);
    ['w', 'h'].forEach(function (a) {
      f.push([PROP[a], sizingOf(frame, a) === 'hug' ? 'fit-content' : cssPx(fixedSize(frame, a))]);
      pushLimits(f, frame, a);
    });
    var hugsMain = sizingOf(frame, A.main) === 'hug';
    var kids = (frame.children || []).map(function (k) {
      var d = [], mainProp = PROP[A.main], crossProp = PROP[A.cross];
      var ms = sizingOf(k, A.main), cs = sizingOf(k, A.cross);
      if (ms === 'fill' && hugsMain && !naive) { ms = 'hug'; d.push([null, null, 'Fill in a hugging frame acts as Hug']); }
      if (ms === 'fill') {
        d.push(['flex', '1']);
        if (!naive && limitOf(k, 'min', A.main) == null) d.push(['min-' + mainProp, '0', 'may shrink below its content']);
      } else {
        d.push([mainProp, ms === 'hug' ? 'fit-content' : cssPx(fixedSize(k, A.main))]);
        if (!naive) d.push(['flex-shrink', '0', 'overflow, don’t squash']);
      }
      if (cs === 'fill' && frame.align !== 'stretch') d.push(['align-self', 'stretch']);
      else if (frame.align === 'stretch' && !naive) d.push([null, null, crossProp + ' left auto, so it stretches']);
      else if (cs !== 'fill') d.push([crossProp, cs === 'hug' ? 'fit-content' : cssPx(fixedSize(k, A.cross))]);
      pushLimits(d, k, A.main);
      pushLimits(d, k, A.cross);
      return { id: k.id, decls: d };
    });
    return { frame: f, children: kids };
  }

  /** Plain-text stylesheet from toCSS() output. sel(id) names each child's selector. */
  function cssText(css, sel) {
    function block(name, decls) {
      var lines = decls.map(function (d) {
        if (d[0] == null) return '  /* ' + d[2] + ' */';
        return '  ' + d[0] + ': ' + d[1] + ';' + (d[2] ? '  /* ' + d[2] + ' */' : '');
      });
      return name + ' {\n' + lines.join('\n') + '\n}';
    }
    var out = [block('.frame', css.frame)];
    css.children.forEach(function (c) { out.push(block(sel ? sel(c.id) : '.' + String(c.id).toLowerCase(), c.decls)); });
    return out.join('\n\n');
  }

  var engine = {
    layout: layout, measure: measure, arrange: arrange, shareSpace: shareSpace,
    walk: walk, findBox: findBox, toCSS: toCSS, cssText: cssText,
    axesOf: axesOf, sizingOf: sizingOf, padOf: padOf, isFrame: isFrame
  };

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = engine;
    return;
  }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var M = Kit.math, D = Kit.draw, C = Kit.colors;
  var FONT = '"Libre Franklin", Helvetica, Arial, sans-serif';
  var NAME = { fixed: 'Fixed', hug: 'Hug', fill: 'Fill' };
  var NEXT = { fixed: 'hug', hug: 'fill', fill: 'fixed' };

  function fmt(v) {
    var r = Math.round(v * 10) / 10;
    if (r === 0) r = 0; // no "-0"
    return String(r).replace('-', '−');
  }
  function szColor(s, c) { return s === 'fill' ? c.accent2 : s === 'hug' ? c.accent3 : c.accent; }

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

  /** Translucent hatched area, like the padding highlight in a design tool. */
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

  function band(ctx, x, y, w, h, color, alpha) {
    if (w <= 0.5 || h <= 0.5) return;
    ctx.save();
    ctx.globalAlpha = alpha || 0.22;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  /** Dimension line with end ticks (horizontal if y1 === y2). */
  function dim(ctx, x1, y1, x2, y2, color, ticks) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    var horiz = Math.abs(y2 - y1) < Math.abs(x2 - x1);
    (ticks || [x1, x2].map(function (v, i) { return horiz ? v : [y1, y2][i]; })).forEach(function (t) {
      if (horiz) { ctx.moveTo(t, y1 - 4); ctx.lineTo(t, y1 + 4); } else { ctx.moveTo(x1 - 4, t); ctx.lineTo(x1 + 4, t); }
    });
    ctx.stroke();
    ctx.restore();
  }

  /** A leaf layer: tinted box, name and tag. */
  function drawLeaf(ctx, b, c, o) {
    var col = o.color;
    ctx.save();
    if (o.alpha != null) ctx.globalAlpha = o.alpha;
    var base = ctx.globalAlpha;
    if (b.w > 0.5 && b.h > 0.5) {
      ctx.fillStyle = c.surface;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = base * 0.16;
      ctx.fillStyle = col;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = base;
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = o.hot ? 2.5 : 1.5;
    ctx.strokeRect(b.x, b.y, Math.max(0, b.w), Math.max(0, b.h));
    if (b.w >= 22 && b.h >= 16 && o.name) {
      var showTag = o.tag && b.h >= 38 && b.w >= 34;
      ctx.fillStyle = c.text;
      ctx.font = '700 13px ' + FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(o.name, b.x + b.w / 2, b.y + b.h / 2 - (showTag ? 7 : 0));
      if (showTag) {
        ctx.font = '600 11px ' + FONT;
        ctx.fillStyle = col;
        var tag = o.tag;
        while (tag.length > 4 && ctx.measureText(tag).width > b.w - 6) tag = tag.slice(0, tag.lastIndexOf(' ') > 0 ? tag.lastIndexOf(' ') : tag.length - 1);
        ctx.fillText(tag, b.x + b.w / 2, b.y + b.h / 2 + 9);
      }
    }
    ctx.restore();
  }

  /** Pink padding areas and red gap stripes with their values. */
  function drawSpacing(ctx, box, c) {
    var n = box.node, I = box.info, A = I.axes;
    var x = box.x, y = box.y, w = box.w, h = box.h;
    var t = padOf(n, 't'), r = padOf(n, 'r'), bt = padOf(n, 'b'), l = padOf(n, 'l');
    var col = c.danger, chips = [];
    hatch(ctx, x, y, w, t, col);
    hatch(ctx, x, y + h - bt, w, bt, col);
    hatch(ctx, x, y + t, l, h - t - bt, col);
    hatch(ctx, x + w - r, y + t, r, h - t - bt, col);
    if (t) chips.push([fmt(t), x + w / 2, y + t / 2]);
    if (bt) chips.push([fmt(bt), x + w / 2, y + h - bt / 2]);
    if (l) chips.push([fmt(l), x + l / 2, y + h / 2]);
    if (r) chips.push([fmt(r), x + w - r / 2, y + h / 2]);
    var kids = box.children;
    for (var i = 0; i < kids.length - 1; i++) {
      var a = kids[i], b = kids[i + 1];
      if (A.main === 'w') {
        var gx = a.x + a.w, gw = b.x - gx;
        if (gw > 0.5) { band(ctx, gx, y + t, gw, h - t - bt, col); chips.push([fmt(gw), gx + gw / 2, y + t + (h - t - bt) / 2]); }
      } else {
        var gy = a.y + a.h, gh = b.y - gy;
        if (gh > 0.5) { band(ctx, x + l, gy, w - l - r, gh, col); chips.push([fmt(gh), x + l + (w - l - r) / 2, gy + gh / 2]); }
      }
    }
    return chips; // drawn last, above the children
  }

  function insideRect(p, b) { return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; }

  /**
   * Draw a laid-out frame with leaf children: frame, spacing, children (faded and hatched where they
   * spill outside the frame), overflow badge and the size badge underneath.
   */
  function drawFrameScene(ctx, st, box, o) {
    var c = C(), n = box.node, I = box.info;
    ctx.save();
    ctx.fillStyle = c.surface;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.restore();
    D.label(ctx, o.title || 'Frame', box.x, box.y - 8, { color: c.muted, size: 12 });
    var chips = o.spacing ? drawSpacing(ctx, box, c) : [];
    function kids(alpha) {
      box.children.forEach(function (b, i) {
        var kn = b.node, s = sizingOf(kn, I.axes.main);
        if (s === 'fill' && I.asHug.indexOf(i) >= 0) s = 'hug';
        drawLeaf(ctx, b, c, {
          color: szColor(s, c), name: kn.id, tag: o.tag ? o.tag(b, s) : NAME[s],
          hot: o.hot === i, alpha: alpha
        });
      });
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    kids(1);
    ctx.restore();
    var spills = I.overflow > 0.05 || I.crossOverflow > 0.05;
    if (spills) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, st.w, st.h);
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip('evenodd');
      kids(0.45);
      box.children.forEach(function (b) { hatch(ctx, b.x, b.y, b.w, b.h, c.danger, 0.12); });
      ctx.restore();
    }
    ctx.save();
    ctx.strokeStyle = o.stroke || c.accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
    chips.forEach(function (ch) { chip(ctx, ch[0], ch[1], ch[2], c.danger, c.surface); });
    if (spills) {
      var amount = Math.max(I.overflow, I.crossOverflow);
      chip(ctx, 'Overflow ' + fmt(amount), box.x + box.w, box.y - 13, c.danger, c.surface, { align: 'right' });
    }
    if (o.sizeBadge !== false) {
      var sw = sizingOf(n, 'w') === 'hug' ? 'Hug ' : '', sh = sizingOf(n, 'h') === 'hug' ? 'Hug ' : '';
      chip(ctx, sw + fmt(box.w) + ' × ' + sh + fmt(box.h), box.x + box.w / 2, box.y + box.h + 16, c.accent, c.surface);
    }
  }

  /** Words for the readout under a playground. */
  function summary(box) {
    var I = box.info, word = I.axes.main === 'w' ? 'width' : 'height', kidsSum = 0;
    box.children.forEach(function (b) { kidsSum += b[I.axes.main]; });
    var s = 'Inner ' + word + ' ' + fmt(I.innerMain) + ' − children ' + fmt(kidsSum);
    if (box.node.distribute === 'space-between') {
      if (I.overflow > 0.05) return s + ' = ' + fmt(I.leftover) + ': they overflow by ' + fmt(I.overflow) + 'px';
      return s + ' = ' + fmt(I.leftover) + ', shared as ' + fmt(I.spacing) + 'px gaps';
    }
    s += ' − gaps ' + fmt(I.gapTotal) + ' = ' + fmt(I.leftover);
    if (I.overflow > 0.05) return s + ': they overflow by ' + fmt(I.overflow) + 'px';
    return s + ' left over';
  }

  /* ---------------- Shared playground (figures 1 and 5 show the same frame) ---------------- */

  var PG = {
    s: {
      direction: 'horizontal', distribute: 'start', align: 'center', gap: 12, padH: 16, padV: 16,
      wSizing: 'fixed', hSizing: 'fixed', w: 0, h: 0,
      kids: [
        { id: 'A', sizing: { w: 'fixed', h: 'fixed' }, size: { w: 56, h: 40 }, content: { w: 36, h: 20 } },
        { id: 'B', sizing: { w: 'fixed', h: 'fixed' }, size: { w: 72, h: 60 }, content: { w: 52, h: 28 } },
        { id: 'C', sizing: { w: 'fixed', h: 'fixed' }, size: { w: 48, h: 52 }, content: { w: 28, h: 20 } }
      ]
    },
    fns: [],
    on: function (f) { this.fns.push(f); },
    set: function (k, v) { if (this.s[k] === v) return; this.s[k] = v; this.emit(); },
    emit: function () { this.fns.forEach(function (f) { f(); }); }
  };
  var PG_ORIGIN = { x: 24, y: 44 };
  var PG_STAGE = { aspect: 0.56, minHeight: 320, maxHeight: 420 };

  function pgFrame(maxW, maxH) {
    var s = PG.s;
    return {
      id: 'Frame', x: PG_ORIGIN.x, y: PG_ORIGIN.y,
      direction: s.direction, distribute: s.distribute, align: s.align, gap: s.gap,
      padding: { t: s.padV, r: s.padH, b: s.padV, l: s.padH },
      sizing: { w: s.wSizing, h: s.hSizing },
      size: { w: Math.min(s.w, maxW), h: Math.min(s.h, maxH) },
      children: s.kids
    };
  }
  function pgMainAxis() { return PG.s.direction === 'vertical' ? 'h' : 'w'; }
  function pgCycle(i) {
    var k = PG.s.kids[i], a = pgMainAxis();
    k.sizing[a] = NEXT[k.sizing[a]];
    PG.emit();
  }

  /** Builds a playground figure on `fig`. opts.after(ctx, box, frame, st) draws extra layers. */
  function playground(fig, opts) {
    opts = opts || {};
    var ready = false, corner = { x: 0, y: 0 }, inst = { box: null, frame: null }, drag;
    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      D.grid(ctx, w, h);
      var maxW = w - PG_ORIGIN.x - 24, maxH = h - PG_ORIGIN.y - 36;
      if (!PG.s.w) { PG.s.w = Math.round(Math.min(520, Math.max(maxW * 0.72, Math.min(maxW, 250)))); PG.s.h = Math.round(Math.min(240, maxH * 0.75)); }
      var frame = pgFrame(maxW, maxH);
      var box = layout(frame);
      inst.box = box;
      inst.frame = frame;
      corner.x = box.x + box.w;
      corner.y = box.y + box.h;
      drawFrameScene(ctx, st, box, {
        spacing: opts.spacing ? opts.spacing() : true,
        hot: inst.hover,
        tag: function (b, s) { return NAME[s]; }
      });
      if (PG.s.wSizing === 'fixed' || PG.s.hSizing === 'fixed') {
        D.handle(ctx, corner, { kind: 'anchor', r: 5, hot: drag.isHot(0) });
      }
      if (opts.after) opts.after(ctx, box, frame, st);
    }, PG_STAGE);

    drag = Kit.drag(st, [corner], {
      filter: function () { return PG.s.wSizing === 'fixed' || PG.s.hSizing === 'fixed'; },
      onDrag: function (p) {
        var minW = PG.s.padH * 2 + 4, minH = PG.s.padV * 2 + 4;
        if (PG.s.wSizing === 'fixed') PG.s.w = Math.round(Math.max(minW, Math.min(st.w - PG_ORIGIN.x - 24, p.x - PG_ORIGIN.x)));
        if (PG.s.hSizing === 'fixed') PG.s.h = Math.round(Math.max(minH, Math.min(st.h - PG_ORIGIN.y - 36, p.y - PG_ORIGIN.y)));
        PG.emit();
      }
    });

    if (opts.clickable) clickToCycle(st, drag, corner, function () {
      return inst.box ? inst.box.children : [];
    }, pgCycle, function (i) { if (inst.hover !== i) { inst.hover = i; st.redraw(); } });

    PG.on(st.redraw);
    ready = true;
    st.redraw();
    inst.st = st;
    return inst;
  }

  /** Click (or tap) a box to cycle it; ignores presses that start on the drag handle. */
  function clickToCycle(st, drag, handle, getBoxes, cycle, onHover) {
    var canvas = st.canvas, down = null;
    function local(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function hitIndex(p) {
      var bs = getBoxes();
      for (var i = bs.length - 1; i >= 0; i--) if (insideRect(p, bs[i])) return i;
      return -1;
    }
    canvas.addEventListener('pointerdown', function (e) {
      var p = local(e), rad = e.pointerType === 'touch' ? 24 : 16;
      down = { x: p.x, y: p.y, onHandle: handle && M.dist(p, handle) <= rad };
    });
    canvas.addEventListener('click', function (e) {
      if (!down || down.onHandle) return;
      var p = local(e);
      if (M.dist(p, down) > 5) return;
      var i = hitIndex(p);
      if (i >= 0) cycle(i);
    });
    canvas.addEventListener('pointermove', function (e) {
      if (canvas.classList.contains('dragging')) return;
      var i = drag && drag.hover >= 0 ? -1 : hitIndex(local(e));
      canvas.style.cursor = i >= 0 ? 'pointer' : '';
      if (onHover) onHover(i);
    });
    canvas.addEventListener('pointerleave', function () { canvas.style.cursor = ''; if (onHover) onHover(-1); });
  }

  /* Bind a segmented control / slider to a key of the shared playground, both ways. */
  function bindSeg(id, key) {
    var el = document.getElementById(id), cur = null;
    if (!el) return;
    var seg = Kit.ui.segmented(el, function (v) { cur = v; PG.set(key, v); });
    PG.on(function () { if (PG.s[key] !== cur) seg.select(PG.s[key]); });
  }
  function bindSlider(id, key) {
    var el = document.getElementById(id), cur = null;
    if (!el) return;
    var s = Kit.ui.slider(el, function (v) { cur = v; PG.set(key, v); }, function (v) { return v + 'px'; });
    PG.on(function () { if (PG.s[key] !== cur) s.set(PG.s[key]); });
  }

  /* ---------------- Figure 1: the playground ---------------- */
  (function () {
    var fig = document.getElementById('fig-playground');
    var showSpacing = true, read = document.getElementById('pg-read');
    bindSeg('pg-dir', 'direction');
    bindSeg('pg-dist', 'distribute');
    bindSeg('pg-align', 'align');
    bindSlider('pg-gap', 'gap');
    bindSlider('pg-padh', 'padH');
    bindSlider('pg-padv', 'padV');
    bindSeg('pg-w', 'wSizing');
    bindSeg('pg-h', 'hSizing');
    var inst = playground(fig, {
      spacing: function () { return showSpacing; },
      after: function (ctx, box) { read.textContent = summary(box); }
    });
    Kit.ui.toggle(document.getElementById('pg-spacing'), function (v) { showSpacing = v; inst.st.redraw(); });
  })();

  /* ---------------- Figure 2: fixed, hug, fill (and min/max) ---------------- */
  (function () {
    var fig = document.getElementById('fig-sizing');
    var explain = document.getElementById('sizing-explain');
    var ORIGIN = { x: 24, y: 40 };
    var kids = [
      { id: 'A', sizing: { w: 'fixed', h: 'fixed' }, size: { w: 80, h: 48 }, content: { w: 52, h: 20 } },
      { id: 'B', sizing: { w: 'fill', h: 'fixed' }, size: { w: 96, h: 48 }, content: { w: 36, h: 20 } },
      { id: 'C', sizing: { w: 'fill', h: 'fixed' }, size: { w: 72, h: 48 }, content: { w: 72, h: 20 } }
    ];
    var frameW = 0, ready = false, hover = -1, handle = { x: 0, y: 0 }, drag, last = null, lastBox = null;
    var buttons = ['size-a', 'size-b', 'size-c'].map(function (id) { return document.getElementById(id); });

    function frame(maxW) {
      return {
        id: 'Frame', x: ORIGIN.x, y: ORIGIN.y, direction: 'horizontal', distribute: 'start', align: 'center', gap: 12,
        padding: { t: 16, r: 16, b: 16, l: 16 }, sizing: { w: 'fixed', h: 'hug' },
        size: { w: Math.min(frameW, maxW), h: 0 }, children: kids
      };
    }

    function words(box) {
      var I = box.info, ids = I.fills.map(function (i) { return kids[i].id; });
      var s = 'Inner width ' + fmt(I.innerMain) + ' − fixed and hug ' + fmt(I.taken) + ' − gaps ' + fmt(I.gapTotal) + ' = ' + fmt(I.free) + ' free. ';
      if (!ids.length) {
        if (I.overflow > 0.05) return s + 'Nobody fills, and the children overflow by ' + fmt(I.overflow) + 'px.';
        return s + 'Nobody fills, so it stays empty at the end.';
      }
      I.rounds.forEach(function (r, k) {
        var who = r.open.map(function (j) { return ids[j]; });
        s += (I.rounds.length > 1 ? 'Round ' + (k + 1) + ': ' : '') + fmt(Math.max(0, r.left)) + ' ÷ ' + who.length + ' = ' + fmt(r.share) + (who.length > 1 ? ' each. ' : ' for ' + who[0] + '. ');
        r.frozen.forEach(function (f) {
          s += ids[f.index] + ' hits its ' + f.limit + ' of ' + fmt(f.value) + ', so it stops there. ';
        });
      });
      if (I.free < 0) s += 'There’s no room, so fill children get nothing (or their min) and the rest overflows.';
      return s.trim();
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      D.grid(ctx, w, h);
      var maxW = w - ORIGIN.x - 24;
      if (!frameW) frameW = Math.round(Math.min(480, maxW));
      var box = layout(frame(maxW));
      var I = box.info;
      lastBox = box;
      handle.x = box.x + box.w;
      handle.y = box.y + box.h / 2;
      drawFrameScene(ctx, st, box, {
        spacing: false, hot: hover, sizeBadge: false,
        tag: function (b, s) { return NAME[s] + ' ' + fmt(b.w); }
      });
      var below = box.y + box.h + 18;
      // Fill shares, and where clamping moved them
      I.fills.forEach(function (i) {
        var b = box.children[i], first = I.rounds[0] ? I.rounds[0].share : b.w;
        var clamped = (kids[i].max && b.w === kids[i].max.w) || (kids[i].min && b.w === kids[i].min.w);
        if (clamped && Math.abs(first - b.w) > 0.5) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = c.accent2;
          ctx.globalAlpha = 0.8;
          ctx.strokeRect(b.x, b.y - 4, first, b.h + 8);
          ctx.restore();
        }
        if (b.w > 0.5) {
          dim(ctx, b.x, below, b.x + b.w, below, c.accent2);
          var lim = !clamped ? '' : kids[i].max && b.w === kids[i].max.w ? ' (max)' : ' (min)';
          chip(ctx, fmt(b.w) + lim, b.x + b.w / 2, below + 14, c.accent2, c.surface);
        }
      });
      if (!I.fills.length && I.leftover > 0.5) {
        var lx = box.x + box.w - 16 - I.leftover;
        hatch(ctx, lx, box.y + 16, I.leftover, box.h - 32, c.muted, 0.08);
        chip(ctx, fmt(I.leftover) + ' unused', lx + I.leftover / 2, below + 6, c.muted, c.surface);
      }
      D.handle(ctx, handle, { kind: 'handle', r: 5, hot: drag.isHot(0) });
      chip(ctx, fmt(box.w) + ' × Hug ' + fmt(box.h), box.x + box.w, box.y - 14, c.accent, c.surface, { align: 'right' });
      var text = words(box);
      if (text !== last) { explain.textContent = text; last = text; }
      buttons.forEach(function (btn, i) {
        var t = kids[i].id + ': ' + NAME[kids[i].sizing.w];
        if (btn.textContent !== t) btn.textContent = t;
      });
    }, { aspect: 0.32, minHeight: 200, maxHeight: 230 });

    drag = Kit.drag(st, [handle], {
      onDrag: function (p) {
        frameW = Math.round(Math.max(120, Math.min(st.w - ORIGIN.x - 24, p.x - ORIGIN.x)));
      }
    });
    function cycle(i) { kids[i].sizing.w = NEXT[kids[i].sizing.w]; st.redraw(); }
    clickToCycle(st, drag, handle, function () { return lastBox ? lastBox.children : []; }, cycle, function (i) {
      if (hover !== i) { hover = i; st.redraw(); }
    });
    buttons.forEach(function (btn, i) { btn.addEventListener('click', function () { cycle(i); }); });

    Kit.ui.slider(document.getElementById('size-bmax'), function (v) {
      kids[1].max = v >= 300 ? null : { w: v };
      st.redraw();
    }, function (v) { return v >= 300 ? 'none' : v + 'px'; });
    Kit.ui.slider(document.getElementById('size-cmin'), function (v) {
      kids[2].min = v <= 0 ? null : { w: v };
      st.redraw();
    }, function (v) { return v <= 0 ? 'none' : v + 'px'; });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 3: hug, and the two passes ---------------- */
  (function () {
    var fig = document.getElementById('fig-hug');
    var explain = document.getElementById('hug-explain');
    var TEXT = 'Download the full report now';
    var len = 12, pass = 'measure', step = 5, ready = false;
    var icon = { id: 'Icon', sizing: { w: 'fixed', h: 'fixed' }, size: { w: 20, h: 20 } };
    var label = { id: 'Label', sizing: { w: 'hug', h: 'hug' }, content: { w: 0, h: 16 } };
    var button = {
      id: 'Button', direction: 'horizontal', padding: { t: 8, r: 12, b: 8, l: 10 }, gap: 8, align: 'center',
      sizing: { w: 'hug', h: 'hug' }, children: [icon, label]
    };
    var caption = { id: 'Caption', sizing: { w: 'fixed', h: 'fixed' }, size: { w: 120, h: 8 } };
    var card = {
      id: 'Card', x: 24, y: 54, direction: 'vertical', padding: { t: 12, r: 12, b: 12, l: 12 }, gap: 10, align: 'start',
      sizing: { w: 'hug', h: 'hug' }, children: [button, caption]
    };
    var LABEL_FONT = '600 13px ' + FONT;

    function order(box, post) {
      var out = [];
      (function rec(b, parent) {
        if (!post) out.push({ b: b, parent: parent });
        b.children.forEach(function (k) { rec(k, b); });
        if (post) out.push({ b: b, parent: parent });
      })(box, null);
      return out;
    }
    function measuredOf(m, node) {
      if (m.node === node) return m;
      for (var i = 0; i < m.kids.length; i++) { var hit = measuredOf(m.kids[i], node); if (hit) return hit; }
      return null;
    }

    function measureWords(e, root) {
      var n = e.b.node, m = measuredOf(root.measured, n);
      if (!isFrame(n)) {
        return n.id + (sizingOf(n, 'w') === 'fixed' ? ' is fixed: ' : ' hugs its text: ') + fmt(m.natural.w) + ' × ' + fmt(m.natural.h) + '.';
      }
      var A = axesOf(n), parts = [padOf(n, A.mStart)];
      m.kids.forEach(function (k, i) { if (i) parts.push(n.gap || 0); parts.push(k.natural[A.main]); });
      parts.push(padOf(n, A.mEnd));
      var mainStr = parts.map(fmt).join(' + ') + ' = ' + fmt(m.content[A.main]);
      var crossStr = fmt(padOf(n, A.cStart)) + ' + max(' + m.kids.map(function (k) { return fmt(k.natural[A.cross]); }).join(', ') + ') + ' + fmt(padOf(n, A.cEnd)) + ' = ' + fmt(m.content[A.cross]);
      var wStr = A.main === 'w' ? mainStr : crossStr, hStr = A.main === 'w' ? crossStr : mainStr;
      return n.id + ' hugs, so it adds up its children along its direction and takes the biggest across it. Width = ' + wStr + '. Height = ' + hStr + '.';
    }

    function arrangeWords(e, root) {
      var b = e.b, n = b.node;
      if (!e.parent) return n.id + ' is the top of the tree, so it takes the size it measured, ' + fmt(b.w) + ' × ' + fmt(b.h) + ', and sits at (0, 0). Now it can place its children.';
      var p = e.parent, pn = p.node, A = axesOf(pn), idx = p.children.indexOf(b);
      var rel = function (bx, k) { return bx[k] - root[k]; };
      var mk = A.mPos, ck = A.cPos, mainStr, crossStr;
      if (idx === 0) mainStr = mk + ' = ' + fmt(rel(p, mk)) + ' + ' + fmt(padOf(pn, A.mStart));
      else {
        var prev = p.children[idx - 1];
        mainStr = mk + ' = ' + fmt(rel(prev, mk)) + ' + ' + fmt(prev[A.main]) + ' + ' + fmt(p.info.spacing);
      }
      mainStr += ' = ' + fmt(rel(b, mk));
      crossStr = ck + ' = ' + fmt(rel(p, ck)) + ' + ' + fmt(padOf(pn, A.cStart));
      if (pn.align === 'center') crossStr += ' + (' + fmt(p.info.innerCross) + ' − ' + fmt(b[A.cross]) + ') ÷ 2';
      crossStr += ' = ' + fmt(rel(b, ck));
      var xy = mk === 'x' ? [mainStr, crossStr] : [crossStr, mainStr];
      return n.id + ': ' + xy[0] + ', ' + xy[1] + '. Its size, ' + fmt(b.w) + ' × ' + fmt(b.h) + ', came from the measure pass.';
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      D.grid(ctx, w, h);
      ctx.save();
      ctx.font = LABEL_FONT;
      var str = TEXT.slice(0, len);
      label.content.w = Math.round(ctx.measureText(str).width);
      ctx.restore();
      card.x = Math.max(24, Math.round(w / 2 - 150));
      var box = layout(card);
      var seq = order(box, pass === 'measure');
      var k = Math.min(step, seq.length) - 1;
      var done = {};
      seq.forEach(function (e, i) { done[e.b.id] = i < k ? 'done' : i === k ? 'now' : 'todo'; });

      function stateAlpha(id) { return done[id] === 'todo' ? 0.3 : 1; }

      // Card
      var cb = box, bb = box.children[0], ib = bb.children[0], lb = bb.children[1], capb = box.children[1];
      ctx.save();
      ctx.globalAlpha = stateAlpha('Card');
      ctx.fillStyle = c.surface;
      rr(ctx, cb.x, cb.y, cb.w, cb.h, 10);
      ctx.fill();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      D.label(ctx, 'Card · Hug × Hug', cb.x, cb.y + cb.h + 20, { color: c.muted, size: 12 });
      // Button
      ctx.save();
      ctx.globalAlpha = stateAlpha('Button');
      ctx.fillStyle = c.fillA;
      rr(ctx, bb.x, bb.y, bb.w, bb.h, 8);
      ctx.fill();
      ctx.restore();
      // Icon (a small download arrow)
      ctx.save();
      ctx.globalAlpha = stateAlpha('Icon');
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      var cx = ib.x + ib.w / 2;
      ctx.beginPath();
      ctx.moveTo(cx, ib.y + 3); ctx.lineTo(cx, ib.y + 13);
      ctx.moveTo(cx - 5, ib.y + 8); ctx.lineTo(cx, ib.y + 13); ctx.lineTo(cx + 5, ib.y + 8);
      ctx.moveTo(ib.x + 3, ib.y + 17); ctx.lineTo(ib.x + ib.w - 3, ib.y + 17);
      ctx.stroke();
      ctx.restore();
      // Label text
      ctx.save();
      ctx.globalAlpha = stateAlpha('Label');
      ctx.font = LABEL_FONT;
      ctx.fillStyle = c.text;
      ctx.textBaseline = 'middle';
      ctx.fillText(str, lb.x, lb.y + lb.h / 2 + 0.5);
      ctx.restore();
      // Caption (a skeleton line)
      ctx.save();
      ctx.globalAlpha = stateAlpha('Caption');
      ctx.fillStyle = c.border;
      rr(ctx, capb.x, capb.y, capb.w, capb.h, 4);
      ctx.fill();
      ctx.restore();

      // Outlines: hug = green, fixed = blue; dashed while still to do
      var cur = null;
      walk(box, function (b) {
        var s = sizingOf(b.node, 'w'), col = szColor(s, c), state = done[b.id];
        ctx.save();
        ctx.strokeStyle = state === 'now' ? c.accent2 : col;
        ctx.lineWidth = state === 'now' ? 2.5 : 1.25;
        ctx.globalAlpha = state === 'todo' ? 0.5 : 1;
        if (state === 'todo') ctx.setLineDash([4, 3]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.restore();
        if (state === 'now') cur = b;
      });

      // Annotation for the current step: a badge above the card, with a leader line down to the layer
      var e = seq[k];
      function badge(text) {
        var y = box.y - 28, lx = cur.x + 6;
        ctx.save();
        ctx.strokeStyle = c.danger;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(lx, y + 8);
        ctx.lineTo(lx, cur.y);
        ctx.stroke();
        ctx.restore();
        chip(ctx, text, cur.x, y, c.danger, c.surface, { align: 'left' });
      }
      if (cur && pass === 'measure') {
        if (isFrame(cur.node)) {
          var A = axesOf(cur.node), ticks = [];
          if (A.main === 'w') {
            ticks.push(cur.x);
            cur.children.forEach(function (ch) { ticks.push(ch.x, ch.x + ch.w); });
            ticks.push(cur.x + cur.w);
            var yy = cur.y - 6;
            dim(ctx, cur.x, yy, cur.x + cur.w, yy, c.danger, ticks);
          } else {
            ticks.push(cur.y);
            cur.children.forEach(function (ch) { ticks.push(ch.y, ch.y + ch.h); });
            ticks.push(cur.y + cur.h);
            var xx = cur.x + cur.w + 8;
            dim(ctx, xx, cur.y, xx, cur.y + cur.h, c.danger, ticks);
          }
        }
        badge(cur.id + ' ' + fmt(cur.w) + ' × ' + fmt(cur.h));
      } else if (cur && pass === 'arrange') {
        if (e.parent) {
          var p = e.parent;
          var ox = cur.x - p.x, oy = cur.y - p.y;
          ctx.save();
          ctx.strokeStyle = c.danger;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 2]);
          ctx.strokeRect(p.x, p.y, p.w, p.h);
          ctx.restore();
          if (ox > 0.5) dim(ctx, p.x, cur.y + cur.h / 2, cur.x, cur.y + cur.h / 2, c.danger);
          if (oy > 0.5) dim(ctx, cur.x + Math.min(cur.w / 2, 30), p.y, cur.x + Math.min(cur.w / 2, 30), cur.y, c.danger);
          badge(cur.id + ' at x ' + fmt(cur.x - box.x) + ', y ' + fmt(cur.y - box.y));
        } else {
          badge(cur.id + ' at (0, 0)');
        }
      }
      var text = (pass === 'measure' ? 'Measure, step ' : 'Arrange, step ') + (k + 1) + ' of ' + seq.length + '. ' + (pass === 'measure' ? measureWords(e, box) : arrangeWords(e, box));
      if (explain.textContent !== text) explain.textContent = text;
    }, { aspect: 0.4, minHeight: 230, maxHeight: 280 });

    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { st.redraw(); });

    Kit.ui.slider(document.getElementById('hug-len'), function (v) { len = v; st.redraw(); }, function (v) { return v + (v === 1 ? ' letter' : ' letters'); });
    var stepSlider = Kit.ui.slider(document.getElementById('hug-step'), function (v) { step = v; st.redraw(); }, function (v) { return v + ' / 5'; });
    var seg = Kit.ui.segmented(document.getElementById('hug-pass'), function (v) { pass = v; st.redraw(); });
    var clock = 0;
    var player = Kit.ui.player(document.getElementById('hug-play'), function (dt) {
      clock += dt;
      if (clock < 1.3) return;
      clock = 0;
      if (step < 5) stepSlider.set(step + 1);
      else if (pass === 'measure') { seg.select('arrange'); stepSlider.set(1); }
      else player.set(false);
    });
    document.getElementById('hug-play').addEventListener('click', function () {
      if (player.playing) { clock = 0; seg.select('measure'); stepSlider.set(1); }
    });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 4: nesting ---------------- */
  (function () {
    var fig = document.getElementById('fig-nest');
    var note = document.getElementById('nest-note');
    var ORIGIN = { x: 24, y: 40 };
    var image = { id: 'Image', sizing: { w: 'fill', h: 'fixed' }, size: { w: 160, h: 96 }, content: { w: 160, h: 96 } };
    var title = { id: 'Title', sizing: { w: 'fill', h: 'hug' }, size: { w: 120, h: 20 }, content: { w: 0, h: 20 }, text: 'Ceramic mug', font: '700 15px ' + FONT };
    var price = { id: 'Price', sizing: { w: 'hug', h: 'hug' }, size: { w: 40, h: 20 }, content: { w: 0, h: 20 }, text: '$24', font: '600 14px ' + FONT };
    var save = { id: 'Save', sizing: { w: 'fill', h: 'fixed' }, size: { w: 80, h: 32 }, content: { w: 0, h: 32 }, text: 'Save', font: '600 13px ' + FONT, pad: 16 };
    var buy = { id: 'Buy', sizing: { w: 'fill', h: 'fixed' }, size: { w: 110, h: 32 }, content: { w: 0, h: 32 }, text: 'Add to cart', font: '600 13px ' + FONT, pad: 16 };
    var row = { id: 'Title row', direction: 'horizontal', gap: 8, align: 'center', sizing: { w: 'fill', h: 'hug' }, size: { w: 200, h: 20 }, children: [title, price] };
    var actions = { id: 'Actions', direction: 'horizontal', gap: 8, align: 'center', sizing: { w: 'fill', h: 'hug' }, size: { w: 200, h: 32 }, children: [save, buy] };
    var card = {
      id: 'Card', x: ORIGIN.x, y: ORIGIN.y, direction: 'vertical', padding: { t: 14, r: 14, b: 14, l: 14 }, gap: 12, align: 'start',
      sizing: { w: 'fixed', h: 'hug' }, size: { w: 0, h: 0 }, children: [image, row, actions]
    };
    var nodes = [card, image, row, title, price, actions, save, buy];
    var byId = {};
    nodes.forEach(function (n) { byId[n.id] = n; });
    var parentOf = { Image: card, 'Title row': card, Actions: card, Title: row, Price: row, Save: actions, Buy: actions };
    var ready = false, hover = null, handle = { x: 0, y: 0 }, drag, box = null, lastNote = null;
    var buttons = Array.prototype.slice.call(document.querySelectorAll('#nest-layers button[data-id]'));

    function cycle(id) {
      var n = byId[id], b = box && findBox(box, id);
      if (n === card) n.sizing.w = n.sizing.w === 'fixed' ? 'hug' : 'fixed';
      else n.sizing.w = NEXT[n.sizing.w];
      if (n.sizing.w === 'fixed' && b) n.size.w = Math.round(b.w); // like design tools: Fixed keeps the current size
      st.redraw();
    }

    function hitDeepest(p) {
      var hit = null;
      if (!box) return null;
      walk(box, function (b) { if (insideRect(p, b)) hit = b; });
      return hit;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C();
      D.grid(ctx, w, h);
      var maxW = w - ORIGIN.x - 40;
      if (!card.size.w) card.size.w = Math.round(Math.min(320, maxW));
      card.size.w = Math.min(card.size.w, maxW);
      [title, price, save, buy].forEach(function (n) {
        ctx.save();
        ctx.font = n.font;
        n.content.w = Math.round(ctx.measureText(n.text).width) + (n.pad || 0) * 2;
        ctx.restore();
      });
      box = layout(card);
      var B = {};
      walk(box, function (b) { B[b.id] = b; });

      // Card
      ctx.save();
      ctx.fillStyle = c.surface;
      rr(ctx, box.x, box.y, box.w, box.h, 12);
      ctx.fill();
      ctx.strokeStyle = c.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      // Image placeholder: a sun and two hills
      var ib = B.Image;
      ctx.save();
      rr(ctx, ib.x, ib.y, ib.w, ib.h, 8);
      ctx.clip();
      ctx.fillStyle = c.fillA;
      ctx.fillRect(ib.x, ib.y, ib.w, ib.h);
      ctx.fillStyle = c.accent2;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.arc(ib.x + ib.w * 0.72, ib.y + ib.h * 0.34, Math.min(14, ib.h * 0.16), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c.accent;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(ib.x, ib.y + ib.h);
      ctx.lineTo(ib.x + ib.w * 0.3, ib.y + ib.h * 0.45);
      ctx.lineTo(ib.x + ib.w * 0.55, ib.y + ib.h * 0.8);
      ctx.lineTo(ib.x + ib.w * 0.75, ib.y + ib.h * 0.6);
      ctx.lineTo(ib.x + ib.w, ib.y + ib.h);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // Text and buttons, clipped to their boxes
      function text(b, n, color, align) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(b.x, b.y - 2, b.w, b.h + 4);
        ctx.clip();
        ctx.font = n.font;
        ctx.fillStyle = color;
        ctx.textBaseline = 'middle';
        ctx.textAlign = align;
        ctx.fillText(n.text, align === 'center' ? b.x + b.w / 2 : b.x, b.y + b.h / 2 + 0.5);
        ctx.restore();
      }
      text(B.Title, title, c.text, 'left');
      text(B.Price, price, c.muted, 'left');
      ctx.save();
      rr(ctx, B.Save.x, B.Save.y, B.Save.w, B.Save.h, 8);
      ctx.strokeStyle = c.muted;
      ctx.lineWidth = 1;
      ctx.stroke();
      rr(ctx, B.Buy.x, B.Buy.y, B.Buy.w, B.Buy.h, 8);
      ctx.fillStyle = c.text;
      ctx.fill();
      ctx.restore();
      text(B.Save, save, c.text, 'center');
      text(B.Buy, buy, c.bg, 'center');

      // Sizing outlines (frames dashed), coloured by width sizing
      walk(box, function (b, parent) {
        var n = b.node, s = sizingOf(n, 'w');
        if (s === 'fill' && parent && sizingOf(parent.node, 'w') === 'hug' && axesOf(parent.node).main === 'w') s = 'hug';
        ctx.save();
        ctx.strokeStyle = szColor(s, c);
        ctx.lineWidth = hover === b.id ? 2.5 : 1.25;
        var out = n === card ? 0 : isFrame(n) ? 3 : 0.5;
        if (isFrame(n) && n !== card) ctx.setLineDash([5, 3]);
        ctx.strokeRect(b.x - out, b.y - out, b.w + out * 2, b.h + out * 2);
        ctx.restore();
      });
      if (hover && B[hover]) {
        var hb = B[hover];
        chip(ctx, hover + ' · ' + NAME[sizingOf(hb.node, 'w')] + ' · ' + fmt(hb.w), hb.x, hb.y - 10, c.text, c.bg, { align: 'left' });
      }
      chip(ctx, 'Card ' + (card.sizing.w === 'hug' ? 'Hug ' : '') + fmt(box.w) + ' × Hug ' + fmt(box.h), box.x + box.w / 2, box.y + box.h + 16, c.accent, c.surface);
      handle.x = box.x + box.w;
      handle.y = box.y + box.h / 2;
      if (card.sizing.w === 'fixed') D.handle(ctx, handle, { kind: 'handle', r: 5, hot: drag.isHot(0) });

      // Layers panel and notes
      buttons.forEach(function (btn) {
        var id = btn.getAttribute('data-id'), b = B[id];
        var t = id + ': ' + NAME[sizingOf(byId[id], 'w')] + ' · ' + fmt(b.w);
        if (btn.textContent !== t) btn.textContent = t;
      });
      var notes = [];
      nodes.forEach(function (n) {
        var p = parentOf[n.id];
        if (!p || sizingOf(n, 'w') !== 'fill' || sizingOf(p, 'w') !== 'hug') return;
        if (axesOf(p).main === 'w') notes.push(n.id + ' is set to Fill, but ' + p.id + ' hugs its width, so ' + n.id + ' hugs too (Figma would switch ' + p.id + ' to Fixed).');
        else notes.push(n.id + ' fills ' + p.id + '’s width, which now comes from its widest child.');
      });
      var t = notes.length ? notes.join(' ') : 'Blue outlines are fixed, green ones hug and orange ones fill. Dashed outlines are frames. The buttons below list each layer’s width.';
      if (t !== lastNote) { note.textContent = t; lastNote = t; }
    }, { aspect: 0.62, minHeight: 330, maxHeight: 380 });

    drag = Kit.drag(st, [handle], {
      filter: function () { return card.sizing.w === 'fixed'; },
      onDrag: function (p) {
        card.size.w = Math.round(Math.max(150, Math.min(st.w - ORIGIN.x - 40, p.x - ORIGIN.x)));
      }
    });
    var canvas = st.canvas, down = null;
    function local(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    canvas.addEventListener('pointerdown', function (e) {
      var p = local(e);
      down = { x: p.x, y: p.y, onHandle: card.sizing.w === 'fixed' && M.dist(p, handle) <= (e.pointerType === 'touch' ? 24 : 16) };
    });
    canvas.addEventListener('click', function (e) {
      if (!down || down.onHandle) return;
      var p = local(e);
      if (M.dist(p, down) > 5) return;
      var b = hitDeepest(p);
      if (b) cycle(b.id);
    });
    canvas.addEventListener('pointermove', function (e) {
      if (canvas.classList.contains('dragging')) return;
      var b = drag.hover >= 0 ? null : hitDeepest(local(e));
      canvas.style.cursor = b ? 'pointer' : '';
      var id = b ? b.id : null;
      if (id !== hover) { hover = id; st.redraw(); }
    });
    canvas.addEventListener('pointerleave', function () { canvas.style.cursor = ''; if (hover) { hover = null; st.redraw(); } });
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () { cycle(btn.getAttribute('data-id')); });
      btn.addEventListener('mouseenter', function () { hover = btn.getAttribute('data-id'); st.redraw(); });
      btn.addEventListener('mouseleave', function () { hover = null; st.redraw(); });
      btn.addEventListener('focus', function () { hover = btn.getAttribute('data-id'); st.redraw(); });
      btn.addEventListener('blur', function () { hover = null; st.redraw(); });
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 5: the CSS equivalent ---------------- */
  (function () {
    var fig = document.getElementById('fig-css');
    var codeEl = document.getElementById('css-code');
    var matchEl = document.getElementById('css-match');
    var naive = false, lastCode = null;
    var wrap = fig.querySelector('.canvas-wrap');

    // The browser's version of the same frame, drawn as dashed outlines over the canvas.
    var domFrame = document.createElement('div');
    domFrame.setAttribute('aria-hidden', 'true');
    var domKids = PG.s.kids.map(function () {
      var el = document.createElement('div'), inner = document.createElement('div');
      el.appendChild(inner);
      domFrame.appendChild(el);
      return { el: el, inner: inner };
    });
    wrap.appendChild(domFrame);

    function apply(el, decls, base) {
      el.removeAttribute('style');
      Object.keys(base).forEach(function (k) { el.style.setProperty(k, base[k]); });
      decls.forEach(function (d) { if (d[0]) el.style.setProperty(d[0], d[1]); });
    }

    function syncDom(box, frame) {
      var css = toCSS(frame, naive);
      apply(domFrame, css.frame, {
        position: 'absolute', left: frame.x + 'px', top: frame.y + 'px', margin: '0', 'pointer-events': 'none',
        outline: '2px dashed var(--accent4)', 'outline-offset': '-1px'
      });
      domKids.forEach(function (k, i) {
        apply(k.el, css.children[i].decls, { outline: '2px dashed var(--accent4)', 'outline-offset': '-1px', margin: '0' });
        var cnt = frame.children[i].content;
        apply(k.inner, [], { width: cnt.w + 'px', height: cnt.h + 'px', flex: 'none' });
      });
      // How far apart are the browser and the engine?
      var wr = wrap.getBoundingClientRect(), worst = 0;
      function cmp(el, b) {
        var r = el.getBoundingClientRect();
        worst = Math.max(worst, Math.abs(r.left - wr.left - b.x), Math.abs(r.top - wr.top - b.y), Math.abs(r.width - b.w), Math.abs(r.height - b.h));
      }
      cmp(domFrame, box);
      domKids.forEach(function (k, i) { cmp(k.el, box.children[i]); });
      var text = worst < 0.6
        ? 'Your browser’s flexbox matches the engine (within ' + (worst < 0.05 ? '0.1' : fmt(worst + 0.05)) + 'px).'
        : 'Your browser’s flexbox is off by up to ' + fmt(worst) + 'px: see the dashed outlines.';
      if (wr.width === 0) text = '';
      matchEl.textContent = text;
      var code = cssText(css, function (id) { return '.' + id.toLowerCase(); });
      if (code !== lastCode) { codeEl.textContent = code; lastCode = code; }
    }

    bindSeg('css-dir', 'direction');
    bindSeg('css-dist', 'distribute');
    bindSeg('css-align', 'align');
    bindSlider('css-gap', 'gap');
    var kidButtons = ['css-a', 'css-b', 'css-c'].map(function (id, i) {
      var b = document.getElementById(id);
      b.addEventListener('click', function () { pgCycle(i); });
      return b;
    });
    function labelKids() {
      var a = pgMainAxis();
      kidButtons.forEach(function (b, i) {
        var t = PG.s.kids[i].id + ': ' + NAME[PG.s.kids[i].sizing[a]];
        if (b.textContent !== t) b.textContent = t;
      });
    }
    PG.on(labelKids);
    labelKids();
    var inst = playground(fig, {
      clickable: true,
      spacing: function () { return false; },
      after: function (ctx, box, frame) { syncDom(box, frame); }
    });
    Kit.ui.toggle(document.getElementById('css-naive'), function (v) { naive = v; inst.st.redraw(); });
  })();

  /* ---------------- Challenge: rebuild the frame ---------------- */
  (function () {
    var fig = document.getElementById('fig-challenge');
    if (!fig) return;
    var out = document.getElementById('ch-readout');
    var ORIGIN = { x: 24, y: 40 };
    // The teammate's settings, which the reader has to rediscover: padding 20, gap 16, A fixed, B fill, C hug.
    var GOAL = { pad: 20, gap: 16, sizing: ['fixed', 'fill', 'hug'] };
    var s = { pad: 8, gap: 8 };
    var BASE = [
      { id: 'A', size: { w: 64, h: 40 }, content: { w: 40, h: 20 } },
      { id: 'B', size: { w: 72, h: 48 }, content: { w: 44, h: 20 } },
      { id: 'C', size: { w: 60, h: 40 }, content: { w: 36, h: 20 } }
    ];
    function children(sizings) {
      return BASE.map(function (b, i) { return { id: b.id, sizing: { w: sizings[i], h: 'fixed' }, size: b.size, content: b.content }; });
    }
    var kids = children(['fixed', 'fixed', 'fixed']), goalKids = children(GOAL.sizing);
    var ready = false, hover = -1, lastBox = null;
    var buttons = ['ch-a', 'ch-b', 'ch-c'].map(function (id) { return document.getElementById(id); });

    function frame(o, list, x, width) {
      return {
        id: 'Frame', x: x, y: ORIGIN.y, direction: 'horizontal', distribute: 'start', align: 'center', gap: o.gap,
        padding: { t: o.pad, r: o.pad, b: o.pad, l: o.pad }, sizing: { w: 'fixed', h: 'hug' }, size: { w: width, h: 0 }, children: list
      };
    }

    /** What's wrong with box b compared with target t, or null if it matches. */
    function miss(b, t) {
      var dw = b.w - t.w, dx = b.x - t.x, dy = b.y - t.y;
      if (Math.abs(dw) > 0.5) return fmt(Math.abs(dw)) + 'px too ' + (dw > 0 ? 'wide' : 'narrow');
      if (Math.abs(dx) > 0.5) return fmt(Math.abs(dx)) + 'px too far ' + (dx > 0 ? 'right' : 'left');
      if (Math.abs(dy) > 0.5) return fmt(Math.abs(dy)) + 'px too ' + (dy > 0 ? 'low' : 'high');
      return null;
    }

    var st = Kit.stage(fig.querySelector('canvas'), function (ctx, w, h) {
      if (!ready) return;
      var c = C(), W = Math.min(440, w - ORIGIN.x - 24), x0 = Math.max(ORIGIN.x, Math.round((w - W) / 2));
      D.grid(ctx, w, h);
      var box = layout(frame(s, kids, x0, W)), goal = layout(frame(GOAL, goalKids, x0, W));
      lastBox = box;
      // Spacing badges off: they'd sit on top of the target outlines, and the sliders show the numbers.
      drawFrameScene(ctx, st, box, { spacing: false, hot: hover, tag: function (b, sz) { return NAME[sz]; } });

      // The target: the teammate's frame and children, dashed. Children that match turn green.
      ctx.save();
      ctx.strokeStyle = c.accent4;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 4]);
      ctx.strokeRect(goal.x, goal.y, goal.w, goal.h);
      ctx.restore();
      var notes = goal.children.map(function (t, i) {
        var m = miss(box.children[i], t);
        ctx.save();
        ctx.strokeStyle = m ? c.accent4 : c.accent3;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(t.x, t.y, t.w, t.h);
        ctx.restore();
        return { id: kids[i].id, miss: m };
      });

      buttons.forEach(function (btn, i) {
        var t = kids[i].id + ': ' + NAME[kids[i].sizing.w];
        if (btn.textContent !== t) btn.textContent = t;
      });
      if (notes.every(function (n) { return !n.miss; })) {
        out.textContent = 'All three children sit exactly on their outlines.';
        if (window.Site) Site.solve('auto-layout-1');
      } else {
        out.textContent = notes.map(function (n) { return n.id + ': ' + (n.miss || 'matches'); }).join(' · ');
      }
    }, { aspect: 0.3, minHeight: 210, maxHeight: 240 });

    function cycle(i) { kids[i].sizing.w = NEXT[kids[i].sizing.w]; st.redraw(); }
    clickToCycle(st, null, null, function () { return lastBox ? lastBox.children : []; }, cycle, function (i) {
      if (hover !== i) { hover = i; st.redraw(); }
    });
    buttons.forEach(function (btn, i) { btn.addEventListener('click', function () { cycle(i); }); });
    function px(v) { return v + 'px'; }
    Kit.ui.slider(document.getElementById('ch-pad'), function (v) { s.pad = v; st.redraw(); }, px);
    Kit.ui.slider(document.getElementById('ch-gap'), function (v) { s.gap = v; st.redraw(); }, px);
    ready = true;
    st.redraw();
  })();
})();
