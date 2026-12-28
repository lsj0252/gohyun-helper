/**
 * 고현초 업무 도우미 - Apps Script (데이터 창구)
 *
 * ⚠️ 이 파일은 공개 저장소에 있어요. PIN·API 키·시트 ID를 여기에 쓰지 마세요.
 *    - PIN, 계획 시트 ID 등 → 운영 시트의 '설정' 탭
 *    - API 키(NEIS_KEY, DATA_GO_KR_KEY), 학교 코드 → 프로젝트 설정 > 스크립트 속성
 *
 * 진행 상황
 *   ✅ 2단계: 설정·링크관리 읽기, PIN 확인, dashboard(title·today·links)
 *   ✅ 3단계: 계획 시트 → 오늘 일정, 다가오는 중요 일정(D-day), 가짜 일정 생성(makeTestPlan)
 *   ✅ 4단계: 공유 체크(toggleCheck, checks), LockService
 *   ✅ 5단계: 급식(나이스), findSchoolCode()
 *   ✅ 6단계: 날씨(기상청)·미세먼지(에어코리아)
 *   ✅ 8단계: 달력형 계획 시트 (PLAN_FORMAT=달력) + 주요학사일정 탭 D-day
 *   ✅ 추가: 업무분장·내선번호 (duties) — 교직원 실명이 있어서 PIN 뒤에서만 돌려줘요
 *   ✅ 추가: 법정의무연수 이수증 취합 (cert, certSubmit) — 이수증 시트·PDF 폴더 주소는 설정 탭
 *            CERT_SHEET_ID, CERT_FOLDER_ID 에만 (저장소에 쓰지 않아요)
 */

// ===================== 기본 상수 =====================
var TZ = 'Asia/Seoul';

var TAB = {
  SETTINGS: '설정',
  LINKS: '링크관리',
  CHECKS: '체크기록',
  TEST_PLAN: '테스트계획',
  DUTIES: '업무분장'
};

// 링크 분류 표시 순서 (여기 없는 분류는 뒤에, 시트에 처음 나온 순서대로)
var CATEGORY_ORDER = ['업무 계획', '업무 도구', '편의 자료', '자주 쓰는 사이트'];

// 캐시 시간(초)
var CACHE_SEC = { LINKS: 5 * 60, DUTIES: 5 * 60, MEAL: 60 * 60, WEATHER: 30 * 60, AIR: 30 * 60 };

// PIN 연속 실패 잠금: 10분 동안 전체 실패가 이 횟수를 넘으면 10분간 모든 요청 거절
// (공개 주소라서 PIN을 마구 대입해 보는 공격을 늦추려는 장치)
var PIN_FAIL_LIMIT = 30;
var PIN_FAIL_WINDOW_SEC = 10 * 60;

var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];


// ===================== 웹앱 입구 =====================

/** 화면(GitHub Pages)이 보내는 모든 요청이 여기로 들어와요. */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var settings = getSettings_();

    var pinResult = checkPin_(settings, req.pin);
    if (pinResult === 'LOCKED') {
      out = { ok: false, error: 'SERVER', message: 'PIN 오류가 너무 많아요. 10분 뒤에 다시 시도해 주세요.' };
    } else if (pinResult !== 'OK') {
      out = { ok: false, error: 'PIN', message: 'PIN이 맞지 않아요.' };
    } else {
      out = { ok: true, data: route_(req, settings) };
    }
  } catch (err) {
    console.error(err && err.stack || err);
    out = err && err.userMessage
      ? { ok: false, error: 'INPUT', message: err.userMessage }   // 사용자가 고칠 수 있는 문제 (안내 글 그대로)
      : { ok: false, error: 'SERVER', message: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' };
  }
  return json_(out);
}

/** 브라우저로 웹앱 주소를 직접 열면 보이는 확인용 응답 (데이터는 없음) */
function doGet() {
  return json_({ ok: true, data: { message: '업무 도우미 서버가 켜져 있어요.' } });
}

function route_(req, settings) {
  switch (req.action) {
    case 'dashboard':
      return getDashboard_(settings);
    case 'checks':
      var date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.date || '')) ? String(req.date) : getToday_().date;
      return { date: date, checks: readChecks_(date) };
    case 'toggleCheck':
      return toggleCheck_(req);
    case 'duties':
      return getDuties_(settings);
    case 'cert':
      return getCertData_(settings);
    case 'certSubmit':
      return certSubmit_(req, settings);
    default:
      throw new Error('알 수 없는 action: ' + req.action);
  }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


// ===================== dashboard =====================

function getDashboard_(settings) {
  var data = {
    title: settings.SCHOOL_TITLE || '업무 도우미',
    today: getToday_()
  };
  // 각 항목은 따로 실패할 수 있게: 하나가 실패해도 나머지는 정상 응답 (실패한 칸은 null)
  var plan = safe_(function () { return readPlan_(settings, data.today.date); }, null);
  // 체크 상태 읽기가 실패해도 일정은 보이게 (체크는 모두 해제로)
  var checks = safe_(function () { return readChecks_(data.today.date); }, {});
  data.todayEvents = plan ? safe_(function () { return getTodayEvents_(plan, data.today.date, checks); }, null) : null;
  data.upcoming = plan ? safe_(function () { return getUpcoming_(plan, data.today.date, settings); }, null) : null;
  // 이번 주 안내: 달력형일 때만 (없으면 null → 화면에서 숨김)
  data.weekNotes = plan && isPlanCalendar_(settings) ? safe_(function () { return getWeekNotes_(plan, data.today.date); }, null) : null;
  data.meal = safe_(function () { return getMeal_(data.today.date); }, { error: true });
  data.weather = safe_(function () { return getWeather_(settings); }, { error: true });
  data.air = safe_(function () { return getAir_(settings); }, { error: true });
  data.links = safe_(function () { return getLinks_(); }, null);
  return data;
}

/** fn을 실행하고, 실패하면 로그만 남기고 fallback을 돌려줘요. */
function safe_(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    console.error(err && err.stack || err);
    return fallback;
  }
}


// ===================== 오늘 날짜 (한국 시간) =====================

function getToday_() {
  var ymd = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  var p = ymd.split('-').map(Number);
  // 요일은 날짜 숫자만으로 계산 (서버 시간대에 흔들리지 않게)
  var dow = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  return { date: ymd, year: p[0], month: p[1], day: p[2], weekday: WEEKDAYS[dow] };
}


// ===================== 설정 탭 =====================

/** 설정 탭(A열 키, B열 값)을 { 키: 값 } 으로 읽어요. 값은 화면에 보이는 글자 그대로. */
function getSettings_() {
  var sh = SpreadsheetApp.getActive().getSheetByName(TAB.SETTINGS);
  if (!sh) throw new Error("'" + TAB.SETTINGS + "' 탭이 없어요.");
  var rows = sh.getDataRange().getDisplayValues();
  var map = {};
  rows.forEach(function (r) {
    var key = String(r[0] || '').trim();
    if (!key || key === '키') return;
    map[key] = String(r[1] || '').trim();
  });
  return map;
}


// ===================== PIN 확인 =====================

/** 'OK' | 'WRONG' | 'LOCKED' */
function checkPin_(settings, pin) {
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('pinFails') || 0);
  if (fails >= PIN_FAIL_LIMIT) return 'LOCKED';

  var real = String(settings.PIN || '').trim();
  var given = String(pin === undefined || pin === null ? '' : pin).trim();

  // 설정에 PIN이 비어 있으면 아무도 못 들어오게 (안전한 쪽으로)
  if (real && given && real === given) return 'OK';

  // 실패 횟수 기록 (10분 창)
  cache.put('pinFails', String(fails + 1), PIN_FAIL_WINDOW_SEC);
  return 'WRONG';
}


// ===================== 링크관리 탭 =====================

// 시트에서 줄을 정리하는 순서 (화면 표시 순서는 위의 CATEGORY_ORDER)
var LINK_SHEET_ORDER = ['업무 계획', '업무 도구', '편의 자료', '시설 예약', '자주 쓰는 사이트'];

/** 시트 메뉴 (메뉴는 시트에서 도는 거라 저장만 하면 돼요. 웹앱 재배포 필요 없음) */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('🏫 업무 도우미')
    .addItem('링크관리 분류별로 정리', 'sortLinks')
    .addSeparator()
    .addItem('📜 이수현황 탭 다시 그리기', 'certRedrawStatus')
    .addToUi();
}

/**
 * 메뉴: 링크관리 탭 줄을 분류(LINK_SHEET_ORDER, 그 외 분류는 뒤에) → 순서 숫자 → 원래 줄 순서로 정렬
 * 빈 줄은 맨 아래로. 정리 후 링크 캐시를 비워서 대시보드에 바로 반영돼요.
 */
function sortLinks() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(TAB.LINKS);
  if (!sh || sh.getLastRow() < 3) return;
  var lastCol = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var ci = head.indexOf('분류'), ni = head.indexOf('이름'), oi = head.indexOf('순서');
  if (ci < 0) { ss.toast("1행에 '분류' 머리글이 없어요.", '🏫 링크관리', 6); return; }

  var rng = sh.getRange(2, 1, sh.getLastRow() - 1, lastCol);
  var vals = rng.getValues(), forms = rng.getFormulas(), notes = rng.getNotes();
  var seen = [];
  var rows = vals.map(function (v, i) {
    var cat = String(v[ci]).trim();
    var empty = !cat && (ni < 0 || !String(v[ni]).trim());
    var k = LINK_SHEET_ORDER.indexOf(cat);
    if (k < 0 && cat) { if (seen.indexOf(cat) < 0) seen.push(cat); k = 100 + seen.indexOf(cat); }
    var ord = oi < 0 || v[oi] === '' || isNaN(Number(v[oi])) ? 9999 : Number(v[oi]);
    return { i: i, k: empty ? 9999 : k, ord: ord };
  });
  rows.sort(function (a, b) { return a.k - b.k || a.ord - b.ord || a.i - b.i; });
  if (rows.every(function (r, j) { return r.i === j; })) {
    ss.toast('이미 분류별로 정리되어 있어요 ✅', '🏫 링크관리', 4);
    return;
  }
  rng.setValues(rows.map(function (r) {
    return vals[r.i].map(function (v, c) { return forms[r.i][c] || v; });   // 수식은 수식 그대로
  }));
  rng.setNotes(rows.map(function (r) { return notes[r.i]; }));
  CacheService.getScriptCache().remove('links');
  ss.toast('분류 → 순서대로 정리했어요 ✅ 대시보드에도 바로 반영돼요.', '🏫 링크관리', 5);
}

/**
 * [{ category, items: [{ name, url, icon, desc }] }]
 * - 표시가 FALSE면 숨김
 * - 분류는 CATEGORY_ORDER 순서, 그 외는 뒤에
 * - 분류 안에서는 '순서' 숫자 → 시트 줄 순서
 */
