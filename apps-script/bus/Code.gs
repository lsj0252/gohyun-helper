/**
 * 통학버스 배차신청 시트 - Apps Script
 * (붙이는 곳: 배차신청 시트 → 확장 프로그램 → Apps Script)
 *
 * ⚠️ 이 파일은 공개 저장소에 있어요. 카카오 키는 여기에 쓰지 말고
 *    프로젝트 설정 → 스크립트 속성 KAKAO_REST_KEY 에 넣어요.
 *
 * 진행 상황
 *   ✅ 1단계: testKakao — 카카오 키 시험 (장소검색 → 자동차 길찾기)
 *   ⬜ 2단계: 행선지 입력 → 왕복거리 자동 채우기, 새 학년도로 비우기 메뉴
 */

// 고현초 위치 (경도 x, 위도 y) — 남해군 고현면 고설로 31
var SCHOOL = { x: 127.878543, y: 34.8965691 };

/** ▶ 카카오 키 시험: 로그에 '✅ 편도 …km → 왕복 약 …km'가 나오면 성공 */
function testKakao() {
  var key = PropertiesService.getScriptProperties().getProperty('KAKAO_REST_KEY');
  if (!key) throw new Error('스크립트 속성에 KAKAO_REST_KEY가 없어요');
  var opt = { headers: { Authorization: 'KakaoAK ' + key }, muteHttpExceptions: true };

  // ① 장소검색 (학교에서 가까운 순)
  var q = '진주 타이거펀치';
  var r1 = UrlFetchApp.fetch('https://dapi.kakao.com/v2/local/search/keyword.json?query=' +
    encodeURIComponent(q) + '&x=' + SCHOOL.x + '&y=' + SCHOOL.y + '&sort=distance&size=3', opt);
  console.log('① 장소검색 응답 ' + r1.getResponseCode() + ' : ' + r1.getContentText().slice(0, 200));
  if (r1.getResponseCode() !== 200) return;
  var place = JSON.parse(r1.getContentText()).documents[0];
  if (!place) { console.log('장소를 못 찾았어요'); return; }
  console.log('찾은 곳: ' + place.place_name + ' / ' + (place.road_address_name || place.address_name));

  // ② 자동차 길찾기 (학교 → 행선지)
  var r2 = UrlFetchApp.fetch('https://apis-navi.kakaomobility.com/v1/directions?origin=' +
    SCHOOL.x + ',' + SCHOOL.y + '&destination=' + place.x + ',' + place.y, opt);
  console.log('② 길찾기 응답 ' + r2.getResponseCode() + ' : ' + r2.getContentText().slice(0, 200));
  if (r2.getResponseCode() !== 200) return;
  var route = JSON.parse(r2.getContentText()).routes[0];
  if (route.result_code !== 0) { console.log('길을 못 찾았어요: ' + route.result_msg); return; }
  var km = route.summary.distance / 1000;
  console.log('✅ 편도 ' + km.toFixed(1) + 'km → 왕복 약 ' + Math.round(km * 2) + 'km');
}
