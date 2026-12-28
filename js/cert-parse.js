// =========================================================
// cert-parse.js: 이수증 PDF 글자 → 이수번호·과정명·시간·인정 연수 추천
// - 브라우저(cert.html)와 node 테스트(tests/cert-parse.test.js)에서 같이 써요.
// - 이수증 글자 전체는 어디에도 저장하지 않아요 (생년월일이 들어 있어서).
//   서버로는 아래에서 뽑아낸 값만 보내요.
// =========================================================
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CertParse = factory();
})(this, function () {
  'use strict';

  // ---------- PDF.js 글자 조각 → 줄 ----------
  // items: [{ str, x, y, w, h, page }]  (PDF.js getTextContent의 transform[4], [5], width, height)
  // 같은 높이(y)끼리 묶고 왼쪽부터 이어 붙여요.
  // 글자마다 따로 놓인 PDF(통일교육원 이수증)도 있어서, 조각 사이가 실제로 떨어져 있을 때만 띄어 써요.
  function linesFromItems(items) {
    var rows = {};
    items.forEach(function (it) {
      if (!it || !String(it.str || '').trim()) return;
      var key = (it.page || 1) * 100000 - Math.round(it.y / 3) * 3;
      (rows[key] = rows[key] || []).push(it);
    });
    return Object.keys(rows).map(Number).sort(function (a, b) { return a - b; }).map(function (k) {
      var row = rows[k].sort(function (a, b) { return a.x - b.x; });
      var out = '';
      row.forEach(function (it, i) {
        if (i > 0) {
          var prev = row[i - 1];
          var gap = it.x - (prev.x + (prev.w || 0));
          var size = Math.max(it.h || 0, prev.h || 0) || 10;
          if (gap > size * 0.25) out += ' ';
        }
        out += it.str;
      });
      return out.replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
  }

  // ---------- 작은 도구 ----------
  function compact(s) { return String(s || '').replace(/\s+/g, ''); }
  function splitList(s) {
    return String(s || '').split(/[,，、·\/\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  // 성명 '홍길동(방과후)' → '홍길동' (동명이인 구분용 괄호는 이수증에 없음)
  function baseName(name) { return compact(String(name || '').replace(/\(.*?\)|（.*?）/g, '')); }
  function num(s) { var n = Number(s); return isFinite(n) ? n : null; }
  function pad2(n) { return String(n).padStart(2, '0'); }

  // ---------- 항목 뽑기 ----------
  // 이수번호: '제 경남교연-2026-000000 호' / '이수번호: 아이스크림-초-직무-2026-00000000' / '원격통일교육-초중-직무2026-000000'
  function findNumber(lines) {
    var i, m, c;
    for (i = 0; i < lines.length; i++) {
      c = compact(lines[i]);
      m = c.match(/이수번호[:：]?([^:：]*?\d{3,})(?:호)?$/) || c.match(/이수번호[:：]?([가-힣A-Za-z0-9()\-]+-\d{3,})/);
      if (m) return m[1].replace(/^제/, '').replace(/호$/, '');
    }
    for (i = 0; i < lines.length; i++) {
      c = compact(lines[i]);
      m = c.match(/^제([^\s]*?-\d{3,})호$/) || c.match(/제([가-힣A-Za-z0-9()]+(?:-[가-힣A-Za-z0-9()]+)+)호/);
      if (m && /-\d{3,}$/.test(m[1])) return m[1];
    }
    // 하이픈이 2개 이상이고 숫자로 끝나는 덩어리 (날짜·전화번호는 빼고)
    for (i = 0; i < lines.length; i++) {
      var tokens = lines[i].replace(/\s*-\s*/g, '-').split(/\s+/);
      if (tokens.length > 3) tokens = [compact(lines[i])].concat(tokens);
      for (var t = 0; t < tokens.length; t++) {
        var tok = tokens[t].replace(/^제/, '').replace(/호$/, '');
        if ((tok.match(/-/g) || []).length >= 2 && /[가-힣A-Za-z]/.test(tok) && /-?\d{4,}$/.test(tok) && /^[가-힣A-Za-z0-9()\-]+$/.test(tok)) {
          return tok;
        }
      }
    }
    return '';
  }

  var COURSE_LABEL = /^(?:과\s*정\s*명|교\s*육\s*과\s*정\s*명|연\s*수\s*과\s*정\s*명?|연\s*수\s*명|과\s*정)\s*[:：]\s*(.+)$/;
  function findCourse(lines) {
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].trim().match(COURSE_LABEL);
      if (!m) continue;
      var course = m[1].trim();
      // 다음 줄로 이어진 과정명 (예: '… 꾸러미 과정' + 'I, II (통합)')
      var next = (lines[i + 1] || '').trim();
      if (next && !/[:：]/.test(next) && next.length <= 20 && !/성\s*명|위와\s*같이/.test(next)) {
        course += ' ' + next;
      }
      return course;
    }
    return '';
  }

  var HOURS_LABEL = /(?:이수시간|교육인정시간|인정시간|연수시간|학습시간|교육시간|이수학점)[:：]?(\d+(?:\.\d+)?)시간/;
  function findHours(lines) {
    var all = compact(lines.join('\n'));
    var m = all.match(HOURS_LABEL);
    if (m) return num(m[1]);
    return null;
  }

  // 이수일: 마지막에 나오는 'YYYY년 M월 D일' (보통 맨 아래 발급일)
  function findDate(lines) {
    var all = compact(lines.join('\n'));
    var re = /(20\d{2})년(\d{1,2})월(\d{1,2})일/g, m, last = null;
    while ((m = re.exec(all))) last = m;
    if (last) return last[1] + '-' + pad2(last[2]) + '-' + pad2(last[3]);
    // 없으면 기간의 끝 날짜 (2026.06.22~2026.06.22)
    re = /(20\d{2})[.\-](\d{1,2})[.\-](\d{1,2})\.?/g; last = null;
    while ((m = re.exec(all))) last = m;
    return last ? last[1] + '-' + pad2(last[2]) + '-' + pad2(last[3]) : '';
  }

  // 꾸러미 차시 목록: '긴급복지1,장애인식1,…,4대폭력4' (줄이 나뉘고 사이에 '법정의무연수 차(시)' 라벨이 끼어 있음)
  function findPackage(lines) {
    var all = compact(lines.join(''));
    var m = all.match(/분\)(.+?)위와같이/) || all.match(/시간\)?(.+?)위와같이/);
    if (!m) return [];
    var seg = m[1].replace(/법정의무연수차시?/g, '').replace(/차시[:：]?/g, '');
    if (seg.indexOf(',') < 0) return [];
    return seg.split(/[,，]/).map(function (part) {
      var p = part.match(/^(.*?)(\d+(?:\.\d+)?)?(?:시간)?$/);
      return { name: p[1], hours: p[2] ? num(p[2]) : null };
    }).filter(function (x) { return x.name; });
  }

  // '해당법정의무교육: … 15시간' (아이스크림 원격연수원)
  function findLawLine(lines) {
    for (var i = 0; i < lines.length; i++) {
      var c = compact(lines[i]);
      var m = c.match(/해당법정의무교육[:：]?(.+)$/);
      if (m) {
        var h = m[1].match(/(\d+(?:\.\d+)?)시간/);
        return { text: m[1], hours: h ? num(h[1]) : null };
      }
    }
    return null;
  }

  // ---------- 인정 연수 고르기 ----------
  // trainings: [{ name, need, pkg:[차시 이름], keywords:[키워드] }]  (이 사람에게 해당하는 연수만 넘겨도 되고 전부 넘겨도 돼요)
  function keywordHit(t, text) {
    var c = compact(text).toLowerCase();
    if (!c) return '';
    var kws = (t.keywords || []);
    for (var i = 0; i < kws.length; i++) {
      var k = compact(kws[i]).toLowerCase();
      if (k && c.indexOf(k) > -1) return kws[i];
    }
    return '';
  }

  function pkgMatch(trainings, itemName) {
    var n = compact(itemName);
    var exact = null, loose = null;
    trainings.forEach(function (t) {
      (t.pkg || []).forEach(function (p) {
        var c = compact(p);
        if (!c) return;
        if (c === n) exact = exact || t;
        else if (n.indexOf(c) === 0 || c.indexOf(n) === 0) loose = loose || t;
      });
    });
    return exact || loose;
  }

  /**
   * lines: 이수증 글자 줄, name: 고른 성명, trainings: 연수 목록
   * 돌려주는 값: { number, course, hours, date, nameFound, hasText, rule, picks:[{name, hours, why}], extras:[{name, hours}] }
   */
  function parse(lines, name, trainings) {
    lines = (lines || []).map(function (l) { return String(l); });
    trainings = trainings || [];
    var all = compact(lines.join('\n'));
    var out = {
      hasText: all.length >= 10,
      number: findNumber(lines),
      course: findCourse(lines),
      hours: findHours(lines),
      date: findDate(lines),
      nameFound: !!baseName(name) && all.indexOf(baseName(name)) > -1,
      rule: '',
      picks: [],
      extras: []   // 꾸러미 차시 중 목록에 없거나 이 사람에게 해당 없는 것 (안내만)
    };

    var pkg = findPackage(lines);
    if (pkg.length) {
      out.rule = 'package';
      var used = {};
      pkg.forEach(function (item) {
        var t = pkgMatch(trainings, item.name);
        if (!t || used[t.name]) { out.extras.push(item); return; }
        used[t.name] = true;
        out.picks.push({ name: t.name, hours: item.hours === null ? 0 : item.hours, why: '꾸러미 차시 「' + item.name + (item.hours === null ? '' : item.hours) + '」' });
      });
      return out;
    }

    var law = findLawLine(lines);
    if (law) {
      trainings.forEach(function (t) {
        var k = keywordHit(t, law.text);
        if (k) out.picks.push({ name: t.name, hours: law.hours !== null ? law.hours : (out.hours || 0), why: '해당 법정의무교육 「' + k + '」' });
      });
      if (out.picks.length) { out.rule = 'law'; return out; }
    }

    var hay = out.course + ' ' + out.number;
    trainings.forEach(function (t) {
      var k = keywordHit(t, hay);
      if (k) out.picks.push({ name: t.name, hours: out.hours || 0, why: (keywordHit(t, out.course) ? '과정명' : '이수번호') + '에 「' + k + '」' });
    });
    out.rule = out.picks.length ? 'keyword' : 'none';
    return out;
  }

  return {
    linesFromItems: linesFromItems,
    parse: parse,
    baseName: baseName,
    splitList: splitList,
    _: { findNumber: findNumber, findCourse: findCourse, findHours: findHours, findDate: findDate, findPackage: findPackage, findLawLine: findLawLine }
  };
});