function getLinks_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('links');
  if (hit) return JSON.parse(hit);

  var sh = SpreadsheetApp.getActive().getSheetByName(TAB.LINKS);
  if (!sh) throw new Error("'" + TAB.LINKS + "' 탭이 없어요.");
  var rows = readTable_(sh);

  var groups = {};      // 분류 → 카드 배열
  var firstSeen = [];   // 분류가 처음 나온 순서

  rows.forEach(function (r, i) {
    var name = String(r['이름'] || '').trim();
    var url = String(r['주소'] || '').trim();
    if (!name || !url) return;
    if (isFalse_(r['표시'])) return;

    var cat = String(r['분류'] || '').trim() || '기타';
    if (!groups[cat]) { groups[cat] = []; firstSeen.push(cat); }

    var order = Number(r['순서']);
    groups[cat].push({
      name: name,
      url: url,
      icon: String(r['아이콘'] || '').trim() || '🔗',
      desc: String(r['설명'] || '').trim(),
      _order: isFinite(order) && String(r['순서']).trim() !== '' ? order : 9999,
      _row: i
    });
  });

  var cats = firstSeen.slice().sort(function (a, b) {
    var ia = CATEGORY_ORDER.indexOf(a), ib = CATEGORY_ORDER.indexOf(b);
    if (ia < 0) ia = 100 + firstSeen.indexOf(a);
    if (ib < 0) ib = 100 + firstSeen.indexOf(b);
    return ia - ib;
  });

  var result = cats.map(function (cat) {
    var items = groups[cat].sort(function (a, b) { return (a._order - b._order) || (a._row - b._row); });
    return {
      category: cat,
      items: items.map(function (it) { return { name: it.name, url: it.url, icon: it.icon, desc: it.desc }; })
    };
  });

  cache.put('links', JSON.stringify(result), CACHE_SEC.LINKS);
  return result;
}


// ===================== 업무분장·내선번호 =====================

/**
 * '업무분장' 탭 → 부서별 사람 목록
 * 헤더: 부서 | 직(학년) | 내선 | 성명 | 보직 | 업무 | 특별실 | 순서
 * - 업무는 쉼표로 나눠요. 단, 괄호 안 쉼표는 나누지 않아요. 예) 계기교육(독도교육,통일교육 등)
 * - 부서 순서는 시트에 처음 나온 순서, 사람 순서는 '순서' 숫자 → 시트 줄 순서
 * - 머리말은 설정 탭의 DUTY_TITLE
 * - 성명이 비어 있어도 직(학년)이 있으면 '성함 미정'으로 보여요
 */
function getDuties_(settings) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('duties');
  if (hit) return JSON.parse(hit);

  var sh = SpreadsheetApp.getActive().getSheetByName(TAB.DUTIES);
  if (!sh) throw new Error("'" + TAB.DUTIES + "' 탭이 없어요.");
  var rows = readTable_(sh, true);

  var groups = {}, firstSeen = [];
  rows.forEach(function (r, i) {
    var d = r._display;
    var name = String(d['성명'] || '').trim();
    var role = String(d['직(학년)'] || '').trim();
    if (!name && !role) return;   // 성명만 빈 줄(예: 성함 미정)은 자리 그대로 보여 줘요
    var dept = String(d['부서'] || '').trim() || '기타';
    if (!groups[dept]) { groups[dept] = []; firstSeen.push(dept); }
    var order = Number(r['순서']);
    groups[dept].push({
      role: role,
      ext: String(d['내선'] || '').trim(),
      name: name,
      title: String(d['보직'] || '').trim(),
      tasks: splitTop_(d['업무']),
      rooms: splitTop_(d['특별실']),
      _order: isFinite(order) && String(r['순서']).trim() !== '' ? order : 9999,
      _row: i
    });
  });

  var result = {
    title: settings.DUTY_TITLE || '업무분장표',
    groups: firstSeen.map(function (dept) {
      return {
        name: dept,
        people: groups[dept]
          .sort(function (a, b) { return (a._order - b._order) || (a._row - b._row); })
          .map(function (p) { delete p._order; delete p._row; return p; })
      };
    })
  };
  cache.put('duties', JSON.stringify(result), CACHE_SEC.DUTIES);
  return result;
}

/** 쉼표·줄바꿈으로 나누되 괄호 안 쉼표는 그대로 두기 */
function splitTop_(text) {
  var s = String(text || ''), out = [], buf = '', depth = 0;
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === '(' || ch === '（') depth++;
    if ((ch === ')' || ch === '）') && depth > 0) depth--;
    if ((ch === ',' || ch === '\n') && depth === 0) { if (buf.trim()) out.push(buf.trim()); buf = ''; continue; }
    buf += ch;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/** ▶ 업무분장 탭이 잘 읽히는지 로그로 확인 */
function testDuties() {
  CacheService.getScriptCache().remove('duties');
  var data = getDuties_(getSettings_());
  console.log(data.title);
  data.groups.forEach(function (g) {
    console.log('[' + g.name + '] ' + g.people.map(function (p) { return p.role + ' ' + p.name + '(' + (p.ext || '-') + ') 업무 ' + p.tasks.length + '개'; }).join(' / '));
  });
}


// ===================== 계획 시트 (일정) =====================

var PLAN_HEADERS = ['시작일', '종료일', '시간', '내용', '대상', '구분', '중요', '담당'];

/** 설정에 PLAN_SHEET_ID가 있으면 그 시트의 PLAN_SHEET_TAB 탭, 없으면 이 파일의 '테스트계획' 탭 */
function getPlanSheet_(settings) {
  var raw = String(settings.PLAN_SHEET_ID || '').trim();
  if (!raw) {
    var test = SpreadsheetApp.getActive().getSheetByName(TAB.TEST_PLAN);
    if (!test) throw new Error("'" + TAB.TEST_PLAN + "' 탭이 없어요.");
    return test;
  }
  // 시트 주소 전체를 붙여넣어도 ID만 뽑아서 쓰기
  var m = raw.match(/\/d\/([a-zA-Z0-9_-]+)/);
  var id = m ? m[1] : raw;
  var tabName = String(settings.PLAN_SHEET_TAB || '').trim() || '계획';
  var sh = SpreadsheetApp.openById(id).getSheetByName(tabName);
  if (!sh) throw new Error("계획 시트에 '" + tabName + "' 탭이 없어요.");
  return sh;
}

/** 설정 PLAN_FORMAT이 '달력'이면 달력형, 아니면 표 형식으로 읽어요. */
function readPlan_(settings, today) {
  return isPlanCalendar_(settings)
    ? readCalendarPlan_(settings, today || getToday_().date)
    : readTablePlan_(settings);
}

/**
 * 표 형식 계획 시트를 읽어서 일정 배열로 만들어요.
 * - 시작일이 날짜가 아닌 줄(빈 줄, 메모 줄)은 건너뛰기
 * - 종료일이 비거나 시작일보다 앞이면 하루짜리
 */
function readTablePlan_(settings) {
  var sh = getPlanSheet_(settings);
  var tz = sh.getParent().getSpreadsheetTimeZone() || TZ;
  var rows = readTable_(sh, true);
  var out = [];
  rows.forEach(function (r) {
    var start = toYmd_(r['시작일'], tz);
    if (!start) return;
    var end = toYmd_(r['종료일'], tz);
    if (!end || end < start) end = start;
    var content = String(r['내용'] || '').trim();
    if (!content) return;
    // 시간은 '보이는 글자'로 읽어요 (시트의 시간 값은 1899년 날짜가 붙어 와서 몇 분씩 어긋나는 문제가 있어요)
    var time = normalizeTime_(r._display['시간']);
    out.push({
      key: makeKey_(start, content, time),
      startDate: start,
      endDate: end,
      time: time,
      content: content,
      target: String(r['대상'] || '').trim(),
      category: String(r['구분'] || '').trim(),
      important: isTrue_(r['중요']),
      owner: String(r['담당'] || '').trim()
    });
  });
  return out;
}

/** 오늘 일정: 시작일 ≤ 오늘 ≤ 종료일. 시간 없는 건 위로, 나머지는 시간순 */
function getTodayEvents_(plan, today, checks) {
  checks = checks || {};
  var list = plan.filter(function (e) { return e.startDate <= today && today <= e.endDate; });
  // 달력형: 주요학사일정(major)과 달력 칸에 같은 일정이 있으면 하나만 (구분 라벨은 주요학사일정 것을 빌려요)
  var majors = list.filter(function (e) { return e.major; });
  list = list.filter(function (e) {
    if (e.major) return true;
    var m = majors.filter(function (x) { return sameEvent_(x.content, e.content); })[0];
    if (m) { m.hidden = true; if (!e.category) e.category = m.category; }
    return true;
  }).filter(function (e) { return !e.hidden; });
  majors.forEach(function (m) { delete m.hidden; });
  return list
    .sort(function (a, b) { return timeSortKey_(a.time) - timeSortKey_(b.time); })
    .map(function (e) {
      return {
        key: e.key, startDate: e.startDate, endDate: e.endDate, time: e.time,
        content: e.content, target: e.target, category: e.category, owner: e.owner,
        checked: !!checks[e.key]
      };
    });
}

/** 다가오는 중요 일정: 중요=TRUE, 시작일이 내일 ~ UPCOMING_DAYS일 뒤, 가까운 순 UPCOMING_COUNT개 */
function getUpcoming_(plan, today, settings) {
  var days = toPositiveInt_(settings.UPCOMING_DAYS, 30);
  var count = toPositiveInt_(settings.UPCOMING_COUNT, 5);
  return plan
    .filter(function (e) {
      if (!e.important) return false;
      var d = diffDays_(today, e.startDate);
      return d >= 1 && d <= days;
    })
    .sort(function (a, b) {
      return (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0) ||
             (timeSortKey_(a.time) - timeSortKey_(b.time));
    })
    .slice(0, count)
    .map(function (e) {
      return {
        date: e.startDate, endDate: e.endDate, time: e.time,
        content: e.content, category: e.category,
        dday: diffDays_(today, e.startDate),
        weekday: weekdayOf_(e.startDate)
      };
    });
}

// ----- 날짜·시간 도우미 -----

/** 셀 값 → 'yyyy-MM-dd' (날짜가 아니면 '') */
function toYmd_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz || TZ, 'yyyy-MM-dd');
  }
  var s = String(v === null || v === undefined ? '' : v).trim();
  // 2027-03-02 / 2027.3.2 / 2027. 3. 2. / 2027/3/2
  var m = s.match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/);
  if (!m) return '';
  var y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return y + '-' + pad2_(mo) + '-' + pad2_(d);
}

/** '9:00' → '09:00', '오후 2:30' → '14:30', 그 외 글자('3교시' 등)는 그대로 */
function normalizeTime_(s) {
  s = String(s || '').trim();
  if (!s) return '';
  var m = s.match(/^(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(오전|오후|AM|PM)?$/i);
  if (!m) return s;
  var h = +m[2], ap = (m[1] || m[4] || '').toUpperCase();
  if ((ap === '오후' || ap === 'PM') && h < 12) h += 12;
  if ((ap === '오전' || ap === 'AM') && h === 12) h = 0;
  return pad2_(h) + ':' + m[3];
}

/** 정렬용 숫자: 시간 없음 → 맨 위(-1), 'HH:mm'으로 시작 → 분, 알아볼 수 없는 글자 → 맨 아래 */
function timeSortKey_(t) {
  if (!t) return -1;
  var m = String(t).match(/^(\d{1,2}):(\d{2})/);
  return m ? (+m[1]) * 60 + (+m[2]) : 24 * 60;
}

/** 두 'yyyy-MM-dd' 사이 날짜 수 (b - a) */
function diffDays_(a, b) {
  var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

function weekdayOf_(ymd) {
  var p = ymd.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()];
}

function addDaysYmd_(ymd, n) {
  var p = ymd.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function toPositiveInt_(v, def) {
  var n = parseInt(v, 10);
  return n > 0 ? n : def;
}

/** 체크 키: 시작일|내용|시간 을 해시(짧은 지문)로. 같은 일정이면 항상 같은 키 */
function makeKey_(start, content, time) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, start + '|' + content + '|' + time, Utilities.Charset.UTF_8);
  return bytes.slice(0, 8).map(function (b) { return ((b + 256) % 256).toString(16); })
    .map(function (h) { return h.length < 2 ? '0' + h : h; }).join('');
}

