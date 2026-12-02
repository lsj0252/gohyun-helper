/**
 * 통학버스 배차신청 시트 - Apps Script
 * (붙이는 곳: 배차신청 시트 → 확장 프로그램 → Apps Script)
 *
 * ⚠️ 이 파일은 공개 저장소에 있어요. 카카오 키는 여기에 쓰지 말고
 *    프로젝트 설정 → 스크립트 속성 KAKAO_REST_KEY 에 넣어요.
 *
 * 하는 일
 *   - 행선지를 쓰면 학교 → 행선지 → 학교 자동차 도로 거리를 '왕복거리' 칸에 채워요
 *     (카카오 장소검색 + 카카오내비 길찾기). 찾은 장소·경로는 왕복거리 칸 메모에 남아요.
 *   - 직접 쓴 왕복거리(메모 없는 값)는 덮어쓰지 않아요.
 *   - 한 번 계산한 행선지는 '거리기록' 탭에 저장 → 다음부터 그 값을 써요 (고치면 고친 값 사용).
 *   - 메뉴 🚌 배차신청: 다시 계산, 빈 칸 채우기, 자동 계산 켜기, 새 학년도로 비우기
 *
 * 시트 모양 (월 탭: '3월', '12월' …)
 *   3행: 머리글 (여기서 '행선지', '왕복거리' 열을 이름으로 찾아요)
 *   5행 ~ '합계' 줄 바로 위: 신청 내용
 */

// 고현초 위치 (경도 x, 위도 y) — 남해군 고현면 고설로 31
var SCHOOL = { x: 127.878543, y: 34.8965691, name: '고현초' };
var HEADER_ROW = 3;
var FIRST_ROW = 5;
var CACHE_TAB = '거리기록';
var AUTO_MARK = '자동 계산';
var MAX_STOPS = 5;              // 행선지 한 칸에서 들를 곳 최대 개수
var SAME_PLACE_M = 100;         // 이 거리(m) 안이면 같은 곳으로 봐요


// ===================== 메뉴 =====================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🚌 배차신청')
    .addItem('선택한 줄 왕복거리 다시 계산', 'menuRecalcSelected')
    .addItem('이 탭의 빈 왕복거리 모두 채우기', 'menuFillSheet')
    .addSeparator()
    .addItem('자동 계산 켜기 (처음 한 번)', 'setupTrigger')
    .addItem('새 학년도로 비우기', 'menuNewYear')
    .addToUi();
}

/** 메뉴: 행선지를 쓰면 바로 계산되도록 '수정 시' 트리거를 만들어요 (사본을 만들면 다시 한 번) */
function setupTrigger() {
  var ui = SpreadsheetApp.getUi();
  if (!PropertiesService.getScriptProperties().getProperty('KAKAO_REST_KEY')) {
    ui.alert('카카오 키가 없어요', '프로젝트 설정 → 스크립트 속성에 KAKAO_REST_KEY를 먼저 넣어 주세요.', ui.ButtonSet.OK);
    return;
  }
  var ss = SpreadsheetApp.getActive();
  var exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'handleEdit' && t.getTriggerSourceId() === ss.getId();
  });
  if (!exists) ScriptApp.newTrigger('handleEdit').forSpreadsheet(ss).onEdit().create();
  ui.alert(exists ? '이미 켜져 있어요 ✅' : '자동 계산을 켰어요 ✅',
    '이제 행선지를 쓰면 몇 초 뒤 왕복거리가 채워져요.', ui.ButtonSet.OK);
}

