/**
 * Browser-local HWPX form engine.
 * Adapted from the existing Apps Script FormFill.gs / FormAnalyzer.gs algorithms:
 * normalized label aliases, first-three-row header detection, blank rows only,
 * missing hp:t creation, and explicit overflow reporting. Original .gs files untouched.
 * No HTTP, storage, Google APIs, AI, or private HR fields are used here.
 */
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { inflateSync, strFromU8, strToU8, zipSync } from 'fflate';
import { createForms, isExampleText } from './hwpx-forms.js';
import { ALIASES, normalizeLabel } from './labels.js';

const HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph';
const SECTION_RE = /^Contents\/section\d+\.xml$/;
export const HWPX_LIMITS = Object.freeze({ fileBytes: 10 * 1024 * 1024, expandedBytes: 160 * 1024 * 1024, entryBytes: 12 * 1024 * 1024, mediaBytes: 48 * 1024 * 1024, mediaRatio: 4000, entries: 1024, tables: 500, cells: 30000, ratio: 200 });
// 한컴이 기본으로 넣는 Scripts/ 빈 함수 스텁. 이름이 이 둘이고 내용이 함수 선언뿐일 때만 허용한다.
const SCRIPT_STUB=/^Scripts\/(?:header|source)Scripts\.js$/i,MEDIA_RE=/^(?:BinData\/|Preview\/PrvImage)(?!.*\.(?:xml|hpf|rels|js)$)/i;
const mb=n=>`${(n/1048576).toFixed(n<10485760?1:0)}MB`;
const isScriptStub=data=>{if(data.length>2048)return false;const utf16=data.length>1&&(data[1]===0||(data[0]===0xff&&data[1]===0xfe));const raw=new TextDecoder(utf16?'utf-16le':'utf-8').decode(data).replace(/^\ufeff/,'');if(/@/.test(raw))return false;const text=raw.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm,'');const rest=text.replace(/var\s+Documents\s*=\s*XHwpDocuments\s*;/g,'').replace(/var\s+Document\s*=\s*Documents\.Active_XHwpDocument\s*;/g,'').replace(/function\s+[A-Za-z_$][\w$]*\s*\(\s*[\w$,\s]*\)\s*\{\s*\}/g,'').replace(/[\s;]+/g,'');return rest==='';};
const STAFF_FIELDS = [['_index','연번'],['assignment','구분(전담·참여)'],['division','부문·분야'],['company','업체명'],['companyPosition','소속(직위)'],['name','성명'],['department','부서'],['position','직위'],['employmentType','고용형태'],['education','학력 (학교·전공·학위)'],['educationMajorDegree','전공(학위)'],['educationSchool','최종학교'],['educationMajor','전공'],['educationDegree','학위'],['educationGraduationYear','졸업연도'],['careerYears','검증된 경력'],['employmentTenure','입사 후 근속'],['joinDate','입사일'],['role','담당업무'],['mainWork','주요 수행실적'],['capability','주요업무 수행능력'],['age','연령(만)'],['certificates','자격증'],['rate','참여율'],['remark','비고(빈칸 유지)']];
const PERF_FIELDS = [['_index','연번'],['taskName','사업·과업명'],['client','발주처'],['amount','계약금액'],['period','수행기간'],['startDate','시작일'],['endDate','종료일'],['description','수행내용'],['year','수행연도'],['share','참여지분'],['field','분야'],['evidenceVerified','증빙 확인'],['clientType','발주처 구분(공공기관)'],['status','완료여부(이행완료)'],['nature','용역성격(제목으로 추정)'],['remark','비고(빈칸 유지)']];
export const HWPX_FIELDS = Object.freeze({ staff: STAFF_FIELDS.map(([value,label])=>({value,label})), performance: PERF_FIELDS.map(([value,label])=>({value,label})) });
const FORBIDDEN_LABEL = /생년월|생일|주민등록|주민번호|개인연락처|휴대폰|휴대전화|핸드폰|집주소|자택주소|개인주소|주소|전화번호|연락처|이메일|email|전자우편|계좌|급여|연봉|보수|비밀번호|비상연락|긴급연락|혈액형|성별|종교|병역|건강|장애정보/;
export { normalizeLabel };
export const isBlankCell = value => /^[\s\-–—_.·]*$/.test(String(value ?? ''));
export const isForbiddenHwpxLabel = value => { const label = normalizeLabel(value); return label.length > 0 && label.length <= 24 && FORBIDDEN_LABEL.test(label); };
// Values that look like real personal data (RRN, phone, e-mail, account). Labels and sentences are not values.
export const looksPrivateValue = value => /\d{6}\s*-\s*[1-4]\d{6}|\d{6}\s*-\s*[1-4]\*{6}|(?:01[016789]|0\d{1,2})\s*[-.)]\s*\d{3,4}\s*[-.]\s*\d{4}|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\d{2,6}-\d{2,6}-\d{4,8}/.test(String(value ?? ''));
const aliasMaps = Object.fromEntries(Object.entries(ALIASES).map(([kind,fields])=>[kind,Object.fromEntries(Object.entries(fields).flatMap(([field,labels])=>labels.map(label=>[normalizeLabel(label),field])))]));
const fieldsByKind = Object.fromEntries(Object.entries(HWPX_FIELDS).map(([kind,fields])=>[kind,new Set(fields.map(f=>f.value))]));
function fail(message) { throw new Error(message); }
function asBytes(value) { return value instanceof Uint8Array ? value : new Uint8Array(value); }
function localName(node) { return node.localName || String(node.nodeName).split(':').pop(); }
function children(node,tag) { return Array.from(node.childNodes || []).filter(n=>n.nodeType===1 && (!tag || localName(n)===tag)); }
function descendants(node,tag,stopAtTables=false) {
  const out=[];
  function walk(current) { for(const child of children(current)){ if(localName(child)===tag) out.push(child); if(!(stopAtTables && localName(child)==='tbl')) walk(child); } }
  walk(node);return out;
}
function textOf(node) { return descendants(node,'t',true).map(n=>n.textContent || '').join('').replace(/\s+/g,' ').trim(); }
function parseXml(bytes) {
  let xml;
  try { xml = new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch { fail('UTF-8 XML만 지원합니다. 문서를 HWPX로 다시 저장하세요.'); }
  if(/<!DOCTYPE|<!ENTITY/i.test(xml)) fail('DTD 또는 XML entity가 있는 문서는 지원하지 않습니다.');
  let broken=false;
  let document;
  try { document = new DOMParser({onError:()=>{broken=true;}}).parseFromString(xml,'application/xml'); } catch { fail('HWPX XML 구조가 올바르지 않습니다.'); }
  if(broken || !document?.documentElement || document.getElementsByTagName('parsererror').length) fail('HWPX XML 구조가 올바르지 않습니다.');
  // Whitespace, element count, and nesting are bounded before recursive table traversal.
  const stack=[[document.documentElement,0]];let count=0;
  while(stack.length){const [node,depth]=stack.pop();if(depth>100 || ++count>150000)fail('XML 구조가 너무 복잡합니다. 작은 문서로 나누세요.');for(const child of children(node))stack.push([child,depth+1]);}
  return document;
}

/** Strict ZIP central-directory preflight, followed by bounded individual inflation. */
/** 다른 HWPX 모듈(세부계획안)이 같은 안전한 파서를 쓰도록 내보낸다. */
export const xmlTools = Object.freeze({ parseXml:(bytes)=>parseXml(bytes), children:(n,t)=>children(n,t), descendants:(n,t,s)=>descendants(n,t,s), localName:(n)=>localName(n) });
export function readHwpxArchive(input,{fileName='서식.hwpx'}={}) {
  if(!/\.hwpx$/i.test(fileName)) fail('HWPX만 지원합니다. HWP 바이너리는 한컴에서 HWPX로 저장한 뒤 사용하세요.');
  const bytes=asBytes(input);if(!bytes.length || bytes.length>HWPX_LIMITS.fileBytes)fail('HWPX는 10MB 이하만 지원합니다.');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=offset=>view.getUint16(offset,true),u32=offset=>view.getUint32(offset,true);
  if(bytes.length<22 || u32(0)!==0x04034b50)fail('HWPX ZIP 파일 서명이 올바르지 않습니다.');
  let eocd=-1;
  for(let pos=bytes.length-22;pos>=Math.max(0,bytes.length-65557);pos--){if(u32(pos)===0x06054b50 && pos+22+u16(pos+20)===bytes.length){eocd=pos;break;}}
  if(eocd<0)fail('ZIP 중앙 디렉터리를 찾지 못했습니다.');
  const count=u16(eocd+10),size=u32(eocd+12),offset=u32(eocd+16);
  if(u16(eocd+4)||u16(eocd+6)||u16(eocd+8)!==count||count===65535||count>HWPX_LIMITS.entries||offset+size!==eocd)fail('분할·ZIP64·과도한 항목의 압축 문서는 지원하지 않습니다.');
  const entries=[];const seen=new Set();let pos=offset,total=0;
  for(let i=0;i<count;i++){
    if(pos+46>eocd || u32(pos)!==0x02014b50)fail('ZIP 항목 구조가 손상되었습니다.');
    const flags=u16(pos+8),method=u16(pos+10),compressedSize=u32(pos+20),originalSize=u32(pos+24),nameLength=u16(pos+28),extraLength=u16(pos+30),commentLength=u16(pos+32),localOffset=u32(pos+42);
    const end=pos+46+nameLength+extraLength+commentLength;if(end>eocd)fail('ZIP 항목 길이가 올바르지 않습니다.');
    let name;try{name=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(pos+46,pos+46+nameLength));}catch{fail('UTF-8 ZIP 항목 이름만 지원합니다.');}
    if(!name || seen.has(name) || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || /[\x00-\x1f]/.test(name))fail('중복 또는 안전하지 않은 ZIP 경로입니다.');
    if(flags&1 || ![0,8].includes(method) || originalSize===0xffffffff || localOffset===0xffffffff)fail('암호화·ZIP64·미지원 압축 방식은 처리하지 않습니다.');
    const media=MEDIA_RE.test(name),over=originalSize>(media?HWPX_LIMITS.mediaBytes:HWPX_LIMITS.entryBytes),dense=originalSize/Math.max(1,compressedSize)>(media?HWPX_LIMITS.mediaRatio:HWPX_LIMITS.ratio);
    if(over||dense)fail(media?`그림 파일이 너무 커서(항목: ${name}, 해제 ${mb(originalSize)}) 처리할 수 없습니다. 한글에서 그림을 압축하거나 줄여 다시 저장한 뒤 올려 주세요.`:`문서 본문(항목: ${name}, 해제 ${mb(originalSize)})이 비정상적으로 커서(크기·압축 비율 제한 초과) 처리할 수 없습니다. 한글에서 다시 저장해 올려 주세요.`);
    if((total+=originalSize)>HWPX_LIMITS.expandedBytes)fail(`문서 전체를 풀면 ${mb(total)}로, 처리 한도(${mb(HWPX_LIMITS.expandedBytes)})를 넘습니다(마지막 항목: ${name}). 한글에서 그림을 압축하거나 줄여 다시 저장한 뒤 올려 주세요.`);
    const stub=SCRIPT_STUB.test(name);
    if(!stub&&/(?:^|\/)(?:scripts?|javascript|activex|embeddings?|oleobjects?|_xmlsignatures|signatures?)(?:\/|\.)|\.(?:exe|dll|js|vbs|ps1|bat|cmd|ole)$/i.test(name))fail(`실행 코드·임베디드 객체·서명이 포함된 HWPX는 지원하지 않습니다. (항목: ${name})`);
    if(localOffset+30>offset || u32(localOffset)!==0x04034b50 || u16(localOffset+8)!==method || u16(localOffset+6)!==flags)fail('ZIP 로컬 헤더가 일치하지 않습니다.');
    const localNameLength=u16(localOffset+26),localExtra=u16(localOffset+28),start=localOffset+30+localNameLength+localExtra;
    if(start+compressedSize>offset)fail('ZIP 데이터 범위를 벗어났습니다.');
    let localName;try{localName=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(localOffset+30,localOffset+30+localNameLength));}catch{fail('ZIP 파일 이름이 손상되었습니다.');}
    if(localName!==name)fail('ZIP 파일 이름이 일치하지 않습니다.');
    seen.add(name);entries.push({name,stub,method,originalSize,compressedSize,start,crc:u32(pos+16)});pos=end;
  }
  if(pos!==eocd)fail('ZIP 중앙 디렉터리 크기가 올바르지 않습니다.');
  const files=new Map();
  for(const entry of entries){
    let data;try{data=entry.method===0?bytes.slice(entry.start,entry.start+entry.compressedSize):inflateSync(bytes.subarray(entry.start,entry.start+entry.compressedSize),{out:new Uint8Array(entry.originalSize)});}catch{fail('HWPX 압축 데이터를 읽지 못했습니다.');}
    if(data.length!==entry.originalSize || crc32(data)!==entry.crc)fail('ZIP 크기 또는 CRC 검사가 실패했습니다.');
    if(MEDIA_RE.test(entry.name)&&data.length>4&&((data[0]===0xd0&&data[1]===0xcf&&data[2]===0x11&&data[3]===0xe0)||(data[0]===0x50&&data[1]===0x4b&&data[2]===3&&data[3]===4)||(data[0]===0x7f&&data[1]===0x45&&data[2]===0x4c&&data[3]===0x46)||(data[0]===0x4d&&data[1]===0x5a)))fail(`실행 코드·임베디드 객체·서명이 포함된 HWPX는 지원하지 않습니다. (항목: ${entry.name})`);
    if(entry.stub&&!isScriptStub(data))fail(`실행 코드·임베디드 객체·서명이 포함된 HWPX는 지원하지 않습니다. (항목: ${entry.name})`);
    if(/\.(?:xml|hpf|rels)$/i.test(entry.name)) {
      const doc=parseXml(data);
      if(descendants(doc,'Relationship').some(node=>node.getAttribute('TargetMode')==='External'))fail('외부 참조 관계가 있는 문서는 지원하지 않습니다.');
    }
    files.set(entry.name,data);
  }
  if(!files.has('mimetype') || strFromU8(files.get('mimetype')).trim()!=='application/hwp+zip')fail('HWPX mimetype이 올바르지 않습니다.');
  const sections=Array.from(files.keys()).filter(name=>SECTION_RE.test(name)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]));
  if(!sections.length || !files.has('Contents/header.xml'))fail('HWPX 본문 또는 스타일 헤더가 없습니다.');
  for(const name of sections){const root=parseXml(files.get(name)).documentElement;if(localName(root)!=='sec'||root.namespaceURI!=='http://www.hancom.co.kr/hwpml/2011/section')fail('지원하지 않는 HWPX 본문 네임스페이스 또는 구조입니다.');}
  return {files,sections,fileName};
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{let n=i;for(let bit=0;bit<8;bit++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(data){let crc=0xffffffff;for(const byte of data)crc=crcTable[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
// 서식 전체를 감싼 한 칸짜리 겉 틀 표(1열·3행 이하) 안의 표도 한 표로 센다(문서 순서: 겉 틀 → 안쪽 표). 데이터 칸 속의 작은 표는 세지 않는다.
/** 표 바로 앞 문단 몇 개의 글(조직도 소제목 '1. 제안업체 조직 및 인원현황' 같은 것). */
function headingBefore(table,count=2){
  let p=table;while(p&&!(p.nodeType===1&&localName(p)==='p'))p=p.parentNode;
  const out=[];
  for(let node=p?.previousSibling;node&&out.length<count;node=node.previousSibling){
    if(node.nodeType!==1||localName(node)!=='p')continue;
    const t=descendants(node,'t',true).map(x=>x.textContent||'').join('').replace(/\s+/g,' ').trim();if(t)out.push(t);
  }
  return out.reverse().join(' ');
}
/** 표의 서식 이름: 가까운 앞 문단의 '[별지 N호 서식]'과 표 첫 줄의 제목('제안업체 일반현황'). */
function formTitleOf(table,grid){
  const first=grid[0],head=first&&first.length===1?textOf(first[0]).trim():'';
  let top=table;while(top&&top.parentNode&&localName(top.parentNode)!=='sec')top=top.parentNode;
  let ref='';
  for(let node=top?.previousSibling,seen=0;node&&seen<8&&!ref;node=node.previousSibling){
    if(node.nodeType!==1)continue;seen++;
    const t=descendants(node,'t',true).map(x=>x.textContent||'').join('').replace(/\s+/g,' ').trim(),m=/(별지\s*(?:서식\s*)?\d+\s*호(?:\s*서식)?|서식\s*\d+(?:-\d+)?)/.exec(t);
    if(m&&t.length<=60)ref=m[1].replace(/\s+/g,' ');
  }
  return [ref,head&&head.length<=30?head:''].filter(Boolean).join(' ');
}
function isFrameTable(table){const trs=children(table,'tr');return trs.length>0&&trs.length<=3&&trs.every(tr=>children(tr,'tc').length===1)&&descendants(table,'tbl',true).length>0;}
function topTables(document){
  const out=[],walk=table=>{out.push(table);if(isFrameTable(table))for(const tc of descendants(table,'tc',true))for(const inner of descendants(tc,'tbl',true))walk(inner);};
  for(const table of descendants(document,'tbl',true))walk(table);
  return out;
}
function gridFor(table){return children(table,'tr').map(tr=>children(tr,'tc'));}
const prefixAliases=Object.fromEntries(Object.entries(aliasMaps).map(([kind,map])=>[kind,Object.entries(map).filter(([label])=>label.length>=3).sort((a,b)=>b[0].length-a[0].length)]));
function matchField(text,kind){
  if(isForbiddenHwpxLabel(text))return null;
  const label=normalizeLabel(text);if(!label)return null;
  if(aliasMaps[kind][label])return aliasMaps[kind][label];
  if(label.length>24||/^(?:타기관|타사업|기타)/.test(label))return null;
  if(kind==='performance'&&/^구분/.test(label)&&/민간|공공/.test(label))return 'clientType';
  return prefixAliases[kind].find(([alias])=>label.startsWith(alias)&&label.length-alias.length<=8)?.[1]
    ||(label.length<=16?prefixAliases[kind].find(([alias])=>alias.length>=4&&label.includes(alias))?.[1]:null)
    ||(kind==='staff'&&label.length<=24&&/^(?:참여|담당)?(?:분야|부문)별/.test(label)?'division':null)||null;
}
// ───── 조직도 ─────
// 자리표시: '직위, 성명' '소속, 성명, 직책' '성명, 직위, 경력' '(총 책임자명)' '○○○'처럼 성명이 든 짧은 문구.
const PH_WORD=/^(?:성명|이름|직위|직급|직책|소속|부서|경력|(?:부[분문]별|분야별|팀별)?(?:총?책임자명|담당자명|실무자명|참여자명|구성원명))$/;
/** '(부분별 실무자명)'처럼 구성원 여러 명을 적는 자리. */
const LIST_WORD=/(?:실무자|담당자|구성원|참여자)명$/;
function placeholderParts(value){
  const raw=String(value??'').replace(/\s+/g,' ').trim();if(!raw||raw.length>30)return null;
  const inner=raw.replace(/^[(（]\s*(.*?)\s*[)）]$/,'$1').trim(),wrapped=inner!==raw,joined=inner.replace(/\s/g,'');
  if(/^[○o◯]{3}$/i.test(joined))return ['성명'];
  const parts=/[,·/、]/.test(inner)?inner.split(/\s*[,·/、]\s*/).map(p=>p.replace(/\s/g,'')).filter(Boolean):PH_WORD.test(joined)?[joined]:inner.split(' ');
  if(!parts.length||parts.length>4||!parts.every(p=>PH_WORD.test(p))||!parts.some(p=>/성명|이름|명$/.test(p)))return null;
  // 한 단어('성명'·'담당자명')는 서식 라벨이다. '(성명)'·'(총 책임자명)'처럼 괄호로 감싼 것만 자리표시로 본다.
  if(parts.length===1&&!wrapped)return null;
  return parts;
}
export const isPlaceholderText=value=>!!placeholderParts(value);
/** 빈칸이거나 '년 개월'·'년 월' 같은 단위 틀만 있는 칸. */
const fillable=text=>isBlankCell(text)||/^(?:년|개월|년개월|년월|년월일)$/.test(String(text??'').replace(/\s/g,''));
const COUNT_PH=/^[(（]?\s*총?\s*[0o○◯]{1,3}\s*명\s*[)）]?$/i;
/** '(총 00명)' '○○명' '- 명(평균경력 년)' 같은 인원 자리표시. */
const isCountText=text=>COUNT_PH.test(String(text).trim())||/^[-–0o○◯]*명(?:[(（]평균경력[-–0o○◯]*년[)）])?$/i.test(String(text).replace(/\s/g,''));
/** '책 임 자 :'·'참여인력 : -' 같은 줄 머리 → 'lead' | 'member' | null. */
const lineKind=text=>{const t=String(text).replace(/\s/g,'').replace(/[-–]+$/,'');return LINE_LEAD.test(t)?'lead':LINE_MEMBER.test(t)?'member':null;};
const LINE_LEAD=/^(?:책임자|부문장|팀장|리더|pm)\s*[:：]?\s*$/i,LINE_MEMBER=/^(?:담당자|담당|팀원|참여자|참여인력|구성원|인원)\s*[:：]?\s*$/;
const GENERIC_UNIT=/^[○o◯0]*(?:부문|분야|팀|파트|조직|본부)(?:별)?(?:책임자|책임연구원)?\d*$/i;
const LEAD_LABEL=/총괄|pm|사업책임자|용역책임자|과업책임자|총책임자|사업관리자|프로젝트관리/i;
const CEO_LABEL=/대표/;
const EXTERNAL=/외부|이해관계|자문위원|평가위원|심사위원/;
function spanOf(cell){const span=children(cell,'cellSpan')[0];return {colSpan:Number(span?.getAttribute('colSpan')||1),rowSpan:Number(span?.getAttribute('rowSpan')||1)};}
function addrOf(cell){const addr=children(cell,'cellAddr')[0];if(!addr)return null;return {col:Number(addr.getAttribute('colAddr')),row:Number(addr.getAttribute('rowAddr'))};}
/** 셀 주소(colAddr·rowAddr)가 모두 있는 표만 논리 격자로 다룬다. 없으면 null. */
function cellList(grid){
  const cells=grid.flatMap((row,r)=>row.map((cell,c)=>({cell,r,c,addr:addrOf(cell),...spanOf(cell),text:textOf(cell)})));
  if(!cells.length||!cells.every(item=>item.addr&&Number.isFinite(item.addr.col)&&Number.isFinite(item.addr.row)))return null;
  // 주소가 겹치거나 한 행 안에서 rowAddr가 다르면 믿지 않는다(물리 순서로만 다룬다).
  const seen=new Set();for(const item of cells){const key=`${item.addr.row},${item.addr.col}`;if(seen.has(key))return null;seen.add(key);}
  if(grid.some(row=>row.some(cell=>addrOf(cell).row!==addrOf(row[0]).row)))return null;
  return cells;
}
/** 조직도 상자 이름 → 'lead' | 'unit' | 'ceo' | null. 평가표 문구(배점·경력 등)는 빼고 짧은 이름만 본다. */
function orgLabel(text){
  const t=normalizeLabel(text);if(!t||t.length>20||/\d점|배점|평가|기준|경력|실적|인원수/.test(t)||placeholderParts(text))return null;
  if(/^조직책임자$|^조직장$/.test(t))return 'ceo';
  if(/부문|분야|파트|본부|책임연구원|팀$/.test(t))return 'unit';
  if(LEAD_LABEL.test(t))return 'lead';
  if(/^대표/.test(t))return 'ceo';
  return null;
}
/** 인력 표 행 머리(대표자·PM·부문·참여인력)의 역할. */
function rowRole(text){
  const t=normalizeLabel(text);if(!t||t.length>20)return null;
  if(CEO_LABEL.test(t))return 'ceo';
  if(/부문|분야|책임연구원|파트/.test(t))return 'unit';
  if(LEAD_LABEL.test(t)||t==='책임자')return 'lead';
  if(/참여인력|연구원|담당|팀원|보조|참여자/.test(t))return 'member';
  return null;
}
const paragraphsOf=cell=>descendants(cell,'p',true);
const paraText=p=>descendants(p,'t',true).map(n=>n.textContent||'').join('');
const roleLines=cell=>paragraphsOf(cell).some(p=>!!lineKind(paraText(p)));
/** '사업총괄 책임자 / 성 명 :' 처럼 한 칸 안에 역할 제목과 빈 항목 줄이 함께 있는 카드. */
const CARD_WORD=/^(성명|이름|직위|직책|직급)\s*[:：]?$/;
function cardLines(cell){
  const paras=paragraphsOf(cell).map(p=>({p,t:paraText(p)})).filter(x=>x.t.trim());
  if(paras.length<2)return null;
  const type=orgLabel(paras[0].t);if(type!=='lead'&&type!=='ceo')return null;
  const rows=paras.slice(1).map(x=>({p:x.p,word:(CARD_WORD.exec(x.t.replace(/\s/g,''))||[])[1]}));
  return rows.length&&rows.every(r=>r.word)?{type,rows}:null;
}
const FIELD_WORD=/^(?:성명|이름|소속|부서|직위|직책|직급)$/;
/** 표 중간에 있는 인력 목록 머리글(조직도 아래 '분야·성명·직위…' 줄). 없으면 null. */
function innerStaffHeader(grid){
  if(!cellList(grid))return null;
  for(let row=1;row<grid.length-1;row++){
    const texts=grid[row].map(textOf);if(texts.filter(Boolean).length<3)continue;
    if(texts.length>=4&&texts.filter(isBlankCell).length>=Math.floor(texts.length/2))continue;
    const columns={};texts.forEach((text,i)=>{const field=matchField(text,'staff');if(field)columns[i]=field;});
    const fields=Object.values(columns).filter(f=>f!=='_index'&&f!=='division');
    if(fields.filter(f=>f==='name').length===1&&new Set(fields).size>=2&&new Set(fields).size===fields.length)return {kind:'staff',mode:'repeat',headerRow:row,columns,score:fields.length,pairs:[]};
  }
  return null;
}
/**
 * 조직도 칸: 자리표시 문구, '책임자 :/담당자 :' 줄, 인원 자리표시, 조직 라벨 바로 아래 빈 상자,
 * 라벨 아래 '소속·성명' 작은 라벨 밑 빈칸. 위로 올라가며 만나는 첫 조직 라벨(PM·부문 상자)이 주인이다.
 * 같은 주인 아래 자리표시가 여러 개면 첫째는 책임자, 다음부터 차례로 구성원(memberIndex) 자리다.
 */
function orgSlots(grid){
  const cells=cellList(grid);if(!cells)return [];
  const above=item=>cells.find(o=>o!==item&&o.addr.row+o.rowSpan===item.addr.row&&o.addr.col<=item.addr.col&&item.addr.col<o.addr.col+o.colSpan)||null;
  const owner=item=>{let o=above(item);for(let i=0;o&&i<8;i++,o=above(o))if(orgLabel(o.text))return o;return null;};
  // 인원 집계표(소계·합계)의 빈칸은 조직도가 아니다. 표 아래쪽 인력 목록(머리글 이하)도 뺀다.
  const tally=cells.some(o=>/^(?:소계|합계)$/.test(normalizeLabel(o.text)));
  const inner=innerStaffHeader(grid),cut=inner?addrOf(grid[inner.headerRow][0]).row:Infinity;
  const slots=[];
  for(const item of cells){
    if(item.addr.row>=cut)continue;
    const card=cardLines(item.cell);
    if(card){slots.push({...item,label:item,type:card.type,card:card.rows,parts:null,sub:null,lines:false,count:false,blank:false,genericLabel:false});continue;}
    const parts=placeholderParts(item.text),lines=!parts&&roleLines(item.cell),count=!parts&&!lines&&isCountText(item.text),blank=!parts&&!lines&&!count&&!tally&&isBlankCell(item.text);
    if(!parts&&!lines&&!count&&!blank)continue;
    let label=above(item),sub=null;
    if(blank&&label&&!FIELD_WORD.test(normalizeLabel(label.text))&&!orgLabel(label.text)){
      const row=item.addr.row,overlap=cells.filter(o=>o.addr.row+o.rowSpan===row&&o.addr.col<item.addr.col+item.colSpan&&item.addr.col<o.addr.col+o.colSpan&&FIELD_WORD.test(normalizeLabel(o.text)));
      if(overlap.length===1)label=overlap[0];
    }
    if(blank){
      if(!label)continue;
      if(FIELD_WORD.test(normalizeLabel(label.text))){sub=normalizeLabel(label.text);label=owner(label);if(!label)continue;}
      else if(!orgLabel(label.text)||label.addr.col!==item.addr.col||label.colSpan!==item.colSpan)continue;
    }else if(!label||!orgLabel(label.text))label=owner(item)||label;
    const type=label?orgLabel(label.text):null;
    if(!parts&&!type)continue;
    slots.push({...item,label,type:type||'unit',parts:parts||(sub?[sub]:null),sub,lines,count,blank,genericLabel:!!label&&type==='unit'&&!unitNameFromLabel(label.text)});
  }
  slots.sort((a,b)=>a.addr.row-b.addr.row||a.addr.col-b.addr.col);
  const seen=new Map();
  for(const slot of slots){
    const key=slot.label?slot.label.cell:slot.cell;slot.key=key;
    slot.list=!!slot.parts&&!slot.sub&&slot.parts.length===1&&LIST_WORD.test(slot.parts[0]);
    if(slot.parts&&!slot.sub&&!slot.list){const n=seen.get(key)||0;slot.memberIndex=n;seen.set(key,n+1);}
  }
  for(const slot of slots){slot.memberSlots=Math.max(0,(seen.get(slot.key)||0)-1);slot.hasList=slots.some(o=>o.key===slot.key&&o.list);slot.ownerNamed=slots.some(o=>o.key===slot.key&&(o.parts||o.lines||o.blank));}
  return slots;
}
/** 라벨에 적힌 부문 이름('(디자인) 분야 책임자' → '디자인'). '부문'·'○○부문'처럼 비어 있으면 null. */
function unitNameFromLabel(text){
  if(GENERIC_UNIT.test(normalizeLabel(text))||/등\s*[)）]?\s*$|[,，]/.test(String(text)))return null;
  const name=String(text).replace(/[()（）[\]]/g,' ').replace(/\s*(?:부문|분야|파트|팀|본부)?\s*(?:별)?\s*(?:책임자|책임연구원|장)?\s*$/,'').replace(/\s+/g,' ').trim();
  return name&&name.length<=20?name:null;
}
/** '부문'·'○○부문'·'oo분야책임자' 같은 빈 라벨에 부문 이름을 넣는다. */
function renameUnitLabel(text,name){
  const base=String(name).replace(/\s*(?:부문|분야|팀|파트)$/,'').trim();
  const src=GENERIC_UNIT.test(normalizeLabel(text))?String(text).replace(/\s/g,''):String(text).trim();
  const m=/^[○o◯0]*(부문|분야|팀|파트|조직|본부)(별)?/i.exec(src);
  return m?`${base} ${m[1]}${src.slice(m[0].length)}`.trim():base;
}
function orgUnits(slots){
  const seen=new Map();
  for(const slot of slots){if(slot.type!=='unit')continue;if(!seen.has(slot.key))seen.set(slot.key,{name:slot.label?unitNameFromLabel(slot.label.text):null});}
  return [...seen.values()];
}
const WEAK_FIELDS=new Set(['_index','division','remark','clientType','assignment','status','year','field']);
function inferMapping(grid,{relaxed=false}={}){
  let best=null;
  for(let row=0;row<Math.min(3,grid.length-1);row++){
    const texts=grid[row].map(textOf),labeled=texts.filter(Boolean).length;if(labeled<2)continue;
    // Label/value pairs have alternating empty targets, not a repeated header row.
    if(texts.length>=4 && texts.filter(isBlankCell).length>=Math.floor(texts.length/2))continue;
    for(const kind of ['staff','performance']){
      const columns={};texts.forEach((text,i)=>{const field=matchField(text,kind);if(field)columns[i]=field;});
      const score=Object.values(columns).filter(field=>field!=='_index'&&field!=='division').length,named=kind==='staff'&&Object.values(columns).includes('name');
      const rank=score+(named?2:0);
      // 구분·비고·연번 같은 흔한 머리글만 맞는 표('구분/내용/비고')는 인력·실적 표가 아니다: 뜻이 분명한 칸(성명·사업명·발주처 등)이 둘 이상(성명은 하나)이어야 한다.
      const strong=Object.values(columns).filter(field=>!WEAK_FIELDS.has(field)).length;
      if((score>=Math.max(2,Math.ceil(labeled/2))||(named&&score>=2))&&(strong>=2||(named&&strong>=1)||(relaxed&&strong>=1))&&(!best || rank>best.rank))best={kind,mode:'repeat',headerRow:row,columns,score,rank,pairs:[]};
    }
  }
  if(best){delete best.rank;return best;}
  let pairsBest=null;
  for(const kind of ['staff','performance']){
    const pairs=[],logical=cellList(grid),at=(row,col)=>logical.find(o=>o.addr.row===row&&o.addr.col===col)||null;
    grid.forEach((row,r)=>row.forEach((cell,c)=>{const field=matchField(textOf(cell),kind);if(!field||field==='_index')return;
      if(logical){
        const a=addrOf(cell),span=spanOf(cell),right=at(a.row,a.col+span.colSpan),below=at(a.row+span.rowSpan,a.col);
        if(right&&fillable(right.text))pairs.push({row:r,column:c,field,targetRow:right.r,targetColumn:right.c});
        else if(below&&below.colSpan===span.colSpan&&isBlankCell(below.text))pairs.push({row:r,column:c,field,targetRow:below.r,targetColumn:below.c});
        return;
      }
      if(row[c+1]&&isBlankCell(textOf(row[c+1])))pairs.push({row:r,column:c,field,targetRow:r,targetColumn:c+1});
      else if(grid[r+1]?.[c]&&isBlankCell(textOf(grid[r+1][c])))pairs.push({row:r,column:c,field,targetRow:r+1,targetColumn:c});
    }));
    // 구분·비고뿐인 카드식 표는 인력·실적 표가 아니다(뜻이 분명한 라벨이 하나는 있어야 한다).
    if(pairs.length>=2&&pairs.some(pair=>!WEAK_FIELDS.has(pair.field))&&(!pairsBest||pairs.length>pairsBest.pairs.length))pairsBest={kind,mode:'pairs',headerRow:0,columns:{},pairs,score:pairs.length};
  }
  return pairsBest||{kind:'unknown',mode:'repeat',headerRow:0,columns:{},pairs:[],score:0};
}
/** 머리글 아래, 성명(실적이면 과업명) 칸이 빈 데이터 행(물리 행 번호). 셀 주소로 열을 맞춰 병합 머리글도 다룬다. */
function dataRows(grid,mapping){
  const header=grid[mapping.headerRow]||[];if(!header.length||!cellList(grid))return [];
  const entries=Object.entries(mapping.columns||{});
  const keyEntry=entries.find(([,f])=>f===(mapping.kind==='staff'?'name':'taskName'))||entries.find(([,f])=>f!=='_index');
  const keyCol=keyEntry&&addrOf(header[Number(keyEntry[0])]||{})?.col;if(!Number.isFinite(keyCol))return [];
  const from=Math.max(...header.map(c=>addrOf(c).row+spanOf(c).rowSpan));
  return grid.map((_,r)=>r).filter(r=>{const first=grid[r][0];if(!first||addrOf(first).row<from)return false;const key=grid[r].find(c=>addrOf(c).col===keyCol);return !!key&&(isBlankCell(textOf(key))||isExampleText(textOf(key)))&&spanOf(key).rowSpan===1;});
}
/**
 * 물리 행 r 뒤에 같은 모양의 행 n개를 붙인다(인원이 행보다 많을 때).
 * 위아래로 걸친 병합 칸(예: 세로로 합친 '구분' 칸)은 복제하지 않고 새 행까지 늘려 덮는다.
 * clearCols: 복제한 행에서 글을 비울 열 주소(colAddr). 비우지 않으면 글이 그대로 복제된다.
 */
function cloneRows(table,grid,r,n,clearCols){
  const tr=children(table,'tr')[r],cells=cellList(grid);if(!tr||!cells||!grid[r]?.length)return 0;
  const a=addrOf(grid[r][0]).row;
  // 이 행에서 시작해 아래 행까지 걸친 병합은 늘리면 다른 행을 덮으므로 복제하지 않는다.
  if(cells.some(o=>o.addr.row===a&&o.rowSpan>1))return 0;
  const spanning=cells.filter(o=>o.addr.row<a&&a<=o.addr.row+o.rowSpan-1);
  const bumped=new Set(spanning.map(o=>o.cell));
  for(const o of cells)if(o.addr.row>a)children(o.cell,'cellAddr')[0].setAttribute('rowAddr',String(o.addr.row+n));
  const height=Math.max(0,...grid[r].filter(c=>!bumped.has(c)).map(c=>Number(children(c,'cellSz')[0]?.getAttribute('height')||0)));
  for(const o of spanning){
    children(o.cell,'cellSpan')[0].setAttribute('rowSpan',String(o.rowSpan+n));
    const sz=children(o.cell,'cellSz')[0];if(sz&&height)sz.setAttribute('height',String(Number(sz.getAttribute('height')||0)+height*n));
  }
  let after=tr;
  for(let i=1;i<=n;i++){
    const copy=tr.cloneNode(true);
    children(copy,'tc').forEach((tc,k)=>{
      if(bumped.has(grid[r][k])){copy.removeChild(tc);return;}
      const ad=children(tc,'cellAddr')[0];
      ad.setAttribute('rowAddr',String(a+i));dropLineLayout(tc);
      if(clearCols?.has(Number(ad.getAttribute('colAddr'))))for(const t of descendants(tc,'t',true))t.textContent='';
    });
    after.parentNode.insertBefore(copy,after.nextSibling);after=copy;
  }
  const count=Number(table.getAttribute('rowCnt'));if(count)table.setAttribute('rowCnt',String(count+n));
  const size=children(table,'sz')[0];if(size&&height)size.setAttribute('height',String(Number(size.getAttribute('height')||0)+height*n));
  return n;
}
function tableDetails(sectionName,index,table){
  const grid=gridFor(table),mapping=inferMapping(grid),id=`${sectionName}#${index}`;
  const rows=grid.map(row=>row.map(cell=>({text:textOf(cell),colSpan:Number(children(cell,'cellSpan')[0]?.getAttribute('colSpan')||1),rowSpan:Number(children(cell,'cellSpan')[0]?.getAttribute('rowSpan')||1)})));
  // Do not expose populated prohibited cells through analysis/preview either.
  rows.forEach((labelRow,rowIndex)=>labelRow.forEach((cell,column)=>{if(isForbiddenHwpxLabel(cell.text)){for(const row of rows.slice(rowIndex+1)){if(row[column]&&!matchField(row[column].text,'staff')&&!matchField(row[column].text,'performance')&&!isForbiddenHwpxLabel(row[column].text))row[column].text=isBlankCell(row[column].text)?'':'[제외된 개인정보]';}}}));
  rows.forEach(row=>row.forEach((cell,column)=>{if(isForbiddenHwpxLabel(cell.text)&&row[column+1]&&!matchField(row[column+1].text,'staff')&&!matchField(row[column+1].text,'performance')&&!isForbiddenHwpxLabel(row[column+1].text))row[column+1].text=isBlankCell(row[column+1].text)?'':'[제외된 개인정보]';}));
  const warnings=[];
  if(rows.some(row=>row.some(cell=>cell.colSpan>1||cell.rowSpan>1)))warnings.push('병합 셀이 있습니다. 데이터 행의 열 수와 대응을 직접 확인하세요.');
  if(rows.some(row=>row.some(cell=>isForbiddenHwpxLabel(cell.text))))warnings.push('금지된 개인정보 필드는 자동 채우기 대상에서 제외됩니다.');
  // 표 분류기(ROUND 7): 애매한 표는 '확인 필요'로 두되, 머리글 단어 점수가 있으면 한 번 클릭으로 채울 수 있게 제안한다.
  let suggestion=null;
  if(mapping.kind==='unknown'){
    const guess=inferMapping(grid,{relaxed:true});
    if(guess.kind!=='unknown'&&guess.mode==='repeat'&&guess.score>=2)suggestion={kind:guess.kind,mode:guess.mode,headerRow:guess.headerRow,columns:guess.columns,pairs:[],label:guess.kind==='staff'?'인력':'실적'};
    warnings.push(suggestion?`머리글이 ${suggestion.label} 표와 비슷합니다. '이 표를 ${suggestion.label} 표로 채우기'를 누르면 이 표를 채웁니다.`:'자동 판정이 어려운 표입니다. 종류·머리글·열 매핑을 직접 지정하세요.');
  }
  const availableRows = mapping.kind === 'unknown' ? 0 : mapping.mode === 'pairs'
    ? Number(mapping.pairs.some(pair => ['name','taskName'].includes(pair.field)))
    : Object.values(mapping.columns).some(field => ['name','taskName'].includes(field))
      ? rows.slice(mapping.headerRow+1).filter(row => row.length === grid[mapping.headerRow].length &&
        Object.keys(mapping.columns).every(col => row[col] && isBlankCell(row[col].text) && row[col].colSpan === 1 && row[col].rowSpan === 1)).length
      : 0;
  const logicalRows = mapping.kind !== 'unknown' && mapping.mode === 'repeat' && cellList(grid) ? dataRows(grid, mapping).length : null;
  const placeholders = mapping.kind === 'unknown' || mapping.mode === 'pairs' ? orgSlots(grid).length : 0;
  if (placeholders) warnings.push(`조직도 칸 ${placeholders}개를 작성안(PM·부문)으로 채웁니다.`);
  return {id,tableId:id,sectionName,index,rows,rowCount:rows.length,colCount:Math.max(0,...rows.map(row=>row.length)),...mapping,suggestion,availableRows:logicalRows??availableRows,placeholders,warnings};
}
export function analyzeHwpx(input,options={}){
  const archive=readHwpxArchive(input,options),tables=[],sections=[];let cells=0;
  for(const sectionName of archive.sections){const doc=parseXml(archive.files.get(sectionName));const nodes=topTables(doc);sections.push({name:sectionName,tableCount:nodes.length});
    nodes.forEach((table,index)=>{const details=tableDetails(sectionName,index,table);cells+=details.rows.reduce((sum,row)=>sum+row.length,0);if(tables.length>=HWPX_LIMITS.tables || cells>HWPX_LIMITS.cells)fail('문서 표 또는 셀 개수 제한을 초과했습니다.');tables.push(details);});}
  return {fileName:archive.fileName,sections,tables,warnings:['HWPX 표의 텍스트만 채웁니다. 쪽 나눔·글자 넘침은 한컴에서 최종 확인하세요.','서식의 예시 행(△△△사업 등)은 실제 값으로 바꾸고 남는 빈 행은 지웁니다. 병합된 데이터 행은 자동으로 채우지 않습니다.']};
}
// 글을 바꾼 칸은 원본 빈 칸의 줄 배치 캐시(linesegarray)를 지워, 한컴·PDF 렌더러가 줄바꿈을 다시 계산하게 한다.
function dropLineLayout(cell){for(const node of descendants(cell,'linesegarray',true))node.parentNode.removeChild(node);}
function setCellText(cell,value){
  dropLineLayout(cell);
  const texts=descendants(cell,'t',true);if(texts.length){texts[0].textContent=value;for(const text of texts.slice(1))text.textContent='';return true;}
  const run=descendants(cell,'run',true)[0],paragraph=descendants(cell,'p',true)[0],doc=cell.ownerDocument;
  const namespace=cell.namespaceURI||HP,prefix=cell.prefix||'hp';
  const t=doc.createElementNS(namespace,`${prefix}:t`);t.textContent=value;
  if(run){run.appendChild(t);return true;}
  if(paragraph){const created=doc.createElementNS(namespace,`${prefix}:run`);created.setAttribute('charPrIDRef','0');created.appendChild(t);paragraph.appendChild(created);return true;}
  return false;
}
function setParaText(p,value){
  const ts=descendants(p,'t',true);if(ts.length){ts[0].textContent=value;for(const t of ts.slice(1))t.textContent='';return;}
  const doc=p.ownerDocument,ns=p.namespaceURI||HP,prefix=p.prefix||'hp';const t=doc.createElementNS(ns,`${prefix}:t`);t.textContent=value;
  let run=descendants(p,'run',true)[0];if(!run){run=doc.createElementNS(ns,`${prefix}:run`);run.setAttribute('charPrIDRef','0');p.appendChild(run);}run.appendChild(t);
}
/** 칸에 여러 줄을 쓴다. 문단이 모자라면 마지막 문단을 복제하고, 남는 문단은 지운다. */
function setCellLines(cell,lines){
  if(lines.length<=1)return setCellText(cell,lines[0]??'');
  dropLineLayout(cell);
  const ps=paragraphsOf(cell);if(!ps.length)return setCellText(cell,lines.join(' '));
  while(ps.length<lines.length){const last=ps[ps.length-1],copy=last.cloneNode(true);last.parentNode.insertBefore(copy,last.nextSibling);ps.push(copy);}
  ps.forEach((p,i)=>{if(i<lines.length)setParaText(p,lines[i]);else p.parentNode.removeChild(p);});
  return true;
}
/** 금액 문자열 → 원(숫자). '총액 중 인트윈 몫'은 '중' 뒤, '금액 (비율%)'은 괄호 앞. 억·만 같은 한글 단위가 섞였거나 숫자가 없으면 null. */
export function amountToWon(raw){
  if(typeof raw==='number')return Number.isFinite(raw)&&raw>=0?raw:null;
  let t=String(raw??'');if(!t.trim()||/[억만천]/.test(t.replace(/원$/,'')))return null;
  const mid=t.indexOf('중');if(mid>=0)t=t.slice(mid+1);
  const m=/^\s*(\d[\d,]*(?:\.\d+)?)\s*원?\s*$/.exec(t.replace(/\([^)]*\)/g,''));
  const n=m?Number(m[1].replace(/,/g,'')):NaN;
  return Number.isFinite(n)&&n<1e15?n:null;
}
/** 서식 머리글·단위 문구에서 금액 단위('원'·'천원'·'백만원'·'억원'). 없으면 '원'. */
export function amountUnitOf(text){
  const t=String(text??'').replace(/\s/g,'');
  return /백만원/.test(t)?'백만원':/천원/.test(t)?'천원':/억원/.test(t)?'억원':'원';
}
/** 계약금액을 천 단위 쉼표로. unit이 '천원'이면 1000으로 나눠 서식 단위에 맞춘다. 읽을 수 없으면 null. */
export function formatAmount(raw,unit='원'){
  const won=amountToWon(raw);if(won===null)return null;
  const div={원:1,천원:1e3,백만원:1e6,억원:1e8}[unit]||1;
  return (won/div).toLocaleString('en-US',{maximumFractionDigits:2});
}
/** 날짜 문자열에서 [연,월,일]. '2026-09-18'·'2026.9.18.'·'2026/09/18' 모두 읽는다. */
function dateParts(value){const m=/(\d{4})\s*[.\-/년]\s*(\d{1,2})(?:\s*[.\-/월]\s*(\d{1,2}))?/.exec(String(value??''));return m?[m[1],m[2].padStart(2,'0'),m[3]?m[3].padStart(2,'0'):null]:null;}
/** 사업기간 글. 'day'면 '2026.09.18.~\n2027.01.31.'(두 줄), 'month'면 '2026.09~2027.01'. 읽을 수 없으면 '' (원문이 있으면 원문). */
export function periodText(record,format='day'){
  let a=dateParts(record.startDate),b=dateParts(record.endDate);
  if(!a||!b){const both=[...String(record.period??'').matchAll(/\d{4}\s*[.\-/년]\s*\d{1,2}(?:\s*[.\-/월]\s*\d{1,2})?/g)].map(m=>dateParts(m[0]));if(both.length>=2){a=a||both[0];b=b||both.at(-1);}}
  if((a&&!b)||(!a&&b)){const one=a||b;return format==='month'?`${one[0]}.${one[1]}`:one[2]?`${one[0]}.${one[1]}.${one[2]}.`:`${one[0]}.${one[1]}.`;}
  if(!a||!b){const only=[...String(record.period??'').matchAll(/\d{4}\s*[.\-/년]\s*\d{1,2}(?:\s*[.\-/월]\s*\d{1,2})?/g)];if(only.length===1){const x=dateParts(only[0][0]);return format==='month'?`${x[0]}.${x[1]}`:x[2]?`${x[0]}.${x[1]}.${x[2]}.`:`${x[0]}.${x[1]}.`;}}
  if(!a||!b)return typeof record.period==='string'?record.period.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').trim().slice(0,200):'';
  const day=x=>x[2]?`${x[0]}.${x[1]}.${x[2]}.`:`${x[0]}.${x[1]}.`,month=x=>`${x[0]}.${x[1]}`;
  if(format==='month'&&month(a)===month(b))return month(a);
  return format==='month'?`${month(a)}~${month(b)}`:`${day(a)}~\n${day(b)}`;
}
function safeValue(record,field,kind,index,opts={}){
  if(!fieldsByKind[kind]?.has(field))fail('허용되지 않은 필드 매핑입니다.');
  if(field==='_index')return String(index+1);
  if(field==='clientType')return '공공기관';
  if(field==='status')return '이행완료';
  // 용역성격: 작성요령의 '마스터플랜 계획수립, 운영 및 행사대행, 기획, 설계, 운영' 가운데 제목·분야로 추정한다.
  if(field==='nature'){
    const rule=t=>{
      if(/마스터\s*플랜|계획\s*수립|기본\s*계획|컨설팅|연구|타당성/.test(t))return '계획수립';
      if(/행사|페스티벌|축제|대회|캠프|데모데이|포럼|세미나|박람회|컨퍼런스|시상/.test(t))return '운영 및 행사대행';
      if(/홍보|마케팅|SNS|콘텐츠|영상|캠페인/.test(t))return '홍보·운영';
      if(/설계|디자인|제작|구축/.test(t))return '설계·제작';
      if(/기획/.test(t))return '기획·운영';
      return '';
    };
    return rule(String(record.taskName||''))||rule(String(record.field||''))||'운영';
  }
  if(field==='remark')return '';
  if(field==='rate'){const n=Number(record.rate);return Number.isFinite(n)&&n>0&&n<=100?`${n}%`:'';}
  if(field==='age')return Number.isFinite(record.age)&&record.age>=0&&record.age<120?`만 ${record.age}세`:'';
  if(field==='certificates'){const c=Array.isArray(record.certificates)?record.certificates.join(', '):typeof record.certificates==='string'?record.certificates:'';return c.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').trim().slice(0,200);}
  if(field==='startDate'||field==='endDate'){const d=dateParts(record[field]);if(d)return opts.periodFormat==='month'?`${d[0]}.${d[1]}`:d[2]?`${d[0]}.${d[1]}.${d[2]}.`:`${d[0]}.${d[1]}.`;}
  if(field==='period'){const r=periodText(record,opts.periodFormat);if(r)return r;const y=/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/.exec(String(record.year??''));if(y)return y[1];}
  if(field==='amount'){const text=formatAmount(record.amount,opts.unit||'원');if(text!==null)return text;}
  if(field==='client'){const text=[record.client,record.issuer,record.org].map(v=>typeof v==='string'?v.trim():'').find(Boolean);if(text)return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').slice(0,1000);}
  if(field==='careerYears'){
    const years=record.careerYears;
    if(record.careerVerified!==true || typeof record.careerSource!=='string' || !record.careerSource.trim() || years==='' || years==null || !Number.isFinite(Number(years)) || Number(years)<0 || Number(years)>80){
      // 검증된 총경력이 없으면 명부 입사일로 계산한 당사 재직기간을 '당사'로 밝혀 적는다.
      return typeof record.tenureText==='string'&&record.tenureText.trim()?record.tenureText.trim():'';
    }
    return `${Number(years)}년 (검증됨)`;
  }
  if(field==='education'){
    const clean=value=>typeof value==='string'?value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').trim():'';
    const school=clean(record.educationSchool||record.eduSchool),major=clean(record.educationMajor||record.eduMajor),degree=clean(record.educationDegree||record.eduDegree);
    const text=school?[school,major?`${major}${degree?`(${degree})`:''}`:degree&&`(${degree})`].filter(Boolean).join('\n'):'';
    if(text.length>1000)fail('학력 통합 필드 값은 1,000자 이하만 지원합니다.');
    return text;
  }
  if(field==='educationMajorDegree'){
    const major=String(record.educationMajor||'').trim(),degree=String(record.educationDegree||'').trim(),school=String(record.educationSchool||'').trim();
    return major?`${major}${degree?`(${degree})`:''}`:school||'';
  }
  if(field==='evidenceVerified')return record.evidenceVerified===true?'증빙 확인':'';
  if(field==='companyPosition'){const c=String(record.company||'').trim(),p=String(record.position||'').trim();return c&&p?`${c} (${p})`:c||p||'';}
  let value=record[field];
  // Original Apps Script spellings, permitted safe aliases only.
  const aliases={department:'dept',position:'title',educationSchool:'eduSchool',educationDegree:'eduDegree',educationMajor:'eduMajor',client:'org',period:'contractPeriod',description:'desc',startDate:'contractDate'};
  if((value===undefined||value===null||value==='')&&aliases[field])value=record[aliases[field]];
  if(value===undefined||value===null||value==='')return '';
  if(!['string','number','boolean'].includes(typeof value))return '';
  let text=String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').trim();if(text.length>1000)fail('필드 값은 1,000자 이하만 지원합니다.');
  if(field==='mainWork')text=text.replace(/\s+(외\s*\d+\s*건)$/,'\n$1');
  return text;
}
function validatePrivacy(grid,mapping){
  // Never output existing private values in a forbidden labelled field. Report, never log values.
  const labelRow=grid[mapping.headerRow]||[];
  const forbiddenColumns=labelRow.flatMap((cell,i)=>isForbiddenHwpxLabel(textOf(cell))?[i]:[]);
  let leak=false;
  grid.forEach((row,rowIndex)=>row.forEach((cell,column)=>{if(isForbiddenHwpxLabel(textOf(cell))){for(const following of grid.slice(rowIndex+1)){const value=following[column]&&textOf(following[column]);if(value&&looksPrivateValue(value))leak=true;}}}));
  for(const row of grid){for(let col=0;col<row.length-1;col++){if(isForbiddenHwpxLabel(textOf(row[col]))&&looksPrivateValue(textOf(row[col+1])))leak=true;}}
  return {forbidden:new Set(forbiddenColumns),leak};
}
function validateMapping(mapping,details){
  if(!['staff','performance','unknown'].includes(mapping.kind))fail('서식 종류는 staff/performance/unknown만 지원합니다.');
  if(mapping.kind==='unknown')return;
  if(!['repeat','pairs'].includes(mapping.mode||'repeat'))fail('지원하지 않는 표 매핑 방식입니다.');
  if(!Number.isInteger(mapping.headerRow)||mapping.headerRow<0||mapping.headerRow>=details.rowCount)fail('머리글 행 범위가 올바르지 않습니다.');
  const valid=fieldsByKind[mapping.kind];
  for(const [column,field] of Object.entries(mapping.columns||{})){if(!/^\d+$/.test(column)||Number(column)>=details.colCount||!valid.has(field))fail('열 번호 또는 필드 매핑이 올바르지 않습니다.');}
  for(const pair of mapping.pairs||[]){if(!valid.has(pair.field)||![pair.row,pair.column,pair.targetRow,pair.targetColumn].every(Number.isInteger)||!details.rows[pair.row]?.[pair.column]||!details.rows[pair.targetRow]?.[pair.targetColumn])fail('라벨·값 위치 매핑이 올바르지 않습니다.');}
}

function recordKey(record,index) {
  const id=record.id??index;
  if(!['string','number'].includes(typeof id))fail('선택 데이터 ID 형식이 올바르지 않습니다.');
  return String(id);
}
export function verifyHwpxOutputCells(bytes,writes,{fileName='서식.hwpx'}={}) {
  if(!Array.isArray(writes)||writes.length>HWPX_LIMITS.cells)fail('검증 셀 목록 범위를 초과했습니다.');
  const archive=readHwpxArchive(bytes,{fileName}),grids=new Map();
  for(const write of writes){
    if(!archive.sections.includes(write.sectionName)||typeof write.value!=='string')fail('검증 셀 위치 또는 기대값 형식이 올바르지 않습니다.');
    if(!grids.has(write.sectionName))grids.set(write.sectionName,topTables(parseXml(archive.files.get(write.sectionName))).map(gridFor));
    const cell=grids.get(write.sectionName)?.[write.tableIndex]?.[write.row]?.[write.column];
    const normalizedExpected=write.value.replace(/\s+/g,' ').trim();
    if(!cell||textOf(cell)!==normalizedExpected)fail('산출물 재열기 검증 실패: 기록할 값과 실제 셀 내용이 다릅니다. 파일을 내려받지 않습니다.');
  }
  return writes.length;
}
function verifyWrittenCells(bytes,writes,recordsByKind,fileName) {
  // Reopen the generated ZIP; validation must read serialized output rather than in-memory DOM.
  const checkedCells=verifyHwpxOutputCells(bytes,writes,{fileName});
  const matched={staff:new Set(),performance:new Set()},fieldsWritten={staff:new Map(),performance:new Map()};
  for(const write of writes){
    const normalizedExpected=write.value.replace(/\s+/g,' ').trim();
    const set=fieldsWritten[write.kind].get(write.recordId)||new Set();set.add(write.field);fieldsWritten[write.kind].set(write.recordId,set);
    const identity=write.kind==='staff'?'name':'taskName';
    if(write.field===identity&&normalizedExpected&&normalizedExpected!=='확인 필요')matched[write.kind].add(write.recordId);
  }
  const missingFields=[];
  for(const kind of ['staff','performance']){
    recordsByKind[kind].forEach((record,index)=>{
      const id=recordKey(record,index),written=fieldsWritten[kind].get(id)||new Set();
      const relevant=HWPX_FIELDS[kind].map(item=>item.value).filter(field=>field!=='_index'&&field!=='capability'&&(field=== (kind==='staff'?'name':'taskName')||field==='careerYears'||record[field]!==undefined&&record[field]!==null&&record[field]!==''));
      // A combined education cell explicitly covers school, major and degree including unknown markers.
      if(written.has('education')){written.add('educationSchool');written.add('educationMajor');written.add('educationDegree');}
      if(written.has('educationSchool')&&(!record.educationMajor||written.has('educationMajor'))&&(!record.educationDegree||written.has('educationDegree')))written.add('education');
      const fields=relevant.filter(field=>!written.has(field));
      if(fields.length)missingFields.push({kind,id,fields});
    });
  }
  return {
    matchedStaffIds:[...matched.staff],matchedPerformanceIds:[...matched.performance],
    missingStaffIds:recordsByKind.staff.map(recordKey).filter(id=>!matched.staff.has(id)),
    missingPerformanceIds:recordsByKind.performance.map(recordKey).filter(id=>!matched.performance.has(id)),
    checkedCells,missingFields,
  };
}

/** 서식 조직도의 부문 칸 수와 라벨에 적힌 부문 이름(표마다 가장 많은 것). 작성안이 부문 수·이름을 맞추는 데 쓴다. */
export function orgLayout(input,options={}){
  const archive=readHwpxArchive(input,options);let best={unitSlots:0,unitNames:[]};
  for(const sectionName of archive.sections)for(const table of topTables(parseXml(archive.files.get(sectionName)))){
    const grid=gridFor(table),mapping=inferMapping(grid);if(mapping.kind!=='unknown'&&mapping.mode==='repeat')continue;
    const units=orgUnits(orgSlots(grid));if(units.length>best.unitSlots)best={unitSlots:units.length,unitNames:units.map(u=>u.name)};
  }
  return best;
}
export const orgUnitSlots=(input,options={})=>orgLayout(input,options).unitSlots;
/**
 * 조직도 칸을 작성안(team)으로 채운다. write(slot, lines|mutate, record, field)가 실제로 쓰고 기록한다.
 * 라벨 하나(PM 상자·부문 상자)에 딸린 칸은 같은 사람(부문)을 쓴다. 반환: 채운 칸 수.
 */
let cloneSeq=0;
function fillOrg(grid,team,staff,write){
  const slots=orgSlots(grid);if(!slots.length)return 0;
  const byId=new Map(staff.map((item,i)=>[recordKey(item,i),item]));
  const ceo=byId.get(team.ceoId),lead=byId.get(team.leadId)||ceo;
  // 사업책임자(PM)는 책임자 칸에만 둔다. 부문 칸은 PM 외 인력으로: 부문 책임자가 PM이면 다음 구성원이 맡고, 구성원이 없으면 그 부문 칸은 비운다.
  const units=(team.divisions||[]).map(unit=>{
    const ids=[unit.leadId,...(unit.memberIds||[])].filter((id,i,all)=>id!=null&&all.indexOf(id)===i&&id!==team.leadId&&byId.has(id));
    const leadId=ids.includes(unit.leadId)?unit.leadId:ids[0];
    return {...unit,leadId,record:byId.get(leadId),others:ids.filter(id=>id!==leadId).map(id=>byId.get(id))};
  }).filter(unit=>unit.record);
  const title=p=>[p.position||p.title,p.name].filter(Boolean).join(' ');
  const part=(word,p)=>/성명|이름|명$/.test(word)?p.name:/직위|직급|직책/.test(word)?(p.position||''):/소속|부서/.test(word)?(p.department||p.company||''):/경력/.test(word)?(p.tenureText||''):'';
  const years=x=>{const m=/(\d+)\s*년(?:\s*(\d+)\s*개월)?/.exec(x?.tenureText||'');return m?Number(m[1])+Number(m[2]||0)/12:null;};
  const countText=(text,people)=>{
    const ys=people.map(years).filter(v=>v!==null),avg=ys.length?Math.round(ys.reduce((a,b)=>a+b,0)/ys.length*10)/10:null;
    const n=`${people.length}명`+(/평균경력/.test(text)&&avg!==null?` (평균경력 ${avg}년)`:'');
    return /총/.test(text)&&/[(（]/.test(text)?`(총 ${n})`:n;
  };
  const entity=new Map(),renamed=new Set(),blanked=new Set();let next=0,done=0,leadTaken=false;
  for(const slot of slots){
    const key=slot.key;
    if(!entity.has(key)){
      if(slot.type==='lead'){entity.set(key,lead&&!leadTaken?{record:lead,others:[]}:null);if(lead)leadTaken=true;}
      else if(slot.type==='ceo')entity.set(key,ceo||lead?{record:ceo||lead,others:[]}:null);
      else{const unit=units[next++];entity.set(key,unit?{record:unit.record,others:unit.others,unit}:null);}
    }
    const e=entity.get(key);
    if(!e){
      // 사업책임자 칸이 둘인 서식: 같은 사람을 두 번 적지 않고 두 번째 칸의 값 자리표시('직위, 성명')를 비운다.
      if(slot.type==='lead'&&slot.label&&!blanked.has(slot.cell)){blanked.add(slot.cell);write(slot,cell=>{dropLineLayout(cell);for(const para of paragraphsOf(cell))setParaText(para,'');return true;},null,'orgClear');continue;}
      // 쓰지 않는 부문 상자는 머리글(' 부문')과 '책임자/담당자' 라벨까지 비운다.
      if(slot.type==='unit'&&slot.label&&orgLabel(slot.label.text)==='unit'){
        if(!blanked.has(slot.cell)){blanked.add(slot.cell);write(slot,cell=>{dropLineLayout(cell);for(const para of paragraphsOf(cell))setParaText(para,'');return true;},null,'orgClear');}
        if(slot.label&&!blanked.has(slot.label.cell)){blanked.add(slot.label.cell);write(slot.label,[''],null,'orgClearLabel');}
      }
      continue;
    }
    const p=e.record,people=[p,...e.others];
    if(e.unit&&slot.genericLabel&&!renamed.has(key)){renamed.add(key);if(write(slot.label,[renameUnitLabel(slot.label.text,e.unit.name)],null,'orgUnit'))done++;}
    const value=(parts,x)=>{
      const pair=parts.length===2&&parts.some(w=>/성명|이름/.test(w))&&parts.some(w=>/직위|직급|직책/.test(w));
      return pair?(/성명|이름/.test(parts[0])?`${x.name} ${x.position||''}`:`${x.position||''} ${x.name}`).trim():parts.map(w=>part(w,x)).filter(Boolean).join(', ');
    };
    let content,who=p;
    if(slot.card){
      const word=w=>/성명|이름/.test(w)?(slot.card.some(r=>/직위|직책|직급/.test(r.word))?p.name:[p.name,p.position].filter(Boolean).join(' ')):(p.position||'');
      content=cell=>{dropLineLayout(cell);for(const r of slot.card)setParaText(r.p,`${paraText(r.p).replace(/[:：]?\s*$/,'').trimEnd()} : ${word(r.word)}`.replace(/\s+:/,' :'));return true;};
    }else if(slot.sub)content=people.map(x=>part(slot.sub,x)||'-');
    else if(slot.list){if(!e.others.length)continue;content=e.others.map(title);who=e.others[0];}
    else if(slot.parts){
      // 첫 자리는 책임자, 다음 자리부터 구성원. 자리가 모자라면 마지막 자리에 '외 N명'을 붙인다.
      const i=slot.memberIndex||0;who=i?e.others[i-1]:p;if(!who)continue;
      let text=value(slot.parts,who);
      const rest=slot.hasList?0:i?(i===slot.memberSlots?e.others.length-i:0):(slot.memberSlots?0:e.others.length);
      if(rest>0&&slot.parts.some(w=>/성명|이름|명$/.test(w)))text+=` 외 ${rest}명`;
      content=[text];
    }else if(slot.count)content=slot.ownerNamed?[countText(slot.text,people)]:[countText(slot.text,people),...people.map(title)];
    else if(slot.lines){
      // '책임자: 박시하 매니저' / '담당자: 고지훈 선임'(담당자가 여럿이면 줄마다 하나씩).
      const nameTitle=x=>[x.name,x.position].filter(Boolean).join(' ');
      content=cell=>{
        dropLineLayout(cell);
        const headOf=raw=>raw.replace(/[\s:：\-–]+$/,'').trim();
        let ps=paragraphsOf(cell);
        const leadAt=ps.findIndex(para=>lineKind(paraText(para))==='lead'),memAt=ps.findIndex(para=>lineKind(paraText(para))==='member');
        if(leadAt>=0)setParaText(ps[leadAt],`${headOf(paraText(ps[leadAt]))}: ${nameTitle(p)}`);
        if(memAt>=0){
          const head=headOf(paraText(ps[memAt])),list=e.others.length?e.others:[null];
          list.forEach((o,k)=>{
            const text=o?`${head}: ${nameTitle(o)}`:''; // 담당자가 없으면 '-' 대신 라벨까지 비운다
            if(k===0){setParaText(ps[memAt],text);return;}
            let target=paragraphsOf(cell)[memAt+k];
            if(!target||paraText(target).trim()){const base=paragraphsOf(cell)[memAt+k-1],copy=base.cloneNode(true);copy.setAttribute('id',String(2000000000+(++cloneSeq)));base.parentNode.insertBefore(copy,base.nextSibling);target=copy;}
            setParaText(target,text);
          });
        }
        return true;
      };
    }else content=e.others.length?[`책임자: ${title(p)}`,`담당자: ${e.others.map(title).join(', ')}`]:[title(p)];
    if(write(slot,content,who,slot.card?'orgCard':'org'))done++;
  }
  return done;
}

// ───── 조직도 칸 늘리기 ─────
const widthOf=cell=>Number(children(cell,'cellSz')[0]?.getAttribute('width')||0);
/** 부문 상자 하나(라벨+딸린 칸)의 열 범위 [c0,c1). */
function groupRange(slots){
  let c0=Infinity,c1=0;
  for(const slot of slots)for(const item of [slot,slot.label]){if(!item)continue;c0=Math.min(c0,item.addr.col);c1=Math.max(c1,item.addr.col+item.colSpan);}
  return Number.isFinite(c0)&&c1>c0?[c0,c1]:null;
}
/** 부문 라벨에서 이름만 '○○'로 바꾼 글(복제한 새 부문 상자용). 이름이 없으면 그대로. */
function genericUnitLabel(text){
  if(GENERIC_UNIT.test(normalizeLabel(text)))return String(text);
  const name=unitNameFromLabel(text);
  return name&&String(text).includes(name)?String(text).replace(name,'○○'):String(text);
}
/**
 * 부문 상자(라벨+칸 묶음)를 오른쪽에 하나 복제한다. 묶음 위를 가로지르는 칸(PM 상자 등)은 넓히고,
 * 묶음 오른쪽 칸은 밀며, 표 전체 너비는 그대로 두도록 칸 너비를 비례해 줄인다. 성공하면 true.
 */
function cloneUnitColumns(table,grid,slots){
  const cells=cellList(grid),range=groupRange(slots);if(!cells||!range)return false;
  const [c0,c1]=range,w=c1-c0,label=slots[0].label?.cell;
  const rows=children(table,'tr');
  const trOf=cell=>rows.find(tr=>children(tr,'tc').includes(cell));
  const inside=cells.filter(o=>o.addr.col>=c0&&o.addr.col+o.colSpan<=c1);
  const across=cells.filter(o=>o.addr.col<c1&&o.addr.col+o.colSpan>c0&&(o.addr.col<c0||o.addr.col+o.colSpan>c1));
  // 한 줄 안에서 묶음을 둘로 가르는 구성(걸친 칸이 안쪽 칸과 같은 줄에 있음)은 다루지 않는다.
  if(across.some(a=>inside.some(i=>trOf(i.cell)===trOf(a.cell)&&i.addr.row===a.addr.row)))return false;
  const labelRow=label&&trOf(label);
  void labelRow;
  const rowWidths=new Map();for(const o of inside)if(o.rowSpan===1){const tr=trOf(o.cell);rowWidths.set(tr,(rowWidths.get(tr)||0)+widthOf(o.cell));}
  const groupWidth=Math.max(0,...rowWidths.values());
  if(!groupWidth)return false;
  const total=Number(children(table,'sz')[0]?.getAttribute('width')||0);
  for(const o of cells)if(o.addr.col>=c1&&!across.includes(o))children(o.cell,'cellAddr')[0].setAttribute('colAddr',String(o.addr.col+w));
  for(const o of across){
    children(o.cell,'cellSpan')[0].setAttribute('colSpan',String(o.colSpan+w));
    const sz=children(o.cell,'cellSz')[0];if(sz&&groupWidth)sz.setAttribute('width',String(widthOf(o.cell)+groupWidth));
  }
  const byRow=new Map();
  for(const o of inside){const tr=trOf(o.cell);if(!tr)continue;if(!byRow.has(tr))byRow.set(tr,[]);byRow.get(tr).push(o);}
  for(const [tr,list] of byRow){
    let after=children(tr,'tc').filter(tc=>list.some(o=>o.cell===tc)).pop();
    for(const o of list){
      const copy=o.cell.cloneNode(true);
      children(copy,'cellAddr')[0].setAttribute('colAddr',String(o.addr.col+w));
      dropLineLayout(copy);
      if(o.cell===label)setCellText(copy,genericUnitLabel(o.text));
      after.parentNode.insertBefore(copy,after.nextSibling);after=copy;
    }
  }
  const count=Number(table.getAttribute('colCnt'));if(count)table.setAttribute('colCnt',String(count+w));
  // 표 너비는 그대로, 칸 너비를 비례해 줄인다.
  if(total&&groupWidth){
    const factor=total/(total+groupWidth);
    for(const tc of descendants(table,'tc',true)){const sz=children(tc,'cellSz')[0];if(sz)sz.setAttribute('width',String(Math.max(1,Math.round(widthOf(tc)*factor))));}
  }
  return true;
}
/**
 * 작성안의 부문·인원이 서식 조직도 칸보다 많으면 칸을 늘린다.
 * 부문이 모자라면 마지막 부문 상자를 오른쪽에 복제하고, 한 부문의 인원 칸이 모자라면 그 부문의 마지막 자리표시 줄을 아래로 복제한다.
 * 반환: {columns, rows}(늘린 부문 수·줄 수)와 새 격자.
 */
function expandOrg(table,grid,team,staff){
  const byId=new Map(staff.map((item,i)=>[recordKey(item,i),item]));
  const units=(team.divisions||[]).map(unit=>({...unit,others:(unit.memberIds||[]).filter(id=>id!==unit.leadId).map(id=>byId.get(id)).filter(Boolean)})).filter(unit=>byId.has(unit.leadId));
  const groupsOf=slots=>{const map=new Map();for(const slot of slots)if(slot.type==='unit'){if(!map.has(slot.key))map.set(slot.key,[]);map.get(slot.key).push(slot);}return [...map.values()];};
  const out={columns:0,rows:0,grid};
  if(!units.length)return out;
  for(let guard=0;guard<10;guard++){
    const groups=groupsOf(orgSlots(out.grid));
    if(!groups.length||groups.length>=units.length)break;
    const right=groups.reduce((best,g)=>(groupRange(g)?.[1]??0)>(groupRange(best)?.[1]??0)?g:best);
    if(!cloneUnitColumns(table,out.grid,right))break;
    out.grid=gridFor(table);out.columns++;
  }
  for(let guard=0;guard<24;guard++){
    const groups=groupsOf(orgSlots(out.grid));let grew=false;
    for(let k=0;k<Math.min(groups.length,units.length)&&!grew;k++){
      const gs=groups[k],parts=gs.filter(slot=>slot.parts&&!slot.sub&&!slot.list);
      if(!parts.length||gs.some(slot=>slot.list||slot.lines||slot.count))continue;
      const deficit=1+units[k].others.length-parts.length;if(deficit<=0)continue;
      const last=parts.reduce((a,b)=>b.addr.row>a.addr.row?b:a),r=out.grid.findIndex(row=>row.includes(last.cell));
      const keep=new Set(parts.filter(slot=>slot.addr.row===last.addr.row).map(slot=>slot.addr.col));
      const clear=new Set(cellList(out.grid).filter(o=>o.addr.row===last.addr.row&&!keep.has(o.addr.col)).map(o=>o.addr.col));
      const added=cloneRows(table,out.grid,r,Math.min(deficit,12),clear);
      if(added){out.rows+=added;out.grid=gridFor(table);grew=true;}
    }
    if(!grew)break;
  }
  return out;
}
/** 맡을 사람이 없어 남은 자리표시('직위, 성명'·'(총 00명)')는 지운다. 지운 칸 수. */
function clearLeftoverSlots(grid,write){
  let n=0;for(const slot of orgSlots(grid))if(slot.parts||slot.count){if(write(slot,[''],null,'orgClear'))n++;}
  return n;
}
/** 표 어딘가에 '(단위: 천원)'처럼 적힌 금액 단위. 없으면 '원'. */
const tableUnit=grid=>{const m=/단위\s*[:：]?\s*(백만원|천원|억원|원)/.exec(grid.flat().map(textOf).join(' '));return m?m[1]:'원';};
const columnUnit=(headerText,fallback)=>{const u=amountUnitOf(headerText);return u!=='원'?u:/[(（\[]\s*원\s*[)）\]]/.test(headerText)?'원':fallback;};
/** '구분' 열에 민간·공공기관 선택지가 적힌 표만 발주처 구분을 채운다. */
const hasClientChoices=grid=>{const t=grid.flat().map(textOf).join(' ');return /민간/.test(t)&&/공공/.test(t);};
/** 사업책임자(PM)를 부문 책임자·구성원에서 빼고, 책임자가 빠진 부문은 다음 구성원이 맡게 한다(구성원이 없으면 부문 삭제). */
function cleanTeam(team,staff){
  if(!team||!Array.isArray(team.divisions))return team;
  const known=new Set(staff.map((item,i)=>recordKey(item,i)));
  const divisions=team.divisions.map(unit=>{
    const ids=[unit.leadId,...(unit.memberIds||[])].filter((id,i,all)=>id!=null&&all.indexOf(id)===i&&id!==team.leadId&&known.has(id));
    return {...unit,leadId:ids.includes(unit.leadId)?unit.leadId:ids[0],memberIds:ids};
  }).filter(unit=>unit.leadId!=null);
  return {...team,divisions};
}
export function fillHwpx(input,{fileName='서식.hwpx',mappings,staff=[],performance=[],team:rawTeam=null,projectName='',period='',now=new Date()}={}){
  if(!Array.isArray(staff)||!Array.isArray(performance)||staff.some(item=>!item||typeof item!=='object'||Array.isArray(item))||performance.some(item=>!item||typeof item!=='object'||Array.isArray(item))||staff.length>500||performance.length>500)fail('선택 목록은 종류별 500건 이하여야 합니다.');
  for(const records of [staff,performance]){const ids=records.map(recordKey);if(new Set(ids).size!==ids.length)fail('선택 데이터 ID가 중복되었습니다.');}
  const team=cleanTeam(rawTeam,staff);
  const archive=readHwpxArchive(input,{fileName}),analysis=analyzeHwpx(input,{fileName});
  const selected=mappings??analysis.tables;
  if(!Array.isArray(selected)||selected.length>HWPX_LIMITS.tables)fail('표 매핑 목록이 올바르지 않습니다.');
  const profiles=new Map();
  for(const mapping of selected){const id=mapping.tableId||mapping.id;const details=analysis.tables.find(table=>table.id===id);if(!details||profiles.has(id))fail('존재하지 않거나 중복된 표 매핑입니다.');validateMapping(mapping,details);profiles.set(id,mapping);}
  const report={filledCells:0,filledRows:0,overflow:[],unfilled:[],warnings:[...analysis.warnings],tables:analysis.tables.length,staff:0,performance:0};
  let writes=[];
  let changed=false;
  // 서식의 회색 예시 글자(자리표시) 모양을 그대로 쓰면 이름도 회색이 된다. 같은 모양의 검정 글자 모양을 만들어 바꿔 단다.
  const headerName=[...archive.files.keys()].find(n=>/(^|\/)header\.xml$/i.test(n));
  let headerDoc=null,headerChanged=false;const blackOf=new Map();
  const dark=c=>{const m=/^#?([0-9a-f]{6})$/i.exec(c||'');if(!m)return true;const v=parseInt(m[1],16);return Math.max(v>>16,(v>>8)&255,v&255)<64;};
  const blackChar=id=>{
    if(blackOf.has(id))return blackOf.get(id);let out=id;
    try{
      headerDoc??=parseXml(archive.files.get(headerName));
      const all=descendants(headerDoc,'charPr'),pr=all.find(n=>n.getAttribute('id')===id);
      if(pr&&!dark(pr.getAttribute('textColor'))){
        const copy=pr.cloneNode(true),next=String(Math.max(...all.map(n=>Number(n.getAttribute('id'))||0))+1);
        charHeightOf(id);copy.setAttribute('id',next);charHeights.set(String(next),Number(pr.getAttribute('height'))||0);copy.setAttribute('textColor','#000000');pr.parentNode.appendChild(copy);
        pr.parentNode.setAttribute('itemCnt',String(children(pr.parentNode,'charPr').length));headerChanged=true;out=next;
      }
    }catch{out=id;}
    blackOf.set(id,out);return out;
  };
  // 좁은 칸의 짧은 값은 한 줄에 들어가게 글자모양 복사본을 쓴다: 장평 80%·자간 -10%, 그래도 넘으면 8pt·7pt. 단어 가운데서 줄이 바뀌지 않게 한다.
  const variants=new Map();
  const variantChar=(id,ratio,spacing,height)=>{
    const key=`${id}|${ratio}|${spacing}|${height}`;if(variants.has(key))return variants.get(key);let out=id;
    try{
      headerDoc??=parseXml(archive.files.get(headerName));
      const all=descendants(headerDoc,'charPr'),pr=all.find(n=>n.getAttribute('id')===id);
      if(pr){
        const copy=pr.cloneNode(true),next=String(Math.max(...all.map(n=>Number(n.getAttribute('id'))||0))+1);
        charHeightOf(id);copy.setAttribute('id',next);copy.setAttribute('height',String(height));charHeights.set(next,height);
        for(const [tag,value] of [['ratio',ratio],['spacing',spacing]])if(value!==null)for(const node of children(copy,tag))for(const a of Array.from(node.attributes))node.setAttribute(a.name,String(value));
        pr.parentNode.appendChild(copy);pr.parentNode.setAttribute('itemCnt',String(children(pr.parentNode,'charPr').length));headerChanged=true;out=next;
      }
    }catch{out=id;}
    variants.set(key,out);return out;
  };
  const glyphWidth=ch=>/[.,:;'!|]/.test(ch)?0.3:/[()\-~]/.test(ch)?0.4:ch===' '?0.35:ch.charCodeAt(0)<256?0.58:1;
  // 글자 크기 정책(ROUND 7): 기본은 줄이지 않고 행 높이를 늘리며 단어 단위로 줄바꿈한다. 정말 한 줄이어야 하는 짧은 값(이름·직위·날짜·연령·금액·참여율)만
  // 한 줄에 들어가게 줄이되 하한은 9pt·장평 90%다. 서식 예시 글자가 9pt보다 작아도 9pt로 올린다. 학력·담당업무·조직도 상자 같은 긴 글은 줄이지 않는다.
  const MIN_PT=900;
  const SHORT_FIELDS=new Set(['startDate','endDate','name','age','position','careerYears','clientType','division','department','rate','participationPeriod','participation','status','amount','_index']);
  // 사업명·발주처·학력·담당업무 같은 글: 줄이지 않고 단어 단위로 줄바꿈하되, 한 단어가 칸보다 길어 음절 중간에서 끊길 때만 열 단위로 크기를 9pt까지 줄인다.
  const FREE_FIELDS=new Set(['taskName','client','nature','careerPeriod','period','education','educationMajorDegree','educationSchool','educationMajor','capability','mainWork','role']);
  const freeGroups=new Map(),pageFit=[];
  // 같은 열은 글자 크기를 하나로: 줄여야 하는 칸이 있으면 그 크기(8pt 하한), 아니면 열 안에서 가장 큰 크기. 예시 행의 작은 글자가 남는 일을 막는다.
  const flushFree=()=>{
    for(const byCol of freeGroups.values())for(const g of byCol.values()){
      const runs=g.cells.flatMap(paras=>paras.flatMap(x=>x.runs)).filter(run=>run.getAttribute('charPrIDRef')!=null);
      const target=Math.max(g.size||Math.max(...runs.map(run=>charHeightOf(run.getAttribute('charPrIDRef'))||0)),MIN_PT);
      if(!target)continue;
      for(const run of runs){const id=run.getAttribute('charPrIDRef');if((charHeightOf(id)||0)!==target)run.setAttribute('charPrIDRef',variantChar(id,100,0,target));}
    }
    freeGroups.clear();
  };
  const fitCell=(cell,field)=>{
    if(!headerName||field==='career')return;
    const sz=children(cell,'cellSz')[0],margin=children(cell,'cellMargin')[0];
    const inner=Number(sz?.getAttribute('width')||0)-Number(margin?.getAttribute('left')||141)-Number(margin?.getAttribute('right')||141);
    if(inner<=0)return;
    const paras=paragraphsOf(cell).map(p=>({p,text:paraText(p),runs:descendants(p,'run',true)})).filter(x=>x.text.trim());
    if(!paras.length)return;
    if(FREE_FIELDS.has(field)){
      // 사업명·발주처: 단어 단위로 줄바꿈하되, 한 단어가 칸보다 길어 음절 중간에서 끊길 때만 글자 크기를 8pt까지 줄인다(장평은 그대로).
      const ids0=new Set(paras.flatMap(x=>x.runs.map(run=>run.getAttribute('charPrIDRef'))));
      if(ids0.size!==1||ids0.has(null))return;
      const idf=[...ids0][0],hf0=charHeightOf(idf)||1000,hf=Math.max(hf0,MIN_PT);
      const longest=hh=>Math.max(...paras.flatMap(x=>(/Period$|^period$/.test(field)?[x.text]:x.text.split(/\s+/)).map(w=>[...w].reduce((sum,ch)=>sum+glyphWidth(ch)*hh,0))));
      const size=longest(hf)<=inner*0.93?hf:([Math.round(hf*0.9),MIN_PT].filter(hh=>hh<hf&&hh>=MIN_PT).find(hh=>longest(hh)<=inner*0.93)||Math.min(MIN_PT,hf));
      // 같은 표의 같은 열은 한 글자 크기를 쓴다: 여기서는 필요한 크기만 모아 두고, 표 채우기가 끝난 뒤 열마다 가장 작은 크기로 맞춘다.
      let tb=cell.parentNode;while(tb&&!(tb.nodeType===1&&localName(tb)==='tbl'))tb=tb.parentNode;
      const col=children(cell,'cellAddr')[0]?.getAttribute('colAddr')??'';
      if(!freeGroups.has(tb))freeGroups.set(tb,new Map());
      const byCol=freeGroups.get(tb);if(!byCol.has(col))byCol.set(col,{cells:[],size:null});
      const g=byCol.get(col);g.cells.push(paras);if(longest(hf)>inner*0.93)g.size=Math.min(g.size??Infinity,size);g.floor=Math.max(g.floor||0,hf0<MIN_PT?MIN_PT:0);
      return;
    }
    const ids=new Set(paras.flatMap(x=>x.runs.map(run=>run.getAttribute('charPrIDRef'))));
    if(ids.size!==1||ids.has(null))return;
    const id0=[...ids][0],h=charHeightOf(id0)||1000,base=Math.max(h,MIN_PT);
    // 짧은 값은 글자 크기를 먼저 줄이고(9pt까지) 그다음 장평을 90%까지 줄여 한 줄에 맞춘다. 그래도 안 들어가면 줄이지 않고(9pt 미만이던 글자만 9pt로) 줄바꿈한다.
    const steps=SHORT_FIELDS.has(field)&&!paras.some(x=>x.text.length>22)?[[100,0,base],[100,0,Math.round(base*0.9)],[100,0,MIN_PT],[90,0,MIN_PT]].filter(([,,hh],i)=>i===0||(hh<base&&hh>=MIN_PT)):[[100,0,base]];
    const fits=([r,sp,hh])=>paras.every(x=>[...x.text].reduce((sum,ch)=>sum+glyphWidth(ch)*hh*r/100+hh*sp/100,0)<=inner*0.93);
    // 아주 좁은 칸의 날짜는 하한 크기로도 안 들어가면 연도를 두 자리로 줄인다('2024.04.01.' → '24.04.01.').
    if((field==='startDate'||field==='endDate')&&!steps.some(fits)){for(const x of paras){const t=x.text.replace(/^(?:19|20)(\d{2})(?=[.\-/])/,'$1');if(t!==x.text){setParaText(x.p,t);x.text=t;}}}
    // 한 줄에 못 맞추는 짧은 값(예: 좁은 칸의 '만 31세')은 줄바꿈으로 어색하게 갈라지느니 하한 크기(9pt·장평 90%)로 맞춘다.
    const pick=steps.find(fits)||(steps.length>1&&paras.every(x=>x.text.length<=8)?steps.at(-1):steps[0]);
    if(pick[0]===100&&pick[2]===h)return;
    for(const x of paras)for(const run of x.runs){const id=run.getAttribute('charPrIDRef');if(id!=null)run.setAttribute('charPrIDRef',variantChar(id,pick[0],pick[1],pick[2]));}
  };
  // 양쪽 정렬 칸은 글자 사이가 벌어지므로, 채운 칸의 문단은 왼쪽(또는 지정) 정렬·단어 단위 줄바꿈 문단 모양 복사본을 쓴다. 가운데·오른쪽 칸은 그대로.
  const alignOf=new Map();
  const paraVariant=(id,align)=>{
    const key=id+'|'+align;
    if(alignOf.has(key))return alignOf.get(key);let out=id;
    try{
      headerDoc??=parseXml(archive.files.get(headerName));
      const all=descendants(headerDoc,'paraPr'),pr=all.find(n=>n.getAttribute('id')===id),al=pr&&children(pr,'align')[0];
      const cur=al?.getAttribute('horizontal')||'';
      if(pr&&al&&cur!==align&&(align!=='LEFT'||/JUSTIFY|DISTRIBUTE/.test(cur))){
        const copy=pr.cloneNode(true),next=String(Math.max(...all.map(n=>Number(n.getAttribute('id'))||0))+1);
        copy.setAttribute('id',next);children(copy,'align')[0].setAttribute('horizontal',align);
        for(const b of children(copy,'breakSetting'))b.setAttribute('breakNonLatinWord','KEEP_WORD');
        pr.parentNode.appendChild(copy);
        pr.parentNode.setAttribute('itemCnt',String(children(pr.parentNode,'paraPr').length));headerChanged=true;out=next;
      }
    }catch{out=id;}
    alignOf.set(key,out);return out;
  };
  // 숫자·금액·연번·연령·구분 같은 짧은 칸은 서식의 정렬(가운데·오른쪽)을 그대로 둔다.
  const KEEP_ALIGN=new Set(['amount','_index','age','rate','careerYears','clientType','status','orgClear','orgClearLabel']);
  const alignCell=(cell,align='LEFT')=>{if(!headerName)return;for(const p of paragraphsOf(cell)){const id=p.getAttribute('paraPrIDRef');if(id!=null)p.setAttribute('paraPrIDRef',paraVariant(id,align));}};
  const styleCell=(cell,field)=>{if(!KEEP_ALIGN.has(field))alignCell(cell);fitCell(cell,field);};
  const darken=cell=>{if(!headerName)return;for(const run of descendants(cell,'run',true)){const id=run.getAttribute('charPrIDRef');if(id!=null)run.setAttribute('charPrIDRef',blackChar(id));}};
  // 값에 '\n'이 있으면 줄을 나눠 쓴다(예: 날짜 범위를 두 줄로).
  const setValue=(cell,value)=>String(value).includes('\n')?setCellLines(cell,String(value).split('\n')):setCellText(cell,value);
  // 채우지 못한 값(빈칸으로 둔 것)은 화면의 '확인할 것' 목록으로 알린다. 칸에는 아무 글도 넣지 않는다.
  const missingList=[];
  const missing=(item,index,field)=>{if(['_index','remark','division','clientType','status','assignment','nature'].includes(field))return;missingList.push({id:recordKey(item,index),field});};
  const charHeights=new Map();let heightsLoaded=false;
  const charHeightOf=id=>{
    if(!headerName)return 0;
    try{headerDoc??=parseXml(archive.files.get(headerName));if(!heightsLoaded){heightsLoaded=true;for(const pr of descendants(headerDoc,'charPr')){const k=pr.getAttribute('id');if(!charHeights.has(k))charHeights.set(k,Number(pr.getAttribute('height'))||0);}}}catch{return 0;}
    return charHeights.get(String(id))||0;
  };
  const forms=createForms({children,descendants,textOf,setCellText,setCellLines,setParaText,cellList,gridFor,cloneRows,dropLineLayout,paragraphsOf,normalizeLabel,charHeightOf});
  const placedStaff=[];
  for(const sectionName of archive.sections){
    const doc=parseXml(archive.files.get(sectionName));let sectionChanged=false;
    const emitWrite=(cell,field,recordId,kind='staff')=>{darken(cell);styleCell(cell,field);writes.push({cell,sectionName,field,value:textOf(cell),kind,recordId});report.filledCells++;sectionChanged=true;};
    const ordered=()=>[...placedStaff,...staff.filter(item=>!placedStaff.includes(item))];
    // 같은 문서에 '본 용역 수행조직' 조직도가 따로 있으면, 회사 전체 조직도('제안업체 조직')는 채우지 않는다. 조직도가 하나뿐이면 그것을 채운다.
    const projectOrgExists=staff.length>0&&!!team&&topTables(doc).some(t=>/수행|본\s*(?:용역|사업)/.test(headingBefore(t))&&orgSlots(gridFor(t)).length>0);
    topTables(doc).forEach((table,index)=>{
      const id=`${sectionName}#${index}`,details=analysis.tables.find(item=>item.id===id);
      let mapping=profiles.get(id)||{kind:'unknown',mode:'repeat',headerRow:details.headerRow};
      let grid=gridFor(table);
      // 별지 서식 전용 표: 개인정보 동의서는 여기서, 참여인력 이력사항(서식5)은 표를 모두 본 뒤 블록째 채운다.
      const handled=()=>{(report.handled??=[]).push(id);};
      if(forms.isConsentTable(grid)){handled();
        if(staff.length){
          const people=ordered().map((item,i)=>({id:recordKey(item,staff.indexOf(item)),department:item.department,company:item.company,position:item.position,name:item.name,phone:item.phone,email:item.email}));
          forms.fillConsent(table,people,{projectName,year:now.getFullYear(),onMissing:(pid,field)=>missingList.push({id:pid,field}),setValue:(cell,text,field,pid)=>{if(text!==null)setCellText(cell,text);emitWrite(cell,field,pid);}});
        }else report.unfilled.push({tableId:id,reason:'선택한 인력 없음'});
        return;
      }
      // 별지 2호 제안 개요(사업기간·총 참여자)와 별지 3호 일반현황(업체명·대표자·인력현황·연도별 수주실적).
      const doneStyle=(cell,field)=>{darken(cell);styleCell(cell,field);sectionChanged=true;report.filledCells++;};
      if(forms.isOverviewTable(grid)){handled();forms.fillOverview(table,{period,internal:staff.length,done:doneStyle});return;}
      if(forms.isGeneralTable(grid)){
        handled();
        const byYear={};for(const r of performance){const y=String(r.year||'').replace(/\D/g,'').slice(0,4);if(y&&r.taskName)(byYear[y]??=[]).push(String(r.taskName).replace(/^\s*(?:19|20)\d{2}\s*(?:년도|년)?\s*/,'').trim());}
        const ceo=staff.find(p=>/대표이사/.test(p.position||''))||staff.find(p=>/대표/.test(p.position||''));
        const wrote=new Set();
        forms.fillGeneral(table,{onWrote:key=>wrote.add(key),company:staff.find(p=>p.company)?.company||'',ceo:ceo?.name||'',headcount:staff.length,byYear,onMissing:(pid,field)=>missingList.push({id:pid,field}),done:doneStyle});
        if(!ceo)missingList.push({id:'company',field:'ceo'});
        if(wrote.has('headcount')&&!report.warnings.some(w=>/별지 3호 인력현황/.test(w)))report.warnings.push(`별지 3호 인력현황은 선택한 인력 ${staff.length}명으로 적었습니다. 회사 전체 재직 인원이 맞는지 확인하세요.`);
        return;
      }
      if(forms.isResumeHeader(grid)||forms.isCareerTable(grid)){handled();return;}
      // 라벨 옆 빈 칸을 채우는 업체 서식 공통 규칙(업체명·대표자·인력현황·사업명·사업기간). 인력·실적 표(반복형)는 제외.
      if((mapping.mode!=='repeat'||mapping.kind==='unknown')&&(forms.isCompanyForm(grid)||!orgSlots(grid).length)){
        const title=formTitleOf(table,grid),ceo=staff.find(p=>/대표이사/.test(p.position||''))||staff.find(p=>/대표/.test(p.position||''));
        if(staff.length||projectName||period)report.companyForms=(report.companyForms||0)+(forms.fillCompanyForm(table,{company:staff.find(p=>p.company)?.company||'',ceo:ceo?.name||'',headcount:staff.length,projectName,period,allowProject:mapping.kind==='unknown',onMissing:(pid,field)=>{if(!missingList.some(m=>m.id===`company:${title||id}`&&m.field===field))missingList.push({id:`company:${title||id}`,field,form:title||id});},done:doneStyle})>0?(handled(),sectionChanged=true,1):0);
      }
      // 쓴 칸을 산출물 재열기 검증 목록에 남긴다. 값은 칸의 실제 글(여러 줄이면 이어 붙인 글)로 적는다.
      const record=(cell,field,kind,recordId)=>{writes.push({cell,sectionName,field,value:textOf(cell),kind,recordId});report.filledCells++;sectionChanged=true;};
      const clearedCells=new Set();
      const orgWrite=(slot,content,item,field)=>{const ok=typeof content==='function'?content(slot.cell):setCellLines(slot.cell,content);if(!ok)return false;if(field==='orgClear')clearedCells.add(slot.cell);if(field!=='orgClear'&&field!=='orgClearLabel'){darken(slot.cell);if(field==='orgUnit'){alignCell(slot.cell,'CENTER');fitCell(slot.cell,'orgLabel');}else{alignCell(slot.cell);fitCell(slot.cell,field);}}record(slot.cell,field,'staff',item?recordKey(item,staff.indexOf(item)):'org');return true;};
      // 조직도 표(PM·부문 상자가 있는 표)는 조직도 규칙으로만 채운다. 라벨 옆 빈칸에 카드식으로 값을 넣지 않는다.
      // 카드식(pairs) 표는 부문 상자나 자리표시가 있어야 조직도로 본다(사업책임자 카드의 빈칸과 구분).
      const orgTable=!forms.isCompanyForm(grid)&&(mapping.kind==='unknown'||mapping.mode==='pairs')&&orgSlots(grid).some(slot=>slot.label&&(mapping.kind==='unknown'||slot.type==='unit'||!slot.blank));
      if(orgTable){
        handled();
        // 회사 전체 조직도('제안업체 조직 및 인원현황')는 선택한 인력만으로 만들 수 없어 채우지 않고 확인할 것에 올린다. '본 용역 수행조직'은 채운다.
        const heading=headingBefore(table);
        if(projectOrgExists&&/(?:제안\s*)?업체\s*조직|회사\s*조직/.test(heading)&&!/수행|본\s*(?:용역|사업)/.test(heading)){
          const title=formTitleOf(table,grid)||heading;
          report.unfilled.push({tableId:id,reason:'회사 전체 조직도는 자동으로 채우지 않음'});
          if(!missingList.some(m=>m.id===`company:${title}`&&m.field==='co:orgchart'))missingList.push({id:`company:${title}`,field:'co:orgchart',form:title});
          return;
        }
        if(staff.length&&team){
          const grown=expandOrg(table,grid,team,staff);
          if(grown.columns||grown.rows){grid=grown.grid;sectionChanged=true;report.orgAdded={columns:(report.orgAdded?.columns||0)+grown.columns,rows:(report.orgAdded?.rows||0)+grown.rows};}
          report.org=(report.org||0)+fillOrg(grid,team,staff,orgWrite);
          const cleared=clearLeftoverSlots(grid,orgWrite);
          void cleared;report.orgCleared=(report.orgCleared||0)+clearedCells.size;
        }
        const inner=innerStaffHeader(grid);
        if(!inner||!staff.length)return;
        mapping=inner;
      }
      if(mapping.kind==='unknown'){report.unfilled.push({tableId:id,reason:'매핑 미지정'});return;}
      // 사업명 칸이 없는 카드식 '실적' 표(작성 항목 안내표 등)는 실적 표가 아니다.
      if(mapping.kind==='performance'&&mapping.mode==='pairs'&&!(mapping.pairs||[]).some(pair=>pair.field==='taskName'))return;
      const {forbidden,leak}=validatePrivacy(grid,mapping);
      if(leak){report.unfilled.push({tableId:id,reason:'원본 표에 개인정보로 보이는 값이 있어 채우지 않음'});report.warnings.push('개인정보로 보이는 값(주민번호·전화·이메일 등)이 남아 있는 표는 건너뛰었습니다. 해당 값을 지운 서식을 쓰면 채울 수 있습니다.');return;}
      const records=mapping.kind==='staff'?staff:performance;
      if(!records.length){report.unfilled.push({tableId:id,reason:'선택한 데이터 없음'});return;}
      const unit0=tableUnit(grid),choices=hasClientChoices(grid);
      const write=(cell,field,item,recordIndex,row,column,headerCell)=>{const value=safeValue(item,field,mapping.kind,recordIndex,{unit:field==='amount'?columnUnit(textOf(headerCell||grid[mapping.headerRow]?.[column]||cell),unit0):undefined});if(setValue(cell,value)){darken(cell);styleCell(cell,field);if(!value)missing(item,recordIndex,field);writes.push({cell,sectionName,field,value:textOf(cell),kind:mapping.kind,recordId:recordKey(item,recordIndex)});report.filledCells++;sectionChanged=true;return true;}report.unfilled.push({tableId:id,reason:'텍스트를 넣을 문단이 없는 셀'});return false;};
      if(mapping.mode==='pairs'){
        let wrote=false;const used=new Set(),logical=cellList(grid);
        const context=pair=>{const cell=grid[pair.row][pair.column];if(logical){const a=addrOf(cell);return logical.filter(o=>o.addr.col<a.col&&o.addr.row<=a.row&&a.row<o.addr.row+o.rowSpan).map(o=>o.text).join(' ');}return grid[pair.row].slice(0,pair.column).map(textOf).join(' ');};
        const whoFor=pair=>{
          if(mapping.kind!=='staff'||!team)return 0;
          const t=normalizeLabel(`${context(pair)} ${textOf(grid[pair.row][pair.column])}`);
          const key=/대표자|대표이사/.test(t)?team.ceoId:LEAD_LABEL.test(t)?team.leadId:null;
          const i=key?records.findIndex((item,j)=>recordKey(item,j)===key):-1;return i>=0?i:0;
        };
        for(const pair of mapping.pairs||[]){
          if(pair.field==='division'||pair.field==='remark'||(pair.field==='clientType'&&!choices)||isForbiddenHwpxLabel(textOf(grid[pair.row][pair.column]))||forbidden.has(pair.targetColumn))continue;
          const i=whoFor(pair),once=`${i}:${pair.field}`;if(used.has(once))continue;
          const cell=grid[pair.targetRow][pair.targetColumn];if(!fillable(textOf(cell))){report.unfilled.push({tableId:id,reason:'기입된 라벨값 보존'});continue;}
          if(write(cell,pair.field,records[i],i,pair.targetRow,pair.targetColumn,grid[pair.row][pair.column])){used.add(once);wrote=true;}
        }
        if(wrote){report.filledRows++;report[mapping.kind]++;}
        if(records.length>1)report.overflow.push({tableId:id,kind:mapping.kind,filled:wrote?1:0,total:records.length});
        return;
      }
      const columns=Object.entries(mapping.columns||{}).filter(([col,field])=>!forbidden.has(Number(col))&&field!=='remark');
      if(!columns.length){report.unfilled.push({tableId:id,reason:'채울 열 매핑 없음'});return;}
      if(mapping.kind==='staff'&&EXTERNAL.test(grid.slice(0,mapping.headerRow+1).flat().map(textOf).join(' '))){report.unfilled.push({tableId:id,reason:'외부 인력 표는 채우지 않음'});return;}
      let cols=columns.map(([column,field])=>({field,col:addrOf(grid[mapping.headerRow][Number(column)]||{})?.col,header:textOf(grid[mapping.headerRow][Number(column)])})).filter(item=>Number.isFinite(item.col));
      if(cellList(grid)&&cols.length){
        // 두 줄 머리글: 병합된 머리글('발주처') 아래 작은 라벨('구분'·'발주처명')이 있으면 작은 라벨이 열을 정한다.
        const subRow=grid[mapping.headerRow+1];
        if(subRow&&subRow.length&&!subRow.some(c=>isBlankCell(textOf(c)))){
          const sub=subRow.map(c=>({field:matchField(textOf(c),mapping.kind),col:addrOf(c).col,header:textOf(c)})).filter(x=>x.field&&x.field!=='_index');
          if(sub.length){
            const parentOf=col=>grid[mapping.headerRow].find(c=>addrOf(c).col<=col&&col<addrOf(c).col+spanOf(c).colSpan);
            cols=cols.filter(item=>{const parent=parentOf(item.col);return !(parent&&spanOf(parent).colSpan>1&&sub.some(x=>parentOf(x.col)===parent));});
            const clientBelow=sub.some(x=>x.field==='client');
            for(const x of sub)if(x.field!=='remark'&&(x.field!=='clientType'||clientBelow||choices))cols.push({...x,subHeader:true});
          }
        }
        cols=cols.filter(item=>item.field!=='clientType'||item.subHeader||choices);
        // 셀 주소로 열을 맞춘다(병합 머리글·두 줄 머리글). 인원이 빈 행보다 많으면 마지막 빈 행을 복제해 늘린다.
        const mapped=new Set(cols.map(item=>item.col));
        let rows=dataRows(grid,mapping);
        const need=records.length-rows.length;
        if(need>0&&rows.length){const added=cloneRows(table,grid,rows[rows.length-1],Math.min(need,30),mapped);if(added){grid=gridFor(table);rows=dataRows(grid,mapping);report.addedRows=(report.addedRows||0)+added;sectionChanged=true;}}
        const cells=cellList(grid),rowAddr=r=>addrOf(grid[r][0]).row,at=(r,col)=>grid[r].find(c=>addrOf(c).col===col)||null;
        const firstData=rows.length?rowAddr(rows[0]):addrOf(grid[mapping.headerRow][0]).row+1;
        const headerText=(col,own)=>[own,...cells.filter(o=>o.addr.row<firstData&&o.addr.col<=col&&col<o.addr.col+o.colSpan).map(o=>o.text)].join(' ');
        const rank={ceo:4,lead:3,unit:2,member:1};
        const labelOf=r=>{const a=rowAddr(r);let best=null;for(const o of cells){if(!(o.addr.row<=a&&a<o.addr.row+o.rowSpan))continue;if(o.addr.row===a&&mapped.has(o.addr.col)&&isBlankCell(o.text))continue;const role=mapping.kind==='staff'?rowRole(o.text):null;if(role&&(!best||rank[role]>rank[best.role]))best={o,role};}return best;};
        const keyOf=item=>recordKey(item,records.indexOf(item)),find=key=>records.find(item=>keyOf(item)===key)||null;
        const ceoRec=find(team?.ceoId),leadRec=find(team?.leadId),divisions=team?.divisions||[];
        const divLeads=divisions.map(d=>find(d.leadId)).filter(Boolean);
        const divisionOf=item=>divisions.find(d=>d.leadId===keyOf(item)||(d.memberIds||[]).includes(keyOf(item)))||null;
        const labelled=rows.map(r=>({r,label:labelOf(r)})),has=role=>labelled.some(x=>x.label?.role===role);
        // 대표자·PM 행이 따로 있으면 그 사람은 그 행에만 넣는다.
        const reserved=new Set([has('ceo')&&ceoRec,has('lead')&&leadRec].filter(Boolean));
        const placed=new Set(),next=()=>records.find(item=>!placed.has(item)&&!reserved.has(item))||null;
        const inDivision=()=>records.find(item=>!placed.has(item)&&!reserved.has(item)&&divisionOf(item))||null;
        const pick=role=>role==='ceo'?(ceoRec&&!placed.has(ceoRec)?ceoRec:null):role==='lead'?(leadRec&&!placed.has(leadRec)?leadRec:next()):role==='unit'?(divLeads.find(item=>!placed.has(item)&&!reserved.has(item))||inDivision()||next()):next();
        const filledRows=new Set();
        const keyField=mapping.kind==='staff'?'name':'taskName',keyCol=cols.find(item=>item.field===keyField)?.col;
        const exampleRows=new Set(rows.filter(r=>{const c=at(r,keyCol);return !!c&&isExampleText(textOf(c));}));
        const fillRow=(r,item,label)=>{
          const recordIndex=records.indexOf(item);let wrote=false;
          for(const {col,field,header} of cols){const cell=at(r,col);if(!cell||!(fillable(textOf(cell))||exampleRows.has(r))||spanOf(cell).rowSpan>1)continue;const value=safeValue(item,field,mapping.kind,recordIndex,{unit:field==='amount'?columnUnit(headerText(col,header),unit0):undefined,periodFormat:/년\s*월\s*[~～∼-]\s*년\s*월|\(\s*년\s*월/.test(headerText(col,header))?'month':'day'});if(setValue(cell,value)){darken(cell);styleCell(cell,field);if(!value)missing(item,recordIndex,field);record(cell,field,mapping.kind,keyOf(item));wrote=true;}}
          if(!wrote)return;
          if(label?.role==='unit'&&label.o.addr.row===rowAddr(r)&&GENERIC_UNIT.test(normalizeLabel(textOf(label.o.cell)))){const name=divisionOf(item)?.name||item.division;if(name&&setCellText(label.o.cell,divisionOf(item)?renameUnitLabel(label.o.text,name):name))record(label.o.cell,'orgUnit','staff','org');}
          if(exampleRows.has(r))for(const c of grid[r])darken(c);
          placed.add(item);filledRows.add(r);if(mapping.kind==='staff'&&!placedStaff.includes(item))placedStaff.push(item);report[mapping.kind]++;report.filledRows++;
        };
        const rowItem=new Map();
        for(const {r,label} of labelled)if(label&&(label.role==='ceo'||label.role==='lead')){const item=pick(label.role);if(item){fillRow(r,item,label);if(placed.has(item))rowItem.set(r,{item,role:label.role});}}
        // 부문 라벨(세로로 병합되면 여러 행이 한 묶음)마다 부문 하나씩. 라벨 묶음보다 부문이 많으면 이웃 부문을 합쳐 넣는다.
        const groups=[];for(const x of labelled)if(x.label?.role==='unit'){const g=groups.find(o=>o.cell===x.label.o.cell);if(g)g.rows.push(x);else groups.push({cell:x.label.o.cell,text:x.label.o.text,rows:[x]});}
        const free=item=>item&&!placed.has(item)&&!reserved.has(item);
        const divs=divisions.filter(d=>[d.leadId,...(d.memberIds||[])].some(id=>free(find(id))));
        const share=groups.map(()=>[]);divs.forEach((d,i)=>share[groups.length>=divs.length?i:Math.floor(i*groups.length/divs.length)]?.push(d));
        groups.forEach((g,gi)=>{
          const ds=share[gi];if(!ds.length)return;
          const people=[];for(const d of ds)for(const id of [d.leadId,...(d.memberIds||[])]){const it=find(id);if(free(it)&&!people.includes(it))people.push(it);}
          // 합친 부문 이름은 행을 채우기 전에 단다(행 채우기가 라벨을 한 부문 이름으로 다시 쓰지 않게).
          if(people.length&&ds.length>1&&GENERIC_UNIT.test(normalizeLabel(g.text))){const name=ds.map(d=>String(d.name).replace(/\s*(?:부문|분야|팀|파트)$/,'')).join('·');if(setCellText(g.cell,renameUnitLabel(g.text,name)))record(g.cell,'orgUnit','staff','org');}
          for(const x of g.rows){const it=people.find(free);if(!it)break;fillRow(x.r,it,x.label);if(placed.has(it))rowItem.set(x.r,{item:it,role:'unit'});}
        });
        // 부문 행 아래 구성원 행에는 그 부문 사람을 먼저 넣는다(없으면 남은 사람 순서).
        const unitAbove=r=>{let best=null;for(const [row,v] of rowItem)if(row<r&&v.role==='unit'&&(best===null||row>best))best=row;return best===null?null:divisionOf(rowItem.get(best).item);};
        // 남은 행(구성원 행, 부문을 못 받은 부문 행)에 남은 사람. 구성원 행은 바로 위 부문 사람부터.
        const memberRows=labelled.filter(x=>!rowItem.has(x.r)&&(!x.label||x.label.role==='member'||x.label.role==='unit'));
        memberRows.forEach(({r,label},k)=>{
          const left=records.filter(free).length;if(!left)return;
          const d=unitAbove(r),same=d?(d.memberIds||[]).map(find).find(free):null;
          // 이 부문에 더 넣을 사람이 없고 아래 행이 넉넉하면, 아래 부문 사람을 위해 비워 둔다(부문 라벨이 없는 구성원 행만).
          if(!same&&d&&label?.role!=='unit'&&memberRows.length-k-1>=left)return;
          const item=same||records.find(x=>free(x)&&!divisionOf(x))||next();
          if(item){fillRow(r,item,label);if(placed.has(item)&&label?.role==='unit')rowItem.set(r,{item,role:'unit'});}
        });
        // 라벨을 몰라 채우지 못한 열은 서식·열 이름으로 '확인할 것'에 올린다(예: 공동수급).
      if(placed.size){
        const head=grid[mapping.headerRow]||[],mapped=new Set(Object.keys(mapping.columns).map(Number)),title=formTitleOf(table,grid)||id;
        head.forEach(cell=>{
          const i=Number(children(cell,'cellAddr')[0]?.getAttribute('colAddr')),label=textOf(cell).trim(),n=normalizeLabel(label);
          if(!label||mapped.has(i)||spanOf(cell).colSpan>1||n.length>14||/^(?:비고|연번|번호|순번|구분|서명|인|날인|동의|합계|소계|계)/.test(n)||isForbiddenHwpxLabel(label))return;
          if(!missingList.some(m=>m.id===`company:${title}`&&m.field===`col:${label}`))missingList.push({id:`company:${title}`,field:`col:${label}`,form:title,label:`열 '${label}'(채울 데이터를 알 수 없어 비워 둠)`});
        });
      }
      if(placed.size<records.length)report.overflow.push({tableId:id,kind:mapping.kind,filled:placed.size,total:records.length});
        // 행 높이는 내용에 맞추고, 쓰지 않은 예시·빈 행(부문 라벨만 남은 행 포함)은 지운다.
        if(filledRows.size){
          const trs=children(table,'tr');
          for(const r of filledRows)forms.fitRow(table,trs[r]);
          const gone=forms.removeRows(table,grid,rows.filter(r=>!filledRows.has(r)));
          if(gone){report.removedRows=(report.removedRows||0)+gone;sectionChanged=true;}
          pageFit.push({table,headerRow:mapping.headerRow});
        }
        return;
      }
      // 행에 '대표자'·'책임자(PM)' 같은 표시가 있으면 그 사람을 넣고, 나머지 행은 아직 넣지 않은 사람 순서로 채운다.
      const mappedCols=new Set(columns.map(([column])=>Number(column)));
      const roleOf=cells=>{const label=normalizeLabel(cells.filter((_,i)=>!mappedCols.has(i)).map(textOf).join(' '));return CEO_LABEL.test(label)?'ceo':LEAD_LABEL.test(label)?'lead':null;};
      const byRole={ceo:records.find(item=>recordKey(item,records.indexOf(item))===team?.ceoId)||null,lead:records.find(item=>recordKey(item,records.indexOf(item))===team?.leadId)||null};
      const placed=new Set();let cursor=0;
      const nextRecord=()=>{while(cursor<records.length&&placed.has(records[cursor]))cursor++;return records[cursor]||null;};
      for(let row=mapping.headerRow+1;row<grid.length&&placed.size<records.length;row++){
        const cells=grid[row];
        if(!columns.every(([column])=>!cells[Number(column)]||isBlankCell(textOf(cells[Number(column)]))))continue;
        // A physical cell array is not a logical merged-cell grid; never guess alignment.
        if(cells.length!==grid[mapping.headerRow].length||columns.some(([column])=>cells[Number(column)]&&(spanOf(cells[Number(column)]).colSpan>1||spanOf(cells[Number(column)]).rowSpan>1))){
          report.unfilled.push({tableId:id,row,reason:'병합·열 수 불일치 데이터 행은 수동 확인 필요'});continue;
        }
        const role=mapping.kind==='staff'?roleOf(cells):null;
        const item=role&&byRole[role]?byRole[role]:nextRecord();
        if(!item)break;
        const recordIndex=records.indexOf(item);
        let wrote=false;for(const [column,field] of columns){if(cells[Number(column)])wrote=write(cells[Number(column)],field,item,recordIndex,row,Number(column))||wrote;}
        if(wrote){if(!placed.has(item)){placed.add(item);report[mapping.kind]++;}report.filledRows++;}
      }
      if(placed.size)pageFit.push({table,headerRow:mapping.headerRow});
      if(placed.size<records.length)report.overflow.push({tableId:id,kind:mapping.kind,filled:placed.size,total:records.length});
    });
    if(staff.length){
      const people=ordered().map(item=>({...item,id:recordKey(item,staff.indexOf(item))}));
      const r=forms.fillResumes(doc,people,{period,emit:(cell,field,pid)=>emitWrite(cell,field,pid),onMissing:(pid,field)=>missingList.push({id:pid,field})});
      if(r.blocks){sectionChanged=true;report.resumes=(report.resumes||0)+r.blocks;}
    }
    flushFree();
    // 표 전체 한 단계 줄이기: 채운 표가 한 쪽 예산(쓸 수 있는 높이의 약 72%, 줄 수 추정 보정 포함)을 넘을 것으로 보이면 그 표의 글자를 한 단계(예: 10→9pt, 9pt 미만으로는 안 줄임) 같이 줄인다. 칸마다 따로 줄이지 않는다.
    {
      const pr=descendants(doc.documentElement,'pagePr')[0],mg=pr&&children(pr,'margin')[0];
      const usable=(Number(pr?.getAttribute('height'))||84188)-(Number(mg?.getAttribute('top'))||4251)-(Number(mg?.getAttribute('bottom'))||4251);
      for(const {table,headerRow} of pageFit){
        const trs=children(table,'tr');
        const height=()=>trs.reduce((sum,tr)=>sum+Math.max(0,...children(tr,'tc').filter(c=>Number(children(c,'cellSpan')[0]?.getAttribute('rowSpan')||1)===1).map(c=>Math.max(Number(children(c,'cellSz')[0]?.getAttribute('height')||0),forms.estimateHeight(c)))),0);
        // 줄 수 추정은 실제보다 낮게 나오는 편(약 20%)이라 보정하고, 제목·머리말이 차지하는 몫을 빼서 쓴다.
        if(height()*1.2<=usable*0.72)continue;
        let stepped=0;
        trs.slice(headerRow+1).forEach(tr=>{for(const run of descendants(tr,'run',true)){
          if(!descendants(run,'t',true).some(t=>(t.textContent||'').trim()))continue;
          const id=run.getAttribute('charPrIDRef'),h=charHeightOf(id)||0;
          if(id!=null&&h>MIN_PT){run.setAttribute('charPrIDRef',variantChar(id,null,null,Math.max(MIN_PT,h-100)));stepped++;}
        }});
        if(stepped){sectionChanged=true;report.warnings.push('표가 한 쪽을 넘을 것 같아 표 전체 글자를 한 단계(1pt) 줄였습니다. 한컴에서 쪽 나눔을 확인하세요.');}
        // 그래도 한 쪽에 안 들어가는데 서식이 '표를 나누지 않음'이면 쪽 아래로 통째로 밀려 앞 쪽이 비므로, 행 단위로 쪽을 넘길 수 있게 한다(머리글 반복은 서식 설정 유지).
        if(height()*1.2>usable*0.72&&table.getAttribute('pageBreak')==='NONE'&&children(table,'pos')[0]?.getAttribute('treatAsChar')!=='1'){table.setAttribute('pageBreak','CELL');sectionChanged=true;report.warnings.push('채운 표가 길어 한 쪽을 넘습니다. 표가 통째로 다음 쪽으로 밀리지 않도록 쪽 나눔을 허용했습니다.');}
      }
      pageFit.length=0;
    }
    // 쓴 칸의 위치(표 번호·행·열)는 표를 늘리고 줄이는 작업이 모두 끝난 뒤의 문서에서 정한다.
    {
      const tables=topTables(doc),grids=new Map(),latest=new Map();
      for(const w of writes)if(w.cell&&w.sectionName===sectionName)latest.set(w.cell,w);
      const resolved=[];
      for(const w of latest.values()){
        let tbl=w.cell.parentNode;while(tbl&&!(tbl.nodeType===1&&localName(tbl)==='tbl'))tbl=tbl.parentNode;
        const t=tbl?tables.indexOf(tbl):-1;if(t<0)continue;
        if(!grids.has(tbl))grids.set(tbl,gridFor(tbl));
        const g=grids.get(tbl),r=g.findIndex(row=>row.includes(w.cell));if(r<0)continue;
        const{cell,...rest}=w;resolved.push({...rest,tableIndex:t,row:r,column:g[r].indexOf(cell)});
      }
      writes=writes.filter(w=>!(w.cell&&w.sectionName===sectionName)).concat(resolved);
    }
    if(sectionChanged){archive.files.set(sectionName,strToU8(new XMLSerializer().serializeToString(doc)));changed=true;}
  }
  if(headerChanged)archive.files.set(headerName,strToU8(new XMLSerializer().serializeToString(headerDoc)));
  report.missing=missingList;
  if(report.orgAdded)report.warnings.push(`조직도 칸이 모자라 ${[report.orgAdded.columns&&`부문 ${report.orgAdded.columns}개`,report.orgAdded.rows&&`인원 줄 ${report.orgAdded.rows}개`].filter(Boolean).join('·')}를 늘렸습니다. 한컴에서 모양을 확인하세요.`);
  if(report.orgCleared)report.warnings.push(`조직도 칸 ${report.orgCleared}개는 맡을 인원이 없어 비워 두었습니다. 인원을 더 고르면 채워집니다.`);
  delete report.orgCleared;
  if(!changed&&report.unfilled.some(item=>item.reason.includes('개인정보')))fail('개인정보로 보이는 값(주민번호·전화·이메일 등)이 남아 있는 표만 있어 채우지 않았습니다. 해당 값을 지운 서식을 올려 주세요.');
  if(!changed)fail('채울 수 있는 빈 칸이 없습니다. 표 매핑과 선택 데이터, 기입 여부를 확인하세요.');
  const output={};for(const name of ['mimetype',...Array.from(archive.files.keys()).filter(name=>name!=='mimetype')])output[name]=[archive.files.get(name),{level:name==='mimetype'?0:6}];
  const bytes=zipSync(output);
  if(writes.some(w=>w.field==='nature'))report.warnings.push('용역성격은 실적 제목·분야로 추정해 적었습니다. 작성요령의 구분(마스터플랜 계획수립·운영 및 행사대행·기획·설계·운영)에 맞는지 확인하세요.');
  report.verification=verifyWrittenCells(bytes,writes,{staff,performance},fileName);
  if(report.verification.missingStaffIds.length||report.verification.missingPerformanceIds.length)report.warnings.push('선택한 인력·실적 중 일부가 서식에 들어가지 않았습니다(빈 행 부족 등). 선택을 줄이거나 표 매핑을 확인해 주세요.');
  if(report.verification.missingFields.length)report.warnings.push('서식 칸 중 명부·실적에 값이 없는 항목은 비워 두었습니다(예: 학력, 자격증). 한컴에서 확인 후 채워 주세요.');
  report.warnings.push('미리보기 이미지·Preview 텍스트는 원본 그대로입니다. 한컴에서 본문을 열고 다시 저장하세요.');
  const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
  return {bytes,fileName:fileName.replace(/\.hwpx$/i,'')+`_작성_${stamp}.hwpx`,report};
}
