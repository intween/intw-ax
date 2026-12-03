'use client';
import { useCallback, useEffect, useState } from 'react';
import { DropZone, Feedback, Help, Pager, SetupNotice, fmtWon, useWork, workApi } from '../../components/work';

const blank = { date: '', amount: '', store: '', card: '', account: '식비', project: '', purpose: '', note: '' };

/** 긴 변 1400px JPEG로 줄인다(전송 한도·속도). */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return { dataBase64: dataUrl.split(',')[1], mimeType: 'image/jpeg', preview: dataUrl };
}

export default function ExpensesClient() {
  const w = useWork();
  const [list, setList] = useState(null), [page, setPage] = useState(0);
  const [form, setForm] = useState(null), [image, setImage] = useState(null), [note, setNote] = useState('');
  const load = useCallback((p = 0) => w.run('최근 등록 불러오는 중', async () => { setList(await workApi('expenses', { query: { page: p } })); setPage(p); }), [w.run]);
  useEffect(() => { load(0); }, [load]);

  const pick = ([file]) => w.run('사진 확인 중', async () => {
    const img = await shrink(file);
    setImage(img); setForm({ ...blank, date: new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10) }); setNote('');
    if (!list?.ocr) return setNote('자동 읽기가 꺼져 있어 직접 입력해 주세요.');
    try {
      const v = await workApi('expenses', { body: { action: 'read', dataBase64: img.dataBase64, mimeType: img.mimeType } });
      setForm((f) => ({ ...f, date: v.date || f.date, store: v.store, amount: v.amount || '', card: v.card }));
      setNote(v.confidence === 'low' ? '읽은 값이 불확실합니다. 금액과 날짜를 꼭 확인하세요.' : '읽은 값을 확인하고 고쳐 주세요.');
    } catch (error) { setNote(error.message); }
  });
  const save = (event) => {
    event.preventDefault();
    w.run('저장 중', async () => {
      await workApi('expenses', { body: { ...form, dataBase64: image?.dataBase64, mimeType: image?.mimeType } });
      setForm(null); setImage(null); await load(0);
    }, '저장했습니다. 영수증 원본도 함께 보관됩니다.');
  };
  const openReceipt = (path) => w.run('영수증 여는 중', async () => window.open((await workApi('expenses', { query: { receipt: path } })).url, '_blank', 'noopener'));
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  return <>
    <section className="portal-card">
      <div className="portal-heading"><h2>1. 영수증 찍기 <Help label="영수증">사진은 안전하게 보관되고 본인과 관리자만 볼 수 있습니다. 읽은 값은 자동 저장되지 않으며 확인 후 저장합니다. 금액을 잘못 읽으면 회계 사고가 되기 때문입니다.</Help></h2></div>
      {list && !list.ocr && <SetupNotice title="영수증 자동 읽기">서버 환경변수 <code>RECEIPT_OCR_API_KEY</code>(선택: <code>RECEIPT_OCR_MODEL</code>, <code>RECEIPT_OCR_ENDPOINT</code>)를 설정하면 사진에서 금액·날짜·상호를 미리 채워 줍니다. 설정 전에도 직접 입력해 저장할 수 있습니다.</SetupNotice>}
      <DropZone accept=".jpg,.jpeg,.png,.webp" label="영수증 사진 선택 또는 촬영" hint="휴대폰에서는 눌러서 바로 촬영할 수 있습니다. 컴퓨터에서는 끌어다 놓으세요." disabled={Boolean(w.busy)} onFiles={pick} />
      <Feedback {...w} />
    </section>
    {form && <section className="portal-card" style={{ marginTop: 16 }}>
      <h2>2. 확인하고 채우기</h2>{note && <p className="muted" role="status">{note}</p>}
      {image && <img src={image.preview} alt="올린 영수증 미리보기" style={{ maxWidth: 220, maxHeight: 260, borderRadius: 8, border: '1px solid var(--line)' }} />}
      <form className="ax-form-grid" onSubmit={save}>
        <label>사용일자<input type="date" required value={form.date} onChange={set('date')} /></label>
        <label>금액 (원)<input type="number" required min="1" inputMode="numeric" value={form.amount} onChange={set('amount')} /></label>
        <label>상호<input value={form.store} onChange={set('store')} /></label>
        <label>카드 끝 4자리<input maxLength={4} inputMode="numeric" pattern="[0-9]{4}|" value={form.card} onChange={set('card')} /></label>
        <label>계정과목<select value={form.account} onChange={set('account')}>{list?.accounts.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label>사업명 (해당 사업이 있으면)<input value={form.project} onChange={set('project')} placeholder="예: 2026 서울 스타트업 위크" /></label>
        <label className="wide">사유·참석자 <b className="ax-badge bad">필수</b><textarea required rows={2} maxLength={500} value={form.purpose} onChange={set('purpose')} placeholder="예: 발주처 담당자 3인 점심 / 현장 소모품 구입" /></label>
        <div className="portal-actions wide"><button className="primary" disabled={Boolean(w.busy)}>저장</button><button type="button" onClick={() => { setForm(null); setImage(null); }}>취소</button></div>
      </form></section>}
    <section className="portal-card" style={{ marginTop: 16 }}>
      <h2>최근 등록</h2>
      {list && (list.rows.length ? <><div className="table-wrap"><table><thead><tr><th>사용일</th><th>상호</th><th>금액</th><th>계정</th><th>사업·사유</th>{list.manage && <th>등록자</th>}<th>영수증</th></tr></thead>
        <tbody>{list.rows.map((r) => <tr key={r.id}><td>{r.spent_on}</td><td>{r.store || '—'}</td><td>{fmtWon(r.amount)}</td><td>{r.account || '—'}</td>
          <td>{[r.project, r.purpose].filter(Boolean).join(' · ')}</td>{list.manage && <td>{r.created_email}</td>}
          <td>{r.receipt_path ? <button onClick={() => openReceipt(r.receipt_path)}>보기</button> : '—'}</td></tr>)}</tbody></table></div>
        <Pager page={page} more={list.more} busy={Boolean(w.busy)} change={load} /></> : <p className="portal-empty">아직 등록한 지출이 없습니다. 위에서 영수증을 찍어 보세요.</p>)}
      {list && !list.manage && <p className="muted">내가 등록한 지출만 보입니다.</p>}
    </section>
  </>;
}
