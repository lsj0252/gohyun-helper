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
var CACHE_SEC = { LINKS: 5 * 60, MEAL: 60 * 60 };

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
    case 'checks':
      var date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.date || '')) ? String(req.date) : getToday_().date;
      return { date: date, checks: readChecks_(date) };
    case 'toggleCheck':
      return toggleCheck_(req);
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
    // TODO(6단계): weather, air
  };
  // 각 항목은 따로 실패할 수 있게: 하나가 실패해도 나머지는 정상 응답 (실패한 칸은 null)
  var plan = safe_(function () { return readPlan_(settings); }, null);
  // 체크 상태 읽기가 실패해도 일정은 보이게 (체크는 모두 해제로)
  var checks = safe_(function () { return readChecks_(data.today.date); }, {});
  data.todayEvents = plan ? safe_(function () { return getTodayEvents_(plan, data.today.date, checks); }, null) : null;
  data.upcoming = plan ? safe_(function () { return getUpcoming_(plan, data.today.date, settings); }, null) : null;
  data.meal = safe_(function () { return getMeal_(data.today.date); }, { error: true });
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

/**
 * 계획 시트를 읽어서 일정 배열로 만들어요.
 * - 시작일이 날짜가 아닌 줄(빈 줄, 메모 줄)은 건너뛰기
 * - 종료일이 비거나 시작일보다 앞이면 하루짜리
 */
function readPlan_(settings) {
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
  return plan
    .filter(function (e) { return e.startDate <= today && today <= e.endDate; })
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
  CacheService.getScriptCache().removeAll(['links', 'pinFails', 'meal_' + getToday_().date]);
  console.log('캐시를 비웠어요.');
}

/** ▶ 오늘 일정·다가오는 중요 일정만 로그로 확인 */
function testPlan() {
  var settings = getSettings_();
  var today = getToday_().date;
  var plan = readPlan_(settings);
  console.log('읽은 일정 ' + plan.length + '개 (오늘: ' + today + ', 계획 시트: ' +
    (settings.PLAN_SHEET_ID ? '외부 시트' : "이 파일의 '" + TAB.TEST_PLAN + "' 탭") + ')');
  console.log('[오늘 일정]\n' + JSON.stringify(getTodayEvents_(plan, today), null, 2));
  console.log('[다가오는 중요 일정]\n' + JSON.stringify(getUpcoming_(plan, today, settings), null, 2));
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
