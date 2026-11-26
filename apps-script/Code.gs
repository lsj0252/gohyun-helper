/**
 * 고현초 업무 도우미 - Apps Script (데이터 창구)
 *
 * ⚠️ 이 파일은 공개 저장소에 있어요. PIN·API 키·시트 ID를 여기에 쓰지 마세요.
 *    - PIN, 계획 시트 ID 등 → 운영 시트의 '설정' 탭
 *    - API 키(NEIS_KEY, DATA_GO_KR_KEY), 학교 코드 → 프로젝트 설정 > 스크립트 속성
 *
 * 1단계(뼈대)에서는 비어 있어요. 2단계부터 채워 나갑니다.
 *   2단계: 설정·링크관리 읽기, PIN 확인, dashboard(title·today·links)
 *   3단계: 계획 시트 → 오늘 일정, 다가오는 중요 일정
 *   4단계: 공유 체크(toggleCheck, checks)
 *   5단계: 급식(나이스)
 *   6단계: 날씨(기상청)·미세먼지(에어코리아)
 */

function doPost(e) {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: false, error: 'SERVER', message: '아직 준비 중이에요 (1단계)' }))
    .setMimeType(ContentService.MimeType.JSON);
}
