// =========================================================
// app.js: 화면 그리기
// - 시트에서 온 글자는 모두 textContent로 넣어요 (HTML로 해석되지 않게 = 안전)
// =========================================================
(function () {
  'use strict';

  var PIN_KEY = 'gohyun-helper-pin';
  var CHECK_MS = 60 * 1000;       // 체크 상태 새로고침: 1분
  var FULL_MS = 10 * 60 * 1000;   // 전체 새로고침: 10분
  var state = { pin: '', data: null, busy: false, lastFull: 0, dayTriggered: '' };
  var timers = [];

  // ---------- 작은 도우미 ----------
  var $ = function (id) { return document.getElementById(id); };

  // h('div', {class:'x'}, '글자', 자식요소...) → 요소 만들기
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (k === 'checked') el.checked = !!v;
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    }
    return el;
  }
  function fill(box, child) { box.replaceChildren(child); }
  function stateMsg(kind, text) { return h('div', { class: 'state ' + kind, text: text }); }

  var MSG = {
    loading: '불러오는 중…',
    fail: '정보를 불러오지 못했어요',
    noEvents: '오늘은 등록된 일정이 없어요',
    noUpcoming: '다가오는 중요 일정이 없어요',
    noMeal: '오늘은 급식이 없어요',
    noLinks: '등록된 바로가기가 없어요'
  };

  var toastTimer;
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  // ---------- 화면 틀 + 불러오는 중 ----------
  function renderLoading() {
    ['today-events', 'weather', 'upcoming', 'meal'].forEach(function (id) {
      fill($(id), stateMsg('loading', MSG.loading));
    });
    fill($('links'), stateMsg('loading', MSG.loading));
  }

  // ---------- 제목줄 ----------
  function renderHeader(d) {
    var t = d.today || {};
    $('today-date').replaceChildren(
      h('span', { class: 'marker', text: t.month + '월 ' + t.day + '일' }),
      ' ' + t.weekday + '요일'
    );
    $('today-year').textContent = t.year + '년';
    $('school-title').textContent = d.title || '업무 도우미';
    document.title = d.title || '업무 도우미';
    var now = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' });
    $('updated-at').textContent = '마지막 갱신 ' + now + (window.Api.isMock ? ' · 가짜 데이터 미리보기' : '');
  }

  // ---------- 오늘 일정 ----------
  function shortDate(s) { // '2026-11-28' → '11/28'
    var p = String(s).split('-');
    return Number(p[1]) + '/' + Number(p[2]);
  }

  function renderTodayEvents(list) {
    var box = $('today-events');
    if (!Array.isArray(list)) return fill(box, stateMsg('error', MSG.fail));
    if (!list.length) return fill(box, stateMsg('empty', MSG.noEvents));

    var ul = h('ul', { class: 'events' });
    list.forEach(function (ev) {
      var meta = [];
      if (ev.endDate && ev.startDate && ev.endDate !== ev.startDate) meta.push(shortDate(ev.startDate) + '~' + shortDate(ev.endDate));
      if (ev.target) meta.push(ev.target);
      if (ev.owner) meta.push('담당 ' + ev.owner);

      var li = h('li', { class: 'event' + (ev.checked ? ' done' : ''), 'data-key': ev.key });
      var cb = h('input', { type: 'checkbox', checked: ev.checked, 'aria-label': ev.content + ' 완료 표시' });
      cb.addEventListener('change', function () { onToggle(ev, li, cb); });

      li.appendChild(h('label', null,
        cb,
        h('span', { class: 'ev-time' + (ev.time ? '' : ' allday'), text: ev.time || '종일' }),
        h('span', { class: 'ev-body' },
          h('span', { class: 'ev-content', text: ev.content }),
          meta.length ? h('span', { class: 'ev-meta', text: meta.join(' · ') }) : null
        ),
        ev.category ? h('span', { class: 'tag tag-' + ev.category, text: ev.category }) : null
      ));
      ul.appendChild(li);
    });
    fill(box, ul);
  }

  // 체크 클릭: 화면 먼저 바꾸고(낙관적 업데이트), 실패하면 되돌리기
  async function onToggle(ev, li, cb) {
    var want = cb.checked;
    li.classList.toggle('done', want);
    li.classList.add('pending');
    cb.disabled = true; // 저장 중에는 다시 못 누르게
    var res = await window.Api.toggleCheck(state.pin, state.data.today.date, ev.key, ev.content, want);
    li.classList.remove('pending');
    cb.disabled = false;
    if (res && res.ok) {
      var now = !!(res.data.checks || {})[ev.key];
      ev.checked = now;
      cb.checked = now;
      li.classList.toggle('done', now);
    } else {
      cb.checked = !want;
      li.classList.toggle('done', !want);
      if (res && res.error === 'PIN') return logout('PIN이 바뀌었어요. 다시 입력해 주세요.');
      toast('체크를 저장하지 못했어요. 잠시 후 다시 눌러 주세요.');
    }
  }

  // ---------- 날씨 + 미세먼지 ----------
  function weatherIcon(w) {
    var p = w.pty || '';
    if (p.indexOf('눈') > -1 && p.indexOf('비') > -1) return '🌨️';
    if (p.indexOf('눈') > -1) return '❄️';
    if (p.indexOf('소나기') > -1 || p.indexOf('빗방울') > -1) return '🌦️';
    if (p.indexOf('비') > -1) return '🌧️';
    if (w.sky === '맑음') return '☀️';
    if (w.sky === '구름많음') return '⛅';
    if (w.sky === '흐림') return '☁️';
    return '🌡️';
  }
  function deg(v) { return (v === null || v === undefined || v === '') ? '-' : v + '°'; }
  var GRADE_CLASS = { '좋음': 'g1', '보통': 'g2', '나쁨': 'g3', '매우나쁨': 'g4' };

  function renderWeather(w, air) {
    var box = $('weather');
    var wrap = h('div');

    if (!w || w.error) {
      wrap.appendChild(h('div', { class: 'sub-error', text: '날씨: ' + MSG.fail }));
    } else {
      // 예: '구름많음' 또는 '흐림 · 비'
      var skyText = w.pty && w.pty !== '없음' ? (w.sky ? w.sky + ' · ' + w.pty : w.pty) : w.sky;
      wrap.appendChild(h('div', { class: 'weather-now' },
        h('span', { class: 'weather-icon', 'aria-hidden': 'true', text: weatherIcon(w) }),
        h('div', null,
          h('div', { class: 'weather-temp', text: deg(w.temp) }),
          h('div', { class: 'weather-sky', text: skyText })
        )
      ));
      wrap.appendChild(h('div', { class: 'weather-sub' },
        h('span', null, '최고 ', h('b', { class: 't-max', text: deg(w.max) })),
        h('span', null, '최저 ', h('b', { class: 't-min', text: deg(w.min) })),
        h('span', null, '☔ ', h('b', { text: w.pop + '%' }))
      ));
    }

    var airBox = h('div', { class: 'air' });
    if (!air || air.error) {
      airBox.appendChild(h('div', { class: 'sub-error', text: '미세먼지: ' + MSG.fail }));
    } else {
      [['미세먼지', air.pm10, air.pm10Grade], ['초미세먼지', air.pm25, air.pm25Grade]].forEach(function (r) {
        airBox.appendChild(h('div', { class: 'air-row' },
          h('span', { class: 'air-name', text: r[0] }),
          h('span', null,
            h('span', { class: 'air-val', text: (r[1] === null || r[1] === undefined || r[1] === '') ? '-' : r[1] + '㎍' }),
            h('span', { class: 'air-grade ' + (GRADE_CLASS[r[2]] || ''), text: r[2] || '정보없음' })
          )
        ));
      });
      airBox.appendChild(h('div', { class: 'air-foot', text: air.station + ' 측정소' + (air.time ? ' · ' + air.time.slice(11) + ' 기준' : '') }));
    }
    wrap.appendChild(airBox);
    fill(box, wrap);
  }

  // ---------- 다가오는 중요 일정 ----------
  function renderUpcoming(list) {
    var box = $('upcoming');
    if (!Array.isArray(list)) return fill(box, stateMsg('error', MSG.fail));
    if (!list.length) return fill(box, stateMsg('empty', MSG.noUpcoming));

    var ul = h('ul', { class: 'upcoming' });
    list.forEach(function (u) {
      ul.appendChild(h('li', { class: 'up-item' },
        h('span', { class: 'dday' + (u.dday <= 3 ? ' soon' : ''), text: 'D-' + u.dday }),
        h('div', { class: 'up-body' },
          h('div', { class: 'up-content', text: u.content }),
          h('div', { class: 'up-date', text: shortDate(u.date) + (u.weekday ? '(' + u.weekday + ')' : '') })
        ),
        u.category ? h('span', { class: 'tag tag-' + u.category, text: u.category }) : null
      ));
    });
    fill(box, ul);
  }

  // ---------- 급식 ----------
  function renderMeal(m) {
    var box = $('meal');
    if (!m || m.error) return fill(box, stateMsg('error', MSG.fail));
    if (m.empty || !m.items || !m.items.length) return fill(box, stateMsg('empty', MSG.noMeal));

    var wrap = h('div');
    var ul = h('ul', { class: 'meal-list' });
    m.items.forEach(function (name) { ul.appendChild(h('li', { text: name })); });
    wrap.appendChild(ul);
    if (m.calorie) wrap.appendChild(h('div', { class: 'meal-cal', text: '🔥 ' + m.calorie }));
    fill(box, wrap);
  }

  // ---------- 이번 주 안내 (가로 띠, 월~금) ----------
  // w = { start, end, days:[{date, weekday, items:[{heading, text}]}], common:[{heading, text}] } 또는 null
  function noteList(items) {
    var box = h('div', { class: 'wk-items' });
    var last = null;
    items.forEach(function (it) {
      if (it.heading && it.heading !== last) box.appendChild(h('div', { class: 'wk-head', text: it.heading }));
      last = it.heading;
      box.appendChild(h('div', { class: 'wk-item', text: it.text }));
    });
    return box;
  }
  // 공통 줄: 소제목별로 묶어서 '칩 + 내용 · 내용'
  function commonGroups(items) {
    var groups = [];
    items.forEach(function (it) {
      var g = groups[groups.length - 1];
      if (!g || g.heading !== it.heading) groups.push(g = { heading: it.heading, texts: [] });
      g.texts.push(it.text);
    });
    var box = h('div', { class: 'wk-groups' });
    groups.forEach(function (g) {
      box.appendChild(h('div', { class: 'wk-group' },
        g.heading ? h('span', { class: 'wk-head', text: g.heading }) : null,
        h('span', { class: 'wk-group-text', text: g.texts.join(' · ') })
      ));
    });
    return box;
  }
  function renderWeekNotes(w) {
    var band = $('week-band');
    if (!w || !Array.isArray(w.days)) { band.hidden = true; return; }
    band.hidden = false;
    $('week-range').textContent = shortDate(w.start) + '~' + shortDate(w.end);
    var today = state.data && state.data.today ? state.data.today.date : '';
    var wrap = h('div');
    if (w.common && w.common.length) {
      wrap.appendChild(h('div', { class: 'wk-common' },
        h('span', { class: 'wk-common-label', text: '이번 주 공통' }),
        commonGroups(w.common)
      ));
    }
    var grid = h('div', { class: 'wk-grid' });
    w.days.forEach(function (d) {
      var cls = 'wk-col' + (d.date < today ? ' past' : d.date === today ? ' today' : '');
      grid.appendChild(h('div', { class: cls },
        h('h3', null, shortDate(d.date) + '(' + d.weekday + ')', d.date === today ? h('span', { class: 'wk-today', text: '오늘' }) : null),
        d.items.length ? noteList(d.items) : h('div', { class: 'wk-none', text: '-' })
      ));
    });
    wrap.appendChild(grid);
    fill($('week-notes'), wrap);
  }

  // ---------- 링크 카드 ----------
  // 주소를 보고 종류 판별
  function linkType(url) {
    var u = String(url || '');
    if (/docs\.google\.com\/spreadsheets/.test(u)) return { label: '시트', cls: 't-sheet' };
    if (/docs\.google\.com\/(document|presentation|forms)/.test(u)) return { label: '문서', cls: 't-doc' };
    if (/script\.google(usercontent)?\.com/.test(u)) return { label: '웹앱', cls: 't-app' };
    return { label: '사이트', cls: '' };
  }
  function safeUrl(url) {
    // http/https 주소만 허용 (javascript: 같은 위험한 주소 막기)
    return /^https?:\/\//i.test(String(url || '').trim()) ? String(url).trim() : null;
  }

  function renderLinks(groups) {
    var box = $('links');
    if (!Array.isArray(groups)) return fill(box, stateMsg('error', MSG.fail));

    var frag = document.createDocumentFragment();
    groups.forEach(function (g) {
      var items = (g.items || []).filter(function (it) { return safeUrl(it.url); });
      if (!items.length) return; // 카드 없는 분류는 제목도 숨김
      var grid = h('div', { class: 'cards' });
      items.forEach(function (it) {
        var type = linkType(it.url);
        grid.appendChild(h('a', { class: 'card', href: safeUrl(it.url), target: '_blank', rel: 'noopener' },
          h('span', { class: 'card-icon', 'aria-hidden': 'true', text: it.icon || '🔗' }),
          h('span', { class: 'card-body' },
            h('div', { class: 'card-name', text: it.name }),
            it.desc ? h('div', { class: 'card-desc', text: it.desc }) : null,
            h('span', { class: 'card-type ' + type.cls, text: type.label })
          )
        ));
      });
      frag.appendChild(h('section', { class: 'link-group' },
        h('h2', { class: 'link-group-title marker', text: g.category }),
        grid
      ));
    });
    if (!frag.childNodes.length) return fill(box, stateMsg('empty', MSG.noLinks));
    box.replaceChildren(frag);
  }

  // ---------- 전체 그리기 ----------
  function renderAll(d) {
    state.data = d;
    renderHeader(d);
    renderTodayEvents(d.todayEvents);
    renderWeather(d.weather, d.air);
    renderUpcoming(d.upcoming);
    renderMeal(d.meal);
    renderWeekNotes(d.weekNotes);
    renderLinks(d.links);
  }

  // isRefresh: 자동 새로고침이면 실패해도 지금 화면을 그대로 둬요
  async function loadDashboard(isRefresh) {
    if (state.busy) return false;
    state.busy = true;
    var res;
    try { res = await window.Api.dashboard(state.pin); } finally { state.busy = false; }
    if (res && res.ok) {
      // 누군가 체크를 저장하는 중이면 화면을 덮어쓰지 않고 다음 차례에
      if (isRefresh && document.querySelector('.event.pending')) return false;
      state.lastFull = Date.now();
      renderAll(res.data);
      return true;
    }
    if (res && res.error === 'PIN') { logout(res.message || 'PIN이 맞지 않아요.'); return false; }
    if (isRefresh && state.data) { console.warn('자동 새로고침 실패', res); return false; }
    // 처음 불러오기 실패: 각 칸에 실패 문구
    ['today-events', 'weather', 'upcoming', 'meal', 'links'].forEach(function (id) {
      fill($(id), stateMsg('error', MSG.fail));
    });
    toast((res && res.message) || MSG.fail);
    return false;
  }

  // ---------- 자동 새로고침 ----------
  function kstToday() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }); // 2026-11-30
  }

  // 1분마다: 체크 상태만 가볍게
  async function refreshChecks() {
    if (!state.data || document.hidden || state.busy) return;
    if (!Array.isArray(state.data.todayEvents) || !state.data.todayEvents.length) return;
    var date = state.data.today.date;
    var res = await window.Api.checks(state.pin, date);
    if (res && res.ok && res.data.date === date) applyChecks(res.data.checks || {});
    else if (res && res.error === 'PIN') logout('PIN이 바뀌었어요. 다시 입력해 주세요.');
  }

  // 받은 체크 상태를 화면에 반영 (저장 중인 줄은 건드리지 않기)
  function applyChecks(map) {
    var events = (state.data && state.data.todayEvents) || [];
    document.querySelectorAll('#today-events .event[data-key]').forEach(function (li) {
      if (li.classList.contains('pending')) return;
      var key = li.getAttribute('data-key');
      var v = !!map[key];
      var cb = li.querySelector('input[type="checkbox"]');
      if (cb) cb.checked = v;
      li.classList.toggle('done', v);
      events.forEach(function (e) { if (e.key === key) e.checked = v; });
    });
  }

  // 10분마다 전체, 날짜가 바뀌면(자정) 바로 전체
  function tick() {
    if (!state.data || document.hidden) return;
    var today = kstToday();
    if (today !== state.data.today.date && state.dayTriggered !== today) {
      state.dayTriggered = today; // PC 시계가 서버와 달라도 무한 반복하지 않게 한 번만
      loadDashboard(true);
      return;
    }
    if (Date.now() - state.lastFull >= FULL_MS) loadDashboard(true);
  }

  function startTimers() {
    stopTimers();
    timers.push(setInterval(refreshChecks, CHECK_MS));
    timers.push(setInterval(tick, 30 * 1000));
  }
  function stopTimers() {
    timers.forEach(clearInterval);
    timers = [];
  }

  // 다른 탭을 보다가 돌아오면 바로 최신으로 (숨어 있는 동안은 서버 호출 안 함)
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !state.data || !state.pin) return;
    if (Date.now() - state.lastFull >= FULL_MS || kstToday() !== state.data.today.date) loadDashboard(true);
    else refreshChecks();
  });

  // ---------- PIN 화면 ----------
  function readPin() { try { return localStorage.getItem(PIN_KEY) || ''; } catch (e) { return ''; } }
  function savePin(p) { try { localStorage.setItem(PIN_KEY, p); } catch (e) {} }
  function clearPin() { try { localStorage.removeItem(PIN_KEY); } catch (e) {} }

  function showPin(msg) {
    $('main-screen').hidden = true;
    $('pin-screen').hidden = false;
    $('pin-error').textContent = msg || '';
    $('pin-input').value = '';
    $('pin-input').focus();
  }
  function showMain() {
    $('pin-screen').hidden = true;
    $('main-screen').hidden = false;
  }
  function logout(msg) {
    stopTimers();
    state.data = null;
    clearPin();
    state.pin = '';
    showPin(msg);
  }

  $('pin-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var pin = $('pin-input').value.trim();
    if (!/^\d+$/.test(pin)) { $('pin-error').textContent = '숫자만 입력해 주세요.'; return; }
    var btn = this.querySelector('button');
    btn.disabled = true;
    $('pin-error').textContent = '확인 중…';

    var res = await window.Api.dashboard(pin);
    btn.disabled = false;
    if (res && res.ok) {
      state.pin = pin;
      if ($('pin-remember').checked) savePin(pin); else clearPin();
      $('pin-error').textContent = '';
      showMain();
      state.lastFull = Date.now();
      renderAll(res.data);
      startTimers();
    } else if (res && res.error === 'PIN') {
      $('pin-error').textContent = res.message || 'PIN이 맞지 않아요.';
      $('pin-input').select();
    } else {
      $('pin-error').textContent = (res && res.message) || '서버에 연결하지 못했어요.';
    }
  });

  // ---------- 시작 ----------
  function start() {
    // 미리보기(가짜 데이터)에서는 ?demo=pin 일 때만 PIN 화면을 보여줘요
    if (window.Api.isMock && window.Api.demo !== 'pin') {
      state.pin = 'mock';
    } else {
      state.pin = readPin();
    }
    if (!state.pin) return showPin();

    showMain();
    renderLoading();
    loadDashboard();
    startTimers();
  }

  start();
})();
