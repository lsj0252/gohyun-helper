# 🏫 고현초 업무 도우미

남해 고현초등학교 교직원이 교실 PC에서 매일 아침 여는 **한 페이지 대시보드**예요.
오늘 일정 · 다가오는 중요 일정(D-day) · 급식 · 날씨/미세먼지 · 자주 쓰는 시트 바로가기를 한 화면에 모았어요.

> 🔒 **이 저장소는 공개예요.** PIN, 시트 ID/주소, 실제 링크 목록, API 키는 절대 올리지 마세요.
> 화면 코드(`js/config.js`)에는 Apps Script 웹앱 URL **하나만** 들어가요.

## 구조

| 맡는 곳 | 하는 일 |
|---|---|
| GitHub Pages (이 저장소) | 화면, PIN 입력창, 체크 클릭 |
| Google Apps Script 웹앱 | PIN 확인 → 데이터 묶어서 JSON 응답, 체크 저장, 외부 API 호출·캐시 |
| 구글 시트 | 운영 시트(설정·링크관리·체크기록·테스트계획) + 주간·월간 계획 시트 |

## 파일

```
index.html              화면 틀
css/style.css           디자인
js/config.js            Apps Script 웹앱 URL만
js/api.js               Apps Script 호출 (URL이 비면 가짜 데이터)
js/app.js               화면 그리기
apps-script/Code.gs     Apps Script 편집기에 붙여넣을 코드
apps-script/appsscript.json
sheet-templates/*.csv   운영 시트 탭 양식
```

## 👀 미리보기 (가짜 데이터)

주소 뒤에 아래를 붙이면 (서버 연결과 상관없이) 가짜 데이터로 화면을 볼 수 있어요.

| 주소 뒤에 붙이기 | 보이는 화면 |
|---|---|
| `?mock=1` | 일정·급식·날씨가 다 있는 화면 |
| `?demo=empty` | 빈 상태 ("오늘은 등록된 일정이 없어요" 등) |
| `?demo=error` | 급식·날씨 실패 ("정보를 불러오지 못했어요") |
| `?demo=pin` | PIN 화면 (미리보기 PIN: `0000`) |

## 🚀 GitHub Pages로 화면 올리기

1. GitHub 저장소 → **Settings** → 왼쪽 **Pages**
2. **Source**: `Deploy from a branch`
3. **Branch**: `main` / 폴더 `/ (root)` → **Save**
4. 1~2분 뒤 `https://<아이디>.github.io/gohyun-helper/` 에서 확인

## ⚙️ 전체 설정 순서

> 단계별 개발이 끝나면 자세히 채워요. (지금은 1단계: 화면 뼈대)

1. 구글 드라이브에 운영 스프레드시트 만들기 → `sheet-templates`의 CSV로 탭 4개 만들기
   - CSV 내려받기: GitHub에서 파일 클릭 → 오른쪽 위 ⬇️(Download raw file)
   - 파일 → 가져오기 → 업로드 → **"새 시트 삽입"** 으로 CSV 4개를 하나씩
   - 탭 이름이 정확히 `설정` `링크관리` `체크기록` `테스트계획`인지 확인 (다르면 더블클릭해서 고치기)
   - 설정 탭 B열 서식을 **일반 텍스트**로 바꾸고 PIN 입력
2. 확장 프로그램 → Apps Script → `Code.gs`, `appsscript.json` 붙여넣기
   - `appsscript.json`이 안 보이면: 왼쪽 ⚙️ 프로젝트 설정 → **"편집기에서 'appsscript.json' 매니페스트 파일 표시"** 체크
   - 함수 목록에서 `testDashboard` 선택 → ▶ 실행 → 권한 승인 → 실행 로그 확인
   - `makeTestPlan` 실행 → 테스트계획 탭에 오늘 기준 가짜 일정이 생겨요 (`testPlan`으로 확인)
3. API 키 발급: 나이스 교육정보 개방 포털, 공공데이터포털(기상청 단기예보, 에어코리아 대기오염정보)
4. 스크립트 속성에 `NEIS_KEY`, `DATA_GO_KR_KEY` 저장 → `findSchoolCode()` 실행 → `SCHOOL_CODE`, `OFFICE_CODE` 저장
   - 스크립트 속성: Apps Script 왼쪽 ⚙️ 프로젝트 설정 → 맨 아래 **스크립트 속성 추가**
   - `testMeal` 실행 → 로그에서 [원본 응답]과 [정리 결과] 확인 (급식 없는 날은 0건이 정상)
   - `testWeather` 실행 → 격자 nx=77, ny=69 확인 + 날씨 정리 결과
   - `findAirStation` 실행 → '남해'가 들어간 측정소 이름을 설정 탭 `AIR_STATION`에 → `testAir`로 확인
5. 배포 → 새 배포 → 웹앱 (실행: 나, 액세스: 모든 사용자) → URL 복사
6. `js/config.js`에 URL 붙여넣기 → 커밋 → GitHub Pages 켜기
7. 코드 수정 후에는 **배포 관리 → 기존 배포 수정(새 버전)** 으로 재배포 (URL 유지)
8. 실제 2027 계획 시트가 생기면 설정 탭의 `PLAN_SHEET_ID`, `PLAN_SHEET_TAB`만 바꾸기
