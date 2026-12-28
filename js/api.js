// =========================================================
// api.js: Apps Script 웹앱과 대화하는 곳
// - 모든 응답 모양: { ok: true, data } 또는 { ok: false, error: 'PIN'|'SERVER', message }
// - API_URL이 비어 있으면 가짜 데이터(MOCK)로 동작해요.
//   주소창 뒤에 ?mock=1 / ?demo=empty / ?demo=error / ?demo=pin 을 붙이면
//   (URL이 있어도) 가짜 데이터·빈 상태·실패·PIN 화면을 미리 볼 수 있어요.
// =========================================================
(function () {
  'use strict';

  var PARAMS = new URLSearchParams(location.search);
  var DEMO = PARAMS.get('demo') || '';
  // ?demo=... 또는 ?mock=1 이면 URL이 있어도 가짜 데이터로 (디자인 확인용)
  var FORCE_MOCK = !!DEMO || PARAMS.get('mock') === '1';
  var TIMEOUT_MS = 30 * 1000;
  var TIMEOUT_LONG_MS = 90 * 1000;   // 이수증 제출(PDF 올리기)은 더 오래 기다려요
  var URL = FORCE_MOCK ? '' : ((window.APP_CONFIG && window.APP_CONFIG.API_URL) || '');

  // ----- 진짜 호출 -----
  // Content-Type을 일부러 안 붙여요 → 브라우저가 text/plain으로 보내서
  // CORS 사전 요청(preflight: 본 요청 전에 "보내도 돼?" 묻는 요청)이 생기지 않아요.
  async function call(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    // 30초 안에 답이 없으면 포기 (Apps Script가 가끔 오래 멈춰 있을 때)
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, action === 'certSubmit' ? TIMEOUT_LONG_MS : TIMEOUT_MS);
    var res;
    try {
      res = await fetch(URL, { method: 'POST', body: JSON.stringify(body), redirect: 'follow', signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      return e && e.name === 'AbortError'
        ? { ok: false, error: 'NETWORK', message: '서버 응답이 너무 늦어요. 잠시 후 다시 시도해 주세요.' }
        : { ok: false, error: 'NETWORK', message: '인터넷 연결을 확인해 주세요.' };
    }
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, error: 'SERVER', message: '서버 응답 오류 (' + res.status + ')' };
    }
    try {
      return await res.json();
    } catch (e) {
      // JSON이 아닌 페이지(로그인 화면, 오류 페이지)가 왔을 때 → 대부분 배포 설정 문제
      return { ok: false, error: 'SERVER', message: '서버 응답을 읽지 못했어요. 웹앱 배포의 액세스가 "모든 사용자"인지 확인해 주세요.' };
    }
  }

  // ----- 가짜 데이터 (미리보기용, 실제 정보 아님) -----
  var mockChecks = {}; // key → true/false

  function kstToday() {
    // 브라우저 시간과 상관없이 한국 날짜로
    var s = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }); // 2026-11-26
    var p = s.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function ymd(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  var WEEK = ['일', '월', '화', '수', '목', '금', '토'];

  function mockDashboard() {
    var t = kstToday();
    var today = { date: ymd(t), year: t.getFullYear(), month: t.getMonth() + 1, day: t.getDate(), weekday: WEEK[t.getDay()] };

    var todayEvents = DEMO === 'empty' ? [] : [
      { key: 'm1', time: '', content: '교내 독서 주간', target: '전교생', category: '행사', owner: '', startDate: ymd(addDays(t, -2)), endDate: ymd(addDays(t, 2)) },
      { key: 'm2', time: '08:40', content: '아침 방송 조회', target: '전교생', category: '학사', owner: '' },
      { key: 'm3', time: '13:00', content: '학년별 교육과정 협의회', target: '담임', category: '업무', owner: '김교사' },
      { key: 'm4', time: '14:40', content: '학교폭력 예방 교직원 연수', target: '전 교직원', category: '연수', owner: '박교사' },
      { key: 'm5', time: '16:00', content: '방과후 강사 간담회', target: '관련 교직원', category: '업무', owner: '' }
    ].map(function (e) { e.checked = !!mockChecks[e.key]; return e; });

    var upcoming = DEMO === 'empty' ? [] : [
      { date: ymd(addDays(t, 1)), content: '학부모 공개수업', category: '학사', dday: 1 },
      { date: ymd(addDays(t, 6)), content: '2학기 학교운영위원회', category: '업무', dday: 6 },
      { date: ymd(addDays(t, 12)), content: '겨울 학예회', category: '행사', dday: 12 },
      { date: ymd(addDays(t, 19)), content: '정보공시 마감', category: '업무', dday: 19 },
      { date: ymd(addDays(t, 27)), content: '겨울방학식', category: '학사', dday: 27 }
    ].map(function (u) {
      var p = u.date.split('-').map(Number);
      u.weekday = WEEK[new Date(p[0], p[1] - 1, p[2]).getDay()];
      return u;
    });

    var meal = DEMO === 'error' ? { error: true }
      : DEMO === 'empty' ? { empty: true }
      : { items: ['현미밥', '쇠고기미역국', '닭갈비', '도토리묵무침', '배추김치', '귤'], calorie: '642.3 Kcal' };

    var weather = DEMO === 'error' ? { error: true }
      : { temp: 9, sky: '구름많음', pty: '없음', max: 13, min: 4, pop: 20 };

    var air = DEMO === 'error' ? { error: true }
      : { station: '남해읍', pm10: 42, pm25: 18, pm10Grade: '보통', pm25Grade: '보통', time: today.date + ' 07:00' };

    var links = [
      { category: '업무 계획', items: [
        { name: '2027 주간·월간 계획', url: 'https://docs.google.com/spreadsheets/d/EXAMPLE', icon: '🗓️', desc: '학사일정 원본' },
        { name: '학년 협의록', url: 'https://docs.google.com/document/d/EXAMPLE', icon: '📝', desc: '' }
      ]},
      { category: '업무 도구', items: [
        { name: '출결 도우미', url: 'https://script.google.com/macros/s/EXAMPLE/exec', icon: '✅', desc: '웹앱' },
        { name: '물품 신청', url: 'https://docs.google.com/spreadsheets/d/EXAMPLE2', icon: '📦', desc: '월말 마감' },
        { name: '업무 분장표', url: 'https://docs.google.com/spreadsheets/d/EXAMPLE3', icon: '', desc: '' }
      ]},
      { category: '편의 자료', items: [
        { name: '교실 시간표 양식', url: 'https://docs.google.com/document/d/EXAMPLE2', icon: '⏰', desc: '' }
      ]},
      { category: '시설 예약', items: [
        { name: '강당 예약', url: 'https://docs.google.com/spreadsheets/d/EXAMPLE4', icon: '🏫', desc: '' },
        { name: '컴퓨터실 예약', url: 'https://docs.google.com/spreadsheets/d/EXAMPLE5', icon: '💻', desc: '' }
      ]},
      { category: '자주 쓰는 사이트', items: [
        { name: '예시 사이트', url: 'https://example.com', icon: '🌐', desc: '실제 주소는 시트에서 관리' }
      ]}
    ];

    return {
      title: '2027 고현초 업무 도우미 (미리보기)',
      today: today,
      todayEvents: todayEvents,
      upcoming: upcoming,
      meal: meal, weather: weather, air: air,
      links: links,
      weekNotes: DEMO === 'empty' ? null : mockWeekNotes(t)
    };
  }

  // 이번 주 안내 (가짜): 이번 주 월~금, 소제목 예시 포함
  function mockWeekNotes(t) {
    var sun = addDays(t, -t.getDay());
    var day = function (i, items) { var d = addDays(sun, i); return { date: ymd(d), weekday: WEEK[i], items: items }; };
    return {
      start: ymd(sun), end: ymd(addDays(sun, 6)),
      common: [
        { heading: '행정실', text: '이번 주 시청각실 공사로 사용 금지' },
        { heading: '교무', text: '다음 주 학사일정 변경 사항 메신저 확인' }
      ],
      days: [
        day(1, [{ heading: '', text: '주간 업무 계획 제출' }]),
        day(2, [{ heading: '교장·교감', text: '교육지원청 회의 출장(오후)' }, { heading: '', text: '보결: 3학년 5교시' }]),
        day(3, []),
        day(4, [{ heading: '', text: '학교운영위원회 자료 제출 마감' }]),
        day(5, [{ heading: '행정실', text: '물품 신청 마감' }, { heading: '', text: '기초학력 강사 미출근' }])
      ]
    };
  }

  // 업무분장·내선번호 미리보기 (가짜 이름·번호 — 실제 정보 아님)
  function mockDuties() {
    var P = function (role, ext, name, title, tasks, rooms) {
      return { role: role, ext: ext, name: name, title: title || '', tasks: tasks, rooms: rooms || [] };
    };
    return {
      title: '(미리보기) 교육활동 운영 및 지원 분장표',
      groups: DEMO === 'empty' ? [] : [
        { name: '학교장', people: [P('교장', '100', '김교장', '', ['학교 업무 총괄'])] },
        { name: '교무행정팀', people: [
          P('교감(팀장)', '102', '이교감', '', ['교무관리', '인사일반', '학부모회', '청렴', '교육활동보호']),
          P('전담', '123', '박선생', '행복부장', ['학생자치', '과학교육', '영어교육(캠프)', '안전교육'], ['과학실']),
          P('교무행정원', '106', '최주무', '', ['공문 처리', '홈페이지 관리', 'NEIS 권한관리', '정보공시'], ['휴게실'])
        ] },
        { name: '담임', people: [
          P('1학년', '111', '정선생', '연구부장', ['교육과정', '학생평가', '학교평가(자체,외부)']),
          P('2학년', '121', '강선생', '', ['인성교육', '상담', '학교폭력'], ['상담실']),
          P('3학년', '131', '조선생', '', ['생활기록부', '현장체험학습', '방학중 캠프']),
          P('4학년', '141', '윤선생', '', ['정보교육', '방송', 'NEIS', '동아리'], ['방송실', '컴퓨터실'])
        ] },
        { name: '급식소', people: [
          P('영양교사', '116', '장영양', '', ['급식업무', '수질검사']),
          P('조리실무사', '', '임조리', '', ['조리업무보조'])
        ] },
        { name: '행정실', people: [
          P('행정실장', '105', '한실장', '', ['일반행정 총괄', '학교회계(예산,결산)', '계약업무']),
          P('통학버스', '108', '오기사', '', ['통학버스 운행·관리', '현장학습 운행 지원'])
        ] }
      ]
    };
  }

  // ----- 이수증 미리보기 (가짜 이름·번호 — 실제 정보 아님) -----
  var mockCertState = null;
  function mockCertInit() {
    if (mockCertState) return mockCertState;
    var G = { T: '교원', S: '직원', C: '계약제교직원', V: '교육활동참여자' };
    var people = [
      ['○○초등학교', '교장', '김교장', G.T, []], ['○○초등학교', '교감', '이교감', G.T, ['미세먼지담당']],
      ['○○초등학교', '교사', '홍길동', G.T, ['기초학력담당']], ['○○초등학교', '교사', '박선생', G.T, []],
      ['○○초등학교', '교사', '이선생(방과후)', G.T, []], ['○○초등학교', '행정실장', '한실장', G.S, ['식품위생']],
      ['○○초등학교', '주무관', '정주무', G.S, []], ['○○초등학교', '조리실무사', '임조리', G.C, ['현업']],
      ['○○초등학교', '돌봄전담사', '윤돌봄', G.C, []], ['○○초등학교', '탑승도우미', '오도우미', G.V, []]
    ].map(function (r) { return { dept: r[0], rank: r[1], name: r[2], group: r[3], tags: r[4] }; });
    var A = [G.T, G.S, G.C], TS = [G.T, G.S];
    var T = function (name, groups, tags, need, pkg, kw, note, start, end) {
      return { name: name, groups: groups, tags: tags || [], need: need, pkg: pkg ? [pkg] : [], keywords: kw.split(', '), note: note || '', start: start || '', end: end || '' };
    };
    var trainings = [
      T('아동학대 신고의무자 교육', A, 0, 1, '아동학대', '아동학대'),
      T('긴급복지 신고의무자 교육', A, 0, 1, '긴급복지', '긴급복지'),
      T('장애인식개선 교육', A, 0, 1, '장애인식', '장애인식, 장애인 인식'),
      T('4대 폭력 예방교육', A, 0, 4, '4대폭력', '4대폭력, 폭력예방교육, 한국양성평등교육', '성희롱·성매매·성폭력·가정폭력 각 1시간'),
      T('직장 내 괴롭힘 예방교육', A, 0, 1, '직장내괴롭힘', '직장 내 괴롭힘, 직장내괴롭힘'),
      T('부패방지(청렴) 교육', TS, 0, 2, '부패방지', '청렴, 부패방지'),
      T('개인정보 보호 교육', TS, 0, 1, '개인정보', '개인정보'),
      T('정보보안(사이버보안) 교육', TS, 0, 1, '정보보안', '정보보안, 사이버보안'),
      T('응급처치(심폐소생술) 교육', A, 0, 3, '', '심폐소생술, 응급처치', '대면 연수는 담당자가 인정내역 탭에 직접 입력'),
      T('학교안전교육 (3년 15시간)', TS, 0, 15, '', '(안전), 안전교육, 학교안전', '7대 영역 중 3개 이상 조건은 담당자 확인', '2024-03-01', '2027-02-28'),
      T('학교안전교육 (계약제)', [G.C], 0, 4, '', '(안전), 안전교육, 학교안전'),
      T('학교안전교육 (교육활동참여자)', [G.V], 0, 0, '', '(안전), 안전교육, 학교안전'),
      T('통일교육', [G.T], 0, 1, '통일교육', '통일교육, 평화통일'),
      T('학교폭력 예방교육', [G.T], 0, 1, '학교폭력', '학교폭력'),
      T('교육활동 침해행위 예방교육', [G.T], 0, 1, '교육활동침해', '교육활동 침해, 교육활동침해, 교육활동 보호'),
      T('감염병 예방교육', A, 0, 1, '감염병예방', '감염병'),
      T('장애인학대 및 장애인 대상 성범죄 예방교육', A, 0, 1, '장애인학대', '장애인학대'),
      T('다문화교육', [G.T], 0, 1, '다문화교육', '다문화'),
      T('성인지교육', A, 0, 1, '성인지', '성인지'),
      T('기초학력 연수', [G.T], ['기초학력담당'], 15, '', '기초학력'),
      T('미세먼지 대응교육', [G.T, G.C], ['미세먼지담당'], 1, '', '미세먼지'),
      T('산업안전보건교육', [G.S, G.C], ['현업'], 12, '', '산업안전'),
      T('식품위생교육', TS, ['식품위생'], 3, '', '식품위생')
    ];
    var credits = [
      ['김교장', '통일교육', 2, '2026-05-10', '원격통일교육-초중-직무2026-000001', '2026년 초등교원 기본과정', '웹'],
      ['박선생', '4대 폭력 예방교육', 2, '2026-04-02', '예시연수원-2026-000002', '(4대폭력예방) 예시 과정', '웹'],
      ['박선생', '학교안전교육 (3년 15시간)', 15, '2025-07-01', '예시연수원-2025-000003', '(안전) 예시 학교 안전교육', '웹'],
      ['정주무', '응급처치(심폐소생술) 교육', 3, '', '', '심폐소생술 대면 연수', '직접'],
      ['오도우미', '학교안전교육 (교육활동참여자)', 1, '2026-09-01', '', '탑승 안전교육 (대면)', '직접']
    ].map(function (r) { return { name: r[0], training: r[1], hours: r[2], date: r[3], no: r[4], course: r[5], src: r[6] }; });
    mockCertState = { people: people, trainings: trainings, credits: credits, certs: [], rec: 0 };
    return mockCertState;
  }
  // 서버(certCompute_)와 같은 판정
  function mockCertData() {
    var st = mockCertInit();
    var period = { start: '2026-03-01', end: '2027-02-28' };
    var key = function (s) { return String(s || '').replace(/\s+/g, ''); };
    var trainings = st.trainings.map(function (t) {
      return Object.assign({}, t, { start: t.start || period.start, end: t.end || period.end });
    });
    var sums = st.people.map(function () { return trainings.map(function () { return { h: 0, n: 0 }; }); });
    var records = [];
    st.credits.forEach(function (c) {
      var pi = st.people.findIndex(function (p) { return key(p.name) === key(c.name); });
      var ti = trainings.findIndex(function (t) { return key(t.name) === key(c.training); });
      if (pi < 0 || ti < 0) return;
      var t = trainings[ti];
      var counted = !c.date || (c.date >= t.start && c.date <= t.end);
      records.push({ p: pi, t: ti, h: c.hours, date: c.date, no: c.no, course: c.course, src: c.src, counted: counted });
      if (counted) { sums[pi][ti].h += c.hours; sums[pi][ti].n++; }
    });
    var cells = st.people.map(function (p, pi) {
      return trainings.map(function (t, ti) {
        var okG = !t.groups.length || t.groups.indexOf(p.group) > -1;
        var okT = !t.tags.length || t.tags.some(function (x) { return p.tags.indexOf(x) > -1; });
        if (!okG || !okT) return { s: 'na' };
        var x = sums[pi][ti], h = Math.round(x.h * 10) / 10;
        return { s: t.need <= 0 ? (x.n ? 'done' : 'none') : (h >= t.need ? 'done' : (h > 0 ? 'part' : 'none')), h: h };
      });
    });
    return {
      year: 2026, period: period,
      people: st.people.map(function (p) { return { name: p.name, dept: p.dept, rank: p.rank, group: p.group }; }),
      trainings: trainings, cells: DEMO === 'empty' ? cells.map(function (r) { return r.map(function (c) { return c.s === 'na' ? c : { s: 'none', h: 0 }; }); }) : cells,
      records: DEMO === 'empty' ? [] : records
    };
  }
  function mockCertSubmit(p) {
    var st = mockCertInit();
    if (!p.file || !p.file.data) return { ok: false, error: 'INPUT', message: '이수증 PDF가 없어요.' };
    var dup = st.certs.some(function (c) { return c.name === p.name && p.number && c.number === p.number; });
    if (dup) return { ok: false, error: 'INPUT', message: '이미 제출한 이수증이에요 (미리보기).' };
    if (!p.picks || !p.picks.length) return { ok: false, error: 'INPUT', message: '인정받을 연수를 하나 이상 골라 주세요.' };
    st.rec++;
    st.certs.push({ name: p.name, number: p.number });
    p.picks.forEach(function (x) {
      st.credits.push({ name: p.name, training: x.name, hours: Number(x.hours) || 0, date: p.date, no: p.number, course: p.course, src: '자동' });
    });
    return { ok: true, data: { rec: st.rec, count: p.picks.length, data: mockCertData() } };
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function mock(action, payload) {
    await wait(500); // 불러오는 중 화면을 볼 수 있게 살짝 기다리기
    if (DEMO === 'pin' && payload.pin !== '0000') {
      return { ok: false, error: 'PIN', message: 'PIN이 맞지 않아요. (미리보기 PIN: 0000)' };
    }
    if (action === 'dashboard') return { ok: true, data: mockDashboard() };
    if (action === 'duties') return { ok: true, data: mockDuties() };
    if (action === 'cert') return DEMO === 'error' ? { ok: false, error: 'SERVER', message: '(미리보기) 서버 오류 예시' } : { ok: true, data: mockCertData() };
    if (action === 'certSubmit') { await wait(700); return mockCertSubmit(payload); }
    if (action === 'checks') return { ok: true, data: { date: payload.date, checks: mockChecks } };
    if (action === 'toggleCheck') {
      mockChecks[payload.key] = typeof payload.checked === 'boolean' ? payload.checked : !mockChecks[payload.key];
      return { ok: true, data: { date: payload.date, checks: mockChecks } };
    }
    return { ok: false, error: 'SERVER', message: '알 수 없는 요청' };
  }

  function send(action, payload) {
    return URL ? call(action, payload) : mock(action, payload);
  }

  window.Api = {
    isMock: !URL,
    demo: DEMO,
    dashboard: function (pin) { return send('dashboard', { pin: pin }); },
    checks: function (pin, date) { return send('checks', { pin: pin, date: date }); },
    duties: function (pin) { return send('duties', { pin: pin }); },
    // 이수증: 명단·연수·이수 판정 / 제출 (PDF는 base64, 이수증 글자 전체는 보내지 않음)
    cert: function (pin) { return send('cert', { pin: pin }); },
    certSubmit: function (pin, payload) { return send('certSubmit', Object.assign({ pin: pin }, payload)); },
    // checked: 바꾸고 싶은 상태(true/false). 동시에 눌러도 결과가 같게 '원하는 상태'를 보내요.
    toggleCheck: function (pin, date, key, content, checked) {
      return send('toggleCheck', { pin: pin, date: date, key: key, content: content, checked: checked });
    }
  };
})();
