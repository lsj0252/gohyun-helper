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
 *   - 장소 고르기: 검색 결과 여러 개에 '이름이 얼마나 맞는지' 점수를 매겨 골라요.
 *     애매하면 숫자를 주황색으로 표시 → 메뉴 '📍 장소 골라서 계산'에서 직접 고르면
 *     '거리기록' 탭에 고정돼서 다음부터 같은 행선지는 그 장소를 써요.
 *   - 직접 쓴 왕복거리(메모 없는 값)는 덮어쓰지 않아요.
 *
 * 시트 모양 (월 탭: '3월', '12월' …)
 *   3행: 머리글 (여기서 '행선지', '왕복거리' 열을 이름으로 찾아요)
 *   5행 ~ '합계' 줄 바로 위: 신청 내용
 */

// 고현초 위치 (경도 x, 위도 y) — 남해군 고현면 고설로 31
var SCHOOL = { x: 127.878543, y: 34.8965691, name: '고현초', school: true };
var HEADER_ROW = 3;
var FIRST_ROW = 5;
var CACHE_TAB = '거리기록';
var AUTO_MARK = '자동 계산';
var PICK_MARK = '✋ 직접 고른 장소';
var WARN_MARK = '⚠️ 확인 필요';
var NORMAL_COLOR = '#23311f';   // 시트 기본 글자색
var WARN_COLOR = '#d9480f';     // 확인이 필요한 거리 (주황)
var MAX_STOPS = 5;              // 행선지 한 칸에서 들를 곳 최대 개수
var SAME_PLACE_M = 100;         // 이 거리(m) 안이면 같은 곳으로 봐요
var SURE_SCORE = 60;            // 이 점수 아래면 '확인 필요'
var CLOSE_GAP = 8;              // 1·2등 점수 차이가 이보다 작고 서로 다른 곳이면 '확인 필요'

// 장소 이름에 이런 말이 붙어 있으면 (행선지에 없을 때) 본 건물이 아닐 가능성이 커요
var SUB_PLACE = /주차장|정문|후문|입구|매표소|화장실|정류장|정류소|별관|매점|ATM|병설/;

var RUN_MEMO = {};              // 한 번 실행하는 동안 같은 행선지는 다시 묻지 않기


// ===================== 메뉴 =====================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🚌 배차신청')
    .addItem('📍 장소 골라서 계산 (선택한 줄)', 'menuPick')
    .addSeparator()
    .addItem('선택한 줄 왕복거리 다시 계산', 'menuRecalcSelected')
    .addItem('이 탭의 빈 왕복거리 모두 채우기', 'menuFillSheet')
    .addItem('이 탭의 자동 계산 값 모두 새로 계산', 'menuRefreshSheet')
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

/** 메뉴: 고른 줄을 새로 계산 (직접 쓴 값도 바뀌어요. ✋ 직접 고른 장소는 그대로 써요) */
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

/** 메뉴: 자동으로 채운 값만 처음부터 다시 찾아요 (직접 쓴 값·직접 고른 장소는 그대로) */
function menuRefreshSheet() {
  var ui = SpreadsheetApp.getUi();
  var sh = SpreadsheetApp.getActiveSheet();
  var cols = monthCols_(sh);
  if (!cols) { ui.alert('월 탭(예: 12월)에서 실행해 주세요.'); return; }
  var stat = runRows_(sh, cols, FIRST_ROW, cols.lastRow, { force: false, noCache: true });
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
      var n = cols.lastRow - FIRST_ROW + 1;
      // 순서(A열) 숫자는 남기고 B열부터 지우기
      var rng = sh.getRange(FIRST_ROW, 2, n, sh.getLastColumn() - 1);
      rng.clearContent();
      rng.clearNote();
      sh.getRange(FIRST_ROW, cols.km, n, 1).setFontColor(NORMAL_COLOR);
    }
    var title = sh.getRange(1, 1);
    var t = String(title.getValue());
    title.setValue(/^\d{4}\./.test(t) ? t.replace(/^\d{4}\./, y + '.') : y + '. ' + month + '월 통학버스 배차신청서');
  });
  if (/통학버스/.test(ss.getName())) ss.rename(year + ' 통학버스 배차신청');
  ui.alert('준비 끝 ✅', '이제 할 일:\n1. 🚌 배차신청 → 자동 계산 켜기\n2. 교직원에게 공유\n3. 대시보드 링크관리 탭에서 이 파일 주소로 바꾸기', ui.ButtonSet.OK);
}


