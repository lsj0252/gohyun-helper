// =========================================================
// 법정의무연수 이수증 페이지
// - 데이터: Apps Script 'cert' / 'certSubmit' (PIN 필요). 이 파일·저장소에는 교직원 정보가 없어요.
// - PDF 글자는 브라우저 안에서 PDF.js로 읽어요 (vendor/pdfjs). 글자 전체는 서버로 보내지 않아요.
// - 주소 뒤 ?view=submit(기본) / me / by / all
// =========================================================
(function () {
  'use strict';
  var PIN_KEY = 'gohyun-helper-pin';          // 대시보드와 같은 칸
  var NAME_KEY = 'gohyun-helper-cert-name';   // 이 브라우저에서 고른 내 이름 (이 PC에만 저장)
  var MAX_BYTES = 10 * 1024 * 1024;
  var PDFJS_SRC = 'vendor/pdfjs/pdf.min.js?v=3.11.174';
  var PDFJS_WORKER = 'vendor/pdfjs/pdf.worker.min.js?v=3.11.174';
  var VIEWS = ['submit', 'me', 'by', 'all'];
  var GROUP_ORDER = ['교원', '직원', '계약제교직원', '교육활동참여자'];
  var EMOJI = { done: '✅', part: '🟡', none: '⬜', na: '—' };

  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var state = {
    view: VIEWS.indexOf(params.get('view')) > -1 ? params.get('view') : 'submit',
    me: readLocal(NAME_KEY),
    by: 0,            // 연수별 보기에서 고른 연수 번호
    onlyMissing: false
  };
  var data = null;
  var pin = '';
  var draft = null;   // 지금 올린 이수증 { fileName, b64, parsed, err }

  // ---------- 작은 도구 ----------
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }
  function readLocal(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function writeLocal(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} }
  function fmtH(x) { return String(Math.round((Number(x) || 0) * 10) / 10); }
  function fmtDate(s) { if (!s) return ''; var p = s.split('-'); return p[0] + '.' + Number(p[1]) + '.' + Number(p[2]) + '.'; }
  function key(s) { return String(s || '').replace(/\s+/g, ''); }
  // 표 머리글용 짧은 연수 이름 ('아동학대 신고의무자 교육' → '아동학대')
  function shortName(n) {
    return String(n).replace(/\s*(신고의무자\s*)?(예방|대응|보호)?\s*(교육|연수)(?=\s*\(|$)/, '').trim() || n;
  }
  function needText(t) { return t.need > 0 ? fmtH(t.need) + '시간' : '1회'; }
  function toast(msg) {
    var t = h('div', 'toast', msg);
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3500);
  }
  function meIndex() {
    if (!data) return -1;
    for (var i = 0; i < data.people.length; i++) if (data.people[i].name === state.me) return i;
    return -1;
  }

  // ---------- PIN · 불러오기 ----------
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
      if (!window.Api || typeof window.Api.cert !== 'function' || !window.CertParse) throw new Error('OLD_FILES');
      res = await window.Api.cert(p);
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
      if (remember) writeLocal(PIN_KEY, p);
      data = res.data;
      $('state').hidden = true;
      $('content').hidden = false;
      $('sub').textContent = data.year + '학년도 (' + fmtDate(data.period.start) + ' ~ ' + fmtDate(data.period.end) + ')' +
        (window.Api.isMock ? ' · 미리보기 (가짜 이름)' : '');
      buildNamePicker();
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

  // ---------- 내 이름 고르기 ----------
  function buildNamePicker() {
    var sel = $('me');
    sel.replaceChildren();
    var first = h('option', '', '— 이름을 골라 주세요 —');
    first.value = '';
    sel.appendChild(first);
    var groups = GROUP_ORDER.slice();
    data.people.forEach(function (p) { if (groups.indexOf(p.group) < 0) groups.push(p.group); });
    groups.forEach(function (g) {
      var list = data.people.filter(function (p) { return p.group === g; });
      if (!list.length) return;
      var og = document.createElement('optgroup');
      og.label = g || '구분 없음';
      list.forEach(function (p) {
        var o = h('option', '', p.name + (p.rank ? ' (' + p.rank + ')' : ''));
        o.value = p.name;
        og.appendChild(o);
      });
      sel.appendChild(og);
    });
    if (meIndex() < 0) state.me = '';
    sel.value = state.me;
  }
  $('me').addEventListener('change', function (e) {
    state.me = e.target.value;
    writeLocal(NAME_KEY, state.me);
    draft = null;
    render();
  });

  // ---------- 보기 바꾸기 ----------
  function setView(v) {
    state.view = v;
    VIEWS.forEach(function (x) { $('tab-' + x).setAttribute('aria-current', x === v ? 'page' : 'false'); });
    render();
  }
  VIEWS.forEach(function (v) {
    $('tab-' + v).addEventListener('click', function (e) {
      e.preventDefault();
      history.replaceState(null, '', '?view=' + v);
      if (data) setView(v);
    });
  });

  function render() {
    if (!data) return;
    var needMe = state.view === 'submit' || state.view === 'me';
    $('me-bar').hidden = !needMe;
    $('bar-tools').replaceChildren();
    var i = meIndex();
    $('me-hint').textContent = i < 0 ? '한 번 고르면 이 PC에서 기억해요' : (data.people[i].group + (data.people[i].dept ? ' · ' + data.people[i].dept : ''));
    var view = $('view');
    view.replaceChildren();
    if (state.view === 'submit') renderSubmit(view);
    else if (state.view === 'me') renderMe(view);
    else if (state.view === 'by') renderBy(view);
    else renderAll(view);
    $('foot').textContent = '판정 기준: 같은 연수의 인정 시간을 기간 안에서 합산 · 기간이 따로 없으면 학년도 (3.1.~다음 해 2.28.) · ' +
      '대면 연수 등 고칠 점은 담당 선생님이 이수증 시트의 인정내역 탭에서 고쳐요.';
  }

  // 이 사람에게 해당하는 연수 목록 (번호 포함)
  function myTrainings(pi) {
    var out = [];
    data.trainings.forEach(function (t, ti) {
      if (data.cells[pi][ti].s !== 'na') out.push({ t: t, ti: ti, cell: data.cells[pi][ti] });
    });
    return out;
  }

  // =========================================================
  // 📤 제출
  // =========================================================
  function renderSubmit(view) {
    var pi = meIndex();
    if (pi < 0) {
      view.appendChild(h('div', 'card empty', '👆 먼저 위에서 내 이름을 골라 주세요.'));
      return;
    }
    var drop = h('label', 'drop card');
    drop.appendChild(h('b', '', '📄 이수증 PDF 올리기'));
    drop.appendChild(h('span', '', '여기를 눌러 고르거나, 파일을 끌어다 놓으세요 (PDF 1개씩, 10MB까지)'));
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.id = 'file';
    drop.appendChild(input);
    input.addEventListener('change', function () { if (input.files[0]) readFile(input.files[0]); });
    ['dragenter', 'dragover'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readFile(f);
    });
    view.appendChild(drop);

    var tips = h('ul', 'tips');
    [
      '이수증 한 장으로 인정되는 연수(예: 법정의무연수 꾸러미 → 아동학대·긴급복지·장애인식…)를 자동으로 찾아 한 번에 기록해요.',
      '웹 화면으로 보는 이수증은 브라우저 인쇄(Ctrl + P) → 대상: PDF로 저장 해서 올려 주세요.',
      '사진·스캔한 이수증(글자가 없는 PDF)은 아직 못 읽어요 → 담당 선생님께 직접 보내 주세요.'
    ].forEach(function (t) { tips.appendChild(h('li', '', t)); });
    view.appendChild(tips);

    var box = h('div', '');
    box.id = 'preview';
    view.appendChild(box);
    if (draft) renderPreview();
  }

  function loadScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = function () { fail(new Error('PDFJS_LOAD')); };
      document.head.appendChild(s);
    });
  }
  async function getPdfjs() {
    if (!window.pdfjsLib) await loadScript(PDFJS_SRC);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    return window.pdfjsLib;
  }

  function toBase64(buf) {
    var bytes = new Uint8Array(buf), out = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) out += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(out);
  }

  async function pdfLines(buf) {
    var lib = await getPdfjs();
    // isEvalSupported: false → 악성 PDF 글꼴로 코드가 실행되는 문제(CVE-2024-4367) 막기
    var doc = await lib.getDocument({ data: new Uint8Array(buf.slice(0)), isEvalSupported: false, disableFontFace: true }).promise;
    var items = [];
    var pages = Math.min(doc.numPages, 3);
    for (var p = 1; p <= pages; p++) {
      var tc = await (await doc.getPage(p)).getTextContent();
      tc.items.forEach(function (it) {
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height, page: p });
      });
    }
    doc.destroy();
    return window.CertParse.linesFromItems(items);
  }

  async function readFile(file) {
    var pi = meIndex();
    if (pi < 0) return;
    draft = { fileName: file.name, loading: true };
    renderPreview();
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      draft = { fileName: file.name, err: 'PDF 파일만 올릴 수 있어요. (사진은 아직 안 돼요)' };
      return renderPreview();
    }
    if (file.size > MAX_BYTES) {
      draft = { fileName: file.name, err: '파일이 너무 커요. 10MB까지 올릴 수 있어요.' };
      return renderPreview();
    }
    try {
      var buf = await file.arrayBuffer();
      var head = new Uint8Array(buf.slice(0, 4));
      if (String.fromCharCode.apply(null, head) !== '%PDF') throw new Error('NOT_PDF');
      var lines = await pdfLines(buf);
      var mine = myTrainings(pi).map(function (x) { return x.t; });
      var parsed = window.CertParse.parse(lines, state.me, mine);
      lines = null;   // 글자 전체는 여기서 버려요
      draft = { fileName: file.name, b64: toBase64(buf), parsed: parsed };
    } catch (e) {
      console.error(e);
      draft = {
        fileName: file.name,
        err: e && e.message === 'PDFJS_LOAD' ? 'PDF 읽기 도구를 불러오지 못했어요. 인터넷 연결을 확인하고 새로 고침해 주세요.'
          : e && e.message === 'NOT_PDF' ? 'PDF 파일이 아니에요. (확장자만 .pdf인 파일)'
          : 'PDF를 읽지 못했어요. 파일이 손상됐거나 암호가 걸려 있을 수 있어요.'
      };
    }
    renderPreview();
  }

  function renderPreview() {
    var box = $('preview');
    if (!box) return;
    box.replaceChildren();
    if (!draft) return;
    var card = h('section', 'card pv');
    card.appendChild(h('h2', '', '📄 ' + draft.fileName));
    box.appendChild(card);
    if (draft.loading) { card.appendChild(h('div', 'alert info', '이수증 글자를 읽는 중…')); return; }
    if (draft.err) { card.appendChild(h('div', 'alert err', draft.err)); return; }

    var r = draft.parsed;
    var pi = meIndex();
    if (!r.hasText) {
      card.appendChild(h('div', 'alert err', '이 PDF에는 글자가 없어요 (사진·스캔본). 지금은 자동으로 읽을 수 없어서 담당 선생님께 직접 보내 주세요.'));
      return;
    }
    var blocked = false;
    if (!r.nameFound) {
      blocked = true;
      card.appendChild(h('div', 'alert err', "이수증에서 '" + window.CertParse.baseName(state.me) + "' 이름을 찾지 못했어요. 내 이수증이 맞는지, 위에서 고른 이름이 맞는지 확인해 주세요."));
    }
    // 이미 낸 이수증인지 (같은 이수번호)
    var dupe = r.number && data.records.some(function (x) { return x.p === pi && key(x.no) === key(r.number); });
    if (dupe) {
      blocked = true;
      card.appendChild(h('div', 'alert err', '이미 제출한 이수증이에요 (같은 이수번호). 🙋 내 현황에서 확인해 보세요.'));
    }

    // 뽑아낸 값 (고칠 수 있음)
    var fields = h('div', 'fields');
    function field(label, id, value, type) {
      var l = h('label', '', label);
      var inp = document.createElement('input');
      inp.id = id;
      inp.type = type || 'text';
      inp.value = value === null || value === undefined ? '' : value;
      if (type === 'number') { inp.min = '0'; inp.step = '0.5'; }
      inp.maxLength = 200;
      l.appendChild(inp);
      fields.appendChild(l);
      return inp;
    }
    field('이수번호', 'f-no', r.number);
    field('과정명', 'f-course', r.course);
    var fDate = field('이수일', 'f-date', r.date, 'date');
    field('총 시간', 'f-total', r.hours, 'number');
    card.appendChild(fields);

    var dateWarn = h('div', 'alert warn');
    dateWarn.hidden = true;
    card.appendChild(dateWarn);

    // 인정 연수 고르기
    var mine = myTrainings(pi);
    var picked = {};
    r.picks.forEach(function (p) { picked[p.name] = p; });
    var suggested = mine.filter(function (x) { return picked[x.t.name]; });
    var others = mine.filter(function (x) { return !picked[x.t.name]; });

    card.appendChild(h('h3', '', '✅ 이 이수증으로 인정받을 연수'));
    if (suggested.length) {
      card.appendChild(h('p', 'small', '자동으로 ' + suggested.length + '개를 찾았어요. 맞는지 보고, 틀리면 체크나 시간을 고쳐 주세요.'));
    } else {
      card.appendChild(h('div', 'alert warn', '자동으로 찾은 연수가 없어요. 아래 「다른 연수에 넣기」에서 직접 골라 주세요.'));
    }

    var rows = [];
    function table(list, checked) {
      var tb = h('table', 'picks');
      list.forEach(function (x) {
        var tr = h('tr', checked ? 'on' : '');
        var c = h('td', 'c');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.setAttribute('aria-label', x.t.name);
        c.appendChild(cb);
        tr.appendChild(c);
        var n = h('td', 'n', x.t.name);
        var now = x.cell.s === 'done' ? '이미 이수 ✅' : (x.cell.s === 'part' ? '지금 ' + fmtH(x.cell.h) + '시간' : '아직 ⬜');
        n.appendChild(h('small', '', '필요 ' + needText(x.t) + ' · ' + now));
        tr.appendChild(n);
        var hc = h('td', 'h');
        var hi = document.createElement('input');
        hi.type = 'number';
        hi.min = '0';
        hi.max = '200';
        hi.step = '0.5';
        hi.value = checked ? fmtH(picked[x.t.name].hours) : '';
        hi.setAttribute('aria-label', x.t.name + ' 인정 시간');
        hc.appendChild(hi);
        hc.appendChild(document.createTextNode(' 시간'));
        tr.appendChild(hc);
        tr.appendChild(h('td', 'w', checked ? picked[x.t.name].why : ''));
        cb.addEventListener('change', function () {
          tr.className = cb.checked ? 'on' : '';
          if (cb.checked && !hi.value) hi.value = fmtH(Number($('f-total').value) || x.t.need || 0);
          update();
        });
        hi.addEventListener('input', update);
        rows.push({ t: x.t, cb: cb, hi: hi, suggested: checked, sugHours: checked ? picked[x.t.name].hours : null });
        tb.appendChild(tr);
      });
      return tb;
    }
    if (suggested.length) card.appendChild(table(suggested, true));
    if (others.length) {
      var det = h('details', 'more');
      if (!suggested.length) det.open = true;
      det.appendChild(h('summary', '', '➕ 다른 연수에 넣기 (' + others.length + '개)'));
      det.appendChild(table(others, false));
      card.appendChild(det);
    }
    if (r.extras.length) {
      card.appendChild(h('p', 'small', 'ℹ️ 이수증에 있지만 기록하지 않는 차시: ' +
        r.extras.map(function (e) { return e.name + (e.hours === null ? '' : e.hours); }).join(', ') +
        ' (연수목록에서 쓰지 않거나 내 대상이 아닌 연수)'));
    }

    var actions = h('div', 'actions');
    var send = h('button', 'btn', '📤 제출하기');
    send.type = 'button';
    var again = h('button', 'btn ghost', '다른 파일 고르기');
    again.type = 'button';
    var msg = h('span', 'msg');
    actions.appendChild(send);
    actions.appendChild(again);
    actions.appendChild(msg);
    card.appendChild(actions);
    card.appendChild(h('p', 'small', '🔒 PDF는 담당 선생님만 볼 수 있는 폴더에 저장돼요. 이수증의 생년월일 등은 시트에 적지 않아요.'));

    function chosen() {
      return rows.filter(function (x) { return x.cb.checked; }).map(function (x) {
        return { name: x.t.name, hours: Number(x.hi.value), row: x };
      });
    }
    function update() {
      var list = chosen();
      var bad = list.some(function (x) { return !isFinite(x.hours) || x.hours < 0 || x.hours > 200 || x.row.hi.value === ''; });
      // 이수일이 연수 인정 기간 밖이면 알려 주기
      var d = fDate.value;
      var out = d ? list.filter(function (x) { return d < x.row.t.start || d > x.row.t.end; }) : [];
      dateWarn.hidden = !out.length;
      dateWarn.textContent = out.length ? '⚠️ 이수일(' + fmtDate(d) + ')이 인정 기간 밖이라 이수 시간에 들어가지 않아요: ' +
        out.map(function (x) { return shortName(x.name); }).join(', ') : '';
      send.disabled = blocked || !list.length || bad;
      msg.className = 'msg';
      msg.textContent = blocked ? '' : (!list.length ? '연수를 하나 이상 골라 주세요.' : (bad ? '인정 시간을 확인해 주세요.' : list.length + '개 연수에 기록돼요.'));
    }
    fDate.addEventListener('input', update);
    update();

    again.addEventListener('click', function () {
      draft = null;
      renderPreview();
      var f = $('file');
      if (f) { f.value = ''; f.click(); }
    });

    send.addEventListener('click', async function () {
      var list = chosen();
      // 자동 추천을 바꿨는지 (담당자가 볼 수 있게 비고에 남김)
      var changed = rows.some(function (x) {
        return x.cb.checked !== x.suggested || (x.cb.checked && x.suggested && Number(x.hi.value) !== Number(x.sugHours));
      });
      var payload = {
        name: state.me,
        number: $('f-no').value.trim(),
        course: $('f-course').value.trim(),
        date: fDate.value,
        total: $('f-total').value === '' ? '' : Number($('f-total').value),
        note: (r.rule === 'none' ? '자동 추천 없음 · 직접 고름' : (changed ? '자동 추천을 고쳐서 냄' : '')),
        picks: list.map(function (x) { return { name: x.name, hours: x.hours }; }),
        file: { name: draft.fileName, data: draft.b64 }
      };
      send.disabled = true;
      again.disabled = true;
      msg.className = 'msg';
      msg.textContent = '올리는 중… (몇 초 걸려요)';
      var res;
      try {
        res = await window.Api.certSubmit(pin, payload);
      } catch (e) {
        console.error(e);
        res = { ok: false, error: 'NETWORK', message: '보내지 못했어요. 다시 눌러 주세요.' };
      }
      again.disabled = false;
      if (res.ok) {
        data = res.data.data;
        draft = null;
        toast('✅ 제출 완료! ' + res.data.count + '개 연수에 기록됐어요');
        history.replaceState(null, '', '?view=me');
        setView('me');
        return;
      }
      if (res.error === 'PIN') { clearPin(); showPin('PIN이 바뀌었어요. 다시 입력해 주세요.'); return; }
      send.disabled = false;
      msg.className = 'msg err';
      msg.textContent = res.message || '제출하지 못했어요. 잠시 후 다시 눌러 주세요.';
    });
  }

  // =========================================================
  // 🙋 내 현황
  // =========================================================
  function renderMe(view) {
    var pi = meIndex();
    if (pi < 0) {
      view.appendChild(h('div', 'card empty', '👆 먼저 위에서 내 이름을 골라 주세요.'));
      return;
    }
    var mine = myTrainings(pi);
    var count = { done: 0, part: 0, none: 0 };
    mine.forEach(function (x) { count[x.cell.s]++; });
    var chips = h('div', 'chips');
    chips.appendChild(h('span', 'chip', '✅ 이수 ' + count.done + ' / ' + mine.length));
    if (count.part) chips.appendChild(h('span', 'chip', '🟡 시간 부족 ' + count.part));
    chips.appendChild(h('span', 'chip', '⬜ 아직 ' + count.none));
    view.appendChild(chips);

    var card = h('div', 'card mine');
    // 아직 안 한 것부터
    var rank = { none: 0, part: 1, done: 2 };
    mine.slice().sort(function (a, b) { return rank[a.cell.s] - rank[b.cell.s] || a.ti - b.ti; }).forEach(function (x) {
      var row = h('div', 'mrow ' + x.cell.s);
      row.appendChild(h('span', 'e', EMOJI[x.cell.s]));
      var t = h('div', 't', x.t.name);
      if (x.t.start !== data.period.start || x.t.end !== data.period.end) t.appendChild(h('small', '', fmtDate(x.t.start) + '~' + fmtDate(x.t.end)));
      row.appendChild(t);
      row.appendChild(h('span', 'hrs', x.t.need > 0 ? fmtH(x.cell.h) + ' / ' + fmtH(x.t.need) + '시간' : (x.cell.s === 'done' ? '이수' : '1회 필요')));
      var recs = data.records.filter(function (r) { return r.p === pi && r.t === x.ti; });
      if (recs.length) {
        var rb = h('div', 'recs');
        recs.forEach(function (r) {
          var line = h('div', r.counted ? '' : 'off',
            '· ' + (r.course || '(과정명 없음)') + (r.no ? ' · ' + r.no : '') + (r.date ? ' · ' + fmtDate(r.date) : '') +
            ' · ' + fmtH(r.h) + '시간' + (r.src && r.src !== '자동' && r.src !== '웹' ? ' (' + r.src + ')' : ''));
          if (!r.counted) line.title = '인정 기간 밖이라 합산하지 않아요';
          rb.appendChild(line);
        });
        row.appendChild(rb);
      }
      if (x.t.note && x.cell.s !== 'done' && /확인|직접/.test(x.t.note)) row.appendChild(h('div', 'note', 'ℹ️ ' + x.t.note));
      card.appendChild(row);
    });
    if (!mine.length) card.appendChild(h('div', 'empty', '해당하는 연수가 없어요.'));
    view.appendChild(card);
  }

  // =========================================================
  // 📚 연수별 보기 (담당자용 — 학교 이수 현황 시트와 같은 칸)
  // =========================================================
  function renderBy(view) {
    if (!data.trainings.length) { view.appendChild(h('div', 'card empty', '연수목록에 쓰는 연수가 없어요.')); return; }
    if (state.by >= data.trainings.length) state.by = 0;
    var pickers = h('div', 'pickers');
    data.trainings.forEach(function (t, ti) {
      var b = h('button', 'fbtn', shortName(t.name));
      b.type = 'button';
      b.title = t.name;
      b.setAttribute('aria-pressed', String(ti === state.by));
      b.addEventListener('click', function () { state.by = ti; render(); });
      pickers.appendChild(b);
    });
    view.appendChild(pickers);

    var t = data.trainings[state.by];
    var ti = state.by;
    var rowsP = [];
    data.people.forEach(function (p, pi) { if (data.cells[pi][ti].s !== 'na') rowsP.push(pi); });
    var done = rowsP.filter(function (pi) { return data.cells[pi][ti].s === 'done'; }).length;

    var head = h('div', 'card bar');
    var title = h('div', '');
    title.appendChild(h('b', '', t.name));
    title.appendChild(h('div', 'hint', '필요 ' + needText(t) + ' · 대상 ' + rowsP.length + '명 · 이수 ' + done + '명' +
      (t.start !== data.period.start || t.end !== data.period.end ? ' · 기간 ' + fmtDate(t.start) + '~' + fmtDate(t.end) : '') +
      (t.note ? ' · ' + t.note : '')));
    head.appendChild(title);
    var tools = h('span', 'right no-print');
    var miss = h('button', 'fbtn', '⬜ 미이수만');
    miss.type = 'button';
    miss.setAttribute('aria-pressed', String(state.onlyMissing));
    miss.addEventListener('click', function () { state.onlyMissing = !state.onlyMissing; render(); });
    var pr = h('button', 'fbtn', '🖨️ 인쇄');
    pr.type = 'button';
    pr.addEventListener('click', function () { window.print(); });
    tools.appendChild(miss);
    tools.appendChild(pr);
    head.appendChild(tools);
    view.appendChild(head);

    var wrap = h('div', 'card tbl-wrap');
    var tb = h('table', 'list');
    var thead = h('thead');
    var hr = h('tr');
    ['연번', '소속', '직급', '성명', '이수', '시간', '교육과정명', '이수증 번호'].forEach(function (x) { hr.appendChild(h('th', '', x)); });
    thead.appendChild(hr);
    tb.appendChild(thead);
    var body = h('tbody');
    var n = 0;
    rowsP.forEach(function (pi) {
      var c = data.cells[pi][ti];
      if (state.onlyMissing && c.s === 'done') return;
      var p = data.people[pi];
      var recs = data.records.filter(function (r) { return r.p === pi && r.t === ti && r.counted; });
      var tr = h('tr', 's-' + c.s);
      n++;
      tr.appendChild(h('td', 'num', String(n)));
      tr.appendChild(h('td', '', p.dept));
      tr.appendChild(h('td', '', p.rank));
      tr.appendChild(h('td', '', p.name));
      tr.appendChild(h('td', 's', EMOJI[c.s] + (c.s === 'done' ? ' 이수' : c.s === 'part' ? ' 부족' : '')));
      tr.appendChild(h('td', 'num', c.h ? fmtH(c.h) : ''));
      tr.appendChild(h('td', '', recs.map(function (r) { return r.course; }).filter(Boolean).join(' / ')));
      tr.appendChild(h('td', '', recs.map(function (r) { return r.no; }).filter(Boolean).join(' / ')));
      body.appendChild(tr);
    });
    tb.appendChild(body);
    wrap.appendChild(tb);
    if (!n) wrap.appendChild(h('div', 'empty', state.onlyMissing ? '🎉 모두 이수했어요!' : '대상자가 없어요.'));
    view.appendChild(wrap);
  }

  // =========================================================
  // 📊 전체 현황 (사람 × 연수)
  // =========================================================
  function renderAll(view) {
    var tools = h('div', 'pickers no-print');
    var pr = h('button', 'fbtn', '🖨️ 인쇄');
    pr.type = 'button';
    pr.addEventListener('click', function () { window.print(); });
    tools.appendChild(pr);
    view.appendChild(tools);

    var wrap = h('div', 'card tbl-wrap');
    var tb = h('table', 'matrix');
    var thead = h('thead');
    var hr = h('tr');
    hr.appendChild(h('th', 'nm', '성명'));
    data.trainings.forEach(function (t) {
      var th = h('th', '', shortName(t.name));
      th.title = t.name + ' (필요 ' + needText(t) + ')';
      hr.appendChild(th);
    });
    hr.appendChild(h('th', '', '이수'));
    thead.appendChild(hr);
    tb.appendChild(thead);

    var body = h('tbody');
    data.people.forEach(function (p, pi) {
      var tr = h('tr');
      var nm = h('td', 'nm', p.name);
      nm.appendChild(h('span', 'rk', p.rank));
      tr.appendChild(nm);
      var done = 0, all = 0;
      data.trainings.forEach(function (t, ti) {
        var c = data.cells[pi][ti];
        var td = h('td', c.s, EMOJI[c.s]);
        if (c.s !== 'na') {
          all++;
          if (c.s === 'done') done++;
          td.title = p.name + ' · ' + t.name + ': ' + (t.need > 0 ? fmtH(c.h) + ' / ' + fmtH(t.need) + '시간' : (c.s === 'done' ? '이수' : '아직'));
        } else td.title = '해당 없음';
        tr.appendChild(td);
      });
      tr.appendChild(h('td', '', done + '/' + all));
      body.appendChild(tr);
    });
    tb.appendChild(body);

    var foot = h('tfoot');
    var fr = h('tr');
    fr.appendChild(h('td', 'nm', '이수 인원'));
    data.trainings.forEach(function (t, ti) {
      var n = 0, m = 0;
      data.people.forEach(function (p, pi) { var c = data.cells[pi][ti]; if (c.s !== 'na') { m++; if (c.s === 'done') n++; } });
      fr.appendChild(h('td', '', m ? n + '/' + m : '—'));
    });
    fr.appendChild(h('td', '', ''));
    foot.appendChild(fr);
    tb.appendChild(foot);
    wrap.appendChild(tb);
    view.appendChild(wrap);
    view.appendChild(h('p', 'legend', '✅ 이수 · 🟡 시간 부족 · ⬜ 아직 · — 해당 없음 · 칸에 마우스를 올리면 시간이 보여요.'));
  }

  // ---------- 시작 ----------
  VIEWS.forEach(function (x) { $('tab-' + x).setAttribute('aria-current', x === state.view ? 'page' : 'false'); });
  var saved = readLocal(PIN_KEY);
  if (saved || (window.Api && window.Api.isMock)) load(saved, false);
  else showPin('');
})();
