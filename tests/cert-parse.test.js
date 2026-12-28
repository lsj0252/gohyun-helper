// 이수증 글자 읽기 테스트 — 실행: node tests/cert-parse.test.js
// ⚠️ 가짜 이름·가짜 번호만 써요 (실제 이수증 내용은 저장소에 넣지 않음)
'use strict';
var assert = require('assert');
var P = require('../js/cert-parse.js');

var T = function (name, pkg, kw) { return { name: name, pkg: P.splitList(pkg), keywords: P.splitList(kw) }; };
var TRAININGS = [
  T('아동학대 신고의무자 교육', '아동학대', '아동학대'),
  T('긴급복지 신고의무자 교육', '긴급복지', '긴급복지'),
  T('장애인식개선 교육', '장애인식', '장애인식, 장애인 인식'),
  T('4대 폭력 예방교육', '4대폭력', '4대폭력, 폭력예방교육, 한국양성평등교육'),
  T('직장 내 괴롭힘 예방교육', '직장내괴롭힘', '직장 내 괴롭힘, 직장내괴롭힘'),
  T('부패방지(청렴) 교육', '부패방지', '청렴, 부패방지'),
  T('학교안전교육 (3년 15시간)', '', '(안전), 안전교육, 학교안전'),
  T('통일교육', '통일교육', '통일교육, 평화통일'),
  T('학교폭력 예방교육', '학교폭력', '학교폭력'),
  T('교육활동 침해행위 예방교육', '교육활동침해', '교육활동 침해, 교육활동침해, 교육활동 보호'),
  T('감염병 예방교육', '감염병예방', '감염병'),
  T('장애인학대 및 장애인 대상 성범죄 예방교육', '장애인학대', '장애인학대'),
  T('다문화교육', '다문화교육', '다문화'),
  T('기초학력 연수', '', '기초학력')
];
var picks = function (r) { return r.picks.map(function (p) { return p.name + ':' + p.hours; }); };
var n = 0;
function test(name, fn) { fn(); n++; console.log('✅ ' + name); }

test('경남교육연수원 꾸러미: 차시 목록이 두 줄로 나뉘고 사이에 라벨', function () {
  var r = P.parse([
    '제 경남교연-2026-000111 호', '이 수 증',
    '과 정 명 : (교원)2026년 법정의무연수 꾸러미 과정', 'I, II (통합)',
    '성 명 : 홍길동', '직 급 : 초등학교교사', '연 수 기 간 : 2026.03.12.~2026.06.25.',
    '이 수 시 간 : 25시간 (1500분)',
    '긴급복지1,장애인식1,장애인학대1,부정청탁,부패방지2,정보공개1,감염병예방1,공직자안보1,인성1,교육',
    '법정의무연수 차',
    '활동침해1,아동학대1,학교폭력2,다문화교육5,적극행정1,이해충돌방지1,4대폭력4',
    '위와 같이 이수하였음을 증명합니다.', '2026 년 6 월 25 일'
  ], '홍길동', TRAININGS);
  assert.strictEqual(r.number, '경남교연-2026-000111');
  assert.strictEqual(r.course, '(교원)2026년 법정의무연수 꾸러미 과정 I, II (통합)');
  assert.strictEqual(r.hours, 25);
  assert.strictEqual(r.date, '2026-06-25');
  assert.strictEqual(r.nameFound, true);
  assert.strictEqual(r.rule, 'package');
  assert.deepStrictEqual(picks(r), [
    '긴급복지 신고의무자 교육:1', '장애인식개선 교육:1', '장애인학대 및 장애인 대상 성범죄 예방교육:1', '부패방지(청렴) 교육:2',
    '감염병 예방교육:1', '교육활동 침해행위 예방교육:1', '아동학대 신고의무자 교육:1', '학교폭력 예방교육:2', '다문화교육:5', '4대 폭력 예방교육:4'
  ]);
  assert.deepStrictEqual(r.extras.map(function (e) { return e.name; }), ['부정청탁', '정보공개', '공직자안보', '인성', '적극행정', '이해충돌방지']);
});

test('통일교육원: 글자가 한 글자씩 따로 놓인 PDF + 과정명에 통일 없음 → 이수번호로', function () {
  // 글자 하나씩 x 위치만 다른 조각 (붙어 있으면 띄어 쓰지 않음)
  function chars(s, y, gapAfter) {
    var out = [], x = 90;
    s.split('').forEach(function (ch, i) {
      out.push({ str: ch, x: x, y: y, w: 11, h: 12, page: 1 });
      x += 11 + (gapAfter && gapAfter.indexOf(i) > -1 ? 8 : 0.3);
    });
    return out;
  }
  var items = [].concat(
    chars('원격통일교육-초중-직무2026-000222', 700),
    chars('성명:홍길동', 660, [2]),
    chars('과정:2026년5기초등교원기본과정', 640, [2, 7, 9, 13]),
    chars('(교육인정시간:3시간)', 620),
    chars('2026년06월22일', 600, [4, 7])
  );
  var lines = P.linesFromItems(items);
  assert.strictEqual(lines[0], '원격통일교육-초중-직무2026-000222');
  assert.strictEqual(lines[2], '과정: 2026년 5기 초등교원 기본과정');
  var r = P.parse(lines, '홍길동', TRAININGS);
  assert.strictEqual(r.number, '원격통일교육-초중-직무2026-000222');
  assert.strictEqual(r.course, '2026년 5기 초등교원 기본과정');
  assert.strictEqual(r.hours, 3);
  assert.strictEqual(r.date, '2026-06-22');
  assert.deepStrictEqual(picks(r), ['통일교육:3']);
  assert.strictEqual(r.picks[0].why, '이수번호에 「통일교육」');
});