// ===================== 📍 장소 골라서 계산 (대화상자) =====================

function menuPick() {
  var ui = SpreadsheetApp.getUi();
  var range = SpreadsheetApp.getActiveRange();
  var sh = range.getSheet();
  var cols = monthCols_(sh);
  var r = range.getRow();
  if (!cols || r < FIRST_ROW || r > cols.lastRow) { ui.alert('월 탭에서 행선지가 있는 줄을 하나 골라 주세요.'); return; }
  var dest = String(sh.getRange(r, cols.dest).getDisplayValue()).trim();
  var stops = splitStops_(dest);
  if (!stops.length) { ui.alert(r + '행에 행선지가 없어요.'); return; }

  var data = {
    sheet: sh.getName(), row: r, dest: dest,
    stops: stops.map(function (q) {
      var list;
      try { list = isSchool_(q) ? [SCHOOL] : candidates_(q).slice(0, 7); } catch (e) { list = []; }
      return { q: q, cands: list.map(slim_) };
    })
  };
  var html = PICK_HTML.replace('__DATA__', JSON.stringify(data).replace(/</g, '\\u003c'));
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(620).setHeight(640), '📍 ' + r + '행 장소 고르기');
}

/** 대화상자에서 '다시 찾기' */
function pickSearch(q) {
  q = String(q || '').trim().slice(0, 60);
  if (!q) return [];
  if (isSchool_(q)) return [slim_(SCHOOL)];
  return candidates_(q).slice(0, 7).map(slim_);
}

/** 대화상자에서 '이 장소로 계산' → 그 줄 + 같은 행선지의 자동 계산 칸 모두 고치고, 거리기록에 고정 */
function pickApply(sheetName, row, dest, picked) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(sheetName);
  var cols = sh && monthCols_(sh);
  if (!cols) throw new Error('탭을 찾지 못했어요');
  if (String(sh.getRange(row, cols.dest).getDisplayValue()).trim() !== dest) {
    throw new Error('그사이 행선지가 바뀌었어요. 창을 닫고 다시 열어 주세요.');
  }
  var places = (picked || []).map(function (p) {
    if (p.school) return SCHOOL;
    var x = Number(p.x), y = Number(p.y);
    if (!(x > 124 && x < 132 && y > 33 && y < 39)) throw new Error('장소 좌표가 이상해요');
    return { name: String(p.name).slice(0, 80), addr: String(p.addr || '').slice(0, 120), x: x, y: y };
  });
  if (!places.length) throw new Error('장소를 골라 주세요');

  var r = route_(places);
  var path = PICK_MARK + '\n' + r.path;
  var key = cacheKey_(dest);
  cachePut_(key, dest, r.km, path, true);

  // 이 줄은 무조건, 다른 줄은 같은 행선지이면서 자동 계산 값일 때만
  writeKm_(sh.getRange(row, cols.km), r.km, path, false);
  var others = 0;
  ss.getSheets().forEach(function (s) {
    var c = monthCols_(s);
    if (!c || c.lastRow < FIRST_ROW) return;
    var n = c.lastRow - FIRST_ROW + 1;
    var dests = s.getRange(FIRST_ROW, c.dest, n, 1).getDisplayValues();
    var notes = s.getRange(FIRST_ROW, c.km, n, 1).getNotes();
    for (var i = 0; i < n; i++) {
      if (s.getName() === sheetName && FIRST_ROW + i === row) continue;
      if (cacheKey_(dests[i][0]) === key && String(notes[i][0]).indexOf(AUTO_MARK) === 0) {
        writeKm_(s.getRange(FIRST_ROW + i, c.km), r.km, path, false);
        others++;
      }
    }
  });
  return '왕복 ' + r.km + 'km로 정했어요 ✅' + (others ? '\n같은 행선지 ' + others + '칸도 함께 고쳤어요.' : '') +
    "\n다음부터 '" + dest + "'는 이 장소로 계산해요.";
}

