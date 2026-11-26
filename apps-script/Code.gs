/**
 * 고현초 업무 도우미 - Apps Script (데이터 창구)
 *
 * ⚠️ 이 파일은 공개 저장소에 있어요. PIN·API 키·시트 ID를 여기에 쓰지 마세요.
 *    - PIN, 계획 시트 ID 등 → 운영 시트의 '설정' 탭
 *    - API 키(NEIS_KEY, DATA_GO_KR_KEY), 학교 코드 → 프로젝트 설정 > 스크립트 속성
 *
 * 진행 상황
 *   ✅ 2단계: 설정·링크관리 읽기, PIN 확인, dashboard(title·today·links)
 *   ⬜ 3단계: 계획 시트 → 오늘 일정, 다가오는 중요 일정
 *   ⬜ 4단계: 공유 체크(toggleCheck, checks)
 *   ⬜ 5단계: 급식(나이스)
 *   ⬜ 6단계: 날씨(기상청)·미세먼지(에어코리아)
 */

// ===================== 기본 상수 =====================
var TZ = 'Asia/Seoul';

var TAB = {
  SETTINGS: '설정',
  LINKS: '링크관리',
  CHECKS: '체크기록',
  TEST_PLAN: '테스트계획'
};

// 링크 분류 표시 순서 (여기 없는 분류는 뒤에, 시트에 처음 나온 순서대로)
var CATEGORY_ORDER = ['업무 계획', '업무 도구', '편의 자료', '시설 예약', '자주 쓰는 사이트'];

// 캐시 시간(초)
var CACHE_SEC = { LINKS: 5 * 60 };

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
    out = { ok: false, error: 'SERVER', message: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.' };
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
    // TODO(4단계): case 'checks', case 'toggleCheck'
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
    // TODO(3단계~6단계): todayEvents, upcoming, meal, weather, air
  };
  // 각 항목은 따로 실패할 수 있게: 하나가 실패해도 나머지는 정상 응답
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


// ===================== 시트 읽기 도우미 =====================

/**
 * 첫 줄을 헤더로 보고, 각 줄을 { 헤더이름: 값 } 객체로 만들어요.
 * → 열 순서가 바뀌어도 이름으로 찾으니까 괜찮아요.
 */
function readTable_(sheet) {
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0].map(function (h) { return String(h || '').trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var empty = row.every(function (v) { return v === '' || v === null; });
    if (empty) continue;
    var obj = {};
    headers.forEach(function (h, c) { if (h) obj[h] = row[c]; });
    out.push(obj);
  }
  return out;
}

/** 체크박스 해제(false)나 글자 'FALSE'면 true */
function isFalse_(v) {
  if (v === false) return true;
  return String(v).trim().toUpperCase() === 'FALSE';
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
  CacheService.getScriptCache().removeAll(['links', 'pinFails']);
  console.log('캐시를 비웠어요.');
}
