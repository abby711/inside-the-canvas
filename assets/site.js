/*
 * Inside the Canvas · site-wide behaviour (no dependencies). Exposes window.Site.
 *
 *  - "On this page" table of contents, built from each chapter's <h2> headings
 *  - Reading progress: a chapter counts as read once you reach its chapter-nav
 *  - Challenges: markup + Site.solve(id) to mark one solved (remembered in this browser)
 *
 * Challenge markup (put it right after the figure it belongs to):
 *   <aside class="challenge" data-challenge="curves-1">
 *     <p class="challenge-label">Challenge</p>
 *     <p class="challenge-goal">Drag the handles so the curve passes through the dot.</p>
 *     <p class="challenge-status" role="status">Not solved yet</p>
 *   </aside>
 * Then, in the chapter JS, call Site.solve('curves-1') when the condition is met.
 */
(function () {
  'use strict';

  var KEY_READ = 'itc.read';
  var KEY_SOLVED = 'itc.solved';

  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked: progress just isn't kept */ }
  }

  /** Chapter slug from a URL path like /inside-the-canvas/curves/ → "curves" ("" on the home page). */
  function slugOf(path) {
    var parts = String(path).split('/').filter(Boolean);
    var i = parts.indexOf('inside-the-canvas');
    var rest = i >= 0 ? parts.slice(i + 1) : parts;
    rest = rest.filter(function (p) { return !/\.html?$/.test(p); });
    return rest[0] || '';
  }

  var slug = slugOf(location.pathname);

  /* ---------------- Table of contents ---------------- */

  function slugify(text) {
    return text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  }

  function buildToc() {
    var article = document.querySelector('.article');
    if (!article || article.querySelector('.toc')) return;
    var heads = Array.prototype.filter.call(article.children, function (el) { return el.tagName === 'H2'; });
    if (heads.length < 3) return;
    var used = {};
    var nav = document.createElement('nav');
    nav.className = 'toc';
    nav.setAttribute('aria-label', 'On this page');
    var details = document.createElement('details');
    if (window.matchMedia && matchMedia('(min-width: 700px)').matches) details.open = true;
    var summary = document.createElement('summary');
    summary.textContent = 'On this page';
    var ol = document.createElement('ol');
    heads.forEach(function (h) {
      if (!h.id) {
        var id = slugify(h.textContent) || 'section';
        while (used[id] || document.getElementById(id)) id += '-2';
        h.id = id;
      }
      used[h.id] = true;
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = '#' + h.id;
      a.textContent = h.textContent;
      li.appendChild(a);
      ol.appendChild(li);
    });
    details.appendChild(summary);
    details.appendChild(ol);
    nav.appendChild(details);
    var lede = article.querySelector('.lede');
    if (lede && lede.parentNode === article) lede.insertAdjacentElement('afterend', nav);
    else article.insertBefore(nav, heads[0]);
  }

  /* ---------------- Reading progress ---------------- */

  function markRead(s) {
    if (!s) return;
    var read = load(KEY_READ);
    if (!read[s]) { read[s] = Date.now(); save(KEY_READ, read); }
  }

  function watchReading() {
    if (!slug) return;
    var target = document.querySelector('.chapter-nav') || document.querySelector('.footer');
    if (!target) return;
    if (!('IntersectionObserver' in window)) {
      window.addEventListener('scroll', function onScroll() {
        if (target.getBoundingClientRect().top < window.innerHeight) { markRead(slug); window.removeEventListener('scroll', onScroll); }
      });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      if (entries.some(function (e) { return e.isIntersecting; })) { markRead(slug); io.disconnect(); }
    });
    io.observe(target);
  }

  /* ---------------- Challenges ---------------- */

  function renderChallenge(el) {
    var id = el.getAttribute('data-challenge');
    var solved = !!load(KEY_SOLVED)[id];
    el.classList.toggle('solved', solved);
    var status = el.querySelector('.challenge-status');
    if (status && !status.hasAttribute('data-unsolved')) status.setAttribute('data-unsolved', status.textContent);
    if (status) status.textContent = solved ? 'Solved. Nice work!' : (status.getAttribute('data-unsolved') || status.textContent || 'Not solved yet');
  }

  function solve(id) {
    var solved = load(KEY_SOLVED);
    var first = !solved[id];
    if (first) { solved[id] = Date.now(); save(KEY_SOLVED, solved); }
    Array.prototype.forEach.call(document.querySelectorAll('[data-challenge="' + id + '"]'), function (el) {
      renderChallenge(el);
      if (first) {
        el.classList.add('just-solved');
        setTimeout(function () { el.classList.remove('just-solved'); }, 1200);
      }
    });
    return first;
  }

  function isSolved(id) { return !!load(KEY_SOLVED)[id]; }

  function initChallenges() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-challenge]'), function (el) {
      var status = el.querySelector('.challenge-status');
      if (status && !status.hasAttribute('data-unsolved')) status.setAttribute('data-unsolved', status.textContent);
      renderChallenge(el);
    });
  }

  /* ---------------- Home page progress ---------------- */

  function initHome() {
    var cards = document.querySelectorAll('.chapter-card[href]');
    if (!cards.length) return;
    var read = load(KEY_READ);
    var solved = load(KEY_SOLVED);
    var readCount = 0;
    Array.prototype.forEach.call(cards, function (card) {
      var s = slugOf(card.getAttribute('href'));
      if (read[s]) {
        readCount++;
        card.classList.add('read');
        var num = card.querySelector('.num');
        if (num && !num.querySelector('.read-badge')) {
          var b = document.createElement('span');
          b.className = 'read-badge';
          b.textContent = 'Read';
          num.appendChild(b);
        }
      }
    });
    var box = document.getElementById('progress');
    if (box) {
      var solvedCount = Object.keys(solved).length;
      if (readCount || solvedCount) {
        box.hidden = false;
        box.textContent = 'You’ve read ' + readCount + ' of ' + cards.length + ' chapters' +
          (solvedCount ? ' and solved ' + solvedCount + ' challenge' + (solvedCount === 1 ? '' : 's') : '') + '.';
      }
    }
  }

  window.Site = { solve: solve, isSolved: isSolved, markRead: markRead, slugOf: slugOf };

  function start() {
    buildToc();
    watchReading();
    initChallenges();
    initHome();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