/** 메뉴: 고른 줄을 새로 계산 (직접 쓴 값도 바뀌어요) */
function menuRecalcSelected() {
  var ui = SpreadsheetApp.getUi();
  var range = SpreadsheetApp.getActiveRange();
  var sh = range.getSheet();
  var cols = monthCols_(sh);
  if (!cols) { ui.alert('월 탭(예: 12월)에서 계산할 줄을 골라 주세요.'); return; }
  var r0 = Math.max(range.getRow(), FIRST_ROW), r1 = Math.min(range.getLastRow(), cols.lastRow);
  if (r0 > r1) { ui.alert('신청 내용이 있는 줄(5행부터)을 골라 주세요.'); return; }
  var ok = ui.alert('왕복거리 다시 계산',
    r0 + '~' + r1 + '행의 왕복거리를 새로 계산해요. 직접 쓴 값도 계산한 값으로 바뀌어요. 계속할까요?',
    ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;
  var stat = runRows_(sh, cols, r0, r1, { force: true, noCache: true });
  ui.alert('끝났어요', statText_(stat), ui.ButtonSet.OK);
}

/** 메뉴: 지금 탭에서 행선지는 있는데 왕복거리가 빈 줄만 채워요 */
function menuFillSheet() {
  var ui = SpreadsheetApp.getUi();
  var sh = SpreadsheetApp.getActiveSheet();
  var cols = monthCols_(sh);
  if (!cols) { ui.alert('월 탭(예: 12월)에서 실행해 주세요.'); return; }
  var stat = runRows_(sh, cols, FIRST_ROW, cols.lastRow, { force: false });
  ui.alert('끝났어요', statText_(stat), ui.ButtonSet.OK);
}

/** 메뉴: 사본을 만든 뒤 새 학년도로 비우기 (신청 내용·메모 지우기, 제목 연도 바꾸기) */
function menuNewYear() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var ans = ui.prompt('새 학년도로 비우기', '새 학년도를 숫자로 써 주세요. (예: 2027)', ui.ButtonSet.OK_CANCEL);
  if (ans.getSelectedButton() !== ui.Button.OK) return;
  var year = Number(String(ans.getResponseText()).trim());
  if (!/^20\d\d$/.test(String(year))) { ui.alert('2027처럼 네 자리 숫자로 써 주세요.'); return; }

  var tabs = ss.getSheets().filter(function (sh) { return !!monthCols_(sh); });
  var ok = ui.alert('정말 비울까요?',
    '월 탭 ' + tabs.length + '개의 신청 내용을 모두 지우고, 제목을 ' + year + '학년도로 바꿔요.\n' +
    "'거리기록' 탭은 그대로 둬요.\n\n⚠️ 지금 파일이 올해 원본이면 '아니요'를 누르고, 먼저 파일 → 사본 만들기를 해 주세요.",
    ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return;

  tabs.forEach(function (sh) {
    var cols = monthCols_(sh);
    var month = parseInt(sh.getName(), 10);
    var y = month >= 3 ? year : year + 1;          // 1·2월은 다음 해
    if (cols.lastRow >= FIRST_ROW) {
      // 순서(A열) 숫자는 남기고 B열부터 지우기
      var rng = sh.getRange(FIRST_ROW, 2, cols.lastRow - FIRST_ROW + 1, sh.getLastColumn() - 1);
      rng.clearContent();
      rng.clearNote();
    }
    var title = sh.getRange(1, 1);
    var t = String(title.getValue());
    title.setValue(/^\d{4}\./.test(t) ? t.replace(/^\d{4}\./, y + '.') : y + '. ' + month + '월 통학버스 배차신청서');
  });
  if (/통학버스/.test(ss.getName())) ss.rename(year + ' 통학버스 배차신청');
  ui.alert('준비 끝 ✅', '이제 할 일:\n1. 🚌 배차신청 → 자동 계산 켜기\n2. 교직원에게 공유\n3. 대시보드 링크관리 탭에서 이 파일 주소로 바꾸기', ui.ButtonSet.OK);
}


// ===================== 자동 계산 (수정 시 트리거) =====================

/** 행선지 칸을 고치면 실행돼요 (setupTrigger로 만든 트리거). 이름을 onEdit로 바꾸지 마세요. */
function handleEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  var cols = monthCols_(sh);
  if (!cols) return;
  if (cols.dest < e.range.getColumn() || cols.dest > e.range.getLastColumn()) return;
  var r0 = Math.max(e.range.getRow(), FIRST_ROW), r1 = Math.min(e.range.getLastRow(), cols.lastRow);
  if (r0 > r1) return;
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(20000)) return;
  try {
    var stat = runRows_(sh, cols, r0, r1, { force: false });
    if (stat.ok) sh.getParent().toast('왕복거리를 채웠어요 (' + stat.ok + '줄). 왕복거리 칸 메모에서 찾은 장소를 확인해 주세요.', '🚌 자동 계산', 6);
    if (stat.fail) sh.getParent().toast(stat.lastError, '⚠️ 자동 계산 실패', 10);
  } finally {
    lock.releaseLock();
  }
}