function slim_(p) {
  return {
    name: p.school ? '고현초 (학교)' : p.name, addr: p.addr || '', cat: p.cat || '',
    x: p.x, y: p.y, school: !!p.school,
    km: Math.round(straightMeters_(SCHOOL, p) / 100) / 10
  };
}

var PICK_HTML = '<!doctype html><html><head><base target="_top"><style>' +
  'body{font-family:"Noto Sans KR",sans-serif;font-size:14px;color:#23311f;margin:0;padding:4px 2px}' +
  '.stop{border:1px solid #cfe0c3;border-radius:10px;padding:10px 12px;margin-bottom:12px}' +
  '.stop h3{margin:0 0 8px;font-size:15px}.opt{display:flex;gap:8px;padding:6px 4px;border-radius:6px;cursor:pointer}' +
  '.opt:hover{background:#f1f8e9}.opt small{color:#6b7a66;display:block}.none{color:#d9480f}' +
  '.re{display:flex;gap:6px;margin-top:6px}.re input{flex:1;padding:6px;border:1px solid #cfe0c3;border-radius:6px}' +
  'button{padding:7px 14px;border:0;border-radius:6px;background:#cdeaa8;cursor:pointer;font-weight:600}' +
  '#go{background:#3d8a4a;color:#fff;font-size:15px;width:100%;padding:10px}#msg{margin-top:10px;white-space:pre-line}' +
  '</style></head><body><div id="list"></div><button id="go">이 장소로 계산</button><div id="msg"></div><script>' +
  'var D=__DATA__;var L=document.getElementById("list");' +
  'function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;}' +
  'function render(i){var s=D.stops[i],box=document.getElementById("s"+i);box.innerHTML="";' +
  'box.appendChild(el("h3","",(i+1)+". "+s.q));' +
  'if(!s.cands.length)box.appendChild(el("div","none","찾은 곳이 없어요. 아래에 다른 이름(지역 포함)으로 찾아 보세요."));' +
  's.cands.forEach(function(c,j){var lab=el("label","opt");var r=document.createElement("input");r.type="radio";' +
  'r.name="p"+i;r.value=j;if(j===0)r.checked=true;var t=el("div");t.appendChild(el("b","",c.name));' +
  't.appendChild(el("small","",(c.addr||"")+(c.cat?" · "+c.cat.split(" > ").pop():"")+" · 학교에서 직선 "+c.km+"km"));' +
  'lab.appendChild(r);lab.appendChild(t);box.appendChild(lab);});' +
  'var re=el("div","re"),inp=document.createElement("input");inp.placeholder="다른 이름으로 찾기 (예: 남해읍 남해병원)";' +
  'var b=el("button","","찾기");b.onclick=function(){b.disabled=true;google.script.run.withSuccessHandler(function(c){s.cands=c;render(i);})' +
  '.withFailureHandler(function(e){b.disabled=false;alert(e.message);}).pickSearch(inp.value);};' +
  'inp.onkeydown=function(e){if(e.key==="Enter")b.onclick();};re.appendChild(inp);re.appendChild(b);box.appendChild(re);}' +
  'D.stops.forEach(function(s,i){var d=el("div","stop");d.id="s"+i;L.appendChild(d);render(i);});' +
  'document.getElementById("go").onclick=function(){var m=document.getElementById("msg"),picked=[];' +
  'for(var i=0;i<D.stops.length;i++){var r=document.querySelector("input[name=p"+i+"]:checked");' +
  'if(!r){m.textContent=(i+1)+"번 장소를 골라 주세요.";return;}picked.push(D.stops[i].cands[+r.value]);}' +
  'this.disabled=true;m.textContent="계산하는 중…";var go=this;' +
  'google.script.run.withSuccessHandler(function(t){m.textContent=t;setTimeout(function(){google.script.host.close();},2500);})' +
  '.withFailureHandler(function(e){go.disabled=false;m.textContent="⚠️ "+e.message;}).pickApply(D.sheet,D.row,D.dest,picked);};' +
  '</script></body></html>';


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
    var ss = sh.getParent();
    if (stat.fail) ss.toast(stat.lastError, '⚠️ 자동 계산 실패', 10);
    else if (stat.warn) ss.toast("비슷한 곳이 여럿이라 주황색으로 표시했어요. 그 줄을 고르고 🚌 → '📍 장소 골라서 계산'에서 확인해 주세요.", '⚠️ 장소 확인 필요', 10);
    else if (stat.ok) ss.toast('왕복거리를 채웠어요 (' + stat.ok + '줄). 왕복거리 칸 메모에서 찾은 장소를 볼 수 있어요.', '🚌 자동 계산', 6);
  } finally {
    lock.releaseLock();
  }
}

