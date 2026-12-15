/* Chapter 14 · Undo and multiplayer */
(function (root) {
  'use strict';

  /* ================================================================== */
  /* Pure functions, no DOM: documents, undo history, property-level     */
  /* last-writer-wins, a tiny network and fractional indexing.           */
  /* Tested in Node.                                                     */
  /* ================================================================== */

  /*
   * A document is { shapes: [{ id, kind, x, y, w, h, fill }, …] }, back to front.
   * Documents are never modified: every change returns a new one.
   * A change is one of
   *   { op: 'set', id, key, before, after }   one property of one shape
   *   { op: 'add', shape, index }             insert a shape
   *   { op: 'remove', shape, index }          delete a shape (a copy is kept so it can come back)
   * A command, one undo step, is { label, changes: [...], gesture?, group?, time? }.
   */

  function copy(o) { var r = {}; for (var k in o) r[k] = o[k]; return r; }
  function findIndex(doc, id) { for (var i = 0; i < doc.shapes.length; i++) if (doc.shapes[i].id === id) return i; return -1; }
  function getShape(doc, id) { var i = findIndex(doc, id); return i < 0 ? null : doc.shapes[i]; }
  function sameDoc(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  /** Apply one change forwards (dir = 1) or backwards (dir = −1). */
  function applyChange(doc, ch, dir) {
    var shapes = doc.shapes.slice(), op = ch.op, i;
    if (dir < 0) op = op === 'add' ? 'remove' : op === 'remove' ? 'add' : 'set';
    if (op === 'set') {
      i = findIndex(doc, ch.id);
      if (i < 0) return doc;
      var s = copy(shapes[i]);
      s[ch.key] = dir < 0 ? ch.before : ch.after;
      shapes[i] = s;
    } else if (op === 'add') {
      shapes.splice(Math.min(ch.index, shapes.length), 0, copy(ch.shape));
    } else {
      i = findIndex(doc, ch.shape.id);
      if (i < 0) return doc;
      shapes.splice(i, 1);
    }
    return { shapes: shapes };
  }

  /** Apply a whole command. Undo runs its changes backwards, in reverse order. */
  function applyCommand(doc, cmd, dir) {
    var list = dir < 0 ? cmd.changes.slice().reverse() : cmd.changes;
    for (var i = 0; i < list.length; i++) doc = applyChange(doc, list[i], dir);
    return doc;
  }

  function withMeta(cmd, meta) { for (var k in meta) if (k !== 'changes') cmd[k] = meta[k]; return cmd; }

  /** A command that sets some properties of one shape, remembering their old values. */
  function setCommand(doc, id, props, meta) {
    var s = getShape(doc, id), changes = [];
    if (s) for (var k in props) if (s[k] !== props[k]) changes.push({ op: 'set', id: id, key: k, before: s[k], after: props[k] });
    return withMeta({ label: 'Edit ' + id, changes: changes }, meta || {});
  }
  function addCommand(doc, shape, meta) {
    return withMeta({ label: 'Add ' + shape.id, changes: [{ op: 'add', shape: copy(shape), index: doc.shapes.length }] }, meta || {});
  }
  /** Deleting has to remember the whole shape and where it was, or undo couldn't put it back. */
  function removeCommand(doc, id, meta) {
    var i = findIndex(doc, id);
    return withMeta({ label: 'Delete ' + id, changes: i < 0 ? [] : [{ op: 'remove', shape: copy(doc.shapes[i]), index: i }] }, meta || {});
  }

  /* ---------------- Undo history ---------------- */

  /** entries: every recorded command. index: how many of them are applied (the undo/redo pointer).
   *  discarded: the redo branch the most recent action threw away, kept only so it can be shown. */
  function createHistory() { return { entries: [], index: 0, discarded: [] }; }
  function canUndo(h) { return h.index > 0; }
  function canRedo(h) { return h.index < h.entries.length; }

  function onlySets(cmd) { return cmd.changes.length > 0 && cmd.changes.every(function (c) { return c.op === 'set'; }); }

  /** Should command b be folded into a? Yes if both only set properties and they come from one gesture
   *  (one drag), or from the same group (say, arrow-key nudges of one shape) less than windowMs apart. */
  function canCoalesce(a, b, windowMs) {
    if (!a || !b || !onlySets(a) || !onlySets(b)) return false;
    if (a.gesture != null && a.gesture === b.gesture) return true;
    return a.group != null && a.group === b.group && b.time - a.time <= windowMs;
  }

  /** One command doing the work of two: per property, the earliest `before` and the latest `after`. */
  function mergeCommands(a, b) {
    var out = [], at = {};
    a.changes.concat(b.changes).forEach(function (ch) {
      var k = ch.id + '.' + ch.key;
      if (k in at) out[at[k]] = { op: 'set', id: ch.id, key: ch.key, before: out[at[k]].before, after: ch.after };
      else { at[k] = out.length; out.push(ch); }
    });
    var m = withMeta({}, a);
    m.changes = out;
    m.time = b.time;
    m.merged = (a.merged || 1) + (b.merged || 1);
    return m;
  }

  /**
   * Record a command that has just been applied. Everything after the pointer (the redo branch) is
   * thrown away first, because it was built on a state that no longer exists. With opts.coalesce,
   * a command that continues the previous one is merged into it instead of becoming a new step.
   */
  function record(h, cmd, opts) {
    opts = opts || {};
    if (!cmd.changes.length) return h;
    var entries = h.entries.slice(0, h.index), dropped = h.entries.slice(h.index);
    var top = entries[entries.length - 1];
    if (opts.coalesce && !dropped.length && canCoalesce(top, cmd, opts.window || 1000)) {
      entries[entries.length - 1] = mergeCommands(top, cmd);
      return { entries: entries, index: entries.length, discarded: h.discarded };
    }
    entries.push(cmd);
    return { entries: entries, index: entries.length, discarded: dropped };
  }

  /** Step the pointer back. Returns the new history and the command to run backwards. */
  function undo(h) {
    if (!canUndo(h)) return { history: h, command: null };
    return { history: { entries: h.entries, index: h.index - 1, discarded: [] }, command: h.entries[h.index - 1] };
  }
  function redo(h) {
    if (!canRedo(h)) return { history: h, command: null };
    return { history: { entries: h.entries, index: h.index + 1, discarded: [] }, command: h.entries[h.index] };
  }

  /* ---------------- What a history costs ---------------- */

  function byteSize(v) { return JSON.stringify(v).length; } // the JSON here is plain ASCII: one byte per character

  /** A command stores only what changed. */
  function commandBytes(cmd) { return byteSize(cmd.changes); }

  /** A snapshot stores the whole file: the shapes on screen plus `extra`, the JSON length of every other
   *  layer in the file (the inside of an array, without its brackets). Exactly what JSON.stringify would give. */
  function snapshotBytes(doc, extra) {
    var base = byteSize(doc);
    if (!extra) return base;
    return base + extra + (doc.shapes.length ? 1 : 0);
  }

  /* ---------------- Multiplayer: property-level last-writer-wins ---------------- */
  /*
   * Every client keeps its own copy of the document. A client applies its own edits immediately and
   * sends them to the server as { from, changes: [{ id, key, value, base }], t }. The server is the
   * referee: it applies messages in the order they arrive, stamps each with the next sequence number
   * and broadcasts { seq, from, changes, t } to everyone, the sender included (that copy is the
   * sender's acknowledgement). For any one property, the value that reached the server last wins.
   */

  function propKey(id, key) { return id + '.' + key; }
  function setProp(doc, id, key, value) { return applyChange(doc, { op: 'set', id: id, key: key, after: value }, 1); }

  function createServer(doc) { return { seq: 0, doc: doc, meta: {} }; }

  /**
   * The server applies a client's message. meta remembers, per property, who wrote it last and in which
   * message. `base` is the sequence number of the newest value of that property the sender had seen:
   * if someone else's newer write is about to be overwritten, the change is marked as a clash.
   */
  function serverReceive(srv, msg) {
    var seq = srv.seq + 1, doc = srv.doc, meta = copy(srv.meta), changes = [];
    msg.changes.forEach(function (c) {
      var s = getShape(doc, c.id);
      if (!s) return;
      var k = propKey(c.id, c.key), prev = meta[k];
      changes.push({
        id: c.id, key: c.key, value: c.value, before: s[c.key], prev: prev || null,
        overwrote: prev && prev.by !== msg.from && prev.seq > (c.base || 0) ? prev : null
      });
      doc = setProp(doc, c.id, c.key, c.value);
      meta[k] = { seq: seq, by: msg.from, t: msg.t, value: c.value };
    });
    var out = { seq: seq, from: msg.from, changes: changes, t: msg.t, ref: msg.ref || null };
    return { server: { seq: seq, doc: doc, meta: meta }, out: out };
  }

  /** pending: per property, how many of this client's own changes the server hasn't confirmed yet.
   *  seen: per property, the sequence number of the newest server value this client has. */
  function createClient(name, doc) { return { name: name, doc: doc, pending: {}, seen: {} }; }

  /** A client's own edit: show it at once, and remember that the server hasn't confirmed it. */
  function clientEdit(cl, changes) {
    var doc = cl.doc, pending = copy(cl.pending);
    changes.forEach(function (c) {
      doc = setProp(doc, c.id, c.key, c.value);
      var k = propKey(c.id, c.key);
      pending[k] = (pending[k] || 0) + 1;
    });
    return { name: cl.name, doc: doc, pending: pending, seen: cl.seen };
  }

  /**
   * A client receives a broadcast. Its own change comes back as an acknowledgement: the value is
   * already on screen, so it only stops waiting. Someone else's change is applied, unless this client
   * is still waiting on its own change to the same property. The server will order that change after
   * this one, so it is going to win anyway, and showing the other value now would only make the shape
   * flicker. Returns the new client and the changes it ignored.
   */
  function clientReceive(cl, out) {
    var doc = cl.doc, pending = copy(cl.pending), seen = copy(cl.seen), ignored = [], applied = [];
    out.changes.forEach(function (c) {
      var k = propKey(c.id, c.key);
      if (out.from === cl.name) {
        pending[k] = (pending[k] || 0) - 1;
        if (pending[k] <= 0) delete pending[k];
        seen[k] = out.seq;
        return;
      }
      if (pending[k]) { ignored.push(c); return; }
      if (seen[k] != null && seen[k] >= out.seq) return; // older than what we have
      doc = setProp(doc, c.id, c.key, c.value);
      seen[k] = out.seq;
      applied.push(c);
    });
    return { client: { name: cl.name, doc: doc, pending: pending, seen: seen }, ignored: ignored, applied: applied };
  }

  /**
   * Undo one of your own commands in a shared document: set each property you changed back to its old
   * value, but only if it still holds the value you left there. If a collaborator has changed it
   * since, their newer change stays. Redo is the mirror image. Returns the property changes to send.
   */
  function undoChanges(doc, cmd) { return revert(doc, cmd, 'after', 'before'); }
  function redoChanges(doc, cmd) { return revert(doc, cmd, 'before', 'after'); }
  function revert(doc, cmd, expect, to) {
    var changes = [], skipped = [];
    var list = to === 'before' ? cmd.changes.slice().reverse() : cmd.changes;
    list.forEach(function (ch) {
      var s = getShape(doc, ch.id);
      if (s && s[ch.key] === ch[expect]) changes.push({ id: ch.id, key: ch.key, value: ch[to] });
      else skipped.push(ch);
    });
    return { changes: changes, skipped: skipped };
  }

  /* ---------------- A tiny network ---------------- */

  /** Messages arrive after a delay, and each link is first in, first out, like a TCP connection:
   *  a message never overtakes an earlier one on the same link, even if the latency drops. */
  function createNet() { return { msgs: [], last: {}, n: 0 }; }
  function send(net, link, payload, now, latency) {
    var at = Math.max(now + latency, net.last[link] || 0);
    net.last[link] = at;
    var m = { id: ++net.n, link: link, payload: payload, sent: now, at: at };
    net.msgs.push(m);
    return m;
  }
  /** Remove and return the earliest message due by `now` (ties go to the one sent first), or null. */
  function nextDue(net, now) {
    var best = -1;
    for (var i = 0; i < net.msgs.length; i++) {
      var m = net.msgs[i];
      if (m.at <= now && (best < 0 || m.at < net.msgs[best].at || (m.at === net.msgs[best].at && m.id < net.msgs[best].id))) best = i;
    }
    return best < 0 ? null : net.msgs.splice(best, 1)[0];
  }

  /* A simulation: two clients, A and B, and a server. Links are 'A>S', 'S>A', 'B>S' and 'S>B'.
   * This object is updated in place, but nothing in it touches the page. */
  function createSim(doc, latency) {
    return {
      server: createServer(doc),
      clients: { A: createClient('A', doc), B: createClient('B', doc) },
      net: createNet(),
      latency: { A: latency.A, B: latency.B }
    };
  }
  /** Deliver everything due by `now`, in order. Returns what happened, for the figures to show. */
  function simRun(sim, now) {
    var m, events = [];
    while ((m = nextDue(sim.net, now))) {
      if (m.link.charAt(2) === 'S') {
        var r = serverReceive(sim.server, m.payload);
        sim.server = r.server;
        ['A', 'B'].forEach(function (n) { send(sim.net, 'S>' + n, r.out, m.at, sim.latency[n]); });
        events.push({ type: 'server', at: m.at, out: r.out });
      } else {
        var name = m.link.charAt(2), rc = clientReceive(sim.clients[name], m.payload);
        sim.clients[name] = rc.client;
        events.push({ type: 'client', at: m.at, name: name, out: m.payload, ignored: rc.ignored, applied: rc.applied });
      }
    }
    return events;
  }
  /** Client `name` edits some properties at time `now`. changes: [{ id, key, value }]. */
  function simEdit(sim, name, changes, now, ref) {
    var events = simRun(sim, now), cl = sim.clients[name];
    var msg = changes.map(function (c) { return { id: c.id, key: c.key, value: c.value, base: cl.seen[propKey(c.id, c.key)] || 0 }; });
    sim.clients[name] = clientEdit(cl, msg);
    send(sim.net, name + '>S', { from: name, changes: msg, t: now, ref: ref || null }, now, sim.latency[name]);
    return events;
  }
  function simConverged(sim) {
    return !sim.net.msgs.length && sameDoc(sim.clients.A.doc, sim.server.doc) && sameDoc(sim.clients.B.doc, sim.server.doc);
  }

  /* ---------------- Fractional indexing ---------------- */

  /* Order keys are fractions written in base 62 with the "0." left off, so 'V' means 31/62 ≈ 0.5.
   * Digits run 0–9, A–Z, a–z, which is also their order in plain string comparison, so keys sort
   * as ordinary strings. A key never ends in '0' (0.V0 would just be 0.V), so there's always room
   * before any key. */
  var DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

  /** A key strictly between a ('' = the start) and b (null = the end). Never returns a prefix of b. */
  function midpoint(a, b) {
    var n = 0;
    if (b !== null) {
      while ((a.charAt(n) || '0') === b.charAt(n)) n++;
      if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
    }
    var da = a ? DIGITS.indexOf(a.charAt(0)) : 0, db = b !== null ? DIGITS.indexOf(b.charAt(0)) : DIGITS.length;
    if (db - da > 1) return DIGITS.charAt(Math.round((da + db) / 2));
    // Neighbouring digits leave no room at this place, so keep a's digit and go one place further.
    return DIGITS.charAt(da) + midpoint(a.slice(1), null);
  }

  /**
   * A new order key between neighbours a and b (either may be null for "start" or "end"). With a tag
   * (one or more digits unique to the client, e.g. 'A'), two clients inserting at the same spot at the
   * same time get different keys, and everyone sorts them the same way. Adding the tag is safe because
   * the midpoint is never a prefix of b.
   */
  function keyBetween(a, b, tag) {
    a = a || '';
    if (b === undefined) b = null;
    if (b !== null && a >= b) throw new Error('keyBetween: "' + a + '" is not before "' + b + '"');
    if (/0$/.test(a) || (b && /0$/.test(b))) throw new Error('keyBetween: keys never end in 0');
    return midpoint(a, b) + (tag || '');
  }

  /** The number a key stands for: 'V' → 31/62 = 0.5. Only for display; keys are compared as strings. */
  function keyValue(k) {
    var v = 0, s = 1;
    for (var i = 0; i < k.length; i++) { s /= 62; v += DIGITS.indexOf(k.charAt(i)) * s; }
    return v;
  }

  /** Insert an item into a list sorted by key, after any items with an equal key. Returns { list, index }. */
  function insertSorted(list, item) {
    var i = 0;
    while (i < list.length && list[i].key <= item.key) i++;
    var out = list.slice();
    out.splice(i, 0, item);
    return { list: out, index: i };
  }

  var api = {
    applyChange: applyChange, applyCommand: applyCommand, setCommand: setCommand, addCommand: addCommand, removeCommand: removeCommand,
    getShape: getShape, sameDoc: sameDoc,
    createHistory: createHistory, record: record, undo: undo, redo: redo, canUndo: canUndo, canRedo: canRedo,
    canCoalesce: canCoalesce, mergeCommands: mergeCommands,
    byteSize: byteSize, commandBytes: commandBytes, snapshotBytes: snapshotBytes,
    propKey: propKey, setProp: setProp, createServer: createServer, serverReceive: serverReceive,
    createClient: createClient, clientEdit: clientEdit, clientReceive: clientReceive,
    undoChanges: undoChanges, redoChanges: redoChanges,
    createNet: createNet, send: send, nextDue: nextDue, createSim: createSim, simRun: simRun, simEdit: simEdit, simConverged: simConverged,
    DIGITS: DIGITS, keyBetween: keyBetween, keyValue: keyValue, insertSorted: insertSorted
  };
  if (typeof document === 'undefined') { module.exports = api; return; }

  /* ================================================================== */
  /* Figures                                                             */
  /* ================================================================== */

  var D = Kit.draw, C = Kit.colors;
  var FONT = '"Libre Franklin", Helvetica, Arial, sans-serif';
  var MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
  var COLOR_NAMES = { accent: 'blue', accent2: 'orange', accent3: 'green', accent4: 'purple', danger: 'red' };
  var CYCLE = ['accent', 'accent2', 'accent3', 'accent4', 'danger'];
  var KEY_NAMES = { x: 'x', y: 'y', fill: 'colour' };

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function fmt(v) { return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function size(b) {
    if (b < 1000) return fmt(b) + ' bytes';
    if (b < 1e6) return (b / 1000).toFixed(b < 1e4 ? 1 : 0) + ' KB';
    return (b / 1e6).toFixed(b < 1e7 ? 2 : 1) + ' MB';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
  }
  function chip(ctx, text, x, y, color, opts) {
    opts = opts || {};
    D.label(ctx, text, x, y, { align: opts.align || 'left', size: opts.size || 11, color: color, bg: C().surface, mono: !!opts.mono });
  }
  function clientColor(c, name) { return name === 'A' ? c.accent : c.accent4; }
  /** Fit a dw × dh document into a rectangle, centred. */
  function fitView(r, dw, dh, pad) {
    pad = pad || 0;
    var s = Math.min((r.w - pad * 2) / dw, (r.h - pad * 2) / dh);
    return { s: s, ox: r.x + (r.w - dw * s) / 2, oy: r.y + (r.h - dh * s) / 2 };
  }
  function toDoc(V, p) { return { x: (p.x - V.ox) / V.s, y: (p.y - V.oy) / V.s }; }

  /** One shape of a document, drawn through view V. */
  function drawShape(ctx, s, V, c, opts) {
    opts = opts || {};
    var x = V.ox + s.x * V.s, y = V.oy + s.y * V.s, w = s.w * V.s, h = s.h * V.s;
    ctx.save();
    ctx.fillStyle = c[s.fill] || c.muted;
    ctx.beginPath();
    if (s.kind === 'circle') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (s.kind === 'tri') { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); }
    else if (ctx.roundRect) ctx.roundRect(x, y, w, h, 8 * V.s);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.fillStyle = c.surface;
    ctx.font = '800 ' + Math.max(10, Math.round(14 * V.s)) + 'px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.id, x + w / 2, y + h * (s.kind === 'tri' ? 0.66 : 0.5));
    if (opts.outline) {
      ctx.strokeStyle = opts.outline;
      ctx.lineWidth = 2;
      ctx.setLineDash(opts.dash || []);
      ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* Single-player editor shared by figures 1–3                          */
  /* ------------------------------------------------------------------ */

  var DW = 400, DH = 200;
  function startDoc() {
    return { shapes: [
      { id: 'A', kind: 'rect', x: 40, y: 50, w: 100, h: 74, fill: 'accent' },
      { id: 'B', kind: 'circle', x: 168, y: 56, w: 84, h: 84, fill: 'accent2' },
      { id: 'C', kind: 'tri', x: 282, y: 44, w: 88, h: 88, fill: 'accent3' }
    ] };
  }

  /**
   * A tiny editor: drag shapes to move them, click to select, and the buttons add, recolour, delete,
   * undo and redo. With the canvas focused: arrow keys nudge, [ and ] select, Ctrl/⌘+Z undoes and
   * Shift+Ctrl/⌘+Z (or Ctrl+Y) redoes.
   * cfg: prefix (button ids), bottom (px reserved under the shapes), drawBottom(ctx, rect, ed, c),
   * onChange(ed, what), coalesce (initial), stage options.
   */
  function editor(fig, cfg) {
    var canvas = fig.querySelector('canvas');
    var ed = { doc: startDoc(), hist: createHistory(), sel: 'A', coalesce: cfg.coalesce !== false, gesture: 0, moves: 0, lastMoves: 0, last: '' };
    var ready = false, drag = null, V = null, hover = null;

    function btn(name) { return document.getElementById(cfg.prefix + '-' + name); }
    function editArea(w, h) { return { x: 0, y: 0, w: w, h: h - cfg.bottom }; }

    var st = Kit.stage(canvas, function (ctx, w, h) {
      if (!ready) return;
      var c = C(), area = editArea(w, h);
      V = fitView(area, DW, DH, 14);
      D.grid(ctx, w, area.h);
      ctx.save();
      ctx.strokeStyle = c.border;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(V.ox + 0.5, V.oy + 0.5, DW * V.s, DH * V.s);
      ctx.restore();
      ed.doc.shapes.forEach(function (s) {
        var hot = s.id === ed.sel;
        drawShape(ctx, s, V, c, { outline: hot ? c.accent : s.id === hover ? c.border : null, dash: hot ? [] : [3, 3] });
      });
      ctx.save();
      ctx.fillStyle = c.border;
      ctx.fillRect(0, area.h, w, 1);
      ctx.restore();
      cfg.drawBottom(ctx, { x: 12, y: area.h + 8, w: w - 24, h: h - area.h - 14 }, ed, c);
      syncButtons();
    }, cfg.stage);

    function syncButtons() {
      var u = btn('undo'), r = btn('redo'), a = btn('add'), del = btn('delete');
      if (u) u.disabled = !canUndo(ed.hist);
      if (r) r.disabled = !canRedo(ed.hist);
      if (a) a.disabled = ed.doc.shapes.length >= 8;
      if (del) del.disabled = !getShape(ed.doc, ed.sel);
      var col = btn('colour');
      if (col) col.disabled = !getShape(ed.doc, ed.sel);
    }

    function changed(what) { if (cfg.onChange) cfg.onChange(ed, what); st.redraw(); }

    function commit(cmd) {
      if (!cmd.changes.length) return;
      ed.doc = applyCommand(ed.doc, cmd, 1);
      ed.hist = record(ed.hist, cmd, { coalesce: ed.coalesce, window: 1000 });
      changed('commit');
    }
    ed.undo = function () {
      var r = undo(ed.hist);
      if (!r.command) return;
      ed.doc = applyCommand(ed.doc, r.command, -1);
      ed.hist = r.history;
      if (!getShape(ed.doc, ed.sel) && ed.doc.shapes.length) ed.sel = ed.doc.shapes[ed.doc.shapes.length - 1].id;
      changed('undo');
    };
    ed.redo = function () {
      var r = redo(ed.hist);
      if (!r.command) return;
      ed.doc = applyCommand(ed.doc, r.command, 1);
      ed.hist = r.history;
      if (!getShape(ed.doc, ed.sel) && ed.doc.shapes.length) ed.sel = ed.doc.shapes[ed.doc.shapes.length - 1].id;
      changed('redo');
    };
    ed.reset = function () {
      ed.doc = startDoc();
      ed.hist = createHistory();
      ed.sel = 'A';
      ed.lastMoves = 0;
      changed('reset');
    };
    ed.redraw = function () { st.redraw(); };

    function recolour() {
      var s = getShape(ed.doc, ed.sel);
      if (!s) return;
      commit(setCommand(ed.doc, s.id, { fill: CYCLE[(CYCLE.indexOf(s.fill) + 1) % CYCLE.length] }, { label: 'Colour ' + s.id }));
    }
    function add() {
      if (ed.doc.shapes.length >= 8) return;
      var id = 'DEFGHIJKLMNOP'.split('').filter(function (l) { return !getShape(ed.doc, l); })[0];
      var n = ed.doc.shapes.length, kinds = ['rect', 'circle', 'tri'];
      var shape = { id: id, kind: kinds[n % 3], x: 30 + (n * 53) % 300, y: 116 + (n % 2) * -12, w: 64, h: 64, fill: CYCLE[n % CYCLE.length] };
      commit(addCommand(ed.doc, shape, { label: 'Add ' + id }));
      ed.sel = id;
      st.redraw();
    }
    function remove() {
      if (!getShape(ed.doc, ed.sel)) return;
      var id = ed.sel;
      commit(removeCommand(ed.doc, id, { label: 'Delete ' + id }));
      if (ed.doc.shapes.length) ed.sel = ed.doc.shapes[ed.doc.shapes.length - 1].id;
      st.redraw();
    }
    function nudge(dx, dy) {
      var s = getShape(ed.doc, ed.sel);
      if (!s) return;
      commit(setCommand(ed.doc, s.id, { x: clamp(s.x + dx, -s.w / 2, DW - s.w / 2), y: clamp(s.y + dy, -s.h / 2, DH - s.h / 2) },
        { label: 'Nudge ' + s.id, group: 'nudge:' + s.id, time: performance.now() }));
    }

    function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function hit(p) {
      if (!V) return null;
      var d = toDoc(V, p);
      for (var i = ed.doc.shapes.length - 1; i >= 0; i--) {
        var s = ed.doc.shapes[i];
        if (d.x >= s.x - 4 && d.x <= s.x + s.w + 4 && d.y >= s.y - 4 && d.y <= s.y + s.h + 4) return s;
      }
      return null;
    }
    canvas.setAttribute('tabindex', '0');
    canvas.style.touchAction = 'pan-y pinch-zoom';
    canvas.addEventListener('touchstart', function (e) {
      var t = e.touches[0], r = canvas.getBoundingClientRect();
      if (t && hit({ x: t.clientX - r.left, y: t.clientY - r.top })) e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('pointerdown', function (e) {
      var p = pos(e), s = hit(p);
      if (!s) return;
      e.preventDefault();
      ed.sel = s.id;
      var d = toDoc(V, p);
      drag = { id: s.id, dx: s.x - d.x, dy: s.y - d.y, gesture: ++ed.gesture };
      ed.moves = 0;
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      changed('select');
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (!drag) {
        var s = hit(p), id = s ? s.id : null;
        if (id !== hover) { hover = id; canvas.classList.toggle('can-drag', !!id); st.redraw(); }
        return;
      }
      var d = toDoc(V, p), sh = getShape(ed.doc, drag.id);
      if (!sh) return;
      var nx = Math.round(clamp(d.x + drag.dx, -sh.w / 2, DW - sh.w / 2)), ny = Math.round(clamp(d.y + drag.dy, -sh.h / 2, DH - sh.h / 2));
      if (nx === sh.x && ny === sh.y) return;
      ed.moves++;
      commit(setCommand(ed.doc, drag.id, { x: nx, y: ny }, { label: 'Move ' + drag.id, gesture: drag.gesture, time: performance.now() }));
    });
    function end() {
      if (!drag) return;
      drag = null;
      ed.lastMoves = ed.moves;
      canvas.classList.remove('dragging');
      changed('end');
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', function () { if (!drag && hover) { hover = null; canvas.classList.remove('can-drag'); st.redraw(); } });
    canvas.addEventListener('keydown', function (e) {
      var k = e.key, mod = e.ctrlKey || e.metaKey, step = e.shiftKey ? 10 : 2;
      if (mod && (k === 'z' || k === 'Z')) { if (e.shiftKey) ed.redo(); else ed.undo(); }
      else if (mod && (k === 'y' || k === 'Y')) ed.redo();
      else if (k === 'ArrowLeft') nudge(-step, 0);
      else if (k === 'ArrowRight') nudge(step, 0);
      else if (k === 'ArrowUp') nudge(0, -step);
      else if (k === 'ArrowDown') nudge(0, step);
      else if (k === ']' || k === '[') {
        var ids = ed.doc.shapes.map(function (s) { return s.id; }), i = ids.indexOf(ed.sel);
        if (!ids.length) return;
        ed.sel = ids[(i + (k === ']' ? 1 : -1) + ids.length) % ids.length];
        st.redraw();
      } else if ((k === 'Delete' || k === 'Backspace') && btn('delete')) remove();
      else return;
      e.preventDefault();
    });
    function on(name, fn) { var b = btn(name); if (b) b.addEventListener('click', fn); }
    on('undo', ed.undo);
    on('redo', ed.redo);
    on('add', add);
    on('colour', recolour);
    on('delete', remove);
    on('reset', ed.reset);
    ready = true;
    st.redraw();
    if (cfg.onChange) cfg.onChange(ed, 'init');
    return ed;
  }

  /**
   * The history as a row of steps with the undo/redo pointer between them. Steps after the pointer
   * (the redo side) are dashed. A redo branch thrown away by the latest action is shown crossed out
   * above the row. When there are too many steps to label, each one becomes a thin bar.
   */
  function drawTimeline(ctx, r, hist, c, opts) {
    opts = opts || {};
    var entries = hist.entries, idx = hist.index, n = entries.length, gap = 6, chipH = 24;
    var rowY = r.y + r.h - chipH - 2;
    D.label(ctx, 'History', r.x, r.y + 11, { size: 11, weight: 800, color: c.muted });
    var info = plural(n, 'step', 'steps') + (n - idx ? ' · ' + (n - idx) + ' to redo' : '');
    D.label(ctx, info, r.x + r.w, r.y + 11, { size: 11, color: c.muted, align: 'right' });
    if (!n) {
      D.label(ctx, 'Nothing yet. Move, recolour or add a shape.', r.x, rowY + 16, { size: 12, color: c.muted });
      return;
    }
    ctx.font = '600 11px ' + FONT;
    function text(e) { return e.label + (opts.showMerged && e.merged > 1 ? ' (' + e.merged + ')' : ''); }
    var widths = entries.map(function (e) { return Math.max(46, Math.ceil(ctx.measureText(text(e)).width) + 18); });
    var avail = r.w - 4;
    var total = widths.reduce(function (s, x) { return s + x + gap; }, 0);
    var pointerX;

    if (total > avail && n > 16) {
      // Compact: one thin bar per step.
      var bw = Math.max(1, Math.min(8, Math.floor(avail / n) - 1)), step = bw + (bw > 2 ? 1 : 0), first = Math.max(0, n - Math.floor(avail / step));
      for (var i = first; i < n; i++) {
        var x = r.x + (i - first) * step;
        ctx.fillStyle = i < idx ? c.accent : c.border;
        ctx.fillRect(x, rowY + 2, bw, chipH - 4);
      }
      pointerX = r.x + (Math.max(idx, first) - first) * step - (step - bw) / 2;
      if (first > 0) D.label(ctx, '+' + fmt(first) + ' earlier', r.x, r.y + 26, { size: 10, color: c.muted });
    } else {
      // Pick a window of steps that fits, keeping the pointer in view.
      var s = n, acc = 0;
      while (s > 0 && acc + widths[s - 1] + gap <= avail - 64) { s--; acc += widths[s] + gap; }
      if (idx < s) { s = Math.max(0, idx - 1); }
      var e = s, used = 0, lead = s > 0 ? 64 : 0;
      while (e < n && used + widths[e] + gap <= avail - lead) { used += widths[e] + gap; e++; }
      var x0 = r.x + lead;
      if (s > 0) D.label(ctx, '+' + s + ' earlier', r.x, rowY + 16, { size: 10, color: c.muted });
      pointerX = null;
      for (var j = s; j < e; j++) {
        var done = j < idx, wj = widths[j];
        if (j === idx) pointerX = x0 - gap / 2;
        ctx.save();
        rr(ctx, x0, rowY, wj, chipH, 7);
        if (done) { ctx.fillStyle = c.fillA; ctx.fill(); }
        ctx.strokeStyle = done ? c.accent : c.muted;
        ctx.lineWidth = 1.2;
        if (!done) ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.restore();
        D.label(ctx, text(entries[j]), x0 + wj / 2, rowY + 16, { size: 11, align: 'center', color: done ? c.text : c.muted });
        x0 += wj + gap;
      }
      if (pointerX === null) pointerX = idx >= e ? x0 - gap / 2 : r.x + lead - gap / 2;
      if (e < n) D.label(ctx, '+' + (n - e) + ' more', x0, rowY + 16, { size: 10, color: c.muted });
      // The redo branch the last action threw away, crossed out, branching off above the new step
      if (hist.discarded.length && idx === n) {
        var bx = Math.max(r.x, pointerX - widths[n - 1] - gap), by = r.y + 18, shown = 0;
        ctx.font = '600 10px ' + FONT;
        hist.discarded.forEach(function (d) {
          var tw = Math.ceil(ctx.measureText(d.label).width) + 14;
          if (bx + tw > r.x + r.w - 70) return;
          ctx.save();
          rr(ctx, bx, by, tw, 18, 6);
          ctx.strokeStyle = c.danger;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.restore();
          D.label(ctx, d.label, bx + tw / 2, by + 13, { size: 10, align: 'center', color: c.danger });
          D.line(ctx, { x: bx + 4, y: by + 9 }, { x: bx + tw - 4, y: by + 9 }, c.danger, 1);
          bx += tw + 4;
          shown++;
        });
        D.label(ctx, (shown < hist.discarded.length ? '+' + (hist.discarded.length - shown) + ' ' : '') + 'thrown away', bx + 2, by + 13, { size: 10, color: c.danger });
      }
    }
    // The pointer: everything left of it is applied, everything right of it can be redone.
    ctx.save();
    ctx.strokeStyle = c.accent2;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(pointerX, rowY - 5);
    ctx.lineTo(pointerX, rowY + chipH + 3);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------------- Figure 1: undo is a stack with a pointer ---------------- */
  (function () {
    var fig = document.getElementById('fig-stack');
    var read = document.getElementById('stack-read');
    editor(fig, {
      prefix: 'stack', bottom: 92,
      stage: { aspect: 0.5, minHeight: 310, maxHeight: 400 },
      drawBottom: function (ctx, r, ed, c) { drawTimeline(ctx, r, ed.hist, c); },
      onChange: function (ed, what) {
        var h = ed.hist, t;
        if (what === 'undo') t = 'Undid “' + h.entries[h.index].label + '”. It’s still in the history, after the pointer, so Redo can bring it back.';
        else if (what === 'redo') t = 'Redid “' + h.entries[h.index - 1].label + '”.';
        else if (h.discarded.length && h.index === h.entries.length) t = 'That new step threw away ' + plural(h.discarded.length, 'redo step', 'redo steps') + ': ' + h.discarded.map(function (d) { return d.label; }).join(', ') + '.';
        else if (!h.entries.length) t = 'The history is empty. Move, recolour or add a shape.';
        else t = plural(h.entries.length, 'step', 'steps') + ' in the history, ' + h.index + ' applied' + (h.index < h.entries.length ? ', ' + (h.entries.length - h.index) + ' waiting to be redone.' : '.');
        if (t !== ed.last) { read.textContent = t; ed.last = t; }
      }
    });
  })();

  /* ---------------- Figure 2: commands vs snapshots ---------------- */
  (function () {
    var fig = document.getElementById('fig-memory');
    var read = document.getElementById('memory-read');
    var extraN = 0, extraLen = 0, snaps = [startDoc()];

    function makeExtra(n) {
      var out = [];
      for (var i = 0; i < n; i++) out.push({ id: 'L' + (i + 1), kind: ['rect', 'circle', 'tri'][i % 3], x: (i * 37) % 1900, y: (i * 53) % 1100, w: 20 + i % 60, h: 20 + (i * 7) % 50, fill: CYCLE[i % 5] });
      return out;
    }
    function setExtra(n) { extraN = n; var s = JSON.stringify(makeExtra(n)); extraLen = n ? s.length - 2 : 0; }

    function totals(ed) {
      var cmd = 0, snap = 0;
      ed.hist.entries.forEach(function (e) { cmd += commandBytes(e); });
      snaps.forEach(function (d) { snap += snapshotBytes(d, extraLen); });
      return { cmd: cmd, snap: snap };
    }

    function preview(e) {
      var ch = e.changes[0];
      if (ch.op === 'set') return e.changes.map(function (k) { return k.id + '.' + k.key + ': ' + JSON.stringify(k.before) + ' → ' + JSON.stringify(k.after); }).join(', ');
      if (ch.op === 'add') return 'add ' + JSON.stringify(ch.shape);
      return 'remove (and remember) ' + JSON.stringify(ch.shape) + ' at ' + ch.index;
    }

    function fitText(ctx, s, w) {
      if (ctx.measureText(s).width <= w) return s;
      while (s.length > 4 && ctx.measureText(s + '…').width > w) s = s.slice(0, -1);
      return s + '…';
    }

    function drawBars(ctx, r, ed, c) {
      var t = totals(ed), max = Math.max(t.cmd, t.snap, 1), rowH = (r.h - 4) / 2;
      [['Commands', t.cmd, ed.hist.entries.map(commandBytes), c.accent3],
       ['Snapshots', t.snap, snaps.map(function (d) { return snapshotBytes(d, extraLen); }), c.accent2]].forEach(function (row, i) {
        var y = r.y + i * rowH;
        D.label(ctx, row[0], r.x, y + 12, { size: 12, weight: 700, color: row[3] });
        D.label(ctx, size(row[1]), r.x + r.w, y + 12, { size: 12, mono: true, color: c.text, align: 'right' });
        var bx = r.x, by = y + 18, bw = r.w, bh = 12;
        ctx.save();
        ctx.fillStyle = c.border;
        ctx.globalAlpha = 0.5;
        ctx.fillRect(bx, by, bw, bh);
        ctx.globalAlpha = 1;
        var x = bx;
        row[2].forEach(function (b) {
          var sw = b / max * bw;
          ctx.fillStyle = row[3];
          ctx.fillRect(x, by, Math.max(sw, 1.5), bh);
          if (sw > 3) { ctx.fillStyle = c.surface; ctx.fillRect(x + sw - 1, by, 1, bh); }
          x += sw;
        });
        ctx.restore();
        ctx.font = '400 10px ' + MONO;
        var latest = i === 0
          ? (ed.hist.entries.length ? 'last step: ' + preview(ed.hist.entries[ed.hist.entries.length - 1]) : 'nothing stored yet')
          : 'every step: ' + plural(snaps[snaps.length - 1].shapes.length, 'shape', 'shapes') + ' on screen' + (extraN ? ' + ' + fmt(extraN) + ' other layers' : '') + ', ' + plural(snaps.length, 'copy', 'copies');
        D.label(ctx, fitText(ctx, latest, r.w), r.x, by + bh + 13, { size: 10, mono: true, color: c.muted });
      });
    }

    var ed = editor(fig, {
      prefix: 'memory', bottom: 116,
      stage: { aspect: 0.56, minHeight: 340, maxHeight: 420 },
      drawBottom: drawBars,
      onChange: function (e, what) {
        if (what === 'reset' || what === 'init') snaps = [e.doc];
        else if (what === 'commit') snaps = snaps.slice(0, e.hist.index).concat([e.doc]);
        report(e);
      }
    });
    function report(e) {
      var t = totals(e), n = e.hist.entries.length;
      // Undoing by running commands backwards must land on exactly the stored snapshot.
      var same = sameDoc(snaps[e.hist.index], e.doc);
      var txt = plural(n, 'step', 'steps') + ' stored. Commands: ' + size(t.cmd) + '. Snapshots: ' + size(t.snap) +
        (t.cmd ? ', ' + fmt(t.snap / t.cmd) + '× as much' : '') + '. ' +
        (same ? 'Running the commands backwards lands on exactly the stored snapshot.' : 'The two histories disagree!');
      if (txt !== e.last) { read.textContent = txt; e.last = txt; }
    }
    Kit.ui.slider(document.getElementById('memory-extra'), function (v) {
      setExtra(v);
      report(ed);
      ed.redraw();
    }, function (v) { return fmt(v); });
  })();

  /* ---------------- Figure 3: coalescing ---------------- */
  (function () {
    var fig = document.getElementById('fig-coalesce');
    var read = document.getElementById('coalesce-read');
    var ed = editor(fig, {
      prefix: 'coalesce', bottom: 92,
      stage: { aspect: 0.5, minHeight: 310, maxHeight: 400 },
      drawBottom: function (ctx, r, e, c) { drawTimeline(ctx, r, e.hist, c, { showMerged: true }); },
      onChange: function (e, what) {
        var t, n = e.hist.entries.length;
        if (what === 'end' && e.lastMoves) {
          t = 'That drag sent ' + plural(e.lastMoves, 'pointer move', 'pointer moves') + ' and ' +
            (e.coalesce ? 'became one undo step.' : 'left ' + plural(e.lastMoves, 'undo step', 'undo steps') + '. Try undoing it.');
        } else if (what === 'undo') {
          var u = e.hist.entries[e.hist.index], d = u.changes[0];
          t = 'Undid “' + u.label + '”' + (d && d.key === 'x' ? ', moving it back to x = ' + d.before : '') + '. ' + plural(e.hist.index, 'step', 'steps') + ' left to undo.';
        } else t = plural(n, 'undo step', 'undo steps') + ' in the history.';
        if (t !== e.last) { read.textContent = t; e.last = t; }
      }
    });
    Kit.ui.toggle(document.getElementById('coalesce-on'), function (v) { ed.coalesce = v; ed.last = ''; ed.redraw(); });
  })();

  /* ------------------------------------------------------------------ */
  /* Two clients and a server: figures 4 and 6, and the challenge         */
  /* ------------------------------------------------------------------ */

  var SW = 300, SH = 200;
  function simDoc(single) {
    if (single) return { shapes: [{ id: 'R', kind: 'rect', x: 90, y: 50, w: 120, h: 96, fill: 'accent2' }] };
    return { shapes: [
      { id: 'R', kind: 'rect', x: 34, y: 52, w: 118, h: 88, fill: 'accent2' },
      { id: 'C', kind: 'circle', x: 190, y: 62, w: 76, h: 76, fill: 'accent3' }
    ] };
  }

  /**
   * Draws a simulation: client A, the server and client B, with messages travelling between them.
   * Drag a shape in either client to move it there; click to select it. Runs an animation loop only
   * while messages are in flight or a note is showing.
   * cfg: single (one shape), latency {A, B}, stackFooter (show undo stacks), onEvents(events, api),
   * aspect for wide layouts.
   */
  function simFigure(fig, cfg) {
    var canvas = fig.querySelector('canvas');
    var sim = createSim(simDoc(cfg.single), cfg.latency);
    var api = { sim: sim, sel: { A: 'R', B: 'R' }, hist: { A: createHistory(), B: createHistory() }, notes: [], log: [], gesture: 0 };
    var ready = false, L = null, drag = null;
    var opts = {};
    Object.defineProperty(opts, 'height', {
      get: function () {
        var w = canvas.parentElement.clientWidth;
        return w >= 640 ? clamp(Math.round(w * (cfg.aspect || 0.42)), 300, 430) : (cfg.stackFooter ? 600 : 560);
      }
    });

    function now() { return performance.now(); }
    function layout(w, h) {
      var o = {}, foot = cfg.stackFooter ? 34 : 22;
      if (w >= 640) {
        var sW = Math.round(clamp(w * 0.19, 120, 176)), link = 44, pW = Math.round((w - 16 - sW - link * 2) / 2), top = 26, ph = h - top - 8;
        o.A = { x: 8, y: top, w: pW, h: ph };
        o.B = { x: w - 8 - pW, y: top, w: pW, h: ph };
        o.S = { x: 8 + pW + link, y: top + Math.round(ph * 0.16), w: sW, h: Math.round(ph * 0.68) };
        o.wide = true;
      } else {
        var sH = 74, gap = 38, head = 24, pH = Math.round((h - head * 2 - sH - gap * 2 - 8) / 2);
        o.A = { x: 8, y: head, w: w - 16, h: pH };
        o.S = { x: 8, y: head + pH + gap, w: w - 16, h: sH };
        o.B = { x: 8, y: o.S.y + sH + gap + head, w: w - 16, h: pH };
        o.wide = false;
      }
      ['A', 'B'].forEach(function (n) {
        var p = o[n];
        o[n].doc = { x: p.x, y: p.y, w: p.w, h: p.h - foot };
        o[n].V = fitView(o[n].doc, SW, SH, 10);
      });
      return o;
    }

    /** Start and end of the link a message travels along. Upstream and downstream run side by side. */
    function linkLine(link) {
      var up = link.charAt(2) === 'S', n = up ? link.charAt(0) : link.charAt(2), P = L[n], S = L.S, off = up ? -7 : 7, a, b;
      if (L.wide) {
        var y1 = P.y + P.h / 2 + off, y2 = S.y + S.h / 2 + off;
        var px = n === 'A' ? P.x + P.w : P.x, sx = n === 'A' ? S.x : S.x + S.w;
        a = { x: px, y: y1 }; b = { x: sx, y: y2 };
      } else {
        var x1 = P.x + P.w / 2 + off;
        var py = n === 'A' ? P.y + P.h : P.y - 22, sy = n === 'A' ? S.y : S.y + S.h;
        a = { x: x1, y: py }; b = { x: x1, y: sy };
      }
      return up ? { a: a, b: b } : { a: b, b: a };
    }

    function handle(events) {
      var t = now();
      events.forEach(function (ev) {
        if (ev.type === 'server') {
          var o = ev.out, keys = {};
          o.changes.forEach(function (ch) { (keys[ch.id] = keys[ch.id] || []).push(KEY_NAMES[ch.key] || ch.key); });
          api.log.push({ seq: o.seq, from: o.from, text: Object.keys(keys).map(function (id) { return id + ' ' + keys[id].join(','); }).join(' ') });
          if (api.log.length > 20) api.log.shift();
        } else if (ev.ignored.length) {
          var who = ev.out.from;
          api.notes.push({ name: ev.name, t: t, text: 'ignored ' + who + '’s ' + ev.ignored.map(function (c) { return KEY_NAMES[c.key] || c.key; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ') + ': own change pending' });
        }
      });
      if (cfg.onEvents && events.length) cfg.onEvents(events, api);
    }

    var st = Kit.stage(canvas, function (ctx, w, h) {
      if (!ready) return;
      handle(simRun(sim, now()));
      var c = C(), t = now();
      L = layout(w, h);
      api.notes = api.notes.filter(function (n) { return t - n.t < 1800; });

      // Links, with their latency
      ['A', 'B'].forEach(function (n) {
        ['>S', ''].forEach(function (dir) {
          var ln = linkLine(dir ? n + '>S' : 'S>' + n);
          D.line(ctx, ln.a, ln.b, c.border, 1.5);
        });
        var l2 = linkLine(n + '>S'), mx = (l2.a.x + l2.b.x) / 2, my = (l2.a.y + l2.b.y) / 2;
        D.label(ctx, sim.latency[n] + ' ms', L.wide ? mx : mx + 40, L.wide ? my - 8 : my + 4, { size: 10, color: c.muted, align: 'center', mono: true });
      });

      // Server
      var S = L.S;
      ctx.save();
      ctx.fillStyle = c.bg;
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = 1.5;
      rr(ctx, S.x, S.y, S.w, S.h, 10);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      var lines = L.wide ? clamp(Math.floor((S.h - 62) / 15), 1, 6) : 2;
      var recent = api.log.slice(-lines);
      if (L.wide) {
        D.label(ctx, 'Server', S.x + S.w / 2, S.y + 20, { size: 12, weight: 800, align: 'center', color: c.text });
        D.label(ctx, '#' + sim.server.seq, S.x + S.w / 2, S.y + 44, { size: 18, weight: 700, align: 'center', mono: true, color: c.text });
        recent.forEach(function (l, i) {
          D.label(ctx, '#' + l.seq + ' ' + l.from + ' ' + l.text, S.x + 10, S.y + 64 + i * 15, { size: 10, mono: true, color: clientColor(c, l.from) });
        });
      } else {
        D.label(ctx, 'Server', S.x + 12, S.y + 26, { size: 12, weight: 800, color: c.text });
        D.label(ctx, '#' + sim.server.seq, S.x + 12, S.y + 52, { size: 18, weight: 700, mono: true, color: c.text });
        recent.forEach(function (l, i) {
          D.label(ctx, '#' + l.seq + ' ' + l.from + ' ' + l.text, S.x + 90, S.y + 28 + i * 18, { size: 10, mono: true, color: clientColor(c, l.from) });
        });
      }

      // Clients
      ['A', 'B'].forEach(function (n) {
        var P = L[n], cl = sim.clients[n], col = clientColor(c, n), V = P.V;
        ctx.save();
        ctx.fillStyle = c.surface;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.5;
        rr(ctx, P.x, P.y, P.w, P.h, 10);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        var pend = Object.keys(cl.pending).length;
        D.label(ctx, 'Client ' + n, P.x + 2, P.y - 8, { size: 12, weight: 800, color: col });
        D.label(ctx, pend ? 'waiting on the server' : 'up to date', P.x + P.w - 2, P.y - 8, { size: 10, color: c.muted, align: 'right' });
        ctx.save();
        ctx.beginPath();
        ctx.rect(P.x + 1, P.y + 1, P.w - 2, P.h - 2);
        ctx.clip();
        cl.doc.shapes.forEach(function (s) {
          var shown = s;
          if (drag && drag.name === n && drag.id === s.id) { shown = copy(s); shown.x = drag.x; shown.y = drag.y; }
          var waiting = ['x', 'y', 'fill'].filter(function (k) { return cl.pending[propKey(s.id, k)]; });
          var selected = api.sel[n] === s.id && !cfg.single;
          drawShape(ctx, shown, V, c, { outline: waiting.length ? col : selected ? c.border : null, dash: waiting.length ? [4, 3] : [] });
          if (waiting.length) {
            chip(ctx, 'sending ' + waiting.map(function (k) { return KEY_NAMES[k]; }).join(', ') + '…', V.ox + (shown.x + shown.w / 2) * V.s, V.oy + (shown.y + shown.h) * V.s + 20, col, { align: 'center', size: 10 });
          }
        });
        ctx.restore();
        var notes = api.notes.filter(function (o) { return o.name === n; });
        if (notes.length) chip(ctx, notes[notes.length - 1].text, P.x + P.w / 2, P.doc.y + P.doc.h - 2, c.danger, { align: 'center', size: 10 });
        if (cfg.stackFooter) {
          var hst = api.hist[n], items = hst.entries.slice(0, hst.index).map(function (e) { return e.label; });
          var txt = 'Undo stack: ' + (items.length ? items.slice(-3).join(' · ') + (items.length > 3 ? ' (+' + (items.length - 3) + ')' : '') : 'empty');
          ctx.font = '600 10px ' + FONT;
          for (var guard = 0; guard < 6 && ctx.measureText(txt).width > P.w - 16; guard++) {
            var shorter = txt.replace(/^Undo stack: (… )?[^·]*·\s*/, 'Undo stack: … ');
            if (shorter === txt) break;
            txt = shorter;
          }
          D.label(ctx, txt, P.x + 8, P.y + P.h - 12, { size: 10, color: c.muted });
        }
      });

      // Messages in flight
      sim.net.msgs.forEach(function (m) {
        var ln = linkLine(m.link), p = m.payload, col = clientColor(c, p.from);
        var k = m.at > m.sent ? clamp((t - m.sent) / (m.at - m.sent), 0, 1) : 1;
        if (Kit.prefersReducedMotion) k = 0.5;
        var x = ln.a.x + (ln.b.x - ln.a.x) * k, y = ln.a.y + (ln.b.y - ln.a.y) * k, up = m.link.charAt(2) === 'S';
        ctx.save();
        ctx.fillStyle = up ? col : c.surface;
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x, y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      });

      if (sim.net.msgs.length || api.notes.length) st.redraw();
      if (cfg.onDraw) cfg.onDraw(api);
    }, opts);

    /** Client n edits, records the step in its own undo history (drags coalesce), and sends it. */
    api.edit = function (n, changes, label, extra) {
      extra = extra || {};
      var cl = sim.clients[n], cmd = {
        label: label, gesture: extra.gesture, time: now(),
        changes: changes.map(function (ch) { return { op: 'set', id: ch.id, key: ch.key, before: getShape(cl.doc, ch.id)[ch.key], after: ch.value }; })
      };
      handle(simEdit(sim, n, changes, now(), { label: label, kind: extra.kind || 'edit', name: n, gesture: extra.gesture }));
      if (extra.record !== false) api.hist[n] = record(api.hist[n], cmd, { coalesce: true, window: 1000 });
      st.redraw();
    };
    api.reset = function () {
      var fresh = createSim(simDoc(cfg.single), sim.latency);
      sim.server = fresh.server; sim.clients = fresh.clients; sim.net = fresh.net;
      api.hist = { A: createHistory(), B: createHistory() };
      api.log = []; api.notes = []; api.sel = { A: 'R', B: 'R' };
      drag = null;
      st.redraw();
    };
    api.setLatency = function (n, v) { sim.latency[n] = v; st.redraw(); };
    api.recolour = function (n, palette) {
      var id = api.sel[n], s = getShape(sim.clients[n].doc, id), i = palette.indexOf(s.fill);
      api.edit(n, [{ id: id, key: 'fill', value: palette[(i + 1) % palette.length] }], 'Colour ' + id, { kind: 'colour' });
    };
    api.redraw = function () { st.redraw(); };

    // Dragging shapes inside either client. Positions go out at most every 90 ms, like a real
    // client batching its updates, plus once more when you let go.
    function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function hit(p) {
      if (!L) return null;
      var found = null;
      ['A', 'B'].forEach(function (n) {
        var P = L[n];
        if (found || p.x < P.x || p.x > P.x + P.w || p.y < P.y || p.y > P.y + P.h) return;
        var d = toDoc(P.V, p), shapes = sim.clients[n].doc.shapes;
        for (var i = shapes.length - 1; i >= 0; i--) {
          var s = shapes[i];
          if (d.x >= s.x - 4 && d.x <= s.x + s.w + 4 && d.y >= s.y - 4 && d.y <= s.y + s.h + 4) { found = { name: n, shape: s, d: d }; return; }
        }
      });
      return found;
    }
    function flush(force) {
      if (!drag) return;
      var s = getShape(sim.clients[drag.name].doc, drag.id);
      if (!s || (s.x === drag.x && s.y === drag.y)) return;
      if (!force && now() - drag.sent < 90) return;
      drag.sent = now();
      api.edit(drag.name, [{ id: drag.id, key: 'x', value: drag.x }, { id: drag.id, key: 'y', value: drag.y }], 'Move ' + drag.id, { gesture: drag.gesture, kind: 'move' });
    }
    canvas.setAttribute('tabindex', '0');
    canvas.style.touchAction = 'pan-y pinch-zoom';
    canvas.addEventListener('touchstart', function (e) {
      var t = e.touches[0], r = canvas.getBoundingClientRect();
      if (t && hit({ x: t.clientX - r.left, y: t.clientY - r.top })) e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('pointerdown', function (e) {
      var hv = hit(pos(e));
      if (!hv) return;
      e.preventDefault();
      api.sel[hv.name] = hv.shape.id;
      drag = { name: hv.name, id: hv.shape.id, dx: hv.shape.x - hv.d.x, dy: hv.shape.y - hv.d.y, x: hv.shape.x, y: hv.shape.y, sent: 0, gesture: ++api.gesture };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('dragging');
      st.redraw();
    });
    canvas.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (!drag) { canvas.classList.toggle('can-drag', !!hit(p)); return; }
      var d = toDoc(L[drag.name].V, p), s = getShape(sim.clients[drag.name].doc, drag.id);
      drag.x = Math.round(clamp(d.x + drag.dx, -s.w / 2, SW - s.w / 2));
      drag.y = Math.round(clamp(d.y + drag.dy, -s.h / 2, SH - s.h / 2));
      flush(false);
      st.redraw();
    });
    function end() {
      if (!drag) return;
      flush(true);
      drag = null;
      canvas.classList.remove('dragging');
      st.redraw();
    }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    ready = true;
    st.redraw();
    return api;
  }

  function wire(id, fn) { var b = document.getElementById(id); if (b) b.addEventListener('click', fn); }
  var A_COLOURS = ['accent', 'accent3'], B_COLOURS = ['accent4', 'danger'];

  /** A short description of who set each property the server knows about. */
  function winners(sim) {
    var meta = sim.server.meta, parts = [];
    Object.keys(meta).sort().forEach(function (k) {
      var m = meta[k], bits = k.split('.'), v = m.value;
      parts.push(bits[0] + ' ' + (KEY_NAMES[bits[1]] || bits[1]) + ' = ' + (COLOR_NAMES[v] || v) + ' (' + m.by + ', #' + m.seq + ')');
    });
    return parts.join(' · ');
  }
  function status(sim) {
    var n = sim.net.msgs.length;
    if (n) return plural(n, 'message', 'messages') + ' in flight.';
    return simConverged(sim) ? 'Everyone agrees: A, B and the server hold the same document.' : 'Not converged yet.';
  }

  /* ---------------- Figure 4: two people, one file ---------------- */
  (function () {
    var fig = document.getElementById('fig-lww');
    var read = document.getElementById('lww-read'), last = '';
    var api = simFigure(fig, {
      latency: { A: 400, B: 400 }, aspect: 0.4,
      onDraw: function (a) {
        var txt = status(a.sim) + (Object.keys(a.sim.server.meta).length ? ' Server’s latest: ' + winners(a.sim) + '.' : ' Drag a shape in either client, or use the buttons.');
        if (txt !== last) { read.textContent = txt; last = txt; }
      }
    });
    Kit.ui.slider(document.getElementById('lww-la'), function (v) { api.setLatency('A', v); }, function (v) { return v + ' ms'; });
    Kit.ui.slider(document.getElementById('lww-lb'), function (v) { api.setLatency('B', v); }, function (v) { return v + ' ms'; });
    wire('lww-a', function () { api.recolour('A', A_COLOURS); });
    wire('lww-b', function () { api.recolour('B', B_COLOURS); });
    wire('lww-split', function () {
      // Same object, different properties: A moves the rectangle while B recolours it.
      var s = getShape(api.sim.clients.A.doc, 'R');
      api.edit('A', [{ id: 'R', key: 'x', value: s.x > 60 ? 34 : 120 }, { id: 'R', key: 'y', value: s.y > 70 ? 52 : 96 }], 'Move R', { kind: 'move' });
      api.sel.B = 'R';
      api.recolour('B', B_COLOURS);
    });
    wire('lww-same', function () {
      // Same object, same property: both recolour the rectangle at the same moment.
      api.sel.A = 'R'; api.sel.B = 'R';
      api.recolour('A', A_COLOURS);
      api.recolour('B', B_COLOURS);
    });
    wire('lww-reset', function () { api.reset(); });
  })();

  /* ---------------- Figure 5: fractional indexing ---------------- */
  (function () {
    var fig = document.getElementById('fig-order');
    var read = document.getElementById('order-read');
    var canvas = fig.querySelector('canvas');
    var ready = false, tags = true, gapSel = 2, flights = [], last = '', count = { A: 0, B: 0 }, lastInsert = null;
    var LATENCY = 900, MAX = 11, ROW = 27;
    var START = (function () {
      var k1 = keyBetween(null, null), k0 = keyBetween(null, k1), k2 = keyBetween(k1, null), k3 = keyBetween(k2, null);
      return [{ id: 'sky', name: 'Sky', key: k0, by: '' }, { id: 'photo', name: 'Photo', key: k1, by: '' }, { id: 'title', name: 'Title', key: k2, by: '' }, { id: 'button', name: 'Button', key: k3, by: '' }];
    })();
    var lists = { A: START.slice(), B: START.slice() };

    function sameOrder() { return lists.A.map(function (i) { return i.id; }).join() === lists.B.map(function (i) { return i.id; }).join(); }
    var opts = {};
    Object.defineProperty(opts, 'height', { get: function () { return 64 + (MAX + 1) * ROW; } });

    function cols(w) {
      var gap = Math.max(26, Math.round(w * 0.08)), cw = Math.floor((w - 16 - gap) / 2);
      return { A: { x: 8, w: cw }, B: { x: 8 + cw + gap, w: cw }, gap: gap };
    }
    function rowY(i) { return 50 + i * ROW; }

    var st = Kit.stage(canvas, function (ctx, w, h) {
      if (!ready) return;
      var c = C(), t = performance.now(), K = cols(w);
      // Deliver the inserts that have arrived. Only judge the order once nothing is in flight.
      flights = flights.filter(function (f) {
        if (t < f.at) return true;
        lists[f.to] = insertSorted(lists[f.to], f.item).list;
        return false;
      });
      var agree = flights.length > 0 || sameOrder();
      ['A', 'B'].forEach(function (n) {
        var col = K[n], list = lists[n], clr = clientColor(c, n);
        D.label(ctx, 'Client ' + n + '’s layers', col.x + 2, 22, { size: 12, weight: 800, color: clr });
        D.label(ctx, 'key', col.x + col.w - 4, 40, { size: 10, color: c.muted, align: 'right' });
        D.label(ctx, 'layer', col.x + 22, 40, { size: 10, color: c.muted });
        // gaps: where the next insert goes
        var gy = rowY(Math.min(gapSel, list.length)) - 1;
        ctx.save();
        ctx.strokeStyle = c.accent2;
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(col.x + 4, gy); ctx.lineTo(col.x + col.w - 4, gy); ctx.stroke();
        ctx.fillStyle = c.accent2;
        ctx.beginPath(); ctx.moveTo(col.x, gy - 5); ctx.lineTo(col.x + 6, gy); ctx.lineTo(col.x, gy + 5); ctx.closePath(); ctx.fill();
        ctx.restore();
        list.forEach(function (it, i) {
          var y = rowY(i) + 2, fresh = lastInsert && lastInsert.id === it.id;
          ctx.save();
          rr(ctx, col.x + 2, y, col.w - 4, ROW - 5, 6);
          ctx.fillStyle = c.bg;
          ctx.fill();
          if (it.by) { ctx.globalAlpha = 0.16; ctx.fillStyle = clientColor(c, it.by); ctx.fill(); ctx.globalAlpha = 1; }
          if (!agree && lists.A[i] && lists.B[i] && lists.A[i].id !== lists.B[i].id) { ctx.strokeStyle = c.danger; ctx.lineWidth = 2; ctx.stroke(); }
          else if (fresh) { ctx.strokeStyle = c.accent2; ctx.lineWidth = 1.5; ctx.stroke(); }
          ctx.restore();
          ctx.fillStyle = it.by ? clientColor(c, it.by) : c.muted;
          ctx.fillRect(col.x + 9, y + 7, 8, 8);
          D.label(ctx, it.name, col.x + 22, y + 15, { size: 12, weight: 600, color: c.text });
          D.label(ctx, it.key, col.x + col.w - 8, y + 15, { size: 11, mono: true, color: c.text, align: 'right' });
        });
      });
      // inserts on their way to the other client
      flights.forEach(function (f) {
        var k = Kit.prefersReducedMotion ? 0.5 : clamp((t - f.sent) / (f.at - f.sent), 0, 1);
        var from = K[f.item.by], to = K[f.to];
        var x0 = f.item.by === 'A' ? from.x + from.w : from.x, x1 = f.to === 'A' ? to.x + to.w : to.x;
        var x = x0 + (x1 - x0) * k, y = rowY(f.row) + ROW / 2;
        ctx.save();
        ctx.fillStyle = clientColor(c, f.item.by);
        ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      });
      if (!agree && !flights.length) chip(ctx, 'The two lists disagree', w / 2, h - 12, c.danger, { align: 'center', size: 12 });
      else if (lists.A.length >= MAX) chip(ctx, 'Lists are full: press Reset', w / 2, h - 12, c.muted, { align: 'center', size: 11 });

      var txt = describe(agree);
      if (txt !== last) { read.textContent = txt; last = txt; }
      if (flights.length) st.redraw();
      syncButtons();
    }, opts);

    function describe(agree) {
      var s = '';
      if (lastInsert) {
        s = lastInsert.text + ' ';
      }
      if (flights.length) return s + 'Sending to the other client…';
      return s + (agree ? 'Both clients show the same order.' : 'The clients disagree about the order: identical keys left each one to put its own layer first.');
    }

    function syncButtons() {
      var full = lists.A.length >= MAX || lists.B.length >= MAX;
      ['order-a', 'order-b', 'order-both'].forEach(function (id) { document.getElementById(id).disabled = full; });
      var g = document.getElementById('order-gap');
      g.max = String(Math.min(lists.A.length, lists.B.length));
    }

    /** Client n inserts a new layer at gap g of its own list. */
    function insert(n, g) {
      var list = lists[n];
      if (list.length >= MAX) return;
      g = clamp(g, 0, list.length);
      var a = g > 0 ? list[g - 1].key : null, b = g < list.length ? list[g].key : null;
      var key = keyBetween(a, b, tags ? n : '');
      count[n]++;
      var item = { id: n + count[n] + ':' + key, name: n + count[n], key: key, by: n };
      lists[n] = insertSorted(list, item).list;
      var other = n === 'A' ? 'B' : 'A', t = performance.now();
      flights.push({ item: item, to: other, sent: t, at: t + LATENCY, row: g });
      lastInsert = { id: item.id, text: n + ' inserted ' + item.name + ' between ' + (a ? '“' + a + '”' : 'the start') + ' and ' + (b ? '“' + b + '”' : 'the end') + ': key “' + key + '”' + (tags ? ' (ends in ' + n + '’s tag)' : '') + '.' };
      st.redraw();
    }

    var gapSlider = Kit.ui.slider(document.getElementById('order-gap'), function (v) { gapSel = v; st.redraw(); }, function (v) { return v === 0 ? 'top' : 'after ' + v; });
    canvas.setAttribute('tabindex', '0');
    canvas.addEventListener('click', function (e) {
      var r = canvas.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top }, K = cols(st.w);
      var n = p.x < K.B.x - K.gap / 2 ? 'A' : 'B';
      var g = clamp(Math.round((p.y - 50) / ROW), 0, lists[n].length);
      gapSlider.set(g);
      insert(n, g);
    });
    wire('order-a', function () { insert('A', gapSel); });
    wire('order-b', function () { insert('B', gapSel); });
    wire('order-both', function () { insert('A', gapSel); insert('B', gapSel); });
    wire('order-reset', function () {
      lists = { A: START.slice(), B: START.slice() };
      flights = []; count = { A: 0, B: 0 }; lastInsert = null;
      gapSlider.set(2);
      st.redraw();
    });
    Kit.ui.toggle(document.getElementById('order-tags'), function (v) { tags = v; st.redraw(); });
    ready = true;
    st.redraw();
  })();

  /* ---------------- Figure 6: undo with collaborators ---------------- */
  (function () {
    var fig = document.getElementById('fig-mpundo');
    var read = document.getElementById('mpundo-read'), statusEl = document.getElementById('mpundo-status');
    var scope = 'mine', shared = [], redoStack = [], msg = '', last = '', lastStatus = '';
    var api = simFigure(fig, {
      latency: { A: 300, B: 300 }, aspect: 0.44, stackFooter: true,
      onEvents: function (events) {
        // The file-wide history, in the order the server applied things (used by the naive undo).
        events.forEach(function (ev) {
          if (ev.type !== 'server' || !ev.out.ref || ev.out.ref.kind === 'undo') return;
          var top = shared[shared.length - 1];
          if (top && top.gesture != null && top.gesture === ev.out.ref.gesture && top.from === ev.out.from) {
            ev.out.changes.forEach(function (ch) { if (!top.before.hasOwnProperty(propKey(ch.id, ch.key))) top.before[propKey(ch.id, ch.key)] = ch.before; });
            return;
          }
          var before = {};
          ev.out.changes.forEach(function (ch) { before[propKey(ch.id, ch.key)] = ch.before; });
          shared.push({ from: ev.out.from, label: ev.out.ref.label, gesture: ev.out.ref.gesture, before: before, changes: ev.out.changes, undone: false });
        });
      },
      onDraw: function (a) {
        var st2 = status(a.sim);
        if (msg !== last) { read.textContent = msg; last = msg; }
        if (st2 !== lastStatus) { statusEl.textContent = st2; lastStatus = st2; }
      }
    });
    // Moves made with the buttons get their own gesture number so they don't merge with each other.
    function move(n) {
      var s = getShape(api.sim.clients[n].doc, 'R');
      api.edit(n, [{ id: 'R', key: 'x', value: s.x > 60 ? 34 : 120 }, { id: 'R', key: 'y', value: s.y > 70 ? 52 : 100 }], 'Move R', { kind: 'move', gesture: ++api.gesture });
    }
    function describeKeys(list) {
      var order = ['x', 'y', 'fill'];
      return list.map(function (c) { return c.key; }).filter(function (v, i, a) { return a.indexOf(v) === i; })
        .sort(function (p, q) { return order.indexOf(p) - order.indexOf(q); })
        .map(function (k) { return KEY_NAMES[k] || k; }).join(' and ');
    }

    function undoMine(n) {
      var h = api.hist[n], r = undo(h);
      if (!r.command) { msg = n + ' has nothing to undo.'; api.redraw(); return; }
      var u = undoChanges(api.sim.clients[n].doc, r.command);
      api.hist[n] = r.history;
      if (u.changes.length) api.edit(n, u.changes, 'Undo ' + r.command.label, { record: false, kind: 'undo' });
      msg = n + ' undid its own “' + r.command.label + '”' + (u.changes.length ? ': ' + describeKeys(u.changes) + ' went back.' : '.') +
        (u.skipped.length ? ' It left ' + describeKeys(u.skipped) + ' alone, because someone else has changed ' + (u.skipped.length === 1 ? 'it' : 'them') + ' since.' : ' Nobody else’s changes were touched.');
      api.redraw();
    }
    function redoMine(n) {
      var h = api.hist[n], r = redo(h);
      if (!r.command) { msg = n + ' has nothing to redo.'; api.redraw(); return; }
      var u = redoChanges(api.sim.clients[n].doc, r.command);
      api.hist[n] = r.history;
      if (u.changes.length) api.edit(n, u.changes, 'Redo ' + r.command.label, { record: false, kind: 'undo' });
      msg = n + ' redid “' + r.command.label + '”.' + (u.skipped.length ? ' It skipped ' + describeKeys(u.skipped) + ', which someone else has changed since.' : '');
      api.redraw();
    }
    function undoFile(n) {
      var e = null;
      for (var i = shared.length - 1; i >= 0; i--) if (!shared[i].undone) { e = shared[i]; break; }
      if (!e) { msg = 'There’s nothing in the file’s history to undo.'; api.redraw(); return; }
      e.undone = true;
      redoStack.push(e);
      var changes = Object.keys(e.before).map(function (k) { var b = k.split('.'); return { id: b[0], key: b[1], value: e.before[k] }; });
      api.edit(n, changes, 'Undo ' + e.label, { record: false, kind: 'undo' });
      msg = n + ' pressed Undo. The last change in the file was ' + (e.from === n ? n + '’s own' : e.from + '’s') + ' “' + e.label + '”, so that’s what was reverted.' + (e.from !== n ? ' ' + e.from + ' just lost work it never asked to undo.' : '');
      api.redraw();
    }
    function redoFile(n) {
      var e = redoStack.pop();
      if (!e) { msg = 'There’s nothing to redo.'; api.redraw(); return; }
      e.undone = false;
      api.edit(n, e.changes.map(function (ch) { return { id: ch.id, key: ch.key, value: ch.value }; }), 'Redo ' + e.label, { record: false, kind: 'undo' });
      msg = n + ' redid “' + e.label + '”.';
      api.redraw();
    }
    ['A', 'B'].forEach(function (n) {
      var l = n.toLowerCase();
      wire('mpundo-undo-' + l, function () { if (scope === 'mine') undoMine(n); else undoFile(n); });
      wire('mpundo-redo-' + l, function () { if (scope === 'mine') redoMine(n); else redoFile(n); });
    });
    wire('mpundo-scene', function () {
      api.reset(); shared = []; redoStack = [];
      move('A');
      setTimeout(function () { api.sel.B = 'R'; api.recolour('B', B_COLOURS); msg = 'A moved the rectangle, then B recoloured it. Now press A’s Undo.'; api.redraw(); }, 450);
      msg = 'A moves the rectangle…';
    });
    wire('mpundo-reset', function () { api.reset(); shared = []; redoStack = []; msg = ''; });
    Kit.ui.slider(document.getElementById('mpundo-lat'), function (v) { api.setLatency('A', v); api.setLatency('B', v); }, function (v) { return v + ' ms'; });
    Kit.ui.segmented(document.getElementById('mpundo-scope'), function (v) { scope = v; msg = v === 'mine' ? 'Each client now undoes only its own changes.' : 'Undo now reverts the last change in the file, whoever made it.'; api.redraw(); });
  })();

  /* ---------------- Challenge: the first click wins ---------------- */
  (function () {
    var fig = document.getElementById('fig-race');
    var read = document.getElementById('race-read'), statusEl = document.getElementById('race-status');
    var msg = 'Recolour the rectangle from both clients, close together.', last = '', lastStatus = '';
    var api = simFigure(fig, {
      single: true, latency: { A: 300, B: 300 }, aspect: 0.4,
      onEvents: function (events) {
        events.forEach(function (ev) {
          if (ev.type !== 'server') return;
          ev.out.changes.forEach(function (ch) {
            if (ch.key !== 'fill') return;
            var o = ch.overwrote, me = ev.out.from;
            if (!o) {
              msg = me + '’s ' + COLOR_NAMES[ch.value] + ' reached the server (#' + ev.out.seq + ').' +
                (ch.prev && ch.prev.by !== me ? ' No clash, though: ' + me + ' had already received ' + ch.prev.by + '’s colour before clicking. Click both within the latency.' : '');
              return;
            }
            var first = ev.out.t < o.t ? me : o.by, gapS = Math.abs(ev.out.t - o.t) / 1000;
            msg = 'Clash! ' + first + ' clicked first, ' + (first === me ? o.by : me) + ' ' + gapS.toFixed(1) + ' s later. ' + o.by + '’s message reached the server first (#' + o.seq + ') and ' +
              me + '’s arrived last (#' + ev.out.seq + '), so ' + me + '’s ' + COLOR_NAMES[ch.value] + ' wins.';
            if (first === me) {
              msg += ' The first click won!';
              if (window.Site) Site.solve('multiplayer-1');
            } else {
              msg += ' The last click won this time. How could the first click arrive last?';
            }
          });
        });
      },
      onDraw: function (a) {
        var st2 = status(a.sim);
        if (msg !== last) { read.textContent = msg; last = msg; }
        if (st2 !== lastStatus) { statusEl.textContent = st2; lastStatus = st2; }
      }
    });
    Kit.ui.slider(document.getElementById('race-la'), function (v) { api.setLatency('A', v); }, function (v) { return v + ' ms'; });
    Kit.ui.slider(document.getElementById('race-lb'), function (v) { api.setLatency('B', v); }, function (v) { return v + ' ms'; });
    wire('race-a', function () { api.edit('A', [{ id: 'R', key: 'fill', value: 'accent' }], 'Colour R', { kind: 'colour' }); });
    wire('race-b', function () { api.edit('B', [{ id: 'R', key: 'fill', value: 'accent4' }], 'Colour R', { kind: 'colour' }); });
    wire('race-reset', function () { api.reset(); msg = 'Recolour the rectangle from both clients, close together.'; api.redraw(); });
  })();
})(typeof window !== 'undefined' ? window : global);
