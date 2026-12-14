import test from 'node:test';
import assert from 'node:assert/strict';
import { aiFillChunk, aiPickPerf, aiPlanTeam, cleanRows, companyBlock, makeAlias } from '../../modules/rfp/fill-data.js';

const data = {
  co: [{ 항목: '상호', 값: '주식회사 테스트' }, { 항목: '대표자', 값: '최대표' }],
  fin: [], chist: [], perf: [],
  staff: ['최대표', '김민수', '김민', '박하나', '이두리', '정세나', '한여섯'].map((n, i) => ({ 성명: n, 생년월일: `1990.0${i + 1}.05`, 재직: 'Y', PM후보: i < 2 ? 'Y' : '', 직위: '매니저' })),
  hist: [{ 성명: '김민수', 구분: '사업수행', 내용: '포럼 운영' }],
  roster: [{ 이름: '박하나' }],
};

test('Claude에 보내는 글: 이름은 번호로, 생년월일·나이·이메일·휴대전화는 가림', () => {
  const a = makeAlias(data);
  const hidden = a.hide('김민수 · 김민 · 대표 최대표 · 1990.02.05 · 1990년 3월 5일 · 만 36세 · x@y.kr · 010-1234-5678 · 2025.03 ~ 2025.11');
  assert.doesNotMatch(hidden, /김민|최대표|1990|36세|x@y|010-/);
  assert.match(hidden, /2025\.03 ~ 2025\.11/);
  assert.equal(a.show(a.hide('김민수 담당')), '김민수 담당');
  const block = companyBlock(data, a);
  assert.doesNotMatch(block, /김민수|최대표|박하나|1990\.0/);
});

test('기준 데이터 정리: 정해진 열만, 주민번호 값·항목 제거, 재무 숫자 정리', () => {
  assert.deepEqual(cleanRows('재무현황', [{ 연도: '2025', 자산총계: '1,000원', 비밀: 'x' }, { 연도: '합계' }]).map(r => [r.연도, r.자산총계, r.비밀]), [['2025', '1000', undefined]]);
  assert.deepEqual(cleanRows('회사정보', [{ 항목: '대표자 주민등록번호', 값: '1' }, { 항목: '번호', 값: '900101-1234567' }]).map(r => r.값), ['']);
});

function fakeClient(json, seen) {
  return { beta: { messages: { stream: (req) => { seen.push(req); return { finalMessage: async () => ({ stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: JSON.stringify(json) }] }) }; } } } };
}

test('AI 채우기: 번호를 이름으로 되돌리고 주민번호·가린 값은 버림', async () => {
  const seen = [], a = makeAlias(data);
  const S = n => a.code.get(n);
  const client = fakeClient({ adds: [{ t: 's0t1', after: 2, n: 50 }], fills: [{ t: 's0t1', r: 1, c: 1, v: `${S('김민수')} 책임` }, { t: 's0t1', r: 1, c: 2, v: '900101-1234567' }, { t: 's0t1', r: 1, c: 3, v: '[생년월일]' }], notes: [`${S('김민')} 이력 없음`] }, seen);
  const r = await aiFillChunk(data, { meta: { 과업명: '테스트' }, context: '김민수가 참여', chunk: 'r1: c0="성명" | c1=__ | c2="김민수"', team: { pm: { name: '김민수', rate: '70%' }, members: [] } }, { client });
  assert.deepEqual(r.fills.map(f => f.v), ['김민수 책임']);
  assert.equal(r.adds[0].n, 30);
  assert.deepEqual(r.notes, ['김민 이력 없음']);
  const sent = JSON.stringify(seen[0]);
  assert.doesNotMatch(sent, /김민수|최대표|1990\.0/);
  assert.equal(seen[0].model, 'claude-opus-5-5');
});

test('AI 팀 구성: 풀에 없는 사람 제외, 지정 PM 강제', async () => {
  const a = makeAlias(data), S = n => a.code.get(n);
  const m = (name) => ({ name, role: '홍보 담당', field: '홍보', grade: '연구원', rate: '50%', duty: '홍보', reason: '이력' });
  const client = fakeClient({ pm: m(S('최대표')), members: [m(S('김민')), m('S99'), m(S('김민')), m(S('박하나'))], divisions: ['홍보'], notes: [] }, []);
  const r = await aiPlanTeam(data, { meta: {}, context: '', pm: '김민수', size: 5 }, { client });
  assert.equal(r.team.pm.name, '김민수');
  assert.deepEqual(r.team.members.map(x => x.name), ['김민', '박하나']);
  assert.ok(r.notes.some(n => /S99/.test(n)) && r.notes.some(n => /5명 이상/.test(n)));
});

test('유사실적: 목록에 있는 순번만, 중복 없이, 이름은 가려서 보냄', async () => {
  const seen = [];
  const d = { ...data, perf: [{ 순번: '1', 과업명: '2025 축제 행사대행', '용역 개요': '김민수 담당' }, { 순번: '2', 과업명: '2024 창업교육' }, { 순번: '3', 과업명: '불가 건', '실적증명 발급 상태': '발급불가' }] };
  const client = fakeClient({ criteria: '축제·행사 대행 실적', picks: [{ id: '1', reason: '축제 대행' }, { id: '1', reason: '중복' }, { id: '3', reason: '불가' }, { id: '9', reason: '없음' }], notes: [] }, seen);
  const r = await aiPickPerf(d, { meta: { 과업명: '축제' }, context: '유사용역: 축제 행사대행' }, { client });
  assert.deepEqual(r.picks.map(p => p.id), ['1']);
  assert.equal(r.picks[0].title, '2025 축제 행사대행');
  assert.doesNotMatch(JSON.stringify(seen[0]), /김민수|불가 건/);
});
