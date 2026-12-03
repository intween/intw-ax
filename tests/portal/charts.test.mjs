import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { formatWon, formatWonShort, topWithOther, yearTakeaway, shareTakeaway, percent, describeSeries } from '../../lib/charts.mjs';

test('formatWon uses 억/만원', () => {
  assert.equal(formatWon(0), '0원');
  assert.equal(formatWon('abc'), '0원');
  assert.equal(formatWon(5000), '5,000원');
  assert.equal(formatWon(34000000), '3,400만원');
  assert.equal(formatWon(100000000), '1억원');
  assert.equal(formatWon(1250000000), '12억 5,000만원');
  assert.equal(formatWonShort(125000000), '1.3억');
  assert.equal(formatWonShort(34000000), '3,400만');
});

test('topWithOther folds the tail into 기타 and keeps totals', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((label, i) => ({ label, count: 5 - i, amount: 10 }));
  const out = topWithOther(rows, 3);
  assert.deepEqual(out.map((r) => [r.label, r.count, r.amount]), [['a', 5, 10], ['b', 4, 10], ['기타', 6, 30]]);
  assert.equal(topWithOther(rows, 6).length, 5);
  assert.deepEqual(topWithOther(null), []);
  assert.deepEqual(topWithOther([{ label: 'x', count: 0 }]), []);
  const merged = topWithOther([{ label: '기타', count: 9 }, { label: 'a', count: 2 }, { label: 'b', count: 1 }], 2);
  assert.deepEqual(merged.map((r) => [r.label, r.count]), [['기타', 12]]);
});

test('takeaways read naturally', () => {
  assert.equal(yearTakeaway([]), '');
  assert.equal(yearTakeaway([{ year: '2025', count: 42 }, { year: '2024', count: 34 }]), '2025년 실적 42건, 전년 대비 +8건');
  assert.equal(yearTakeaway([{ year: '2024', count: 9 }, { year: '2025', count: 4 }]), '2025년 실적 4건, 전년 대비 -5건');
  assert.equal(yearTakeaway([{ year: '2022', count: 3 }, { year: '2025', count: 4 }]), '2025년 실적 4건');
  assert.equal(shareTakeaway([{ label: '용역', count: 3 }, { label: '물품', count: 1 }], '건', '전체 실적'), '전체 실적 중 용역 75% (3건)');
  assert.equal(percent(1, 0), 0);
  assert.equal(describeSeries('제목', []), '제목: 데이터 없음');
  assert.equal(describeSeries('제목', [{ label: 'a', count: 2 }]), '제목: a 2건');
});