/** 체크박스(true)나 'TRUE', 'O', '✔' 같은 표시면 true */
function isTrue_(v) {
  if (v === true) return true;
  var s = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
  return ['TRUE', 'O', 'Y', 'YES', '1', 'V', '✔', '✓', '○', '●', '중요'].indexOf(s) > -1;
}


// ===================== 급식 (나이스 교육정보 개방 포털) =====================
// 스크립트 속성: NEIS_KEY(인증키), OFFICE_CODE(시도교육청 코드), SCHOOL_CODE(학교 코드)
//
// TODO: 확인 필요 — 아래 주소·파라미터·응답 이름은 나이스 포털 문서 기준으로 작성했어요.
//   확인 방법: open.neis.go.kr → 데이터셋 → '급식식단정보' / '학교기본정보' → 'Open API' 탭의
//   요청인자·출력값 표와 비교, 또는 편집기에서 testMeal() 실행 후 [원본 응답] 로그 확인.
//   - 공통: https://open.neis.go.kr/hub/{서비스}?KEY=..&Type=json&pIndex=1&pSize=..
//   - 응답: { 서비스이름: [ {head:[{list_total_count}, {RESULT:{CODE,MESSAGE}}]}, {row:[...]} ] }
//   - 데이터 없음: { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } }

var NEIS_BASE = 'https://open.neis.go.kr/hub/';

/** 나이스 API 호출 → row 배열 (데이터 없으면 빈 배열, 오류면 throw) */
function neisFetch_(service, params) {
  var key = PropertiesService.getScriptProperties().getProperty('NEIS_KEY');
  if (!key) throw new Error("스크립트 속성 'NEIS_KEY'가 없어요.");
  var q = Object.assign({ KEY: key, Type: 'json', pIndex: 1, pSize: 100 }, params);
  var url = NEIS_BASE + service + '?' + Object.keys(q).map(function (k) {
    return k + '=' + encodeURIComponent(q[k]);
  }).join('&');

  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('나이스 응답 코드 ' + res.getResponseCode());
  var json = JSON.parse(res.getContentText());

  // 데이터 없음 / 오류는 맨 위 RESULT로 와요
  if (json.RESULT) {
    if (json.RESULT.CODE === 'INFO-200') return [];
    throw new Error('나이스 오류 ' + json.RESULT.CODE + ': ' + json.RESULT.MESSAGE);
  }
  var body = json[service];
  if (!body) throw new Error('나이스 응답 모양이 예상과 달라요: ' + res.getContentText().slice(0, 200));
  var head = (body[0] && body[0].head) || [];
  head.forEach(function (h) {
    if (h.RESULT && h.RESULT.CODE !== 'INFO-000') throw new Error('나이스 오류 ' + h.RESULT.CODE + ': ' + h.RESULT.MESSAGE);
  });
  return (body[1] && body[1].row) || [];
}

/**
 * 오늘 급식
 * → { type:'중식', items:['현미밥', ...], calorie:'642.3 Kcal' } 또는 { empty:true }
 * 캐시 1시간 (날짜별). 오류는 캐시하지 않아요.
 */
function getMeal_(date) {
  var cache = CacheService.getScriptCache();
  var ck = 'meal_' + date;
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);

  var props = PropertiesService.getScriptProperties();
  var office = props.getProperty('OFFICE_CODE');
  var school = props.getProperty('SCHOOL_CODE');
  if (!office || !school) throw new Error("스크립트 속성 'OFFICE_CODE', 'SCHOOL_CODE'가 없어요. findSchoolCode()를 먼저 실행하세요.");

  var rows = neisFetch_('mealServiceDietInfo', {
    ATPT_OFCDC_SC_CODE: office,
    SD_SCHUL_CODE: school,
    MLSV_YMD: date.replace(/-/g, '')       // 20261130
  });

  var result;
  if (!rows.length) {
    result = { empty: true };              // 주말·방학·휴업일
  } else {
    // 조식(1)·중식(2)·석식(3)이 있을 수 있어요. 초등은 보통 중식만 → 중식 우선
    var row = rows.filter(function (r) { return String(r.MMEAL_SC_CODE) === '2'; })[0] || rows[0];
    var items = parseMenu_(row.DDISH_NM);
    result = items.length
      ? { type: String(row.MMEAL_SC_NM || '중식'), items: items, calorie: String(row.CAL_INFO || '').trim() }
      : { empty: true };
  }
  cache.put(ck, JSON.stringify(result), CACHE_SEC.MEAL);
  return result;
}

/**
 * '현미밥<br/>쇠고기미역국 (5.6.16)<br/>깍두기9.13.' → ['현미밥', '쇠고기미역국', '깍두기']
 * - <br/> 로 나누기
 * - 알레르기 번호 지우기: 끝의 (5.6.16) 또는 5.6.16.
 */
function parseMenu_(s) {
  return String(s || '')
    .split(/<br\s*\/?>/i)
    .map(function (x) {
      return x
        .replace(/\s*\(\s*\d{1,2}(?:\s*\.\s*\d{1,2})*\s*\.?\s*\)\s*$/, '') // (5.6.16)
        .replace(/\s*(?:\d{1,2}\.)+\d{0,2}\s*$/, '')                      // 5.6.16.  /  9.
        .replace(/\s+/g, ' ')
        .trim();
    })
    .filter(function (x) { return x; });
}

/**
 * ▶ 1회용: 고현초등학교 코드 찾기
 *   '고현초등학교'는 다른 지역(거제 등)에도 있을 수 있어서, 주소에 '남해'가 들어간 학교를 골라요.
 *   로그에 나온 값을 프로젝트 설정 > 스크립트 속성에 직접 저장하세요.
 */
function findSchoolCode() {
  var rows = neisFetch_('schoolInfo', { SCHUL_NM: '고현초등학교' });
  console.log('검색 결과 ' + rows.length + '곳');
  rows.forEach(function (r) {
    // TODO: 확인 필요 — 주소 필드 이름 ORG_RDNMA(도로명주소)
    console.log('- ' + r.SCHUL_NM + ' | ' + r.ATPT_OFCDC_SC_NM + ' | ' + r.ORG_RDNMA +
      ' | OFFICE_CODE=' + r.ATPT_OFCDC_SC_CODE + ', SCHOOL_CODE=' + r.SD_SCHUL_CODE);
  });
  var pick = rows.filter(function (r) { return String(r.ORG_RDNMA || '').indexOf('남해') > -1; });
  if (pick.length === 1) {
    console.log('\n✅ 남해 고현초를 찾았어요. 스크립트 속성에 아래 두 개를 저장하세요.\n' +
      '   OFFICE_CODE = ' + pick[0].ATPT_OFCDC_SC_CODE + '\n' +
      '   SCHOOL_CODE = ' + pick[0].SD_SCHUL_CODE);
  } else {
    console.log('\n⚠️ 주소에 "남해"가 들어간 학교가 ' + pick.length + '곳이에요. 위 목록에서 직접 골라 주세요.');
  }
}

/**
 * ▶ 급식 확인용. 날짜를 바꿔서 시험할 수 있어요: testMeal('2026-11-27')
 *   (편집기 ▶ 버튼으로 실행하면 오늘 날짜로)
 */
function testMeal(date) {
  date = typeof date === 'string' ? date : getToday_().date;
  var props = PropertiesService.getScriptProperties();
  var rows = neisFetch_('mealServiceDietInfo', {
    ATPT_OFCDC_SC_CODE: props.getProperty('OFFICE_CODE'),
    SD_SCHUL_CODE: props.getProperty('SCHOOL_CODE'),
    MLSV_YMD: date.replace(/-/g, '')
  });
  console.log('[원본 응답] ' + date + ' → ' + rows.length + '건\n' + JSON.stringify(rows, null, 2));
  CacheService.getScriptCache().remove('meal_' + date);
  console.log('[정리 결과]\n' + JSON.stringify(getMeal_(date), null, 2));
}


// ===================== 날씨 (기상청 단기예보, 공공데이터포털) =====================
// 스크립트 속성: DATA_GO_KR_KEY (공공데이터포털 인증키, Encoding/Decoding 어느 쪽이든 OK)
//
// TODO: 확인 필요 — 주소·파라미터·응답 이름은 공공데이터포털 '기상청_단기예보 ((구)_동네예보) 조회서비스'
//   활용가이드 기준이에요. 확인 방법: data.go.kr → 마이페이지 → 활용신청 현황 → 해당 API → '미리보기'
//   또는 편집기에서 testWeather() 실행 후 [원본] 로그 확인.
//   - 단기예보 getVilageFcst: 하루 8번 발표(02,05,08,11,14,17,20,23시), 발표 10분 뒤부터 제공
//       TMP 기온, SKY 하늘(1맑음 3구름많음 4흐림), PTY 강수형태(0없음 1비 2비/눈 3눈 4소나기),
//       POP 강수확률, TMN 최저(06시), TMX 최고(15시)
//   - 초단기실황 getUltraSrtNcst: 매시 정각 관측, 10~40분 뒤 제공 → 늦으면 한 시간 전 자료로 다시 요청
//       T1H 현재기온, PTY 강수형태(0없음 1비 2비/눈 3눈 5빗방울 6빗방울눈날림 7눈날림)

var KMA_BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/';
var SKY_NAME = { '1': '맑음', '3': '구름많음', '4': '흐림' };
var PTY_NAME = { '0': '없음', '1': '비', '2': '비/눈', '3': '눈', '4': '소나기', '5': '빗방울', '6': '빗방울눈날림', '7': '눈날림' };
var VILAGE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23];

/** 공공데이터포털 인증키: '%'가 들어 있으면 이미 인코딩된 키 → 그대로, 아니면 인코딩 */
function dataGoKrKey_() {
  var key = PropertiesService.getScriptProperties().getProperty('DATA_GO_KR_KEY');
  if (!key) throw new Error("스크립트 속성 'DATA_GO_KR_KEY'가 없어요.");
  key = key.trim();
  return key.indexOf('%') > -1 ? key : encodeURIComponent(key);
}

/** 공공데이터포털 호출 → items 배열 (데이터 없음은 빈 배열) */
function dataGoKrFetch_(url, params) {
  var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
  var res = UrlFetchApp.fetch(url + '?serviceKey=' + dataGoKrKey_() + '&' + q, { muteHttpExceptions: true });
  var text = res.getContentText();
  // 인증키 오류 등은 JSON을 요청해도 XML로 오는 경우가 있어요
  if (/^\s*</.test(text)) {
    var msg = (text.match(/<returnAuthMsg>([^<]*)/) || text.match(/<resultMsg>([^<]*)/) || [])[1] || text.slice(0, 120);
    throw new Error('공공데이터포털 오류: ' + msg);
  }
  if (res.getResponseCode() !== 200) throw new Error('공공데이터포털 응답 코드 ' + res.getResponseCode());
  var json = JSON.parse(text);
  var header = json.response && json.response.header;
  if (!header) throw new Error('응답 모양이 예상과 달라요: ' + text.slice(0, 200));
  if (header.resultCode === '03') return [];                       // NO_DATA
  if (header.resultCode !== '00') throw new Error('공공데이터포털 오류 ' + header.resultCode + ': ' + header.resultMsg);
  var items = json.response.body && json.response.body.items;
  // 기상청은 items.item, 에어코리아는 items 가 바로 배열
  return (items && (Array.isArray(items) ? items : items.item)) || [];
}

