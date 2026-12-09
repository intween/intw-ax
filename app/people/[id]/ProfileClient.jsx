'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import Avatar from '../../../components/people/Avatar';
import { api, Feedback, submit, useActivity } from '../../../components/portal-ui';
import { toJpegUnder } from '../../../lib/image-resize.js';
import { CAREER_KINDS, MAX_PHOTO_BYTES, profileSections, showDate } from '../../../lib/people.mjs';

const dateKeys = new Set(['hired_on', 'left_on', 'birth_date']);
const shown = (key, value) => (dateKeys.has(key) ? showDate(value) : value) ?? '—';

function Field({ name, label, defaultValue, type = 'text', max, children, wide }) {
  return <label className={wide ? 'wide' : undefined}>{label}
    {children ?? <input name={name} type={type} maxLength={max} defaultValue={defaultValue ?? ''} />}</label>;
}

/** 수정 폼: 본인은 연락처·학력만, 관리자는 소속·직위·인적사항까지. */
function EditForm({ data, onSave, onCancel, busy }) {
  const { person, manage } = data;
  const merged = { ...person, ...(data.private ?? {}) };
  return <form className="portal-card" onSubmit={(event) => {
    event.preventDefault();
    onSave(Object.fromEntries(new FormData(event.currentTarget)));
  }}>
    <h2>프로필 수정</h2>
    {!manage && <p className="muted">연락처와 학력을 직접 고칠 수 있습니다. 이름·소속·직위는 인사팀(기획실)에서 바꿉니다.</p>}
    <div className="ax-form-grid">
      {manage && <>
        <Field name="name" label="이름" defaultValue={merged.name} max={120} />
        <Field name="department" label="부서" defaultValue={merged.department} max={120} />
        <Field name="position" label="직위" defaultValue={merged.position} max={120} />
        <Field label="근무형태"><select name="work_type" defaultValue={merged.work_type}><option>상근</option><option>비상근</option></select></Field>
        <Field label="재직상태"><select name="employment_status" defaultValue={merged.employment_status}><option>재직</option><option>퇴사</option></select></Field>
        <Field name="email" label="회사 이메일" defaultValue={merged.email} type="email" max={254} />
        <Field name="hired_on" label="입사일" defaultValue={merged.hired_on} type="date" />
        <Field name="left_on" label="퇴사일" defaultValue={merged.left_on} type="date" />
        <Field name="employment_period" label="재직기간" defaultValue={merged.employment_period} max={120} />
      </>}
      <Field name="phone" label="연락처" defaultValue={merged.phone} max={40} />
      <Field name="education_school" label="학교" defaultValue={merged.education_school} max={100} />
      <Field name="education_major" label="전공" defaultValue={merged.education_major} max={100} />
      <Field name="education_degree" label="학위" defaultValue={merged.education_degree} max={40} />
      <Field name="education_graduated" label="졸업(예: 2018.02)" defaultValue={merged.education_graduated} max={20} />
      {manage && <>
        <Field name="personal_email" label="개인 이메일" defaultValue={merged.personal_email} type="email" max={254} />
        <Field name="birth_date" label="생년월일" defaultValue={merged.birth_date} type="date" />
        <Field label="성별"><select name="gender" defaultValue={merged.gender ?? ''}><option value="">—</option><option>남</option><option>여</option></select></Field>
        <Field name="address" label="주소" defaultValue={merged.address} max={200} wide />
        <Field name="hr_note" label="인사 메모" defaultValue={merged.hr_note} max={1000} wide />
      </>}
    </div>
    <div className="portal-actions" style={{ marginTop: 16 }}>
      <button className="primary" disabled={busy}>저장</button>
      <button type="button" onClick={onCancel} disabled={busy}>취소</button>
    </div>
  </form>;
}

