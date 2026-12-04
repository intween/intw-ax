'use client';
import { useState } from 'react';
import { capabilityFor } from '../../modules/rfp/team-plan';

/**
 * 조직도 설정: 채우기 전에 PM·부문·부문 인원·담당업무를 손으로 고친다.
 * plan은 서버 작성안(team-plan 액션)과 같은 모양이고, 바꾼 값은 채우기 요청에 그대로 실려 간다.
 */
export function OrgEditor({ plan, people, onChange, disabled }) {
  const ids = Object.keys(plan.members || {});
  const name = id => people.find(p => p.id === id)?.name || '선택 인력';
  const divisions = plan.divisions || [];
  const divisionOf = id => divisions.findIndex(d => d.leadId === id || (d.memberIds || []).includes(id));
  const set = patch => onChange({ ...plan, ...patch });
  const member = (id, patch) => ({ ...plan.members, [id]: { ...plan.members[id], ...patch } });

  function setPm(id) {
    if (!id || id === plan.leadId) return;
    const members = { ...plan.members };
    if (plan.leadId && members[plan.leadId]) {
      const role = divisionOf(plan.leadId) >= 0 ? '사업 운영' : '사업 지원';
      members[plan.leadId] = { ...members[plan.leadId], role, capability: capabilityFor(role, plan.topic) };
    }
    members[id] = { ...members[id], role: '총괄(PM)', capability: capabilityFor('총괄(PM)', plan.topic) };
    set({ leadId: id, members });
  }
  function moveTo(id, index) {
    const next = divisions.map(d => {
      const rest = (d.memberIds || []).filter(x => x !== id);
      return { ...d, memberIds: rest, leadId: d.leadId === id ? (rest[0] ?? null) : d.leadId };
    });
    if (index >= 0 && next[index]) {
      next[index] = { ...next[index], memberIds: [...next[index].memberIds, id], leadId: next[index].leadId ?? id };
    }
    set({ divisions: next });
  }
  const addDivision = () => set({ divisions: [...divisions, { name: '새 부문', leadId: null, memberIds: [] }] });
  const removeDivision = index => set({ divisions: divisions.filter((_, i) => i !== index) });
  const patchDivision = (index, patch) => set({ divisions: divisions.map((d, i) => (i === index ? { ...d, ...patch } : d)) });
  const empty = divisions.filter(d => !d.leadId).length;
  const [over, setOver] = useState('');
  const zone = (key, onDropId) => ({
    onDragOver: e => { e.preventDefault(); setOver(key); }, onDragLeave: () => setOver(''),
    onDrop: e => { e.preventDefault(); setOver(''); const id = e.dataTransfer.getData('text/plain'); if (id && plan.members[id]) onDropId(id); },
  });
  const chip = id => <span key={id} className="rfp-chip2" draggable onDragStart={e => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; }}>{name(id)}</span>;
  const loose = ids.filter(id => id !== plan.leadId && divisionOf(id) < 0);

  return <div className="rfp-org">
    <p className="muted">사람을 끌어서 PM 칸이나 부문 상자에 놓을 수 있습니다. 아래 선택 상자로도 같은 설정을 할 수 있습니다.</p>
    <div className="rfp-board" aria-label="조직도 끌어 놓기">
      <div className={`rfp-slot${over === 'pm' ? ' over' : ''}`} {...zone('pm', setPm)}><h5>사업책임자(PM)</h5>{plan.leadId ? chip(plan.leadId) : <small className="muted">여기에 놓기</small>}</div>
      {divisions.map((d, i) => <div key={i} className={`rfp-slot${over === `d${i}` ? ' over' : ''}`} {...zone(`d${i}`, id => moveTo(id, i))}><h5>{d.name || `부문 ${i + 1}`}</h5>{(d.memberIds || []).map(chip)}{!(d.memberIds || []).length && <small className="muted">여기에 놓기</small>}</div>)}
      <div className={`rfp-slot${over === 'none' ? ' over' : ''}`} {...zone('none', id => moveTo(id, -1))}><h5>부문 없음</h5>{loose.map(chip)}</div>
    </div>
    <div className="rfp-row">
      <label>사업책임자(PM) <select disabled={disabled} value={plan.leadId || ''} onChange={e => setPm(e.target.value)}>
        <option value="">선택</option>{ids.map(id => <option key={id} value={id}>{name(id)}</option>)}
      </select></label>
      <label>대표자 <select disabled={disabled} value={plan.ceoId || ''} onChange={e => set({ ceoId: e.target.value || null })}>
        <option value="">없음</option>{ids.map(id => <option key={id} value={id}>{name(id)}</option>)}
      </select></label>
    </div>
    <h4>부문</h4>
    {!divisions.length && <p className="muted">부문이 없습니다. 부문을 추가하고 사람을 나누세요.</p>}
    {divisions.map((d, index) => <div className="rfp-row rfp-org-unit" key={index}>
      <input aria-label={`${index + 1}번 부문 이름`} value={d.name} maxLength={30} disabled={disabled} onChange={e => patchDivision(index, { name: e.target.value })} />
      <label className="rfp-inline">부문장 <select disabled={disabled} value={d.leadId || ''} onChange={e => patchDivision(index, { leadId: e.target.value || null })}>
        <option value="">미정</option>{(d.memberIds || []).map(id => <option key={id} value={id}>{name(id)}</option>)}
      </select></label>
      <small className="muted">{(d.memberIds || []).length}명</small>
      <button type="button" disabled={disabled} onClick={() => removeDivision(index)}>부문 삭제</button>
    </div>)}
    <div className="rfp-row"><button type="button" disabled={disabled || divisions.length >= 8} onClick={addDivision}>부문 추가</button>
      {empty > 0 && <small className="muted">부문장이 없는 부문은 서식에 넣지 않습니다. 사람을 배정하세요.</small>}</div>
    <div className="table-wrap"><table><thead><tr><th>이름</th><th>소속 부문</th><th>담당업무</th><th>구분</th><th>주요업무 수행능력</th><th>참여율(%)</th></tr></thead>
      <tbody>{ids.map(id => {
        const m = plan.members[id] || {};
        return <tr key={id}>
          <td>{name(id)}{id === plan.leadId ? ' (PM)' : id === plan.ceoId ? ' (대표)' : ''}</td>
          <td><select aria-label={`${name(id)} 소속 부문`} disabled={disabled} value={divisionOf(id)} onChange={e => moveTo(id, Number(e.target.value))}>
            <option value={-1}>없음</option>{divisions.map((d, i) => <option key={i} value={i}>{d.name || `부문 ${i + 1}`}</option>)}
          </select></td>
          <td><input aria-label={`${name(id)} 담당업무`} value={m.role || ''} maxLength={40} disabled={disabled}
            onChange={e => set({ members: member(id, { role: e.target.value, capability: capabilityFor(e.target.value, plan.topic) }) })} /></td>
          <td><select aria-label={`${name(id)} 전담·참여`} disabled={disabled} value={m.assignment || ''} onChange={e => set({ members: member(id, { assignment: e.target.value }) })}>
            <option value="">-</option><option>전담</option><option>참여</option></select></td>
          <td><input aria-label={`${name(id)} 주요업무 수행능력`} value={m.capability || ''} maxLength={200} disabled={disabled} onChange={e => set({ members: member(id, { capability: e.target.value }) })} /></td>
          <td><input type="number" min="1" max="100" aria-label={`${name(id)} 참여율`} value={m.rate ?? 100} disabled={disabled} onChange={e => set({ members: member(id, { rate: Math.min(100, Math.max(1, Number(e.target.value) || 100)) }) })} /></td>
        </tr>;
      })}</tbody></table></div>
    <p className="muted">서식의 조직도 칸이 모자라면 부문 상자와 인원 칸을 옆·아래로 늘려 채웁니다. 이 설정으로 채우기·내려받기가 진행됩니다.</p>
  </div>;
}