/** 위경도 → 기상청 격자(nx, ny). 기상청 공식 변환식(LCC) */
function latLonToGrid_(lat, lon) {
  var RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  var D = Math.PI / 180.0, re = RE / GRID, s1 = SLAT1 * D, s2 = SLAT2 * D, olon = OLON * D, olat = OLAT * D;
  var sn = Math.log(Math.cos(s1) / Math.cos(s2)) /
           Math.log(Math.tan(Math.PI * 0.25 + s2 * 0.5) / Math.tan(Math.PI * 0.25 + s1 * 0.5));
  var sf = Math.pow(Math.tan(Math.PI * 0.25 + s1 * 0.5), sn) * Math.cos(s1) / sn;
  var ro = re * sf / Math.pow(Math.tan(Math.PI * 0.25 + olat * 0.5), sn);
  var ra = re * sf / Math.pow(Math.tan(Math.PI * 0.25 + lat * D * 0.5), sn);
  var theta = lon * D - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return { nx: Math.floor(ra * Math.sin(theta) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5) };
}

function gridFromSettings_(settings) {
  var lat = parseFloat(settings.LAT), lon = parseFloat(settings.LON);
  if (!isFinite(lat) || !isFinite(lon)) throw new Error("설정 탭의 LAT, LON이 숫자가 아니에요.");
  return latLonToGrid_(lat, lon);
}

/** 한국 시간 Date → { date:'20261130', hour:14, min:5 } */
function kstParts_(d) {
  return {
    date: Utilities.formatDate(d, TZ, 'yyyyMMdd'),
    hour: +Utilities.formatDate(d, TZ, 'H'),
    min: +Utilities.formatDate(d, TZ, 'm')
  };
}

/**
 * 단기예보의 '가장 최근 발표 시각' 후보들 (최신 → 이전 순)
 * 발표 10분 뒤부터 제공 → 14:05라면 14시 발표는 아직, 11시 발표가 최신
 */
function vilageBaseCandidates_(now) {
  var out = [];
  var t = new Date(now.getTime() - 10 * 60 * 1000);   // 10분 여유
  for (var i = 0; i < 3; i++) {
    var p = kstParts_(t);
    var h = -1;
    for (var j = VILAGE_HOURS.length - 1; j >= 0; j--) if (VILAGE_HOURS[j] <= p.hour) { h = VILAGE_HOURS[j]; break; }
    if (h < 0) { // 00:00~02:09 → 어제 23시
      t = new Date(t.getTime() - (p.hour + 1) * 3600 * 1000);
      continue;
    }
    out.push({ base_date: p.date, base_time: pad2_(h) + '00' });
    // 다음 후보: 이 발표 시각 1분 전으로 이동
    t = new Date(t.getTime() - ((p.hour - h) * 60 + p.min + 1) * 60 * 1000);
  }
  return out;
}

/** 초단기실황 발표 시각 후보 (매시 정각, 최신 → 이전 순) */
function ncstBaseCandidates_(now) {
  var out = [];
  for (var i = 0; i < 3; i++) {
    var p = kstParts_(new Date(now.getTime() - (10 * 60 * 1000) - i * 3600 * 1000));
    out.push({ base_date: p.date, base_time: pad2_(p.hour) + '00' });
  }
  return out;
}

/** 후보 발표 시각을 차례로 시도해서 자료가 있는 첫 결과 */
function fetchWithBases_(service, grid, bases, rows) {
  for (var i = 0; i < bases.length; i++) {
    var items = dataGoKrFetch_(KMA_BASE + service, {
      pageNo: 1, numOfRows: rows, dataType: 'JSON',
      base_date: bases[i].base_date, base_time: bases[i].base_time, nx: grid.nx, ny: grid.ny
    });
    if (items.length) return { base: bases[i], items: items };
  }
  throw new Error(service + ': 최근 발표 자료가 없어요.');
}

/**
 * 오늘 최저·최고: 오늘 02시 발표(없으면 어제 23시 발표)에 오늘 06시 TMN, 15시 TMX가 들어 있어요.
 * (최신 발표만 보면 오후에는 오늘 최저가 빠져 있어서 따로 가져와요) 날짜별 6시간 캐시.
 */
function getTodayMinMax_(grid, today) {
  var cache = CacheService.getScriptCache();
  var ck = 'minmax_' + today;
  var hit = cache.get(ck);
  if (hit) return JSON.parse(hit);

  var ymd = today.replace(/-/g, '');
  var y = addDaysYmd_(today, -1).replace(/-/g, '');
  var r = fetchWithBases_('getVilageFcst', grid,
    [{ base_date: ymd, base_time: '0200' }, { base_date: y, base_time: '2300' }], 1000);
  var out = { min: null, max: null };
  r.items.forEach(function (it) {
    if (it.fcstDate !== ymd) return;
    if (it.category === 'TMN') out.min = Math.round(parseFloat(it.fcstValue));
    if (it.category === 'TMX') out.max = Math.round(parseFloat(it.fcstValue));
  });
  if (out.min !== null && out.max !== null) cache.put(ck, JSON.stringify(out), 6 * 3600);
  return out;
}

/**
 * 날씨 → { temp, sky, pty, max, min, pop, base }
 * - temp, pty: 초단기실황(지금 관측값)
 * - sky: 최신 단기예보의 '지금 시각' 예보 (실황에는 하늘 상태가 없어요)
 * - pop: 최신 단기예보에서 오늘 남은 시간 중 가장 높은 강수확률
 */
function getWeather_(settings) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('weather');
  if (hit) return JSON.parse(hit);

  var grid = gridFromSettings_(settings);
  var now = new Date();
  var nowP = kstParts_(now);
  var today = getToday_().date;
  var ymd = today.replace(/-/g, '');

  // 1) 지금 관측값
  var ncst = fetchWithBases_('getUltraSrtNcst', grid, ncstBaseCandidates_(now), 20);
  var obs = {};
  ncst.items.forEach(function (it) { obs[it.category] = it.obsrValue; });

  // 2) 최신 단기예보
  var fc = fetchWithBases_('getVilageFcst', grid, vilageBaseCandidates_(now), 1000);
  var byTime = {};   // 'yyyyMMddHH00' → { SKY, PTY, POP, TMP, ... }
  fc.items.forEach(function (it) {
    var k = it.fcstDate + it.fcstTime;
    (byTime[k] = byTime[k] || {})[it.category] = it.fcstValue;
  });
  var times = Object.keys(byTime).sort();
  var nowKey = nowP.date + pad2_(nowP.hour) + '00';
  var cur = times.filter(function (k) { return k >= nowKey; })[0] || times[times.length - 1];
  var curF = byTime[cur] || {};

  var pop = 0;
  times.forEach(function (k) {
    if (k.slice(0, 8) === ymd && k >= nowKey && byTime[k].POP !== undefined) pop = Math.max(pop, +byTime[k].POP);
  });

  // 3) 오늘 최저·최고 (최신 예보에 있으면 그걸로, 없으면 02시 발표에서)
  var mm = { min: null, max: null };
  fc.items.forEach(function (it) {
    if (it.fcstDate !== ymd) return;
    if (it.category === 'TMN') mm.min = Math.round(parseFloat(it.fcstValue));
    if (it.category === 'TMX') mm.max = Math.round(parseFloat(it.fcstValue));
  });
  if (mm.min === null || mm.max === null) {
    var mm2 = safe_(function () { return getTodayMinMax_(grid, today); }, { min: null, max: null });
    if (mm.min === null) mm.min = mm2.min;
    if (mm.max === null) mm.max = mm2.max;
  }

  var ptyCode = obs.PTY !== undefined ? String(obs.PTY) : String(curF.PTY || '0');
  var temp = obs.T1H !== undefined ? parseFloat(obs.T1H) : parseFloat(curF.TMP);
  var result = {
    temp: isFinite(temp) ? Math.round(temp) : null,
    sky: SKY_NAME[String(curF.SKY)] || '',
    pty: PTY_NAME[ptyCode] || '없음',
    max: mm.max,
    min: mm.min,
    pop: pop,
    base: fc.base.base_date + ' ' + fc.base.base_time
  };
  cache.put('weather', JSON.stringify(result), CACHE_SEC.WEATHER);
  return result;
}


// ===================== 미세먼지 (에어코리아, 공공데이터포털) =====================
// TODO: 확인 필요 — '한국환경공단_에어코리아_대기오염정보' 활용가이드 기준.
//   - 측정소별 실시간 getMsrstnAcctoRltmMesureDnsty: stationName, dataTerm=DAILY, ver=1.0(PM2.5 포함)
//     응답 items: [{ dataTime:'2026-11-30 14:00', pm10Value:'42', pm25Value:'18', ... }] (최신이 앞)
//     점검 중이면 값이 '-' 로 와요 → 숫자가 있는 가장 최근 값 사용
//   - 시도별 실시간 getCtprvnRltmMesureDnsty: sidoName=경남 → 측정소 이름 목록 확인용

var AIR_BASE = 'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/';

/** 환경부 기준 등급 */
function pmGrade_(kind, v) {
  if (v === null || v === undefined || !isFinite(v)) return '';
  var cut = kind === 'pm10' ? [30, 80, 150] : [15, 35, 75];
  if (v <= cut[0]) return '좋음';
  if (v <= cut[1]) return '보통';
  if (v <= cut[2]) return '나쁨';
  return '매우나쁨';
}

function getAir_(settings) {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('air');
  if (hit) return JSON.parse(hit);

  var station = String(settings.AIR_STATION || '').trim();
  if (!station) throw new Error("설정 탭의 AIR_STATION이 비어 있어요.");
  var items = dataGoKrFetch_(AIR_BASE + 'getMsrstnAcctoRltmMesureDnsty', {
    returnType: 'json', numOfRows: 24, pageNo: 1, stationName: station, dataTerm: 'DAILY', ver: '1.0'
  });
  if (!items.length) throw new Error("측정소 '" + station + "' 자료가 없어요. findAirStation()으로 이름을 확인하세요.");

  var pick = function (field) {
    for (var i = 0; i < items.length; i++) {
      var v = parseFloat(items[i][field]);
      if (isFinite(v)) return { v: Math.round(v), time: items[i].dataTime };
    }
    return { v: null, time: '' };
  };
  var pm10 = pick('pm10Value'), pm25 = pick('pm25Value');
  var result = {
    station: station,
    pm10: pm10.v, pm25: pm25.v,
    pm10Grade: pmGrade_('pm10', pm10.v),
    pm25Grade: pmGrade_('pm25', pm25.v),
    time: String(pm10.time || pm25.time || '')
  };
  cache.put('air', JSON.stringify(result), CACHE_SEC.AIR);
  return result;
}

/** ▶ 미세먼지 측정소 이름 확인: 경남 측정소 중 이름에 '남해'가 들어간 곳 */
function findAirStation() {
  var items = dataGoKrFetch_(AIR_BASE + 'getCtprvnRltmMesureDnsty', {
    returnType: 'json', numOfRows: 200, pageNo: 1, sidoName: '경남', ver: '1.0'
  });
  var names = items.map(function (it) { return it.stationName; });
  console.log('경남 측정소 ' + names.length + '곳: ' + names.join(', '));
  var nh = names.filter(function (n) { return String(n).indexOf('남해') > -1; });
  console.log(nh.length ? "\n✅ '남해'가 들어간 측정소: " + nh.join(', ') + "\n   → 설정 탭 AIR_STATION에 이 이름을 그대로 넣으세요."
                        : "\n⚠️ '남해'가 들어간 측정소가 없어요. 위 목록에서 가까운 곳을 골라 주세요.");
}