// 주민번호: 가린 값이 기본. Owner 만 “보기”(30초 뒤 자동으로 다시 가림). 원문은 상태에만 잠깐 두고 저장·캐시하지 않는다.
function RrnRow({ id, masked, canReveal }) {
  const [state, setState] = useState({ value: null, pending: false, error: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!state.value) return undefined;
    const timer = setTimeout(() => setState({ value: null }), 30_000);
    return () => clearTimeout(timer);
  }, [state.value]);
  async function reveal() {
    setBusy(true);
    try {
      const result = await submit(`/api/people/${encodeURIComponent(id)}/rrn`, {});
      setState(result.pending ? { pending: true } : { value: result.value ?? '', error: result.value ? '' : '등록된 값이 없습니다.' });
    } catch (error) { setState({ error: error.message }); } finally { setBusy(false); }
  }
  return <div className="il-rrn">
    <dt>주민등록번호 <span className="badge">{canReveal ? 'Owner만 원문' : '가림'}</span></dt>
    <dd>{state.value ? <code>{state.value}</code> : <code aria-label="가려진 값">{masked ?? '미등록'}</code>}{' '}
      {canReveal && masked && (state.value
        ? <button type="button" onClick={() => setState({ value: null })}>숨기기</button>
        : <button type="button" disabled={busy} onClick={reveal}>보기</button>)}
      {state.value && <small> 30초 뒤 자동으로 가립니다.</small>}
      {state.pending && <small> 준비 중입니다.</small>}
      {state.error && <small role="alert"> {state.error}</small>}</dd>
  </div>;
}