/** r0~r1행을 차례로 처리하고 결과 개수를 돌려줘요 */
function runRows_(sh, cols, r0, r1, opt) {
  var stat = { ok: 0, manual: 0, fail: 0, lastError: '' };
  for (var r = r0; r <= r1; r++) {
    var res = fillRow_(sh, r, cols, opt);
    if (res === 'ok') stat.ok++;
    else if (res === 'manual') stat.manual++;
    else if (res && res.indexOf('fail:') === 0) { stat.fail++; stat.lastError = r + '행: ' + res.slice(5); }
  }
  return stat;
}

function statText_(s) {
  var lines = ['채운 줄: ' + s.ok];
  if (s.manual) lines.push('직접 쓴 값이라 그대로 둔 줄: ' + s.manual);
  if (s.fail) lines.push('못 찾은 줄: ' + s.fail + ' (' + s.lastError + ')');
  return lines.join('\n');
}

/**
 * 한 줄 처리. 돌려주는 값: 'ok' | 'manual' | 'empty' | 'fail:이유'
 * - 행선지가 비면: 자동으로 채운 거리만 지워요
 * - 왕복거리에 직접 쓴 값(메모가 '자동 계산'으로 시작하지 않음)이 있으면 force가 아닐 때 그대로 둬요
 */
function fillRow_(sh, r, cols, opt) {
  opt = opt || {};
  var destCell = sh.getRange(r, cols.dest);
  var kmCell = sh.getRange(r, cols.km);
  var dest = String(destCell.getDisplayValue()).trim();
  var isAuto = String(kmCell.getNote()).indexOf(AUTO_MARK) === 0;
  var hasKm = kmCell.getDisplayValue() !== '';

  if (!dest) {
    if (isAuto) { kmCell.clearContent(); kmCell.clearNote(); }
    return 'empty';
  }
  if (hasKm && !isAuto && !opt.force) return 'manual';

  try {
    var res = roundTrip_(dest, !!opt.noCache);
    kmCell.setValue(res.km);
    kmCell.setNote(AUTO_MARK + ' · ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'M.d.') +
      (res.fromCache ? ' · 거리기록 탭 값' : '') + '\n' + res.path +
      "\n\n엉뚱한 곳이면 행선지를 더 자세히(지역 이름 포함) 쓰거나, '거리기록' 탭의 숫자를 고쳐 주세요.");
    return 'ok';
  } catch (err) {
    var msg = (err && err.message) || String(err);
    if (!hasKm || isAuto) {      // 직접 쓴 값은 실패해도 지우지 않아요
      kmCell.clearContent();
      kmCell.setNote(AUTO_MARK + ' 실패: ' + msg + '\n행선지를 더 자세히 쓰거나 왕복거리를 직접 적어 주세요.');
    }
    return 'fail:' + msg;
  }
}

/** 월 탭이면 { dest, km, lastRow } (열 번호는 1부터), 아니면 null */
function monthCols_(sh) {
  if (!/^\s*\d{1,2}월\s*$/.test(sh.getName())) return null;
  var lastCol = sh.getLastColumn();
  if (lastCol < 1 || sh.getMaxRows() < FIRST_ROW) return null;
  var headers = sh.getRange(HEADER_ROW, 1, 1, lastCol).getDisplayValues()[0]
    .map(function (h) { return String(h).replace(/\s+/g, ''); });
  var dest = headers.indexOf('행선지') + 1, km = headers.indexOf('왕복거리') + 1;
  if (!dest || !km) return null;
  // '합계' 줄 바로 위까지가 신청 칸
  var a = sh.getRange(FIRST_ROW, 1, sh.getMaxRows() - FIRST_ROW + 1, 1).getDisplayValues();
  var lastRow = sh.getLastRow();
  for (var i = 0; i < a.length; i++) {
    if (String(a[i][0]).indexOf('합계') === 0) { lastRow = FIRST_ROW + i - 1; break; }
  }
  return { dest: dest, km: km, lastRow: lastRow };
}