/** ▶ 날씨 확인용: 격자, 발표 시각, 정리 결과 */
function testWeather() {
  var settings = getSettings_();
  var grid = gridFromSettings_(settings);
  var now = new Date();
  console.log('격자 nx=' + grid.nx + ', ny=' + grid.ny + ' (고현초는 77, 69가 정상)');
  console.log('단기예보 발표 후보: ' + JSON.stringify(vilageBaseCandidates_(now)));
  console.log('초단기실황 발표 후보: ' + JSON.stringify(ncstBaseCandidates_(now)));
  var n = fetchWithBases_('getUltraSrtNcst', grid, ncstBaseCandidates_(now), 20);
  console.log('[원본] 초단기실황 ' + JSON.stringify(n.base) + '\n' + JSON.stringify(n.items.slice(0, 8)));
  CacheService.getScriptCache().removeAll(['weather', 'minmax_' + getToday_().date]);
  console.log('[정리 결과]\n' + JSON.stringify(getWeather_(settings), null, 2));
}

/** ▶ 미세먼지 확인용 */
function testAir() {
  CacheService.getScriptCache().remove('air');
  console.log(JSON.stringify(getAir_(getSettings_()), null, 2));
}


// ===================== 공유 체크 (체크기록 탭) =====================
// 한 줄 = 그 날짜의 일정 하나 (날짜 | 키 | 내용 | 체크 | 시각)
// 누가 체크했는지는 저장하지 않아요 (공동 체크).

var CHECK_HEADERS = ['날짜', '키', '내용', '체크', '시각'];

function getCheckSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(TAB.CHECKS);
  if (!sh) {
    sh = ss.insertSheet(TAB.CHECKS);
    sh.getRange(1, 1, 1, CHECK_HEADERS.length).setValues([CHECK_HEADERS]).setFontWeight('bold');
  }
  return sh;
}

/** 그 날짜의 체크 상태 { 키: true/false } */
function readChecks_(date) {
  var rows = readTable_(getCheckSheet_());
  var map = {};
  rows.forEach(function (r) {
    if (toYmd_(r['날짜']) !== date) return;
    var key = String(r['키'] || '').trim();
    if (key) map[key] = isTrue_(r['체크']);
  });
  return map;
}

/**
 * 체크 바꾸기
 * - want가 true/false면 그 상태로 맞춰요 (두 사람이 동시에 눌러도 결과가 같게)
 * - want가 없으면 지금 상태를 뒤집어요 (토글)
 * - LockService: 동시에 여러 명이 눌러도 한 명씩 차례로 기록
 */
function toggleCheck_(req) {
  var date = String(req.date || '');
  var key = String(req.key || '');
  var content = String(req.content || '').slice(0, 200);
  var want = typeof req.checked === 'boolean' ? req.checked : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜 형식 오류: ' + date);
  if (!/^[0-9a-f]{16}$/.test(key)) throw new Error('키 형식 오류: ' + key);
  // 오늘(또는 자정 직후를 위해 어제)만 체크 가능
  var gap = diffDays_(date, getToday_().date);
  if (gap < 0 || gap > 1) throw new Error('오늘이 아닌 날짜: ' + date);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('잠금 대기 시간 초과');
  try {
    var sh = getCheckSheet_();
    var values = sh.getDataRange().getValues();
    var headers = values[0].map(function (h) { return String(h || '').trim(); });
    var col = {};
    CHECK_HEADERS.forEach(function (h) { col[h] = headers.indexOf(h); });
    if (CHECK_HEADERS.some(function (h) { return col[h] < 0; })) {
      throw new Error("'" + TAB.CHECKS + "' 탭 헤더가 달라요. 필요: " + CHECK_HEADERS.join(', '));
    }

    var now = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
    var found = -1;
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][col['키']]).trim() === key && toYmd_(values[r][col['날짜']]) === date) { found = r; break; }
    }

    if (found > 0) {
      var cur = isTrue_(values[found][col['체크']]);
      var next = want === null ? !cur : want;
      sh.getRange(found + 1, col['체크'] + 1).setValue(next);
      sh.getRange(found + 1, col['시각'] + 1).setNumberFormat('@').setValue(now);
    } else {
      var row = [];
      row[col['날짜']] = date;
      row[col['키']] = key;
      row[col['내용']] = content;
      row[col['체크']] = want === null ? true : want;
      row[col['시각']] = now;
      for (var i = 0; i < headers.length; i++) if (row[i] === undefined) row[i] = '';
      var at = sh.getLastRow() + 1;
      // 날짜·시각은 글자로 저장 (시트가 날짜로 바꿔서 시간대가 어긋나지 않게)
      sh.getRange(at, col['날짜'] + 1).setNumberFormat('@');
      sh.getRange(at, col['시각'] + 1).setNumberFormat('@');
      sh.getRange(at, 1, 1, headers.length).setValues([row]);
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { date: date, checks: readChecks_(date) };
}

/**
 * ▶ (선택) 오래된 체크 기록 정리: 60일보다 오래된 줄을 지워요.
 *   기록이 많이 쌓였을 때 가끔 실행하면 돼요.
 */
function cleanOldChecks() {
  var sh = getCheckSheet_();
  var values = sh.getDataRange().getValues();
  var dateCol = values[0].map(function (h) { return String(h).trim(); }).indexOf('날짜');
  var limit = addDaysYmd_(getToday_().date, -60);
  var removed = 0;
  for (var r = values.length - 1; r >= 1; r--) {
    var d = toYmd_(values[r][dateCol]);
    if (d && d < limit) { sh.deleteRow(r + 1); removed++; }
  }
  console.log(removed + '줄을 지웠어요. (' + limit + ' 이전 기록)');
}


// ===================== 달력형 계획 시트 (8단계) =====================
// 설정 탭: PLAN_FORMAT = 달력, PLAN_SHEET_ID = 계획 시트 주소, MAJOR_TAB = 주요학사일정(기본값)
//
// 달력 탭 이름: '12월', '1월' 처럼 '숫자+월'
// 약속 ① 날짜 칸에는 진짜 날짜 값 (수식 =DATE(...) 도 OK, 표시는 '일'만이어도 됨)
//      ② 그 날짜 칸 바로 아래 칸에 일정을 한 줄에 하나씩, '-'로 시작 (∘ · • 도 OK)
// - 날짜 칸 아래로, 다음 날짜 줄이 나오기 전까지(최대 5줄)를 그날 칸으로 봐요
// - '-' 없이 시작하는 줄: 앞 일정에 이어 붙이기 (첫 줄이면 그 자체로 일정, 예: '성탄절')
// - 시간: 줄 안의 첫 'HH:MM' (예: '교직원 다모임(15:00~/교무실)' → 15:00)
// - 구분: 줄 맨 앞 [학사] [행사] [연수] [업무] 를 쓰면 라벨로 (선택)
// - D-day: MAJOR_TAB(시작일·종료일·내용·구분) 의 모든 줄

var ITEM_BULLET = /^\s*[-−–∘·•◦○▪]\s*/;

function getPlanSpreadsheet_(settings) {
  var raw = String(settings.PLAN_SHEET_ID || '').trim();
  if (!raw) return SpreadsheetApp.getActive();
  var m = raw.match(/\/d\/([a-zA-Z0-9_-]+)/);
  return SpreadsheetApp.openById(m ? m[1] : raw);
}

/** 탭 이름 앞뒤 공백까지 봐주며 찾기 */
function findSheet_(ss, name) {
  var want = String(name).replace(/\s/g, '');
  var hit = null;
  ss.getSheets().forEach(function (sh) {
    if (!hit && sh.getName().replace(/\s/g, '') === want) hit = sh;
  });
  return hit;
}

function isPlanCalendar_(settings) {
  return String(settings.PLAN_FORMAT || '').replace(/\s/g, '') === '달력';
}

/**
 * 달력형 → 일정 목록 (표 형식과 같은 모양)
 * 오늘이 들어 있는 달 탭 + (월 경계 주를 위해) 일주일 전·후 날짜의 달 탭을 읽어요.
 */
function readCalendarPlan_(settings, today) {
  var ss = getPlanSpreadsheet_(settings);
  var tz = ss.getSpreadsheetTimeZone() || TZ;
  var months = {};
  [-7, 0, 7].forEach(function (n) { months[+addDaysYmd_(today, n).split('-')[1]] = true; });

  var out = [];
  var seen = {};   // 같은 날·같은 내용이 두 탭에 있으면 하나만
  var info = { tabs: [], dateCells: 0, weeks: [] };
  Object.keys(months).forEach(function (mo) {
    var sh = findSheet_(ss, mo + '월');
    if (!sh) return;
    info.tabs.push(sh.getName());
    readCalendarSheet_(sh, tz, info).forEach(function (e) {
      var id = e.startDate + '|' + e.content;
      if (seen[id]) return;
      seen[id] = true;
      out.push(e);
    });
  });

  var majorName = String(settings.MAJOR_TAB || '').trim() || '주요학사일정';
  var major = findSheet_(ss, majorName);
  if (major) {
    readTable_(major, true).forEach(function (r) {
      var start = toYmd_(r['시작일'], tz);
      var content = String(r['내용'] || '').trim();
      if (!start || !content) return;
      var end = toYmd_(r['종료일'], tz);
      if (!end || end < start) end = start;
      var time = normalizeTime_(r._display['시간'] || '');
      out.push({
        key: makeKey_(start, content, time), startDate: start, endDate: end, time: time,
        content: content, target: '', category: String(r['구분'] || '').trim(),
        important: true, owner: '', major: true
      });
    });
  }
  out._info = { tabs: info.tabs, dateCells: info.dateCells, majorTab: major ? major.getName() : '' };
  out._weeks = info.weeks;
  return out;
}

/** 달력 탭 하나 읽기: 날짜 값이 있는 칸을 찾고, 그 아래 칸의 줄들을 일정으로 */
function readCalendarSheet_(sh, tz, info) {
  var range = sh.getDataRange();
  var values = range.getValues();
  var display = range.getDisplayValues();
  var isDate = function (v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); };
  var rowHasDate = values.map(function (row) { return row.some(isDate); });
  var out = [];

  for (var r = 0; r < values.length; r++) {
    if (!rowHasDate[r]) continue;
    // 이 주의 날짜들 + 첫 날짜 칸 왼쪽 칸들(= 'N주 안내 사항')의 글자
    var firstCol = -1, weekDates = [];
    values[r].forEach(function (v, ci) {
      if (!isDate(v)) return;
      if (firstCol < 0) firstCol = ci;
      weekDates.push(Utilities.formatDate(v, tz, 'yyyy-MM-dd'));
    });
    var noteLines = [];
    for (var q = r + 1; q < values.length && q <= r + 5 && !rowHasDate[q]; q++) {
      for (var cc = 0; cc < firstCol; cc++) {
        String(display[q][cc] || '').split(/\r?\n/).forEach(function (l) { if (l.trim()) noteLines.push(l); });
      }
    }
    if (info.weeks) info.weeks.push({ dates: weekDates, lines: noteLines });

    for (var c = 0; c < values[r].length; c++) {
      if (!isDate(values[r][c])) continue;
      info.dateCells++;
      var ymd = Utilities.formatDate(values[r][c], tz, 'yyyy-MM-dd');
      var lines = [];
      for (var k = r + 1; k < values.length && k <= r + 5 && !rowHasDate[k]; k++) {
        String(display[k][c] || '').split(/\r?\n/).forEach(function (l) { lines.push(l); });
      }
      parseCellItems_(lines).forEach(function (it) {
        out.push({
          key: makeKey_(ymd, it.content, it.time), startDate: ymd, endDate: ymd, time: it.time,
          content: it.content, target: '', category: it.category, important: false, owner: ''
        });
      });
    }
  }
  return out;
}