function Career({ data, reload, run }) {
  const { person, career, careerReady, self, manage } = data;
  const canEdit = self || manage;
  const [editing, setEditing] = useState(null); // null | {} (추가) | row (수정)
  const url = `/api/people/${encodeURIComponent(person.employee_id)}`;
  function save(event) {
    event.preventDefault();
    const row = Object.fromEntries(new FormData(event.currentTarget));
    run('저장 중', async () => {
      await submit(url, { action: editing.id ? 'career_update' : 'career_add', career_id: editing.id, row });
      setEditing(null); await reload();
    });
  }
  const remove = (row) => window.confirm(`'${row.title}' 항목을 지울까요?`) && run('삭제 중', async () => { await submit(url, { action: 'career_delete', career_id: row.id }); await reload(); });
  return <section className="portal-card">
    <div className="portal-heading"><h2>경력·자격·교육·수상</h2>
      {canEdit && careerReady !== false && <button type="button" onClick={() => setEditing({})}>+ 항목 추가</button>}</div>
    {careerReady === false && <p className="portal-empty">경력 기록 기능이 준비 중입니다.</p>}
    {editing && <form className="portal-form portal-edit" onSubmit={save} key={editing.id ?? 'new'}>
      <label>구분<select name="kind" defaultValue={editing.kind ?? '경력'}>{CAREER_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
      <label>제목<input name="title" required maxLength={200} defaultValue={editing.title ?? ''} placeholder="예: 정보처리기사, ○○ 프로젝트 PM" /></label>
      <label>기관·회사<input name="organization" maxLength={160} defaultValue={editing.organization ?? ''} /></label>
      <label>기간·취득일<input name="period_text" maxLength={80} defaultValue={editing.period_text ?? ''} placeholder="예: 2021.03 ~ 2023.02" /></label>
      <label style={{ gridColumn: '1/-1' }}>메모<input name="note" maxLength={500} defaultValue={editing.note ?? ''} /></label>
      <div className="portal-actions"><button className="primary">저장</button><button type="button" onClick={() => setEditing(null)}>취소</button></div>
    </form>}
    {careerReady !== false && (career.length ? CAREER_KINDS.filter((k) => career.some((r) => r.kind === k)).map((kind) => <div key={kind}>
      <h3>{kind}</h3>
      <ul className="il-timeline">{career.filter((r) => r.kind === kind).map((r) => <li key={r.id}>
        <strong>{r.title}</strong> {r.organization && <span className="muted">· {r.organization}</span>}
        {r.period_text && <small> · {r.period_text}</small>}{r.note && <p className="muted">{r.note}</p>}
        {canEdit && <span className="il-row-actions"><button type="button" onClick={() => setEditing(r)}>수정</button> <button type="button" onClick={() => remove(r)}>삭제</button></span>}
      </li>)}</ul></div>) : <p className="portal-empty">등록된 경력·자격이 없습니다.{canEdit && ' 위의 “항목 추가”로 입력하세요.'}</p>)}
  </section>;
}

/** 구성원 프로필. 본인·관리자는 전체 정보, 그 밖의 사람은 공개 정보만. preview 는 화면 점검용 가짜 데이터. */
// 이메일(로그인 계정): 메인 1개 + 서브. 추가·삭제·메인 지정은 관리자만, 본인은 목록 + Owner 승인 요청만.
function Emails({ data, url, reload, run }) {
  const { emails = [], manage, self, emailRequests = [], role } = data;
  const [address, setAddress] = useState('');
  const [main, setMain] = useState(false);
  const post = (body, text) => run(text, async () => { await submit(url, body); setAddress(''); setMain(false); await reload(); });
  if (!manage && !self) return null;
  function add(event) {
    event.preventDefault();
    if (!address.trim()) return;
    post(manage ? { action: 'email_add', email: address, main } : { action: 'email_request', email: address }, manage ? '이메일 연결 중' : '연결 요청 보내는 중');
  }
  return <section className="portal-card"><h2>이메일 <small className="muted">로그인에 쓰는 이메일 · 한 사람에 메인 1개 + 서브</small></h2>
    {emails.length ? <ul className="il-emails">{emails.map((row) => <li key={row.email}>
      <span>{row.email}</span> {row.is_primary ? <span className="badge">메인</span> : <span className="badge muted">서브</span>}
      {manage && !row.is_primary && <span className="portal-actions">
        <button type="button" onClick={() => post({ action: 'email_main', email: row.email }, '메인 이메일 바꾸는 중')}>메인으로 지정</button>
        <button type="button" onClick={() => window.confirm('이 서브 이메일 연결을 지울까요?') && post({ action: 'email_remove', email: row.email }, '이메일 연결 삭제 중')}>삭제</button></span>}
    </li>)}</ul> : <p className="portal-empty">연결된 이메일이 없습니다.</p>}
    {emailRequests.length > 0 && <><h3>연결 요청(승인 대기)</h3><ul className="il-emails">{emailRequests.map((row) => <li key={row.id}>
      <span>{row.email}</span> <span className="badge warn">승인 대기</span>
      {role === 'owner' && <span className="portal-actions">
        <button type="button" className="primary" onClick={() => post({ action: 'email_decide', request_id: row.id, approve: true }, '요청 승인 중')}>승인</button>
        <button type="button" onClick={() => post({ action: 'email_decide', request_id: row.id, approve: false }, '요청 거절 중')}>거절</button></span>}
    </li>)}</ul></>}
    <form className="il-inline" onSubmit={add}>
      <input type="email" aria-label={manage ? '추가할 이메일' : '연결할 다른 이메일'} placeholder={manage ? '서브 이메일 추가' : '다른 이메일 연결 요청'} value={address} maxLength={254} onChange={(e) => setAddress(e.target.value)} />
      {manage && <label className="il-check"><input type="checkbox" checked={main} onChange={(e) => setMain(e.target.checked)} /> 메인으로</label>}
      <button type="submit" className="primary">{manage ? '추가' : '요청'}</button>
    </form>
    {!manage && <small className="muted">다른 이메일은 Owner가 승인해야 연결됩니다.</small>}
  </section>;
}

export default function ProfileClient({ id, preview }) {
  const [data, setData] = useState(preview ?? null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const status = useActivity();
  const { run, setMessage } = status;
  const fileRef = useRef(null);
  const url = `/api/people/${encodeURIComponent(id)}`;
  const reload = useCallback(async () => setData(await api(url)), [url]);
  useEffect(() => { if (!preview) reload().catch((e) => setError(e.message)); }, [reload, preview]);

  if (error) return <><Link href="/people" className="ax-back">← 구성원</Link><p className="portal-error" role="alert">{error}</p></>;
  if (!data) return <p className="portal-progress" role="status">프로필을 불러오는 중…</p>;
  const { person, manage, self } = data;
  const canEdit = self || manage;
  const sections = profileSections({ ...person, ...(data.private ?? {}) }, ['person_key']);
  if (manage && !sections.some((section) => section.title.startsWith('인적사항'))) sections.push({ title: '인적사항(관리자 전용)', items: [] });

  function save(fields) {
    run('프로필 저장 중', async () => { await submit(url, { action: 'profile', fields }); setEditing(false); await reload(); setMessage({ text: '프로필을 저장했습니다.' }); });
  }
  function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    run('사진을 줄여서 올리는 중', async () => {
      const { blob } = await toJpegUnder(file, MAX_PHOTO_BYTES);
      const response = await fetch(`${url}/photo`, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || '사진을 올리지 못했습니다.');
      await reload(); setMessage({ text: '사진을 바꿨습니다.' });
    });
  }
  const removePhoto = () => window.confirm('프로필 사진을 지울까요?') && run('사진 삭제 중', async () => {
    const response = await fetch(`${url}/photo`, { method: 'DELETE' });
    if (!response.ok) throw new Error('사진을 지우지 못했습니다.');
    await reload();
  });

  return <div>
    <Link href="/people" className="ax-back">← 구성원 목록</Link>
    <section className="portal-card il-profile-head">
      <Avatar person={person} size={120} />
      <div className="il-profile-title">
        <h1>{person.name} <small className="muted">{person.position}</small></h1>
        <p className="muted">{[person.department, person.work_type].filter(Boolean).join(' · ')}
          {person.employment_status === '퇴사' && <> <span className="badge warn">퇴사</span></>}
          {self && <> <span className="badge">나</span></>}</p>
        {canEdit && <div className="portal-actions">
          <button className="primary" type="button" onClick={() => setEditing((v) => !v)} disabled={Boolean(status.busy)}>{editing ? '수정 닫기' : '프로필 수정'}</button>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={Boolean(status.busy)}>사진 바꾸기</button>
          {person.photo_url && <button type="button" onClick={removePhoto} disabled={Boolean(status.busy)}>사진 지우기</button>}
          <input ref={fileRef} type="file" accept="image/*" hidden aria-label="프로필 사진 파일" onChange={upload} />
        </div>}
        {canEdit && <small className="muted">사진은 자동으로 1MB 이하 JPEG로 줄여서 저장합니다.</small>}
      </div>
    </section>
    <Feedback {...status} />
    {editing && canEdit && <EditForm data={data} onSave={save} onCancel={() => setEditing(false)} busy={Boolean(status.busy)} />}
    {sections.map((section) => <section className="portal-card" key={section.title}>
      <h2>{section.title}</h2>
      <dl className="il-dl">{section.items.map(({ key, label, value }) => <div key={key}><dt>{label}</dt><dd>{shown(key, value)}</dd></div>)}
        {section.title.startsWith('인적사항') && manage && <RrnRow id={person.person_key ?? person.employee_id} masked={data.rrnMasked} canReveal={data.rrn} />}</dl>
    </section>)}
    <Emails data={data} url={url} reload={reload} run={run} />
    <section className="portal-card"><h2>출입번호</h2>
      {data.accessCards.length ? <ul className="il-cards">{data.accessCards.map((card) => <li key={card.access_no}><strong>{card.access_no}</strong>
        {!card.registered && <span className="badge warn">미등록</span>}{card.note && <span className="muted"> {card.note}</span>}</li>)}</ul>
        : <p className="portal-empty">등록된 출입번호가 없습니다.</p>}
      {manage && <p className="muted"><Link href="/admin/cards">관리자 › 출입번호</Link>에서 추가·수정합니다.</p>}</section>
    <Career data={data} reload={reload} run={run} />
        <section className="portal-card"><h2>수행실적 <small className="muted">담당자로 지정된 실적 {data.performance.length}건</small></h2>
          {data.performance.length ? <div className="table-wrap"><table>
            <thead><tr><th scope="col">연도</th><th scope="col">사업명</th><th scope="col">발주처</th><th scope="col">분야</th></tr></thead>
            <tbody>{data.performance.map((r) => <tr key={r.record_key}><td style={{ whiteSpace: "nowrap" }}>{r.year ?? "—"}</td><td>{r.title}</td><td>{r.client ?? '—'}</td><td>{r.category ?? '—'}</td></tr>)}</tbody>
          </table></div> : <p className="portal-empty">담당자로 지정된 실적이 없습니다. 실적의 ‘담당자 이메일’이 이 사람의 이메일과 같으면 여기에 나타납니다.</p>}</section>
  </div>;
}