// ===================== 거리 계산 =====================

/**
 * 행선지 글자 → { km: 왕복 km(반올림), path: 설명, fromCache }
 * 여러 곳은 '→', '->', ',' 로 나눠서 학교 → A → B → 학교 순서로 더해요.
 */
function roundTrip_(dest, noCache) {
  var key = cacheKey_(dest);
  if (!noCache) {
    var hit = cacheGet_(key);
    if (hit) return { km: hit.km, path: hit.path, fromCache: true };
  }
  var stops = splitStops_(dest);
  if (!stops.length) throw new Error('행선지에서 장소 이름을 찾지 못했어요');
  var places = stops.map(findPlace_);
  var points = [SCHOOL].concat(places).concat([SCHOOL]);
  var total = 0, legs = [];
  for (var i = 0; i < points.length - 1; i++) {
    var m = legMeters_(points[i], points[i + 1]);
    total += m;
    if (m > 0) legs.push(shortName_(points[i]) + '→' + shortName_(points[i + 1]) + ' ' + (m / 1000).toFixed(1) + 'km');
  }
  var km = Math.round(total / 1000);
  var path = '학교 → ' + places.map(function (p) {
    return p.name + (p.addr ? ' (' + p.addr + ')' : '');
  }).join(' → ') + ' → 학교\n' + legs.join(' / ');
  cachePut_(key, dest, km, path);
  return { km: km, path: path, fromCache: false };
}