test('p2_charts aggregates only numeric amounts and honours the year range', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create schema p2_private; create role authenticated; create role anon;
    create table public.p2_performance (record_key text, title text, client text, issuer text, evidence_status text, year text, amount text, category text);
    create table public.p2_people (employee_id text, department text, position text, work_type text, employment_status text);`);
  const sql = await readFile(new URL('../../supabase/migrations/20261203040638_p2_people_private.sql', import.meta.url), 'utf8');
  await db.exec(sql.slice(sql.indexOf('create function public.p2_amount_won'), sql.indexOf('-- 홈 요약')));
  await db.exec(sql.slice(sql.indexOf('create or replace function public.p2_charts')));
  const won = async raw => (await db.query('select public.p2_amount_won($1) as v', [raw])).rows[0].v;
  assert.equal(Number(await won('1,000,000')), 1000000);
  assert.equal(Number(await won('100,000,000 중 30,000,000')), 30000000, "'중' 뒤 금액이 인트윈 몫");
  assert.equal(Number(await won('50,000,000 (60%)')), 50000000, '괄호 비율은 무시');
  assert.equal(await won('약 3억'), null);
  assert.equal(await won(null), null);
  await db.exec(`insert into public.p2_performance values
    ('1','t','테스트기관A',null,'나라장터','2024','1,000,000','용역'), ('2','t',null,'테스트기관A','수기실적 발급완료','2025','2 000 000','용역'),
    ('3','t','','테스트기관B','계약금액이 낮아, 수기실적증명 미발행','2025','약 3억','물품'), ('4','t',null,null,null,'2025',null,null);
    insert into public.p2_people values ('e1','기획실','팀장','상근','재직'),('e2','기획실','사원','비상근','재직'),('e3','','사원','상근','퇴사');`);
  const all = (await db.query('select public.p2_charts() r')).rows[0].r;
  assert.deepEqual(all.by_year, [{ year: '2024', count: 1, amount: 1000000 }, { year: '2025', count: 3, amount: 2000000 }]);
  assert.deepEqual(all.by_category.map((c) => c.label).sort(), ['물품', '용역'], '빈 분야는 집계하지 않는다');
  assert.deepEqual(Object.fromEntries(all.by_evidence.map((e) => [e.label, e.count])), { 나라장터: 1, 수기실적: 1, '발급불가·미발행': 1, 미기재: 1 });
  assert.equal(all.top_clients[0].count, 2, 'client가 비면 issuer를 발주처로 쓴다');
  assert.equal(all.top_clients[0].label, '테스트기관A');
  assert.equal(all.top_clients.length, 2);
  assert.deepEqual(all.people_by_department, [{ label: '기획실', count: 2 }]);
  assert.equal(all.people_by_work_type.length, 2);
  const ranged = (await db.query("select public.p2_charts('2025','2025') r")).rows[0].r;
  assert.equal(ranged.by_year.length, 1);
  assert.deepEqual(ranged.year_bounds, { min: '2024', max: '2025' });
  const bad = (await db.query("select public.p2_charts('x','y') r")).rows[0].r;
  assert.equal(bad.by_year.length, 2);
});

test('p2_data_check lists empty fields, suspected duplicates and (for managers) private gaps', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create schema p2_private; create role authenticated; create role anon;
    create function p2_private.is_manager() returns boolean language sql stable as $$ select coalesce(current_setting('test.manager', true) = 'on', false) $$;
    create table public.p2_performance (record_key text, title text, client text, issuer text, year text, amount text, contract_on date);
    create table public.p2_people (employee_id text, name text, email text, employment_status text);
    create table public.p2_people_private (employee_id text, birth_date date, gender text, address text);`);
  const read = async (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const priv = await read('20261203040638_p2_people_private.sql');
  await db.exec(priv.slice(priv.indexOf('create function public.p2_amount_won'), priv.indexOf('-- 홈 요약')));
  await db.exec(await read('20261203041643_p2_data_check.sql'));
  await db.exec(`insert into public.p2_performance values
    ('1','합성 과업',null,'합성기관','2024','1,000,000','2024-01-02'), ('2','합성 과업 ',null,'합성기관','2024','1,000,000','2024-01-02'),
    ('3',null,null,null,null,null,null), ('10','정상',null,'합성기관','2025','5,000',null);
    insert into public.p2_people values ('S1','합성 하나','a@example.test','재직'), ('S2','합성 둘',null,'재직'), ('S3','합성 셋',null,'퇴사');
    insert into public.p2_people_private values ('S1','1995-05-06','여','합성시 *로 1');`);
  const run = async () => (await db.query('select public.p2_data_check() r')).rows[0].r;
  const plain = await run();
  assert.deepEqual(plain.duplicates, [{ keys: ['1', '2'], title: '합성 과업' }]);
  assert.deepEqual(plain.performance, [{ key: '3', title: '(과업명 없음)', missing: ['과업명', '발주처', '금액', '연도'] }]);
  assert.deepEqual(plain.people, [{ id: 'S2', name: '합성 둘', missing: ['이메일'] }], '관리자가 아니면 비공개 값은 보지 않는다');
  assert.equal(plain.private_checked, false);
  await db.exec("set test.manager = 'on'");
  const mgr = await run();
  assert.deepEqual(mgr.people, [{ id: 'S1', name: '합성 하나', missing: ['주소(가려진 글자 *)'] }, { id: 'S2', name: '합성 둘', missing: ['이메일', '생년월일', '성별', '주소'] }]);
});
