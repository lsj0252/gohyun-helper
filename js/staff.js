// =========================================================
// 업무분장 · 내선번호 페이지
// - 데이터는 Apps Script 'duties' (PIN 필요). 이 파일·저장소에는 교직원 정보가 없어요.
// - 주소 뒤 ?view=duty (업무분장, 기본) / ?view=phone (내선번호)
// =========================================================
(function () {
  'use strict';
  var PIN_KEY = 'gohyun-helper-pin';   // 대시보드와 같은 저장 칸 → 대시보드에서 기억한 PIN 그대로 사용
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);

  // 부서별 색 (카드 위 띠 · 부서 이름 글자색)
  var DEPT_COLORS = [
    ['#cdeaa8', '#2f6a35'], ['#bfe0f5', '#2b5598'], ['#ffd6c9', '#b4432b'], ['#f6e3a1', '#8a6410'],
    ['#e2d3f5', '#6a3d9a'], ['#c8eee6', '#1f7563'], ['#f5d0e4', '#a0306a'], ['#dfe4ea', '#4a5560']
  ];

  var state = { view: params.get('view') === 'phone' ? 'phone' : 'duty', q: '', dept: '', byNum: false };
  var data = null;
  var pin = '';

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }
  // 띄어쓰기·대소문자 무시
  function norm(x) { return String(x || '').replace(/\s+/g, '').toLowerCase(); }
  function has(text, nq) { return !!nq && norm(text).indexOf(nq) > -1; }
  // 검색어를 <mark>로 (글자는 textContent로만 → 안전)
  function withMark(cls, text, q) {
    var span = h('span', cls);
    var nq = q.trim().toLowerCase();
    var low = String(text).toLowerCase();
    if (!nq || low.indexOf(nq) < 0) { span.textContent = text; return span; }
    var i = 0, k;
    while ((k = low.indexOf(nq, i)) > -1) {
      span.appendChild(document.createTextNode(text.slice(i, k)));
      span.appendChild(h('mark', '', text.slice(k, k + nq.length)));
      i = k + nq.length;
    }
    span.appendChild(document.createTextNode(text.slice(i)));
    return span;
  }
  function deptColor(card, gi) {
    var c = DEPT_COLORS[gi % DEPT_COLORS.length];
    card.style.setProperty('--dc', c[0]);
    card.style.setProperty('--dc-ink', c[1]);
  }

  // ---------- PIN ----------
  function readPin() { try { return localStorage.getItem(PIN_KEY) || ''; } catch (e) { return ''; } }
  function savePin(p) { try { localStorage.setItem(PIN_KEY, p); } catch (e) {} }
  function clearPin() { try { localStorage.removeItem(PIN_KEY); } catch (e) {} }

  function showPin(msg) {
    $('state').hidden = true;
    $('content').hidden = true;
    $('pin-form').hidden = false;
    $('pin-err').textContent = msg || '';
    $('pin-input').value = '';
    $('pin-input').focus();
  }

  async function load(p, remember) {
    $('state').hidden = false;
    $('state').className = 'state';
    $('state').textContent = '불러오는 중…';
    $('pin-form').hidden = true;
    var res;
    try {
      // 브라우저가 예전 api.js를 기억하고 있으면 duties가 없어요 → 멈추지 말고 안내
      if (!window.Api || typeof window.Api.duties !== 'function') {
        throw new Error('OLD_FILES');
      }
      res = await window.Api.duties(p);
    } catch (e) {
      console.error(e);
      $('state').className = 'state err';
      $('state').textContent = e && e.message === 'OLD_FILES'
        ? '화면 파일이 예전 것이에요. Ctrl + Shift + R (맥: Cmd + Shift + R)을 눌러 새로 고침해 주세요.'
        : '화면을 그리다 문제가 생겼어요. 새로 고침(F5)해 주세요.';
      return;
    }
    if (res.ok) {
      pin = p;
      if (remember) savePin(p);
      data = res.data;
      $('state').hidden = true;
      $('content').hidden = false;
      setView(state.view);
      return;
    }
    if (res.error === 'PIN') {
      clearPin();
      showPin(p ? 'PIN이 맞지 않아요.' : '');
      return;
    }
    $('state').className = 'state err';
    $('state').textContent = res.message || '불러오지 못했어요. 잠시 후 새로 고침(F5)해 주세요.';
  }

  $('pin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var p = $('pin-input').value.trim();
    if (p) load(p, $('pin-remember').checked);
  });

  // ---------- 보기 바꾸기 ----------
  function setView(v) {
    state.view = v;
    state.dept = '';
    var isPhone = v === 'phone';
    $('tab-duty').setAttribute('aria-current', isPhone ? 'false' : 'page');
    $('tab-phone').setAttribute('aria-current', isPhone ? 'page' : 'false');
    $('h1').textContent = isPhone ? '내선번호' : '업무분장표';
    document.title = (isPhone ? '내선번호' : '업무분장표') + ' · 고현초 업무 도우미';
    $('q').placeholder = isPhone
      ? '이름·직위·번호로 찾기 (예: 행정실, 517, 영양)'
      : '업무나 이름으로 찾기 (예: NEIS, 방과후, 통학버스, 정보공시)';
    if (data) {
      $('sub').textContent = data.title || '';
      buildFilters();
      render();
    }
  }
  ['duty', 'phone'].forEach(function (v) {
    $('tab-' + v).addEventListener('click', function (e) {
      e.preventDefault();
      history.replaceState(null, '', '?view=' + v);
      setView(v);
    });
  });

  function buildFilters() {
    var box = $('filters');
    box.replaceChildren();
    function btn(label, value) {
      var b = h('button', 'fbtn', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.dept === value));
      b.addEventListener('click', function () {
        state.dept = value;
        box.querySelectorAll('.fbtn[data-dept]').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.dept === value)); });
        render();
      });
      b.dataset.dept = value;
      box.appendChild(b);
    }
    btn('전체', '');
    data.groups.forEach(function (g) { btn(g.name, g.name); });
    if (state.view === 'phone') {
      var t = h('button', 'fbtn tool-btn', '🔢 번호순');
      t.type = 'button';
      t.setAttribute('aria-pressed', String(state.byNum));
      t.addEventListener('click', function () {
        state.byNum = !state.byNum;
        t.setAttribute('aria-pressed', String(state.byNum));
        render();
      });
      box.appendChild(t);
      var pr = h('button', 'fbtn', '🖨️ 인쇄');
      pr.type = 'button';
      pr.addEventListener('click', function () { window.print(); });
      box.appendChild(pr);
    }
  }

  function render() {
    if (state.view === 'phone') renderPhone(); else renderDuty();
  }

  // ---------- 업무분장 ----------
  function renderDuty() {
    var q = state.q, nq = norm(q);
    var list = $('list');
    list.replaceChildren();
    var shown = 0;

    data.groups.forEach(function (g, gi) {
      if (state.dept && state.dept !== g.name) return;
      var grid = h('div', 'people');
      g.people.forEach(function (p) {
        var taskHits = p.tasks.map(function (t) { return has(t, nq); });
        var anyTask = taskHits.some(Boolean);
        var match = !nq || anyTask || has(g.name, nq) ||
          [p.name, p.role, p.title, p.ext].some(function (x) { return has(x, nq); }) ||
          p.rooms.some(function (r) { return has(r, nq); });
        if (!match) return;
        shown++;

        var card = h('article', 'card person');
        deptColor(card, gi);
        var head = h('div', 'p-head');
        head.appendChild(p.name ? withMark('p-name', p.name, q) : h('span', 'p-name tbd', '성함 미정'));
        if (p.role) head.appendChild(withMark('p-role', p.role, q));
        if (p.title) head.appendChild(h('span', 'p-title', p.title));
        head.appendChild(p.ext ? withMark('p-ext', '☎ ' + p.ext, q) : h('span', 'p-ext none', '내선 없음'));
        card.appendChild(head);

        var tasks = h('div', 'tasks');
        if (!p.tasks.length) tasks.appendChild(h('span', 'no-task', '분장표에 적힌 업무가 없어요'));
        p.tasks.forEach(function (t, i) {
          var cls = 'task' + (taskHits[i] ? ' hit' : (anyTask ? ' dim' : ''));
          tasks.appendChild(h('span', cls, t));
        });
        card.appendChild(tasks);

        if (p.rooms.length) {
          var rooms = h('div', 'rooms');
          rooms.appendChild(h('b', '', '🔑 특별실'));
          rooms.appendChild(withMark('', p.rooms.join(' · '), q));
          card.appendChild(rooms);
        }
        grid.appendChild(card);
      });
      if (!grid.childNodes.length) return;
      var sec = h('section', 'dept');
      var title = h('h2', '', g.name);
      title.appendChild(h('span', 'n', grid.childNodes.length + '명'));
      sec.appendChild(title);
      sec.appendChild(grid);
      list.appendChild(sec);
    });

    $('count').textContent = shown + '명';
    if (!shown) list.appendChild(h('div', 'empty', '찾는 업무나 이름이 없어요. 다른 낱말로 찾아보세요.'));
    $('foot').textContent = '출처: ' + (data.title || '업무분장표') + ' · 노란색은 검색어가 들어간 업무예요. 내용 수정은 운영 시트의 \'업무분장\' 탭에서 해요 (5분 뒤 반영).';
  }

  // ---------- 내선번호 ----------
  function renderPhone() {
    var q = state.q, nq = norm(q);
    var list = $('list');
    list.replaceChildren();
    var shown = 0, noExt = 0;

    function row(p, deptName) {
      var r = h('div', 'prow' + (nq && (has(p.ext, nq) || has(p.name, nq)) ? ' hit' : ''));
      if (state.byNum) {
        r.appendChild(withMark('x', p.ext, q));
        var who = h('span', 'r');
        who.appendChild(p.name ? withMark('nm', p.name, q) : h('span', 'nm tbd', '미정'));
        who.appendChild(document.createTextNode(' · ' + deptName + ' ' + p.role));
        r.appendChild(who);
      } else {
        r.appendChild(withMark('r', p.role, q));
        r.appendChild(p.name ? withMark('nm', p.name, q) : h('span', 'nm tbd', '미정'));
        r.appendChild(withMark('x', p.ext, q));
      }
      return r;
    }
    function match(p, g) {
      return !nq || [p.name, p.role, p.title, p.ext, g.name].some(function (x) { return has(x, nq); });
    }

    if (state.byNum) {
      var all = [];
      data.groups.forEach(function (g) {
        if (state.dept && state.dept !== g.name) return;
        g.people.forEach(function (p) {
          if (!p.ext) { noExt++; return; }
          if (match(p, g)) all.push({ p: p, g: g.name });
        });
      });
      all.sort(function (a, b) { return (Number(a.p.ext) || 0) - (Number(b.p.ext) || 0) || a.p.ext.localeCompare(b.p.ext); });
      var box = h('div', 'num-list');
      all.forEach(function (x) { box.appendChild(row(x.p, x.g)); });
      shown = all.length;
      if (shown) list.appendChild(box);
    } else {
      var grid = h('div', 'phone-grid');
      data.groups.forEach(function (g, gi) {
        if (state.dept && state.dept !== g.name) return;
        var card = h('article', 'card pg');
        deptColor(card, gi);
        card.appendChild(h('h3', '', g.name));
        g.people.forEach(function (p) {
          if (!p.ext) { noExt++; return; }
          if (!match(p, g)) return;
          card.appendChild(row(p, g.name));
          shown++;
        });
        if (card.childNodes.length > 1) grid.appendChild(card);
      });
      if (shown) list.appendChild(grid);
    }

    $('count').textContent = shown + '개 번호';
    if (!shown) list.appendChild(h('div', 'empty', '찾는 번호가 없어요. 이름·직위·번호로 찾아보세요.'));
    $('foot').textContent = '출처: ' + (data.title || '업무분장표') + ' · 내선번호가 없는 ' + noExt + '명은 업무분장 보기에서 볼 수 있어요.';
  }

  // ---------- 검색 ----------
  var timer;
  $('q').addEventListener('input', function (e) {
    clearTimeout(timer);
    timer = setTimeout(function () { state.q = e.target.value; if (data) render(); }, 120);
  });

  // ---------- 시작 ----------
  setView(state.view);
  var saved = readPin();
  if (saved || window.Api.isMock) load(saved, false);
  else showPin('');
})();
