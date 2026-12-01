// =========================================================
// 결재 경로 페이지: 사무 위임 전결 규정을 검색·필터로 보기
// 데이터: js/approval-data.js (window.APPROVAL)
// =========================================================
(function () {
  'use strict';
  var A = window.APPROVAL;
  var $ = function (id) { return document.getElementById(id); };
  var WHO_SHORT = ['담당', '부장·주무관', '교감·행정실장', '교장'];   // 필터용 공통 이름
  var CRIT_CLASS = { '교장': 3, '교감': 2, '행정실장': 2, '부장': 1 };
  var state = { q: '', sec: 0, who: -1 };

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  // 검색어를 <mark>로 표시 (글자는 textContent로만 넣어 안전하게)
  function withMark(text, q) {
    var span = h('span', 't');
    if (!q) { span.textContent = text; return span; }
    var low = text.toLowerCase(), i = 0, k;
    while ((k = low.indexOf(q, i)) > -1) {
      span.appendChild(document.createTextNode(text.slice(i, k)));
      span.appendChild(h('mark', '', text.slice(k, k + q.length)));
      i = k + q.length;
    }
    span.appendChild(document.createTextNode(text.slice(i)));
    return span;
  }

  // ---------- 머리말, 기준, 규칙 ----------
  $('sub').textContent = A.title + ' · ' + A.revised + ' 개정';
  A.criteria.forEach(function (c) {
    var card = h('div', 'card crit');
    var t = h('h3');
    t.appendChild(h('span', 'chip c' + CRIT_CLASS[c.who], c.who));
    t.appendChild(document.createTextNode(' 결재 기준'));
    card.appendChild(t);
    var ul = h('ul');
    c.items.forEach(function (x) { ul.appendChild(h('li', '', x)); });
    card.appendChild(ul);
    $('guide').appendChild(card);
  });
  var dl = $('rules').querySelector('dl');
  A.rules.forEach(function (r) { dl.appendChild(h('dt', '', r.t)); dl.appendChild(h('dd', '', r.d)); });
  $('foot').textContent = '출처: ' + A.title + ' (' + A.history.join(', ') + ') · 원문 표의 ○ 표시를 그대로 옮겼어요. ○가 두 칸에 있는 항목은 칩이 두 개 보여요.';

  // ---------- 필터 버튼 ----------
  function btn(group, label, value, cls, key) {
    var b = h('button', 'fbtn' + (cls || ''), label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(state[key] === value));
    b.addEventListener('click', function () {
      state[key] = value;
      group.querySelectorAll('.fbtn').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
      b.setAttribute('aria-pressed', 'true');
      render();
    });
    group.appendChild(b);
  }
  btn($('f-sec'), '전체', 0, '', 'sec');
  A.sections.forEach(function (s) { btn($('f-sec'), s.title, s.id, '', 'sec'); });
  btn($('f-who'), '전체', -1, '', 'who');
  WHO_SHORT.forEach(function (w, i) { btn($('f-who'), w, i, ' c' + i, 'who'); });

  // ---------- 목록 그리기 ----------
  // 띄어쓰기·대소문자 무시하고 비교
  function norm(x) { return String(x).replace(/\s+/g, '').toLowerCase(); }

  function render() {
    var q = state.q.trim().toLowerCase();
    var nq = norm(q);
    var list = $('list');
    list.replaceChildren();
    // 찾거나 거를 때는 결과가 바로 보이게 '결재 기준' 카드 숨기기
    $('guide-wrap').hidden = !!(nq || state.sec || state.who >= 0);
    var shown = 0;

    A.sections.forEach(function (s) {
      if (state.sec && state.sec !== s.id) return;
      var grid = h('div', 'units');
      s.units.forEach(function (u) {
        var unitHit = nq && norm(u.name).indexOf(nq) > -1;
        // 항목마다 '위 제목' 연결: 가./- 항목은 바로 위 번호 항목 아래에 보이게
        var parents = [];
        var keep = u.items.map(function (it, i) {
          parents[it.lv] = i; parents.length = it.lv + 1;
          // 자기 글자나 위 제목(예: '3. 출장')에 검색어가 있으면 보이기
          var textHit = !nq || unitHit || norm(it.t).indexOf(nq) > -1 ||
            parents.slice(0, it.lv).some(function (pi) { return pi !== undefined && norm(u.items[pi].t).indexOf(nq) > -1; });
          var whoHit = state.who < 0 || (it.m || []).indexOf(state.who) > -1;
          return textHit && whoHit && (it.m && it.m.length) ? parents.slice(0, it.lv) : null;
        });
        var visible = {};
        keep.forEach(function (ps, i) { if (ps) { visible[i] = true; ps.forEach(function (p) { if (p !== undefined) visible[p] = true; }); } });
        var idxs = Object.keys(visible).map(Number).sort(function (a, b) { return a - b; });
        if (!idxs.length) return;

        var card = h('article', 'card unit');
        var title = h('h3');
        title.appendChild(withMark(u.name, q));
        card.appendChild(title);
        var ul = h('ul', 'items');
        idxs.forEach(function (i) {
          var it = u.items[i];
          var isLeaf = !!keep[i];
          var li = h('li', 'item lv' + it.lv + (isLeaf ? '' : ' head') + (isLeaf && nq && norm(it.t).indexOf(nq) > -1 ? ' hit' : ''));
          var t = withMark(it.t, q);
          if (it.note) t.appendChild(h('span', 'note', it.note));
          li.appendChild(t);
          if (it.m && it.m.length) {
            var who = h('span', 'who');
            it.m.forEach(function (k) { who.appendChild(h('span', 'chip c' + k, s.cols[k])); });
            li.appendChild(who);
          }
          if (isLeaf) shown++;
          ul.appendChild(li);
        });
        card.appendChild(ul);
        grid.appendChild(card);
      });
      if (!grid.childNodes.length) return;
      var sec = h('section', 'section');
      sec.appendChild(h('h2', '', s.id + '. ' + s.title));
      sec.appendChild(grid);
      list.appendChild(sec);
    });

    $('count').textContent = shown + '개 항목';
    if (!shown) list.appendChild(h('div', 'empty', '찾는 업무가 없어요. 다른 낱말로 찾아보세요. (규정에 없는 일은 비슷한 업무의 결재권자를 따르면 돼요 — 제5조 2항)'));
  }

  var timer;
  $('q').addEventListener('input', function (e) {
    clearTimeout(timer);
    timer = setTimeout(function () { state.q = e.target.value; render(); }, 120);
  });
  render();
})();