/** '남해 유스타운(12시)->도마초->고현초' → ['남해 유스타운', '도마초', '고현초'] */
function splitStops_(text) {
  var t = String(text || '')
    .replace(/\([^()]*\)/g, ' ')          // (12시), (남해도서관,…) 같은 괄호 설명은 빼고
    .replace(/[‘’'"“”]/g, ' ');
  return t.split(/\s*(?:->|→|=>|>|,|，|·|\/)\s*/)
    .map(function (s) {
      return s.replace(/\s+(등|일대|일원|인근|주변)$/, '').replace(/\s+/g, ' ').trim();
    })
    .filter(function (s) { return s.length > 0; })
    .slice(0, MAX_STOPS);
}

/** 장소 이름 → { name, addr, x, y }. 학교에서 가까운 곳부터 찾아요. */
function findPlace_(q) {
  if (/고현초|^학교$|^본교$/.test(q)) return SCHOOL;
  var tries = [q];
  var words = q.split(' ');
  for (var i = 1; i < words.length; i++) tries.push(words.slice(i).join(' '));   // 앞 낱말을 하나씩 빼며 다시
  for (var k = 0; k < tries.length; k++) {
    var kw = kakaoGet_('https://dapi.kakao.com/v2/local/search/keyword.json?query=' + encodeURIComponent(tries[k]) +
      '&x=' + SCHOOL.x + '&y=' + SCHOOL.y + '&sort=distance&size=5');
    var d = kw.documents && kw.documents[0];
    if (d) return { name: d.place_name, addr: d.road_address_name || d.address_name || '', x: Number(d.x), y: Number(d.y) };
    if (k === 0) {   // 주소로 쓴 경우 (예: 남해군 고현면 …)
      var ad = kakaoGet_('https://dapi.kakao.com/v2/local/search/address.json?query=' + encodeURIComponent(q));
      var a = ad.documents && ad.documents[0];
      if (a) return { name: q, addr: a.address_name || '', x: Number(a.x), y: Number(a.y) };
    }
  }
  throw new Error('"' + q + '" 장소를 못 찾았어요');
}

/** 두 지점 사이 자동차 도로 거리(m) */
function legMeters_(a, b) {
  if (straightMeters_(a, b) < SAME_PLACE_M) return 0;
  var res = kakaoGet_('https://apis-navi.kakaomobility.com/v1/directions?origin=' + a.x + ',' + a.y +
    '&destination=' + b.x + ',' + b.y);
  var route = res.routes && res.routes[0];
  if (!route) throw new Error('길찾기 응답이 비어 있어요');
  if (route.result_code === 104) return 0;            // 출발지와 도착지가 너무 가까움
  if (route.result_code !== 0) throw new Error(shortName_(a) + '→' + shortName_(b) + ' 길을 못 찾았어요 (' + route.result_msg + ')');
  return route.summary.distance;
}

function straightMeters_(a, b) {
  var R = 6371000, toRad = Math.PI / 180;
  var dLat = (b.y - a.y) * toRad, dLon = (b.x - a.x) * toRad;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(a.y * toRad) * Math.cos(b.y * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

function shortName_(p) { return p === SCHOOL ? '학교' : p.name; }

/** 카카오 API 호출 (키는 스크립트 속성에서) */
function kakaoGet_(url) {
  var key = PropertiesService.getScriptProperties().getProperty('KAKAO_REST_KEY');
  if (!key) throw new Error('스크립트 속성에 KAKAO_REST_KEY가 없어요');
  var res = UrlFetchApp.fetch(url, { headers: { Authorization: 'KakaoAK ' + key }, muteHttpExceptions: true });
  var code = res.getResponseCode();
  if (code === 200) return JSON.parse(res.getContentText());
  if (code === 401 || code === 403) throw new Error('카카오 키나 사용 설정을 확인해 주세요 (' + code + ')');
  if (code === 429) throw new Error('오늘 카카오 사용 한도를 넘었어요. 내일 다시 해 주세요');
  throw new Error('카카오 응답 오류 (' + code + ')');
}


// ===================== 거리기록 탭 (캐시) =====================
// 행선지 | 왕복거리(km) | 찾은 경로 | 계산한 날
// 숫자를 직접 고치면 다음부터 그 값을 써요.

function cacheKey_(dest) { return String(dest).replace(/\s+/g, ''); }

function cacheSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(CACHE_TAB);
  if (!sh) {
    sh = ss.insertSheet(CACHE_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 4).setValues([['행선지', '왕복거리(km)', '찾은 경로', '계산한 날']])
      .setFontWeight('bold').setBackground('#cdeaa8');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 260); sh.setColumnWidth(2, 100); sh.setColumnWidth(3, 520); sh.setColumnWidth(4, 100);
    sh.setTabColor('#9aa596');
  }
  return sh;
}

function cacheGet_(key) {
  var sh = SpreadsheetApp.getActive().getSheetByName(CACHE_TAB);
  if (!sh || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {       // 아래쪽(최근) 줄 우선
    if (cacheKey_(rows[i][0]) === key && rows[i][1] !== '' && !isNaN(Number(rows[i][1]))) {
      return { km: Number(rows[i][1]), path: String(rows[i][2] || '') };
    }
  }
  return null;
}

function cachePut_(key, dest, km, path) {
  var sh = cacheSheet_();
  var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  if (sh.getLastRow() >= 2) {
    var keys = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (cacheKey_(keys[i][0]) === key) { sh.getRange(i + 2, 2, 1, 3).setValues([[km, path, today]]); return; }
    }
  }
  sh.appendRow([dest, km, path, today]);
}


// ===================== 편집기에서 실행하는 시험 함수 =====================

/** ▶ 카카오 키 시험: 로그에 '✅ …' 가 나오면 성공 */
function testKakao() {
  var r = roundTrip_('진주 타이거펀치', true);
  console.log('✅ 왕복 ' + r.km + 'km\n' + r.path);
}

/** ▶ 여러 행선지를 계산만 해서 로그로 (시트·거리기록은 안 바꿔요) */
function testDistance() {
  ['남해유치원', '대장경판각문화센터', '남해 유스타운(12시)->도마초->고현초', '남해병원, 남해보건소']
    .forEach(function (d) {
      try {
        var stops = splitStops_(d);
        var places = stops.map(findPlace_);
        var pts = [SCHOOL].concat(places).concat([SCHOOL]), m = 0;
        for (var i = 0; i < pts.length - 1; i++) m += legMeters_(pts[i], pts[i + 1]);
        console.log(d + ' → 왕복 ' + Math.round(m / 1000) + 'km (' + places.map(shortName_).join(' → ') + ')');
      } catch (e) {
        console.log(d + ' → 실패: ' + e.message);
      }
    });
}