test('아이스크림: 해당법정의무교육 줄 → 그 줄의 시간', function () {
  var r = P.parse([
    '이수번호: 아이스크림-초-직무-2026-00000333', '성명: 홍길동',
    '연수과정:기초학력의 첫걸음, 수학교육', '연수시간:15시간',
    '해당법정의무교육: 학습부진아 등의 학습능력 향상을 위한 기초학력 지도 역량 강화 연수 15시간', '2026년 8월 3일'
  ], '홍길동', TRAININGS);
  assert.strictEqual(r.number, '아이스크림-초-직무-2026-00000333');
  assert.strictEqual(r.course, '기초학력의 첫걸음, 수학교육');
  assert.strictEqual(r.rule, 'law');
  assert.deepStrictEqual(picks(r), ['기초학력 연수:15']);
});

test('양성평등교육진흥원: 이수번호·과정명 키워드 → 4대 폭력', function () {
  var r = P.parse([
    '한국양성평등교육-유치원-직무(법정)-2026-0000444', '과정명 : (4대폭력예방)평등한 일상, 폭력예방교육2',
    '성명 : 홍길동', '이수시간 : 4시간', '2026년 4월 2일'
  ], '홍길동', TRAININGS);
  assert.strictEqual(r.number, '한국양성평등교육-유치원-직무(법정)-2026-0000444');
  assert.deepStrictEqual(picks(r), ['4대 폭력 예방교육:4']);
});

test('학교안전교육: (안전) 과정명 → 총 시간', function () {
  var r = P.parse([
    '제 경남교연-2026-000555 호', '과 정 명 : (교원)(안전)지역 안전체험관을 통한 체험 중심 학교 안전교육[정책]',
    '성 명 : 홍길동', '이 수 시 간 : 15시간 (900분)', '위와 같이 이수하였음을 증명합니다.', '2026년 7월 1일'
  ], '홍길동', TRAININGS);
  assert.strictEqual(r.rule, 'keyword');
  assert.deepStrictEqual(picks(r), ['학교안전교육 (3년 15시간):15']);
});

test('직장 내 괴롭힘 (띄어쓰기 달라도)', function () {
  var r = P.parse(['제 경남교연-2026-000666 호', '과 정 명 : (교원)직장 내 괴롭힘 금지의 이해', '성 명 : 홍 길 동', '이 수 시 간 : 2시간', '2026년 5월 1일'], '홍길동', TRAININGS);
  assert.strictEqual(r.nameFound, true);
  assert.deepStrictEqual(picks(r), ['직장 내 괴롭힘 예방교육:2']);
});

test('다른 사람 이수증 → nameFound false, 동명이인 괄호는 떼고 비교', function () {
  var lines = ['과 정 명 : 예시 과정', '성 명 : 김철수', '이 수 시 간 : 1시간'];
  assert.strictEqual(P.parse(lines, '홍길동', TRAININGS).nameFound, false);
  assert.strictEqual(P.parse(lines, '김철수(방과후)', TRAININGS).nameFound, true);
  assert.strictEqual(P.baseName('김철수(방과후)'), '김철수');
});

test('글자 없는 PDF(스캔본) / 아무것도 못 찾음', function () {
  assert.strictEqual(P.parse([], '홍길동', TRAININGS).hasText, false);
  var r = P.parse(['수료증', '과정명: 그림책 수업 이야기', '성명: 홍길동', '이수시간: 30시간', '2026년 1월 9일'], '홍길동', TRAININGS);
  assert.strictEqual(r.hasText, true);
  assert.strictEqual(r.rule, 'none');
  assert.deepStrictEqual(r.picks, []);
  assert.strictEqual(r.hours, 30);
});

test('생년월일 같은 앞쪽 날짜가 아니라 맨 아래 발급일을 이수일로', function () {
  var r = P.parse(['성 명 : 홍길동', '생 년 월 일 : 2001년 1월 2일', '이 수 시 간 : 1시간', '2026년 9월 9일'], '홍길동', TRAININGS);
  assert.strictEqual(r.date, '2026-09-09');
});

console.log('\n모두 통과 (' + n + '개)');