/** 한 칸의 줄들 → [{ content, time, category }] */
function parseCellItems_(lines) {
  var items = [];
  lines.forEach(function (raw) {
    var line = String(raw || '').replace(/\s+$/, '');
    if (!line.trim()) return;
    if (ITEM_BULLET.test(line) || !items.length) {
      items.push(line.replace(ITEM_BULLET, '').trim());
    } else {
      items[items.length - 1] += ' ' + line.trim();   // Ctrl+Enter로 끊긴 줄은 앞 일정에 이어 붙이기
    }
  });
  return items.map(function (text) {
    var category = '';
    var m = text.match(/^\[(학사|행사|연수|업무|휴일)\]\s*/);
    if (m) { category = m[1]; text = text.slice(m[0].length); }
    var t = text.match(/(\d{1,2}):(\d{2})/);
    var time = t && +t[1] < 24 ? pad2_(+t[1]) + ':' + t[2] : '';
    if (time) text = stripTime_(text);
    return { content: text, time: time, category: category };
  }).filter(function (it) { return it.content; });
}

/**
 * 시간은 화면 앞쪽에 따로 보이니까 일정 글자에서는 빼요.
 *   '교직원 다모임(15:00~/교무실/교원)' → '교직원 다모임(교무실/교원)'
 *   '연수(14:40~16:30/과학실)'          → '연수(~16:30/과학실)'  (끝나는 시간은 남김)
 * 시간이 두 번 이상 나오면(예: '9:40 2-2반, 10:30 4-6반') 정보가 섞이지 않게 그대로 둬요.
 */
function stripTime_(text) {
  var TIME_EXPR = /(\d{1,2}:\d{2})(\s*~\s*(\d{1,2}:\d{2})?)?/g;
  var found = text.match(TIME_EXPR) || [];
  if (found.length !== 1) return text;
  var out = text.replace(TIME_EXPR, function (all, start, range, end) { return end ? '~' + end : ''; });
  out = out
    .replace(/\(\s*[\/,·]+\s*/g, '(')        // '(/교무실' → '(교무실'
    .replace(/\s*[\/,·]+\s*\)/g, ')')        // '교원/)' → '교원)'
    .replace(/\(\s*\)/g, '')                  // 빈 괄호
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\/,·:]+|[\s\/,·:]+$/g, '')
    .trim();
  return out || text;
}


/**
 * 이번 주 안내 (달력형만)
 * → { start, end, days: [{ date, weekday, items:[{heading, text}] }] (월~금), common: [{heading, text}] }
 *   안내가 하나도 없으면 null
 * - '[행정실]'처럼 대괄호만 있는 줄 → 작은 제목 (아래 줄들이 속함)
 * - 줄 맨 앞 날짜 '12/14(월)'는 칸 제목과 겹치니 빼고, 중간에 있는 날짜는 글자 그대로
 * - 날짜가 없거나 이번 주 평일이 아닌 줄 → common
 */
function getWeekNotes_(plan, today) {
  var weeks = (plan && plan._weeks || []).filter(function (w) { return w.dates.indexOf(today) > -1; });
  if (!weeks.length) return null;
  var lines = [], seen = {};
  weeks.forEach(function (w) {   // 월 경계 주는 두 탭에 있을 수 있어서 합치고 같은 줄은 하나만
    w.lines.forEach(function (l) { var k = l.trim(); if (!seen[k]) { seen[k] = true; lines.push(l); } });
  });

  // 이 주의 일요일~토요일
  var dow = new Date(Date.UTC.apply(null, today.split('-').map(function (n, i) { return i === 1 ? n - 1 : +n; }))).getUTCDay();
  var sun = addDaysYmd_(today, -dow);
  var byMd = {};   // '12/14' → 'yyyy-MM-dd'
  for (var i = 0; i < 7; i++) {
    var d = addDaysYmd_(sun, i), p = d.split('-');
    byMd[(+p[1]) + '/' + (+p[2])] = d;
  }
  var days = [];
  for (var j = 1; j <= 5; j++) days.push({ date: addDaysYmd_(sun, j), weekday: WEEKDAYS[j], items: [] });
  var common = [];

  // 줄 → 항목 (기호로 시작하거나 날짜로 시작하면 새 항목, 아니면 앞 항목에 이어 붙이기)
  var heading = '', items = [];
  var DATE_AT = /(\d{1,2})\/(\d{1,2})(\s*\([일월화수목금토]\))?/;
  lines.forEach(function (raw) {
    var line = String(raw).trim();
    var h = line.match(/^\[([^\]]{1,20})\]$/);
    if (h) { heading = h[1].trim(); return; }
    var hasBullet = ITEM_BULLET.test(line);
    var body = line.replace(ITEM_BULLET, '').trim();
    if (!body) return;
    var startsWithDate = /^\d{1,2}\/\d{1,2}/.test(body);
    if (hasBullet || startsWithDate || !items.length || items[items.length - 1].heading !== heading) {
      items.push({ heading: heading, text: body });
    } else {
      items[items.length - 1].text += ' ' + body;
    }
  });

  items.forEach(function (it) {
    var m = it.text.match(DATE_AT);
    var date = m ? byMd[(+m[1]) + '/' + (+m[2])] : null;
    var slot = date ? days.filter(function (d) { return d.date === date; })[0] : null;
    if (!slot) { common.push(it); return; }   // 날짜 없음, 다른 주, 주말
    var text = it.text;
    if (m.index === 0) text = text.slice(m[0].length).trim();   // 맨 앞 날짜는 빼기
    slot.items.push({ heading: it.heading, text: text || it.text });
  });

  var total = common.length + days.reduce(function (n, d) { return n + d.items.length; }, 0);
  if (!total) return null;
  return { start: sun, end: addDaysYmd_(sun, 6), days: days, common: common };
}

/** 같은 일정인지 비교할 '핵심 글자': 괄호 앞부분, 공백·기호 빼고, 전각 숫자 → 보통 숫자 */
function coreText_(s) {
  s = String(s || '');
  if (s.normalize) s = s.normalize('NFKC');
  return s.replace(/\(.*$/, '').replace(/^\[[^\]]*\]/, '').replace(/[\s\-−–∘·•◦○▪_]/g, '');
}

function sameEvent_(a, b) {
  var x = coreText_(a), y = coreText_(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 4 && (x.indexOf(y) > -1 || y.indexOf(x) > -1);
}


// ===================== 시트 읽기 도우미 =====================

/**
 * 첫 줄을 헤더로 보고, 각 줄을 { 헤더이름: 값 } 객체로 만들어요.
 * → 열 순서가 바뀌어도 이름으로 찾으니까 괜찮아요.
 * withDisplay가 true면 obj._display 에 '화면에 보이는 글자'도 같이 담아요.
 */
function readTable_(sheet, withDisplay) {
  var range = sheet.getDataRange();
  var values = range.getValues();
  var display = withDisplay ? range.getDisplayValues() : null;
  if (values.length < 2) return [];
  var headers = values[0].map(function (h) { return String(h || '').trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var empty = row.every(function (v) { return v === '' || v === null; });
    if (empty) continue;
    var obj = {};
    headers.forEach(function (h, c) { if (h) obj[h] = row[c]; });
    if (display) {
      obj._display = {};   // 화면에 보이는 글자 그대로
      headers.forEach(function (h, c) { if (h) obj._display[h] = display[r][c]; });
    }
    out.push(obj);
  }
  return out;
}

/** 체크박스 해제(false)나 글자 'FALSE'면 true */
function isFalse_(v) {
  if (v === false) return true;
  return String(v).trim().toUpperCase() === 'FALSE';
}


// ===================== 이수증 취합 (법정의무연수) =====================
// 이수증 시트(CERT_SHEET_ID)와 PDF 폴더(CERT_FOLDER_ID)는 운영 시트 '설정' 탭에만 적어요.
// - 이수증 글자 전체는 받지도 저장하지도 않아요 (생년월일이 있어서). 화면이 뽑아낸 값만 받아요.
// - PDF 파일 주소는 시트에만 적고 화면에는 돌려주지 않아요 (폴더는 담당자 전용).
// - 이수 판정은 언제나 '인정내역' 탭으로 다시 계산해요 → 담당자가 줄을 고치거나 지우면 바로 반영.

var CERT_TAB = { PEOPLE: '대상자', TRAININGS: '연수목록', CERTS: '이수증기록', CREDITS: '인정내역', STATUS: '이수현황' };
var CERT_MAX_BYTES = 10 * 1024 * 1024;   // PDF 10MB까지

/** 사용자가 고칠 수 있는 문제 → 화면에 이 글 그대로 보여줘요 */
function userError_(msg) {
  var e = new Error(msg);
  e.userMessage = msg;
  return e;
}

/** 시트·폴더 주소를 통째로 붙여 넣어도 ID만 골라내요 */
function driveId_(raw) {
  var s = String(raw || '').trim();
  var m = s.match(/\/d\/([a-zA-Z0-9_-]+)/) || s.match(/\/folders\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : s;
}

function getCertBook_(settings) {
  var id = driveId_(settings.CERT_SHEET_ID);
  if (!id) throw userError_("이수증 시트가 아직 연결되지 않았어요. (운영 시트 '설정' 탭 CERT_SHEET_ID)");
  return SpreadsheetApp.openById(id);
}

function certTab_(ss, name) {
  var sh = findSheet_(ss, name);
  if (!sh) throw new Error("이수증 시트에 '" + name + "' 탭이 없어요.");
  return sh;
}

/** 학년도: 설정 CERT_YEAR (예: 2026) 또는 오늘 기준 (3월~다음 해 2월) */
function certPeriod_(settings) {
  var y = parseInt(settings.CERT_YEAR, 10);
  if (!(y > 2000)) {
    var t = getToday_();
    y = t.month >= 3 ? t.year : t.year - 1;
  }
  var n = y + 1;
  var leap = (n % 4 === 0 && n % 100 !== 0) || n % 400 === 0;
  return { year: y, start: y + '-03-01', end: n + '-02-' + (leap ? '29' : '28') };
}

function certSplit_(s) {
  return String(s === null || s === undefined ? '' : s).split(/[,，、·\/\n]/)
    .map(function (x) { return x.trim(); }).filter(Boolean);
}
function certKey_(s) { return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ''); }
function certTrue_(v) { return v === true || String(v).trim().toUpperCase() === 'TRUE'; }
function certNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var n = parseFloat(String(v || '').replace(/[^\d.]/g, ''));
  return isFinite(n) ? n : 0;
}
function certText_(v, max) { return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200); }
/**
 * '=' '+' '-' '@' 로 시작하는 글이 수식으로, 숫자·날짜처럼 생긴 번호가 숫자·날짜로 바뀌지 않게 → 앞에 ' 를 붙여 글자로 고정
 * (보통 이수번호·과정명은 한글이 섞여 있어서 그대로 적혀요)
 */
function certCell_(s) {
  s = String(s || '');
  return /^[=+\-@]/.test(s) || /^[\d\s.\-\/:]+$/.test(s) ? "'" + s : s;
}

