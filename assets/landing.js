/* Inside the Canvas · small static illustrations for the chapter cards */
(function () {
  'use strict';
  var M = Kit.math, D = Kit.draw, C = Kit.colors;

  var ART = {
    curves: function (ctx, w, h) {
      var c = C();
      var p = [{ x: w * 0.12, y: h * 0.78 }, { x: w * 0.25, y: h * 0.12 }, { x: w * 0.72, y: h * 0.1 }, { x: w * 0.88, y: h * 0.72 }];
      D.polyline(ctx, M.sample(p, 80), c.accent2, 4);
      D.line(ctx, p[0], p[1], c.accent, 1.5);
      D.line(ctx, p[3], p[2], c.accent, 1.5);
      D.handle(ctx, p[0], { kind: 'anchor' });
      D.handle(ctx, p[3], { kind: 'anchor' });
      D.handle(ctx, p[1], { kind: 'handle' });
      D.handle(ctx, p[2], { kind: 'handle' });
    },
    strokes: function (ctx, w, h) {
      var c = C();
      var pts = [{ x: w * 0.12, y: h * 0.75 }, { x: w * 0.5, y: h * 0.22 }, { x: w * 0.88, y: h * 0.75 }];
      ctx.save();
      ctx.lineJoin = 'miter';
      ctx.lineCap = 'butt';
      ctx.strokeStyle = c.fillB;
      ctx.lineWidth = Math.min(34, h * 0.22);
      ctx.beginPath(); pts.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.stroke();
      ctx.restore();
      D.polyline(ctx, pts, c.accent2, 2, false, [6, 5]);
      pts.forEach(function (p, i) { D.handle(ctx, p, { kind: i === 1 ? 'anchor' : 'dot', r: 4 }); });
    },
    fill: function (ctx, w, h) {
      var c = C();
      var cx = w / 2, cy = h / 2 + 4, r = h * 0.42;
      ctx.save();
      ctx.beginPath();
      for (var i = 0; i < 5; i++) {
        var a = -Math.PI / 2 + i * 4 * Math.PI / 5;
        var x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = c.fillA;
      ctx.fill('evenodd');
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      D.handle(ctx, { x: cx, y: cy }, { kind: 'dot', r: 4, color: c.accent2 });
      D.line(ctx, { x: cx, y: cy }, { x: w - 8, y: cy }, c.accent2, 1.5, [4, 4]);
    },
    booleans: function (ctx, w, h) {
      var c = C();
      var r = h * 0.3, ax = w * 0.42, bx = w * 0.58, y = h / 2;
      ctx.save();
      ctx.fillStyle = c.fillB;
      ctx.beginPath(); ctx.arc(ax, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath(); ctx.rect(bx - r * 0.6, y - r, r * 1.6, r * 2); ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.lineWidth = 2;
      ctx.strokeStyle = c.accent2;
      ctx.beginPath(); ctx.arc(ax, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = c.accent;
      ctx.strokeRect(bx - r * 0.6, y - r, r * 1.6, r * 2);
      ctx.restore();
    },
    pixels: function (ctx, w, h) {
      var c = C();
      var cell = 12, cols = Math.floor(w / cell), rows = Math.floor(h / cell);
      var ox = (w - cols * cell) / 2, oy = (h - rows * cell) / 2;
      var tri = [{ x: cols * 0.15, y: rows * 0.85 }, { x: cols * 0.55, y: rows * 0.1 }, { x: cols * 0.88, y: rows * 0.78 }];
      for (var j = 0; j < rows; j++) {
        for (var i = 0; i < cols; i++) {
          var hits = 0;
          for (var sy = 0; sy < 4; sy++) for (var sx = 0; sx < 4; sx++) {
            if (M.winding({ x: i + (sx + 0.5) / 4, y: j + (sy + 0.5) / 4 }, tri) !== 0) hits++;
          }
          ctx.fillStyle = c.border;
          ctx.globalAlpha = 0.5;
          ctx.fillRect(ox + i * cell + 0.5, oy + j * cell + 0.5, cell - 1, cell - 1);
          if (hits) {
            ctx.globalAlpha = hits / 16;
            ctx.fillStyle = c.accent2;
            ctx.fillRect(ox + i * cell + 0.5, oy + j * cell + 0.5, cell - 1, cell - 1);
          }
          ctx.globalAlpha = 1;
        }
      }
      D.polyline(ctx, tri.map(function (p) { return { x: ox + p.x * cell, y: oy + p.y * cell }; }), c.ink, 1.5, true);
    },
    layout: function (ctx, w, h) {
      var c = C();
      var fw = Math.min(w * 0.8, 260), fh = h * 0.56, fx = (w - fw) / 2, fy = (h - fh) / 2, pad = 12, gap = 10;
      ctx.save();
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(fx, fy, fw, fh);
      var inner = fw - pad * 2 - gap * 2, widths = [inner * 0.25, inner * 0.5, inner * 0.25];
      var x = fx + pad;
      widths.forEach(function (cw, i) {
        ctx.fillStyle = i === 1 ? c.fillB : c.fillA;
        ctx.fillRect(x, fy + pad, cw, fh - pad * 2);
        x += cw + gap;
      });
      ctx.fillStyle = c.danger;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(fx, fy, pad, fh);
      ctx.fillRect(fx + pad + widths[0], fy + pad, gap, fh - pad * 2);
      ctx.restore();
      D.label(ctx, 'fill', fx + pad + widths[0] + gap + widths[1] / 2, fy + fh / 2 + 4, { align: 'center', color: c.accent2, size: 12 });
    },
    snapping: function (ctx, w, h) {
      var c = C();
      ctx.save();
      ctx.fillStyle = c.fillA;
      ctx.strokeStyle = c.accent;
      ctx.lineWidth = 1.5;
      ctx.fillRect(w * 0.14, h * 0.28, w * 0.26, h * 0.32); ctx.strokeRect(w * 0.14, h * 0.28, w * 0.26, h * 0.32);
      ctx.fillStyle = c.fillB;
      ctx.strokeStyle = c.accent2;
      ctx.fillRect(w * 0.56, h * 0.28, w * 0.24, h * 0.46); ctx.strokeRect(w * 0.56, h * 0.28, w * 0.24, h * 0.46);
      ctx.restore();
      D.line(ctx, { x: 8, y: h * 0.28 }, { x: w - 8, y: h * 0.28 }, c.danger, 1);
      D.line(ctx, { x: w * 0.4, y: h * 0.86 }, { x: w * 0.56, y: h * 0.86 }, c.danger, 1);
      D.label(ctx, '32', w * 0.48, h * 0.83, { align: 'center', color: c.danger, size: 11 });
    },
    blend: function (ctx, w, h) {
      var c = C();
      var r = h * 0.3;
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#ff7a1a';
      ctx.beginPath(); ctx.arc(w / 2 - r * 0.55, h / 2, r, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = '#2f9bff';
      ctx.beginPath(); ctx.arc(w / 2 + r * 0.55, h / 2, r, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      D.label(ctx, 'multiply', w / 2, h - 10, { align: 'center', color: c.muted, size: 11 });
    }
  };

  Array.prototype.forEach.call(document.querySelectorAll('canvas[data-art]'), function (cv) {
    var art = ART[cv.dataset.art];
    if (!art) return;
    Kit.stage(cv, function (ctx, w, h) { D.grid(ctx, w, h, 20); art(ctx, w, h); }, { height: 150 });
  });
})();