/** r0~r1행을 차례로 처리하고 결과 개수를 돌려줘요 */
function runRows_(sh, cols, r0, r1, opt) {
  var stat = { ok: 0, warn: 0, manual: 0, fail: 0, lastError: '' };
  for (var r = r0; r <= r1; r++) {
    var res = fillRow_(sh, r, cols, opt);
    if (res === 'ok') stat.ok++;
    else if (res === 'warn') { stat.ok++; stat.warn++; }
    else if (res === 'manual') stat.manual++;
    else if (res && res.indexOf('fail:') === 0) { stat.fail++; stat.lastError = r + '행: ' + res.slice(5); }
  }
  return stat;
}

function statText_(s) {
  var lines = ['채운 줄: ' + s.ok];
  if (s.warn) lines.push("그중 장소 확인이 필요한 줄(주황색): " + s.warn + " → 줄을 고르고 '📍 장소 골라서 계산'");
  if (s.manual) lines.push('직접 쓴 값이라 그대로 둔 줄: ' + s.manual);
  if (s.fail) lines.push('못 찾은 줄: ' + s.fail + ' (' + s.lastError + ')');
  return lines.join('\n');
}

/**
 * 한 줄 처리. 돌려주는 값: 'ok' | 'warn' | 'manual' | 'empty' | 'fail:이유'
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
    if (isAuto) { kmCell.clearContent(); kmCell.clearNote(); kmCell.setFontColor(NORMAL_COLOR); }
    return 'empty';
  }
  if (hasKm && !isAuto && !opt.force) return 'manual';

  try {
    var res = roundTrip_(dest, !!opt.noCache);
    var warn = res.path.indexOf(WARN_MARK) >= 0;
    writeKm_(kmCell, res.km, res.path, res.fromCache);
    return warn ? 'warn' : 'ok';
  } catch (err) {
    var msg = (err && err.message) || String(err);
    if (!hasKm || isAuto) {      // 직접 쓴 값은 실패해도 지우지 않아요
      kmCell.clearContent();
      kmCell.setFontColor(NORMAL_COLOR);
      kmCell.setNote(AUTO_MARK + ' 실패: ' + msg + "\n행선지를 더 자세히 쓰거나, 🚌 → '📍 장소 골라서 계산'에서 찾아 주세요.");
    }
    return 'fail:' + msg;
  }
}

/** 왕복거리 칸에 숫자 + 메모 + 글자색 */
function writeKm_(cell, km, path, fromCache) {
  var warn = path.indexOf(WARN_MARK) >= 0;
  cell.setValue(km);
  cell.setFontColor(warn ? WARN_COLOR : NORMAL_COLOR);
  cell.setNote(AUTO_MARK + ' · ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'M.d.') +
    (fromCache ? ' · 거리기록 탭 값' : '') + '\n' + path +
    (warn ? "\n\n→ 이 줄을 고르고 🚌 배차신청 → '📍 장소 골라서 계산'에서 맞는 곳을 골라 주세요."
          : "\n\n엉뚱한 곳이면 🚌 배차신청 → '📍 장소 골라서 계산'"));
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
 * noCache여도 거리기록 탭에서 '고정'된 값(직접 고른 장소)은 그대로 써요.
 */
function roundTrip_(dest, noCache) {
  var key = cacheKey_(dest);
  if (RUN_MEMO[key]) return RUN_MEMO[key];
  var hit = cacheGet_(key);
  if (hit && (!noCache || hit.fixed)) {
    return (RUN_MEMO[key] = { km: hit.km, path: hit.path, fromCache: true });
  }
  var stops = splitStops_(dest);
  if (!stops.length) throw new Error('행선지에서 장소 이름을 찾지 못했어요');
  var found = stops.map(findPlace_);
  var r = route_(found.map(function (f) { return f.place; }));
  var unsure = found.filter(function (f) { return !f.sure; }).map(function (f) { return f.q; });
  var path = r.path + (unsure.length
    ? '\n' + WARN_MARK + ': ' + unsure.join(', ') + ' (이름이 딱 맞는 곳이 없거나 비슷한 곳이 여럿이에요)' : '');
  cachePut_(key, dest, r.km, path, false);
  return (RUN_MEMO[key] = { km: r.km, path: path, fromCache: false });
}

/** 장소 목록 → 학교에서 출발해 차례로 들르고 학교로 돌아오는 거리 */
function route_(places) {
  var points = [SCHOOL].concat(places).concat([SCHOOL]);
  var total = 0, legs = [];
  for (var i = 0; i < points.length - 1; i++) {
    var m = legMeters_(points[i], points[i + 1]);
    total += m;
    if (m > 0) legs.push(shortName_(points[i]) + '→' + shortName_(points[i + 1]) + ' ' + (m / 1000).toFixed(1) + 'km');
  }
  var path = '학교 → ' + places.map(function (p) {
    return p.school ? '학교' : p.name + (p.addr ? ' (' + p.addr + ')' : '');
  }).join(' → ') + ' → 학교\n' + legs.join(' / ');
  return { km: Math.round(total / 1000), path: path };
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

function isSchool_(q) { return /고현초|^학교$|^본교$/.test(String(q).replace(/\s+/g, '')); }

/** 장소 이름 → { q, place, sure } (sure=false면 '확인 필요') */
function findPlace_(q) {
  if (isSchool_(q)) return { q: q, place: SCHOOL, sure: true };
  var list = candidates_(q);
  if (!list.length) throw new Error('"' + q + '" 장소를 못 찾았어요');
  var best = list[0], second = list[1];
  var sure = best.score >= SURE_SCORE &&
    !(second && best.score - second.score < CLOSE_GAP && straightMeters_(best, second) > 1000);
  return { q: q, place: best, sure: sure };
}

/** 후보 장소들을 점수 높은 순으로 (점수: 이름이 맞는 정도 + 지역 이름 + 가까움) */
function candidates_(q) {
  var list = [];
  if (looksAddress_(q)) list = searchAddress_(q);
  if (!list.length) {
    var words = q.split(' ');
    for (var i = 0; i < words.length && !list.length; i++) {      // 못 찾으면 앞 낱말을 하나씩 빼며 다시
      list = searchKeyword_(words.slice(i).join(' '));
    }
  }
  if (!list.length && !looksAddress_(q)) list = searchAddress_(q);
  list.forEach(function (p) { p.score = scorePlace_(q, p); });
  list.sort(function (a, b) { return b.score - a.score; });
  return list;
}

/** 카카오 키워드 검색: 정확도순 15개 + 학교에서 가까운 순 15개를 합쳐요 */
function searchKeyword_(q) {
  var base = 'https://dapi.kakao.com/v2/local/search/keyword.json?query=' + encodeURIComponent(q) +
    '&x=' + SCHOOL.x + '&y=' + SCHOOL.y + '&size=15&sort=';
  var seen = {}, out = [];
  ['accuracy', 'distance'].forEach(function (sort, si) {
    (kakaoGet_(base + sort).documents || []).forEach(function (d, i) {
      if (seen[d.id]) return;
      seen[d.id] = true;
      out.push({
        id: d.id, name: d.place_name, addr: d.road_address_name || d.address_name || '',
        jibun: d.address_name || '', cat: d.category_name || '', group: d.category_group_code || '',
        x: Number(d.x), y: Number(d.y), rank: si === 0 ? i : 15
      });
    });
  });
  return out;
}

function searchAddress_(q) {
  var ad = kakaoGet_('https://dapi.kakao.com/v2/local/search/address.json?query=' + encodeURIComponent(q));
  return (ad.documents || []).slice(0, 5).map(function (a, i) {
    return { id: 'addr' + i, name: q, addr: a.address_name || '', jibun: a.address_name || '', cat: '주소',
      group: '', x: Number(a.x), y: Number(a.y), rank: i, isAddr: true };
  });
}

function looksAddress_(q) {
  return /(로|길)\s*\d/.test(q) || (/(시|군|구|읍|면|동|리)\s/.test(q) && /\d/.test(q));
}

/** 이름이 얼마나 맞는지 점수 (100 = 이름이 똑같음) */
function scorePlace_(q, p) {
  if (p.isAddr) return 75 - p.rank * 5;
  var words = q.split(' ').filter(Boolean);
  var where = norm_(p.addr + ' ' + p.jibun), nn = norm_(p.name);
  // '진주 타이거펀치'의 '진주'처럼 주소에만 있는 낱말은 지역 이름으로 봐요
  var region = 0, rest = [];
  words.forEach(function (w) {
    var nw = norm_(w);
    if (words.length > 1 && where.indexOf(nw) >= 0 && nn.indexOf(nw) < 0) region++;
    else rest.push(w);
  });
  var s = nameScore_(norm_(rest.join('')), nn);
  s += Math.min(region * 15, 30);
  if ((SUB_PLACE.test(p.name) && !SUB_PLACE.test(q)) || (p.group === 'PK6' && !/주차/.test(q))) s -= 25;
  var km = straightMeters_(SCHOOL, p) / 1000;
  s -= 8 * Math.log(1 + km / 10) / Math.LN2;     // 멀수록 조금씩 깎기 (15km -11, 60km -22, 300km -40)
  s += (15 - p.rank) * 0.4;                        // 카카오 정확도 순위 보너스 (최대 6)
  return Math.round(s * 10) / 10;
}

function nameScore_(nq, nn) {
  if (!nq) return 30;
  var best = 0;
  variants_(nq).forEach(function (v) {
    var s;
    if (nn === v) s = 100;
    else if (nn.indexOf(v) === 0) s = 80 - Math.min(nn.length - v.length, 20);
    else if (nn.indexOf(v) > 0) s = 65 - Math.min(nn.length - v.length, 20);
    else if (nn.length >= 2 && v.indexOf(nn) >= 0) s = 50 - Math.min(v.length - nn.length, 20);
    else s = Math.round(dice_(v, nn) * 50);
    if (s > best) best = s;
  });
  return best;
}

/** 줄임말도 같이: 도마초 → 도마초등학교, 남해교육청 → 남해교육지원청 */
function variants_(nq) {
  var v = [nq];
  if (/초$/.test(nq)) v.push(nq + '등학교');
  if (/중$/.test(nq)) v.push(nq + '학교');
  if (/고$/.test(nq)) v.push(nq + '등학교');
  if (/교육청$/.test(nq)) v.push(nq.replace(/교육청$/, '교육지원청'));
  return v;
}

function norm_(s) { return String(s || '').toLowerCase().replace(/[\s()·.,\-]/g, ''); }

/** 두 글자씩 겹치는 정도 (0~1) */
function dice_(a, b) {
  if (a.length < 2 || b.length < 2) return 0;
  var bg = {}, hit = 0, i;
  for (i = 0; i < a.length - 1; i++) { var k = a.substr(i, 2); bg[k] = (bg[k] || 0) + 1; }
  for (i = 0; i < b.length - 1; i++) { var t = b.substr(i, 2); if (bg[t] > 0) { bg[t]--; hit++; } }
  return 2 * hit / (a.length - 1 + b.length - 1);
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

function shortName_(p) { return p.school ? '학교' : p.name; }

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
// 행선지 | 왕복거리(km) | 찾은 경로 | 계산한 날 | 고정
// '고정'에 체크된 줄은 '새로 계산'을 해도 바뀌지 않아요 (직접 고른 장소는 자동 체크).
// 숫자를 직접 고쳤다면 '고정'도 체크해 두세요.

function cacheKey_(dest) { return String(dest).replace(/\s+/g, ''); }

function cacheSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(CACHE_TAB);
  if (!sh) {
    sh = ss.insertSheet(CACHE_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 4).setValues([['행선지', '왕복거리(km)', '찾은 경로', '계산한 날']]);
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 260); sh.setColumnWidth(2, 100); sh.setColumnWidth(3, 520); sh.setColumnWidth(4, 100);
    sh.setTabColor('#9aa596');
  }
  if (String(sh.getRange(1, 5).getValue()) !== '고정') {     // 예전 탭에는 '고정' 열 추가
    sh.getRange(1, 5).setValue('고정');
    sh.setColumnWidth(5, 60);
  }
  sh.getRange(1, 1, 1, 5).setFontWeight('bold').setBackground('#cdeaa8');
  return sh;
}

function cacheGet_(key) {
  var sh = SpreadsheetApp.getActive().getSheetByName(CACHE_TAB);
  if (!sh || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {       // 아래쪽(최근) 줄 우선
    if (cacheKey_(rows[i][0]) === key && rows[i][1] !== '' && !isNaN(Number(rows[i][1]))) {
      return { km: Number(rows[i][1]), path: String(rows[i][2] || ''), fixed: rows[i][4] === true };
    }
  }
  return null;
}

function cachePut_(key, dest, km, path, fixed) {
  var sh = cacheSheet_();
  var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  var row = 0;
  if (sh.getLastRow() >= 2) {
    var keys = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (cacheKey_(keys[i][0]) === key) { row = i + 2; break; }
    }
  }
  if (!row) { sh.appendRow([dest, km, path, today]); row = sh.getLastRow(); }
  else sh.getRange(row, 2, 1, 3).setValues([[km, path, today]]);
  sh.getRange(row, 5).insertCheckboxes().setValue(!!fixed);
}


// ===================== 편집기에서 실행하는 시험 함수 =====================

/** ▶ 카카오 키 시험: 로그에 '✅ …' 가 나오면 성공 */
function testKakao() {
  var r = roundTrip_('진주 타이거펀치', true);
  console.log('✅ 왕복 ' + r.km + 'km\n' + r.path);
}

/** ▶ 장소를 어떻게 골랐는지 후보·점수와 함께 로그로 (시트·거리기록은 안 바꿔요) */
function testDistance() {
  ['남해병원', '남해유치원', '대장경판각문화센터', '도마초', '진주 타이거펀치']
    .forEach(function (q) {
      try {
        var list = candidates_(q).slice(0, 3);
        var f = findPlace_(q);
        console.log((f.sure ? '✅ ' : '⚠️ ') + q + '\n' + list.map(function (p) {
          return '   ' + p.score + '점  ' + p.name + ' (' + p.addr + ')';
        }).join('\n'));
      } catch (e) {
        console.log('❌ ' + q + ' → ' + e.message);
      }
    });
}