/** 시트 4개 탭 읽기 */
function readCert_(ss, settings) {
  var period = certPeriod_(settings);
  var people = readTable_(certTab_(ss, CERT_TAB.PEOPLE))
    .filter(function (r) { return certText_(r['성명']) && !isFalse_(r['재직']); })
    .map(function (r) {
      return {
        name: certText_(r['성명'], 40), dept: certText_(r['소속'], 40), rank: certText_(r['직급'], 40),
        group: certText_(r['구분'], 20), tags: certSplit_(r['추가 대상'])
      };
    });
  var trainings = readTable_(certTab_(ss, CERT_TAB.TRAININGS))
    .filter(function (r) { return certText_(r['연수명']) && certTrue_(r['사용']); })
    .map(function (r) {
      return {
        name: certText_(r['연수명'], 80),
        groups: certSplit_(r['대상 구분']),
        tags: certSplit_(r['추가 대상']),
        need: certNum_(r['필요 시간']),
        start: toYmd_(r['인정 시작']) || period.start,
        end: toYmd_(r['인정 끝']) || period.end,
        pkg: certSplit_(r['꾸러미 차시 이름']),
        keywords: certSplit_(r['인정 키워드']),
        note: certText_(r['비고'], 200)
      };
    });
  var credits = readTable_(certTab_(ss, CERT_TAB.CREDITS))
    .filter(function (r) { return certText_(r['성명']) && certText_(r['연수명']); })
    .map(function (r) {
      return {
        name: certText_(r['성명'], 40), training: certText_(r['연수명'], 80), hours: certNum_(r['인정 시간']),
        date: toYmd_(r['이수일']), no: certText_(r['이수번호'], 120), course: certText_(r['과정명'], 200),
        rec: certText_(r['기록번호'], 20), src: certText_(r['입력'], 20)
      };
    });
  return { period: period, people: people, trainings: trainings, credits: credits };
}

/** 이 사람이 이 연수 대상인가: 구분이 맞고, 연수에 '추가 대상'이 있으면 그 표시도 있어야 */
function certApplies_(p, t) {
  var g = certKey_(p.group);
  var okGroup = !t.groups.length || t.groups.some(function (x) { return certKey_(x) === g; });
  var okTag = !t.tags.length || t.tags.some(function (x) {
    return p.tags.some(function (y) { return certKey_(y) === certKey_(x); });
  });
  return okGroup && okTag;
}

/** 사람 × 연수 판정: done(이수) / part(시간 부족) / none(아직) / na(해당 없음) */
function certCompute_(d) {
  var tIndex = {}, pIndex = {};
  d.trainings.forEach(function (t, i) { tIndex[certKey_(t.name)] = i; });
  d.people.forEach(function (p, i) { pIndex[certKey_(p.name)] = i; });
  var sums = d.people.map(function () { return d.trainings.map(function () { return { h: 0, n: 0 }; }); });
  var records = [];
  d.credits.forEach(function (c) {
    var pi = pIndex[certKey_(c.name)], ti = tIndex[certKey_(c.training)];
    if (pi === undefined || ti === undefined) return;
    var t = d.trainings[ti];
    // 이수일이 비어 있으면(대면 연수 직접 입력 등) 기간 안으로 봐요
    var counted = !c.date || (c.date >= t.start && c.date <= t.end);
    records.push({ p: pi, t: ti, h: c.hours, date: c.date, no: c.no, course: c.course, src: c.src, counted: counted });
    if (counted) { sums[pi][ti].h += c.hours; sums[pi][ti].n++; }
  });
  var cells = d.people.map(function (p, pi) {
    return d.trainings.map(function (t, ti) {
      if (!certApplies_(p, t)) return { s: 'na' };
      var x = sums[pi][ti];
      var h = Math.round(x.h * 10) / 10;
      var s = t.need <= 0 ? (x.n ? 'done' : 'none') : (h >= t.need ? 'done' : (h > 0 ? 'part' : 'none'));
      return { s: s, h: h };
    });
  });
  return { cells: cells, records: records };
}

/** action 'cert': 화면에 필요한 것 전부 (명단·연수·판정·기록) */
function getCertData_(settings, ss) {
  ss = ss || getCertBook_(settings);
  var d = readCert_(ss, settings);
  var c = certCompute_(d);
  return {
    year: d.period.year,
    period: { start: d.period.start, end: d.period.end },
    people: d.people.map(function (p) { return { name: p.name, dept: p.dept, rank: p.rank, group: p.group }; }),
    trainings: d.trainings.map(function (t) {
      return { name: t.name, need: t.need, groups: t.groups, tags: t.tags, start: t.start, end: t.end, pkg: t.pkg, keywords: t.keywords, note: t.note };
    }),
    cells: c.cells,
    records: c.records
  };
}

/** 머리글(1행) 이름에 맞춰 줄 추가 (열 순서가 바뀌어도 OK) */
function appendByHeader_(sh, objs) {
  if (!objs.length) return;
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var rows = objs.map(function (o) {
    return head.map(function (h) { return Object.prototype.hasOwnProperty.call(o, h) ? o[h] : ''; });
  });
  var start = sh.getLastRow() + 1;
  sh.getRange(start, 1, rows.length, head.length).setValues(rows);
  return start;
}

/**
 * action 'certSubmit'
 * req: { name, number, course, date(yyyy-MM-dd), total, issuer, note, picks:[{name, hours}], file:{ data(base64), name } }
 */
function certSubmit_(req, settings) {
  var ss = getCertBook_(settings);
  var name = certText_(req.name, 40);
  var number = certText_(req.number, 120);
  var course = certText_(req.course, 200);
  var date = certText_(req.date, 10);
  var note = certText_(req.note, 200);
  var total = Number(req.total);
  if (!name) throw userError_('이름을 골라 주세요.');
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw userError_('이수일 형식이 이상해요. (예: 2026-06-25)');
  if (!isFinite(total) || total < 0 || total > 1000 || req.total === '' || req.total === null) total = '';

  var file = req.file || {};
  var b64 = String(file.data || '');
  if (!b64) throw userError_('이수증 PDF가 없어요.');
  if (b64.length > CERT_MAX_BYTES * 1.4) throw userError_('PDF가 너무 커요. (10MB까지)');
  var bytes = Utilities.base64Decode(b64);
  if (bytes.length > CERT_MAX_BYTES) throw userError_('PDF가 너무 커요. (10MB까지)');
  // 파일 앞 4글자가 '%PDF' 인지 (이름만 .pdf인 다른 파일 막기)
  if (!(bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    throw userError_('PDF 파일만 올릴 수 있어요.');
  }

  var folderId = driveId_(settings.CERT_FOLDER_ID);
  if (!folderId) throw userError_("PDF 보관 폴더가 아직 연결되지 않았어요. (운영 시트 '설정' 탭 CERT_FOLDER_ID)");

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw userError_('다른 분이 제출하는 중이에요. 잠시 후 다시 눌러 주세요.');
  var recNo, picks, saved = null;
  try {
    var d = readCert_(ss, settings);
    var person = null;
    d.people.forEach(function (p) { if (!person && p.name === name) person = p; });
    if (!person) throw userError_('대상자 명단에 없는 이름이에요. 담당 선생님께 말씀해 주세요.');

    // 인정 연수 확인 (목록에 있는 연수만, 같은 연수는 한 번만)
    var byKey = {};
    d.trainings.forEach(function (t) { byKey[certKey_(t.name)] = t; });
    var seen = {};
    picks = [];
    (Array.isArray(req.picks) ? req.picks : []).forEach(function (x) {
      var t = byKey[certKey_(x && x.name)];
      if (!t) throw userError_('연수 목록에 없는 연수예요: ' + certText_(x && x.name, 60));
      var h = Number(x.hours);
      if (!isFinite(h) || h < 0 || h > 200) throw userError_("'" + t.name + "' 인정 시간이 이상해요.");
      if (seen[t.name]) return;
      seen[t.name] = true;
      picks.push({ t: t, h: Math.round(h * 10) / 10 });
    });
    if (!picks.length) throw userError_('인정받을 연수를 하나 이상 골라 주세요.');

    // 같은 이수증을 두 번 내지 않게 (같은 사람 + 같은 이수번호, 번호가 없으면 과정명+이수일)
    var certSh = certTab_(ss, CERT_TAB.CERTS);
    var maxRec = 0;
    readTable_(certSh).forEach(function (r) {
      maxRec = Math.max(maxRec, certNum_(r['기록번호']));
      if (certText_(r['성명']) !== name) return;
      var same = number
        ? certKey_(r['이수번호']) === certKey_(number)
        : (certKey_(r['과정명']) === certKey_(course) && toYmd_(r['이수일']) === date);
      if (same) throw userError_('이미 제출한 이수증이에요 (기록번호 ' + certText_(r['기록번호']) + '). 고칠 점이 있으면 담당 선생님께 말씀해 주세요.');
    });
    recNo = maxRec + 1;

    // PDF 저장 (담당자 전용 폴더)
    var safeName = (recNo + '_' + name + '_' + (course || '이수증')).replace(/[\\\/:*?"<>|\n\r\t]/g, ' ').slice(0, 90) + '.pdf';
    saved = DriveApp.getFolderById(folderId).createFile(Utilities.newBlob(bytes, 'application/pdf', safeName));

    var now = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
    var summary = picks.map(function (p) { return p.t.name + ' ' + p.h + '시간'; }).join(', ');
    var certRow = 0;
    try {
      certRow = appendByHeader_(certSh, [{
        '기록번호': recNo, '제출일시': now, '성명': name, '이수번호': certCell_(number), '과정명': certCell_(course),
        '발급기관': certCell_(certText_(req.issuer, 60)), '이수일': date, '총 시간': total, '인정 내역': summary,
        '파일': saved.getUrl(), '입력': '웹', '비고': certCell_(note)
      }]);
      appendByHeader_(certTab_(ss, CERT_TAB.CREDITS), picks.map(function (p) {
        return {
          '성명': name, '연수명': p.t.name, '인정 시간': p.h, '이수일': date, '이수번호': certCell_(number),
          '과정명': certCell_(course), '기록번호': recNo, '입력': '자동'
        };
      }));
      SpreadsheetApp.flush();
    } catch (err) {
      // 시트에 못 적었으면 먼저 적은 이수증기록 줄과 올린 PDF도 치워서 반쪽 기록이 남지 않게
      if (certRow) safe_(function () { certSh.deleteRow(certRow); }, null);
      safe_(function () { saved.setTrashed(true); }, null);
      throw err;
    }
  } finally {
    lock.releaseLock();
  }

  var data = getCertData_(settings, ss);
  safe_(function () { certDrawStatus_(ss, data); }, null);
  return { rec: recNo, count: picks.length, data: data };
}

function certFmtH_(h) { return String(Math.round(h * 10) / 10); }

/** '이수현황' 탭을 사람 × 연수 표로 다시 그려요 (data: getCertData_ 결과) */
function certDrawStatus_(ss, data) {
  var sh = findSheet_(ss, CERT_TAB.STATUS) || ss.insertSheet(CERT_TAB.STATUS);
  var T = data.trainings, P = data.people;
  var width = 4 + T.length + 1;
  var now = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  var pad = function (row) { while (row.length < width) row.push(''); return row; };

  var title = pad([data.year + '학년도 법정의무연수 이수현황 · ' + now + ' 갱신 · ✅ 이수  🟡 시간 부족  ⬜ 아직  — 해당 없음' +
    '  ⚠️ 자동으로 다시 그리는 탭이라 여기서 고치면 지워져요 (고칠 땐 인정내역 탭)']);
  var head = ['소속', '직급', '성명', '구분'].concat(T.map(function (t) { return t.name; })).concat(['이수']);
  var need = pad(['', '', '필요 시간', ''].concat(T.map(function (t) { return t.need > 0 ? t.need + '시간' : '1회'; })));
  var COLORS = { done: '#e3f4dc', part: '#fff3c4', none: '#ffffff', na: '#eef0ec' };
  var rows = [], bgs = [];
  P.forEach(function (p, pi) {
    var done = 0, all = 0, bg = ['#ffffff', '#ffffff', '#ffffff', '#ffffff'];
    var cells = T.map(function (t, ti) {
      var x = data.cells[pi][ti];
      bg.push(COLORS[x.s]);
      if (x.s === 'na') return '—';
      all++;
      if (x.s === 'done') { done++; return '✅ ' + certFmtH_(x.h); }
      if (x.s === 'part') return '🟡 ' + certFmtH_(x.h) + '/' + t.need;
      return '⬜';
    });
    bg.push('#ffffff');
    rows.push([p.dept, p.rank, p.name, p.group].concat(cells).concat([done + '/' + all]));
    bgs.push(bg);
  });
  var count = pad(['', '', '이수 인원', ''].concat(T.map(function (t, ti) {
    var n = 0, m = 0;
    P.forEach(function (p, pi) { var x = data.cells[pi][ti]; if (x.s !== 'na') { m++; if (x.s === 'done') n++; } });
    return m ? n + '/' + m : '—';
  })));

  var values = [title, head, need].concat(rows).concat([count]);
  sh.clear();
  if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
  if (sh.getMaxRows() < values.length + 1) sh.insertRowsAfter(sh.getMaxRows(), values.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, values.length, width).setValues(values).setVerticalAlignment('middle');
  sh.getRange(1, 1).setFontWeight('bold');
  sh.getRange(2, 1, 2, width).setFontWeight('bold').setBackground('#cdeaa8').setWrap(true).setHorizontalAlignment('center');
  if (rows.length) {
    sh.getRange(4, 1, rows.length, width).setBackgrounds(bgs);
    sh.getRange(4, 5, rows.length, T.length + 1).setHorizontalAlignment('center');
  }
  sh.getRange(4 + rows.length, 1, 1, width).setFontWeight('bold').setHorizontalAlignment('center').setBackground('#f2f8ea');
  sh.setFrozenRows(3);
  sh.setFrozenColumns(4);
  if (T.length) sh.setColumnWidths(5, T.length, 92);
  sh.setRowHeight(2, 60);
}

/** ▶ 메뉴 '📜 이수현황 탭 다시 그리기' (인정내역 탭을 직접 고친 뒤 표를 새로 그릴 때) */
function certRedrawStatus() {
  var settings = getSettings_();
  var ss = getCertBook_(settings);
  certDrawStatus_(ss, getCertData_(settings, ss));
  try { SpreadsheetApp.getActive().toast('이수현황 탭을 다시 그렸어요.', '📜 이수증', 5); } catch (e) { console.log('이수현황 탭을 다시 그렸어요.'); }
}

/**
 * ▶ 이수증 연결 확인 (처음 한 번 실행 → 드라이브 권한 승인)
 *   로그에는 이름 없이 숫자만 나와요.
 */
function testCert() {
  var settings = getSettings_();
  console.log('CERT_SHEET_ID 있음? ' + (settings.CERT_SHEET_ID ? '예' : "아니요 ← 설정 탭에 이수증 시트 주소를 넣어 주세요"));
  console.log('CERT_FOLDER_ID 있음? ' + (settings.CERT_FOLDER_ID ? '예' : "아니요 ← 설정 탭에 PDF 폴더 주소를 넣어 주세요"));
  var ss = getCertBook_(settings);
  console.log('이수증 시트: ' + ss.getName());
  if (settings.CERT_FOLDER_ID) console.log('PDF 폴더: ' + DriveApp.getFolderById(driveId_(settings.CERT_FOLDER_ID)).getName());
  var data = getCertData_(settings, ss);
  console.log(data.year + '학년도 (' + data.period.start + ' ~ ' + data.period.end + ') · 대상자 ' + data.people.length +
    '명 · 사용 연수 ' + data.trainings.length + '개 · 인정 기록 ' + data.records.length + '줄');
  data.trainings.forEach(function (t, ti) {
    var n = 0, m = 0;
    data.people.forEach(function (p, pi) { var x = data.cells[pi][ti]; if (x.s !== 'na') { m++; if (x.s === 'done') n++; } });
    console.log('  ' + t.name + ' (' + (t.need || '1회') + (t.need ? '시간' : '') + ', ' + t.start + '~' + t.end + '): 대상 ' + m + '명 / 이수 ' + n + '명');
  });
  certDrawStatus_(ss, data);
  console.log("'이수현황' 탭을 그렸어요.");
}


// ===================== 편집기에서 직접 실행하는 함수 =====================

/**
 * ▶ 실행해서 로그로 확인하는 테스트 함수
 *   (처음 실행할 때 권한 승인 창이 떠요)
 */
function testDashboard() {
  var settings = getSettings_();
  console.log('설정 키 목록: ' + Object.keys(settings).join(', '));
  console.log('PIN 설정됨? ' + (settings.PIN ? '예' : '아니요 ← 설정 탭 B열에 PIN을 넣어 주세요'));
  console.log(JSON.stringify(getDashboard_(settings), null, 2));
}

/** ▶ 링크관리 탭을 고친 뒤 바로 반영하고 싶을 때 (원래는 5분 뒤 자동 반영) */
function clearCache() {
  var t = getToday_().date;
  CacheService.getScriptCache().removeAll(['links', 'duties', 'pinFails', 'meal_' + t, 'weather', 'air', 'minmax_' + t]);
  console.log('캐시를 비웠어요.');
}

/** ▶ 오늘 일정·다가오는 중요 일정만 로그로 확인 */
function testPlan() {
  var settings = getSettings_();
  var today = getToday_().date;
  if (typeof arguments[0] === 'string') today = arguments[0];   // testPlan('2026-12-17') 처럼 날짜 바꿔 시험
  var plan = readPlan_(settings, today);
  if (isPlanCalendar_(settings)) {
    var info = plan._info || {};
    console.log('[달력형] 읽은 탭: ' + (info.tabs || []).join(', ') + ' / 날짜 칸 ' + info.dateCells + '개 / 주요 일정 탭: ' + (info.majorTab || '없음'));
    if (!info.dateCells) console.log("⚠️ 날짜 칸을 못 찾았어요. 탭 이름이 '12월'처럼 '숫자+월'인지, 날짜 칸에 진짜 날짜 값(=DATE 수식 등)이 있는지 확인하세요.");
    if (!info.majorTab) console.log("⚠️ 주요 일정 탭을 못 찾았어요. 설정 MAJOR_TAB(기본 '주요학사일정')을 확인하세요.");
  }
  console.log('읽은 일정 ' + plan.length + '개 (오늘: ' + today + ', 계획 시트: ' +
    (settings.PLAN_SHEET_ID ? '외부 시트' : "이 파일의 '" + TAB.TEST_PLAN + "' 탭") + ')');
  console.log('[오늘 일정]\n' + JSON.stringify(getTodayEvents_(plan, today), null, 2));
  console.log('[다가오는 중요 일정]\n' + JSON.stringify(getUpcoming_(plan, today, settings), null, 2));
  if (isPlanCalendar_(settings)) console.log('[이번 주 안내]\n' + JSON.stringify(getWeekNotes_(plan, today), null, 2));
}

/**
 * ▶ '테스트계획' 탭을 오늘 날짜 기준 가짜 일정으로 새로 채워요.
 *   (기존 내용은 지워져요. 실제 계획 시트에는 영향 없음)
 *   날짜가 바뀌면 다시 실행하면 돼요.
 */
function makeTestPlan() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(TAB.TEST_PLAN) || ss.insertSheet(TAB.TEST_PLAN);

  // 헤더가 없거나 모자라면 기본 헤더로 다시 만들기
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (h) { return String(h).trim(); });
  var missing = PLAN_HEADERS.filter(function (h) { return headers.indexOf(h) < 0; });
  if (missing.length) {
    sh.clear();
    headers = PLAN_HEADERS.slice();
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  }

  // 기존 데이터 줄 지우기 (체크박스 포함)
  if (sh.getLastRow() > 1) {
    var old = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getMaxColumns());
    old.clear();
    old.clearDataValidations();
  }

  var t = getToday_().date;
  var D = function (n) { return addDaysYmd_(t, n); };
  //  시작일,  종료일, 시간,   내용,                              대상,        구분,   중요,  담당
  var sample = [
    [D(0),   '',    '',      '아침 독서 시간 운영',               '전교생',     '학사', false, ''],
    [D(0),   '',    '08:40', '아침 방송 조회',                    '전교생',     '학사', false, ''],
    [D(0),   '',    '13:00', '학년 교육과정 협의회',              '담임',       '업무', false, '김교사'],
    [D(0),   '',    '14:40', '학교폭력 예방 교직원 연수',         '전 교직원',  '연수', false, '박교사'],
    [D(-2),  D(2),  '',      '교내 독서 주간',                    '전교생',     '행사', false, ''],
    [D(1),   '',    '10:00', '학부모 공개수업',                   '전교생',     '학사', true,  ''],
    [D(3),   '',    '15:00', '학교운영위원회',                    '운영위원',   '업무', true,  '이교사'],
    [D(5),   '',    '',      '현장체험학습',                      '5~6학년',    '행사', true,  ''],
    [D(9),   D(10), '',      '학예회 리허설',                     '전교생',     '행사', false, ''],
    [D(14),  '',    '',      '정보공시 마감',                     '담당자',     '업무', true,  ''],
    [D(25),  '',    '',      '겨울방학식',                        '전교생',     '학사', true,  ''],
    [D(40),  '',    '',      '졸업식 (30일 밖 → 안 보여야 정상)', '6학년',      '학사', true,  ''],
    [D(-5),  '',    '',      '지난 일정 (안 보여야 정상)',        '',           '업무', true,  ''],
    ['',     '',    '',      '',                                  '',           '',     '',    ''],
    ['메모', '',    '',      '날짜가 아닌 줄 (건너뛰어야 정상)',  '',           '',     '',    '']
  ];

  // 헤더 순서에 맞춰 줄 만들기 (열 순서가 달라도 OK)
  var rows = sample.map(function (s) {
    return headers.map(function (h) {
      var i = PLAN_HEADERS.indexOf(h);
      return i < 0 ? '' : s[i];
    });
  });

  var col = function (name) { return headers.indexOf(name) + 1; };
  var n = rows.length;
  // 시간 열은 '글자'로 (자동으로 시간 값으로 바뀌지 않게)
  sh.getRange(2, col('시간'), n, 1).setNumberFormat('@');
  sh.getRange(2, 1, n, headers.length).setValues(rows);
  sh.getRange(2, col('시작일'), n, 1).setNumberFormat('yyyy-mm-dd');
  sh.getRange(2, col('종료일'), n, 1).setNumberFormat('yyyy-mm-dd');
  // 중요 열은 체크박스로 (빈 줄·메모 줄 제외)
  sh.getRange(2, col('중요'), n - 2, 1).insertCheckboxes();

  console.log("'" + TAB.TEST_PLAN + "' 탭에 가짜 일정 " + (n - 2) + "개를 만들었어요. (오늘: " + t + ')');
}
