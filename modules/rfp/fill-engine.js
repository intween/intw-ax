/**
 * 제안요청서 서식 자동 작성 엔진 (FILL).
 * 「인트윈 입찰 관리」(Apps Script) 원본 엔진을 그대로 옮겼다. 바꾼 곳은 ZIP 처리(JSZip → fflate)와 save가 Blob 대신 Uint8Array를 돌려주는 것뿐.
 * 브라우저의 DOMParser·XMLSerializer를 쓴다(테스트에서는 전역에 넣어 준다).
 * 처리 순서(정확도의 핵심): open → ruleFill → 팀(pickTeam 또는 AI) → cloneForms → dataFill → textFill → slots/chunk → AI → applyFills → save
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export const FILL = (function () {
  var HP = 'http://www.hancom.co.kr/hwpml/2011/paragraph';

  function kids(el, name) { return [].filter.call(el.childNodes, function (n) { return n.nodeType === 1 && n.localName === name; }); }
  function desc(el, name) { return [].slice.call(el.getElementsByTagNameNS('*', name)); }
  function ownerP(n) { while (n && n.localName !== 'p') n = n.parentNode; return n; }
  function ownTs(p) { return desc(p, 't').filter(function (t) { return ownerP(t.parentNode) === p; }); }
  function pText(p) { return ownTs(p).map(function (t) { return t.textContent; }).join(''); }
  function cellPs(tc) { var sub = kids(tc, 'subList')[0]; return sub ? kids(sub, 'p') : []; }
  function cellText(tc) { return cellPs(tc).map(pText).join('\n'); }
  function norm(s) { return String(s || '').replace(/[\s 　·ㆍ.:：*※\[\]「」『』<>〈〉\/／]/g, '').replace(/[()（）]/g, ''); }
  // '1. 총 자 산', '① 자기자본', '가. 상호'처럼 앞에 붙은 번호 떼기
  function unnum(n) { return String(n || '').replace(/^\s*(?:(?:\d{1,2}|[가-하]|[a-zA-Z])\s*[.)．]|[①-⑳]|\(\s*\d{1,2}\s*\))\s*/, ''); }
  function firstLine(s) { return String(s || '').split('\n').map(function (x) { return x.trim(); }).filter(String)[0] || ''; }
  function isBlank(s) { return !String(s || '').replace(/[\s 　_]/g, ''); }
  /** 서식의 안내·예시 글자 (예: 'PM/ 00부문 00담당', '○○대학교', 'OO팀') — 실제 값으로 바꿔 넣을 칸 */
  function isGuide(s) {
    var t = String(s || '').replace(/\s/g, '');
    return t.length > 0 && t.length <= 30 && /(○○|〇〇|◯◯|OO|ㅇㅇ|△△|00(부문|담당|팀|대학교?|기관|분야|업무|사업|본부|실|과))/.test(t);
  }

  /* 항목 이름 → 넣을 값 (@는 과업 정보) */
  var FIELDS = [
    ['상호', /^(상호|상호명|상호법인명|상호또는법인명칭?|법인명칭?|업체명|업체명칭|회사명|기업명|제안사|제안사명|제안업체|제안업체명|입찰자상호|입찰업체명|수급인상호|업체명상호|상호업체명|회사명상호)$/],
    ['대표자', /^(대표자|대표자명|대표자성명|대표이사|대표자이름|성명대표자|대표자직위성명)$/],
    ['대표자 생년월일', /^대표자생년월일$/],
    ['사업자등록번호', /^사업자(등록)?번호$/],
    ['법인등록번호', /^법인(등록)?번호$/],
    ['주소', /^(주소|소재지|본사주소|본사소재지|본점소재지|사업장주소|사업장소재지|회사주소|회사소재지|업체소재지|업체주소|주사무소소재지|주된영업소소재지|영업소재지|소재지주소)$/],
    ['전화번호', /^(전화|전화번호|대표전화|대표번호|TEL|Tel|tel|연락처|회사연락처)$/],
    ['팩스번호', /^(팩스|팩스번호|FAX|Fax|fax|전송|전송번호)$/],
    ['이메일', /^(이메일|E-?mail|e-?mail|EMAIL|E-?MAIL|전자우편|이메일주소|전자우편주소)$/],
    ['홈페이지', /^(홈페이지|웹사이트|홈페이지주소)$/],
    ['설립일', /^(설립일|설립일자|설립연월일|설립년월일|설립연도|설립년도|설립년월|설립연월|창업일|창립일|법인설립일|개업일|개업연월일)$/],
    ['자본금', /^(자본금|납입자본금)(원|천원|백만원)?$/],
    ['종업원수', /^총?(종업원수|임직원수|상시종업원수|상시근로자수|직원수|종사자수|인원|인원수|종업원|상시근로자)(명)?$/],
    ['업태', /^업태$/], ['종목', /^종목$/],
    ['업종', /^(업종|업종명|업종분류)$/],
    ['관할세무서', /^(관할세무서|관할세무서명)$/],
    ['신용평가등급', /^(재정상태|신용평가등급|신용등급|기업신용등급|기업신용평가등급)$/],
    ['직접생산확인 품목', /^(면허허가등록증?보유현황|면허허가등록현황|면허등록현황|면허및등록현황|면허보유현황|보유면허|등록증보유현황|직접생산확인품목|직접생산확인증명품목|직접생산품목)$/],
    ['주요사업', /^(주요사업|주요업종|주요사업분야|사업분야|주생산품|주요생산품|주요취급품목)$/],
    ['담당자', /^(담당자|담당자성명|실무담당자|업무담당자)$/],
    ['담당자 연락처', /^(담당자연락처|담당자전화|담당자전화번호|담당자휴대폰|담당자휴대전화)$/],
    ['담당자 이메일', /^(담당자이메일|담당자E-?mail|담당자전자우편)$/],
    ['@과업명', /^(사업명|과업명|용역명|입찰건명|건명|계약건명|사업명칭|용역건명)$/],
    ['@발주기관', /^(발주기관|수요기관|발주처|제출처)$/],
    ['@공고번호', /^(공고번호|입찰공고번호)$/]
  ];
  var COMPANY_HEAD = ['상호', '대표자', '사업자등록번호', '법인등록번호', '주소', '설립일', '자본금'];
  function fieldOf(label) {
    var f = fieldOf1(firstLine(label));
    // '면허/허가/' + '등록증보유현황'처럼 두 줄로 나뉜 항목 이름
    if (!f && /\n/.test(String(label || '').trim())) f = fieldOf1(String(label).replace(/\n/g, ''));
    return f;
  }
  function fieldOf1(label) {
    var n = norm(unnum(label));
    if (!n || n.length > 22) return null;
    // 대리인 · 수임자 칸은 회사 정보가 아니므로 건너뜀
    if (/^(대리인|수임자|입찰대리인|현장대리인)/.test(n)) return null;
    // '신청인 상호', '입찰자 대표자'처럼 앞에 붙은 말은 떼고 판단
    var bare = n.replace(/^(응모|응모자|신청인|입찰자|제안자|제출자|신청자|위임자|업체|회사|제안사|입찰참가자|참가자|수급인|계약상대자)/, '');
    for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i][1].test(n) || (bare && FIELDS[i][1].test(bare))) return FIELDS[i][0];
    return null;
  }

  /* 재무 항목 */
  var METRICS = [
    ['자산총계', /^(자산총계|총자산|자산총액|자산합계|자산)$/],
    ['부채총계', /^(부채총계|총부채|부채총액|부채합계|부채)$/],
    ['자본총계', /^(자본총계|자기자본|총자본|자본총액|자본합계|자본)$/],
    ['유동자산', /^유동자산$/], ['유동부채', /^유동부채$/], ['비유동부채', /^(비유동부채|고정부채)$/],
    ['매출액', /^(매출액|총매출액|매출|연간매출액|매출총액)$/],
    ['매출원가', /^매출원가$/],
    ['영업이익', /^(영업이익|영업손익)$/],
    ['당기순이익', /^(당기순이익|순이익|당기순손익|당기순이익손실)$/],
    ['자본금', /^(자본금|납입자본금)$/],
    ['자기자본비율', /^자기자본비율%?$/], ['부채비율', /^부채비율%?$/], ['유동비율', /^유동비율%?$/]
  ];
  function metricOf(label) {
    var n = norm(unnum(firstLine(label))).replace(/%$/, '');
    for (var i = 0; i < METRICS.length; i++) if (METRICS[i][1].test(n) || METRICS[i][1].test(n + '%')) return METRICS[i][0];
    return null;
  }

  /* 표 → 칸 격자 */
  function grid(tbl) {
    var occ = {}, cells = [];
    kids(tbl, 'tr').forEach(function (tr) {
      kids(tr, 'tc').forEach(function (tc) {
        var a = kids(tc, 'cellAddr')[0], sp = kids(tc, 'cellSpan')[0];
        if (!a) return;
        var r = +a.getAttribute('rowAddr'), c = +a.getAttribute('colAddr');
        var rs = sp ? +sp.getAttribute('rowSpan') || 1 : 1, cs = sp ? +sp.getAttribute('colSpan') || 1 : 1;
        var cell = { tc: tc, r: r, c: c, rs: rs, cs: cs, text: cellText(tc) };
        cells.push(cell);
        for (var i = 0; i < rs; i++) for (var j = 0; j < cs; j++) occ[(r + i) + ',' + (c + j)] = cell;
      });
    });
    return { cells: cells, at: function (r, c) { return occ[r + ',' + c] || null; } };
  }

  /* 칸에 글자 넣기 — 칸의 기존 글자 모양(charPr)을 그대로 씀. 줄 배치 정보는 지워서 한글이 다시 계산하게 함 */
  // 줄 배치 캐시(linesegarray)를 지운다. 지운 것은 기억해 두었다가, 저장할 때 새 글이 한 줄에 들어가면 되돌린다
  // (원본 캐시가 한글이 새로 계산한 배치보다 약간 촘촘한 경우가 많아, 지우기만 하면 꽉 찬 서식이 다음 쪽으로 밀림)
  var SAVED_LS = typeof WeakMap !== 'undefined' ? new WeakMap() : null, DROPPED = [];
  function dropLayout(p) { kids(p, 'linesegarray').forEach(function (x) { if (SAVED_LS && !SAVED_LS.has(p)) { SAVED_LS.set(p, x); DROPPED.push(p); } p.removeChild(x); }); }
  function setCell(doc, tc, text, refCharPr) {
    var p = cellPs(tc)[0]; if (!p) return false;
    var run = kids(p, 'run')[0];
    if (!run) {
      run = doc.createElementNS(HP, 'hp:run'); run.setAttribute('charPrIDRef', refCharPr || '0');
      var lsa = kids(p, 'linesegarray')[0]; p.insertBefore(run, lsa || null);
    }
    var t = kids(run, 't')[0];
    if (!t) { t = doc.createElementNS(HP, 'hp:t'); run.appendChild(t); }
    t.textContent = text;
    // 같은 칸의 다른 빈 문단 글자는 그대로 두고, 이 문단만 다시 배치
    dropLayout(p);
    return true;
  }
  /** '(자기자본/총자산×100%)'처럼 계산식 안내만 적힌 칸 — 값을 넣어도 되는 칸으로 봄 */
  function isNoteOnly(text) {
    var ls = String(text || '').split('\n').map(function (x) { return x.trim(); }).filter(String);
    return ls.length > 0 && ls.every(function (l) { return /^[(（].*[\/×÷*].*[)）]$/.test(l) || /^[※*]\s*\S.*=.*[\/×÷*]/.test(l); });
  }
  /** 안내 문구는 남기고 값 넣기: 빈 문단이 있으면 거기에, 없으면 첫 문단 위에 새 문단 */
  function setCellKeep(doc, tc, text, refCharPr) {
    var ps = cellPs(tc);
    if (isBlank(cellText(tc))) return setCell(doc, tc, text, refCharPr);
    var empty = ps.filter(function (p) { return isBlank(pText(p)); })[0];
    var np;
    if (empty) np = empty;
    else { np = ps[0].cloneNode(true); ps[0].parentNode.insertBefore(np, ps[0]); }
    var ts = ownTs(np);
    if (ts.length) ts.forEach(function (t, k) { t.textContent = k === 0 ? text : ''; });
    else {
      var run = kids(np, 'run')[0];
      if (!run) { run = doc.createElementNS(HP, 'hp:run'); run.setAttribute('charPrIDRef', refCharPr || '0'); np.insertBefore(run, kids(np, 'linesegarray')[0] || null); }
      var t = doc.createElementNS(HP, 'hp:t'); t.textContent = text; run.appendChild(t);
    }
    cellPs(tc).forEach(dropLayout);
    return true;
  }
  function charPrOf(tc) { var p = cellPs(tc)[0], run = p && kids(p, 'run')[0]; return run ? run.getAttribute('charPrIDRef') : null; }

  /* 숫자 */
  function trunc(n) { return n < 0 ? Math.ceil(n) : Math.floor(n); }
  function money(won, unit) {
    var div = unit === '백만원' ? 1e6 : unit === '천원' ? 1e3 : 1;
    return trunc(won / div).toLocaleString('ko-KR');
  }
  function num(v) { var n = +String(v == null ? '' : v).replace(/[,\s원]/g, ''); return isFinite(n) && String(v).trim() !== '' ? n : null; }

  function detectUnit(text) {
    var m = String(text).replace(/\s/g, '').match(/단위[:：]?\(?(백만원|천원|원)/);
    return m ? m[1] : '';
  }

  /* 여러 줄 넣기: 첫 줄은 첫 문단에, 나머지 줄은 그 문단을 복제해 아래에 붙임 */
  var BULLET_PR = {};   // 글머리표(-, ·)가 자동으로 붙는 문단 모양 번호 — 이런 칸엔 AI가 쓴 '- '를 떼고 넣음
  function setCellLines(doc, tc, text, refCharPr) {
    var lines = String(text).replace(/\r/g, '').split('\n');
    var p00 = cellPs(tc)[0];
    if (p00 && BULLET_PR[p00.getAttribute('paraPrIDRef')]) lines = lines.map(function (l) { return l.replace(/^\s*[-·•ㆍ*▪○◦]\s*/, ''); });
    // 빈 칸이던 곳의 남는 빈 문단은 지움 (글머리표만 덩그러니 남지 않게)
    cellPs(tc).slice(1).forEach(function (p) { if (isBlank(pText(p)) && !desc(p, 'tbl').length && !desc(p, 'pic').length) p.parentNode.removeChild(p); });
    if (!setCell(doc, tc, lines[0], refCharPr)) return false;
    var p0 = cellPs(tc)[0], prev = p0;
    for (var i = 1; i < lines.length; i++) {
      var np = p0.cloneNode(true);
      ownTs(np).forEach(function (t, k) { t.textContent = k === 0 ? lines[i] : ''; });
      dropLayout(np);
      prev.parentNode.insertBefore(np, prev.nextSibling); prev = np;
    }
    return true;
  }
  function hasTable(tc) { return desc(tc, 'tbl').length > 0; }
  /** 쓰는 칸: 머리 문장(예: '□ 주요연혁 <간략기재>') 아래에 빈 줄이 3줄 이상 있는 칸 → 빈 줄에 한 항목씩 씀 */
  function writeArea(tc) {
    if (!tc || hasTable(tc)) return null;
    var ps = cellPs(tc), i = 0;
    while (i < ps.length && !isBlank(pText(ps[i]))) i++;
    if (i === 0 || i > 2) return null;
    var rest = ps.slice(i);
    if (rest.length < 3 || !rest.every(function (p) { return isBlank(pText(p)) && !desc(p, 'pic').length && !desc(p, 'tbl').length; })) return null;
    var head = ps.slice(0, i).map(pText).join(' ').replace(/\s+/g, ' ').trim();
    if (head.length > 40) return null;
    var run = kids(rest[0], 'run')[0], cp = run && run.getAttribute('charPrIDRef'), sz = kids(tc, 'cellSz')[0];
    var per = Math.floor(((sz ? +sz.getAttribute('width') : 30000) - 1300) / ((CHAR_H[cp] || 1000) * 1.08));
    return { head: head, lines: rest, per: Math.max(8, per), cp: cp };
  }
  function setPara(doc, p, text, refCharPr) {
    var run = kids(p, 'run')[0];
    if (!run) { run = doc.createElementNS(HP, 'hp:run'); run.setAttribute('charPrIDRef', refCharPr || '0'); var lsa = kids(p, 'linesegarray')[0]; p.insertBefore(run, lsa || null); }
    var t = kids(run, 't')[0];
    if (!t) { t = doc.createElementNS(HP, 'hp:t'); run.appendChild(t); }
    t.textContent = text; dropLayout(p);
  }
  /** 칸 한 줄에 들어가는 한글 글자 수 (글자 크기를 최소로 줄였을 때). 조직도 상자 사이 간격 칸처럼 좁은 칸을 알아봄 */
  var CHAR_H = {};
  function cellCap(tc) {
    var sz = kids(tc, 'cellSz')[0], cm = kids(tc, 'cellMargin')[0]; if (!sz) return 99;
    var w = (+sz.getAttribute('width') || 0) - (cm ? (+cm.getAttribute('left') || 0) + (+cm.getAttribute('right') || 0) : 282);
    var h = CHAR_H[charPrOf(tc)] || 1000;
    return w / (Math.max(600, h * 0.6));
  }
  /** 칸에 들어갈 만한 글자 수 (최소 글자 크기 기준, 칸 높이까지 고려해 넉넉히) */
  /** 줄 높이가 정해진 칸(참여인력 총괄표 등)에 긴 값: 칸 높이(최소 2줄) 안에 들어갈 만큼만 쉼표 · 가운뎃점 단위로 앞에서부터 남김 */
  function shortTo(v, tc) {
    v = String(v || ''); if (!tc) return v;
    var sz = kids(tc, 'cellSz')[0], h = Math.max(600, (CHAR_H[charPrOf(tc)] || 1000) * 0.6);
    var lines = sz ? ((+sz.getAttribute('height') || 0) - 282) / (h * 1.6) : 1;
    var room = Math.floor(cellCap(tc) * Math.max(2, lines));
    if (v.length <= room) return v;
    var ps = v.split(/\s*[,，·ㆍ\/]\s*|\n/).map(function (x) { return x.trim(); }).filter(String), out = '';
    ps.some(function (x) { var nx = out ? out + ', ' + x : x; if (nx.length > room) return true; out = nx; return false; });
    return out || ps[0] || v;
  }
  /** 실적 표의 사업개요처럼 줄 높이가 정해진 칸: 가장 작은 글자로도 넘치지 않게 칸 크기의 70%까지만 남김 (쉼표 · 어절 단위) */
  function cutTo(v, tc) {
    v = String(v || '').replace(/\s+/g, ' ').trim(); if (!tc) return v;
    var sz = kids(tc, 'cellSz')[0], h = Math.max(600, (CHAR_H[charPrOf(tc)] || 1000) * 0.6);
    var lines = sz ? Math.max(1, Math.floor(((+sz.getAttribute('height') || 0) - 282) / (h * 1.6))) : 1;
    var room = Math.max(12, Math.floor(cellCap(tc) * lines * 0.7));
    if (v.length <= room) return v;
    var ps = v.split(/\s*[,，·ㆍ\/]\s*/).filter(String), out = '';
    ps.some(function (x) { var nx = out ? out + ', ' + x : x; if (nx.length > room) return true; out = nx; return false; });
    if (out.length >= room * 0.5) return out;
    var cut = v.slice(0, room), sp = cut.lastIndexOf(' ');
    return (sp > room * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,，·(（]+$/, '');
  }
  function cellRoom(tc) {
    var sz = kids(tc, 'cellSz')[0], h = Math.max(600, (CHAR_H[charPrOf(tc)] || 1000) * 0.6);
    var lines = sz ? ((+sz.getAttribute('height') || 0) - 282) / (h * 1.6) : 1;
    return cellCap(tc) * Math.max(2.5, lines) * 1.5;
  }
  function isNarrow(tc) { return cellCap(tc) < 2.5; }   // 상자 사이 간격처럼 글자가 거의 안 들어가는 칸
  function ownerTbl(n, root) { n = n.parentNode; while (n && n !== root) { if (n.localName === 'tbl') return n; n = n.parentNode; } return null; }

  /* ───── 1. 열기 ───── */
  async function open(file) {
    var name = (file.name || '').toLowerCase();
    if (name.endsWith('.hwp')) throw new Error('HWP 파일은 직접 고칠 수 없어요. 한글에서 [파일 → 다른 이름으로 저장 → 파일 형식: 한글 문서(*.hwpx)]로 저장한 뒤 올려 주세요.');
    if (!name.endsWith('.hwpx')) throw new Error('한글 hwpx 파일만 채울 수 있어요.');
    var zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
    var paths = Object.keys(zip).filter(function (n) { return /Contents\/section\d+\.xml$/i.test(n); })
      .sort(function (a, b) { return parseInt(a.match(/(\d+)\.xml/)[1]) - parseInt(b.match(/(\d+)\.xml/)[1]); });
    if (!paths.length) throw new Error('한글 문서 본문을 찾지 못했어요. 파일이 손상되었을 수 있어요.');
    var st = { zip: zip, secs: [], tables: {} };
    BULLET_PR = {}; CHAR_H = {};
    var hf = zip['Contents/header.xml'];
    if (hf) {
      var hx = strFromU8(hf), re = /<hh:paraPr\b[^>]*\bid="(\d+)"[\s\S]*?<\/hh:paraPr>/g, mm;
      while ((mm = re.exec(hx))) if (/<hh:heading[^>]*type="(BULLET|NUMBER)"/.test(mm[0])) BULLET_PR[mm[1]] = 1;
      CHAR_H = {}; re = /<hh:charPr\b[^>]*\bid="(\d+)"[^>]*\bheight="(\d+)"/g;
      while ((mm = re.exec(hx))) CHAR_H[mm[1]] = +mm[2];
    }
    for (var i = 0; i < paths.length; i++) {
      var raw = strFromU8(zip[paths[i]]);
      var doc = new DOMParser().parseFromString(raw, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) throw new Error('문서를 읽는 중 오류가 났어요 (' + paths[i] + ').');
      var root = doc.documentElement, ctxOf = new Map(), cur = '본문', pending = false;
      // 서식 제목 따라가기 (결과표에 '어느 서식'인지 표시)
      desc(root, 'p').forEach(function (p) {
        var tx = pText(p).trim();
        if (tx && tx.length < 70 && /(별지|서식)\s*(제?\s*\d+\s*호)?|\[\s*서식/.test(tx) && !/참고|작성/.test(tx.slice(0, 2))) { cur = tx.replace(/\s+/g, ' '); pending = true; }
        else if (pending && tx && tx.length < 40 && !ownerTbl(p, root)) { cur = cur + ' ' + tx.replace(/\s+/g, ' '); pending = false; }
        else if (tx) pending = false;
        ctxOf.set(p, cur);
      });
      st.secs.push({ path: paths[i], decl: (raw.match(/^<\?xml[^>]*\?>/) || [''])[0], doc: doc, root: root, ctxOf: ctxOf, changed: false });
    }
    return st;
  }
  function ctxCell(sec, tc) { var p = cellPs(tc)[0]; return (p && sec.ctxOf.get(p)) || '본문'; }

  /* ───── 2. 규칙으로 채우기 (회사정보 · 재무 · 작성일자 · 사업명) ───── */
  function ruleFill(st, data) {
    var report = [], missing = [], seenMiss = {};
    var co = data.co || {}, fin = data.fin || [], task = data.task || {};
    var finByYear = {}; fin.forEach(function (f) { finByYear[String(f['연도']).trim()] = f; });
    var years = Object.keys(finByYear).sort();

    function prettyDate(v) { var m = String(v).match(/^(\d{4})[-.\/](\d{1,2})(?:[-.\/](\d{1,2}))?/); return m ? m[1] + '. ' + (+m[2]) + '.' + (m[3] ? ' ' + (+m[3]) + '.' : '') : v; }
    function valueOf(field) {
      if (field.charAt(0) === '@') return String(task[field.slice(1)] || '').trim();
      var v = String(co[field] || '').trim();
      if (field === '자본금' && /^[\d,]+$/.test(v)) v += '원';
      if (field === '종업원수' && /^\d+$/.test(v)) v += '명';
      if (field === '설립일' || field === '대표자 생년월일') v = prettyDate(v);
      // 면허·등록 품목은 한 줄에 하나씩
      if (field === '직접생산확인 품목') v = v.split(/\)\s*,\s*/).map(function (x, i, a) { x = x.trim(); return i < a.length - 1 ? x + ')' : x; }).filter(String).join('\n');
      return v;
    }
    function label(field) { return field.charAt(0) === '@' ? field.slice(1) : field; }
    function miss(ctx, field, why) {
      var k = ctx + '|' + field; if (seenMiss[k]) return; seenMiss[k] = 1;
      missing.push({ ctx: ctx, field: label(field), why: why });
    }
    function relYear(t) {
      var last = +years[years.length - 1]; if (!last) return '';
      if (/전전|최근3/.test(t)) return String(last - 2);
      // '최근(직전) 회계연도', '직전 사업연도' = 결산이 끝난 가장 최근 연도
      if (/회계|사업연도|사업년도|결산/.test(t)) return String(last);
      if (/전년|최근2/.test(t)) return String(last - 1);
      return String(last);
    }
    var YEAR_WORD = /^(최근|직전|당해|전년|전전년|최근직전|직전최근)?(회계|사업|결산)?(년도|연도|년|연)?$|^(최근|직전)(1|2|3)?년$/;
    function isRelYearHead(t) { return t.length >= 2 && t.length <= 12 && /최근|직전|당해|전년|전전|회계|결산/.test(t) && YEAR_WORD.test(t); }
    function unitOfHead(t) { var m = String(t).replace(/\s/g, '').match(/\((백만원|천원|원)\)/); return m ? m[1] : ''; }
    /** 최근 연도 매출액 등 일반현황 표 속 재무 값 (원 단위, '원' 붙임) */
    function latestMoney(mt, labelText) {
      var y = (String(labelText).match(/(20\d{2})/) || [])[1] || years[years.length - 1];
      var row = finByYear[y]; if (!row) return null;
      var v = num(row[mt]); if (v === null) return null;
      return money(v, '원') + '원' + (/20\d{2}/.test(labelText) ? '' : ' (' + y + '년)');
    }
    function finValue(row, mt, unit) {
      var A = num(row['자산총계']), L = num(row['부채총계']), E = num(row['자본총계']), CA = num(row['유동자산']), CL = num(row['유동부채']);
      if (mt === '자기자본비율') return A && E !== null ? (E / A * 100).toFixed(2) + '%' : null;
      if (mt === '부채비율') return E && L !== null ? (L / E * 100).toFixed(2) + '%' : null;
      if (mt === '유동비율') return CL && CA !== null ? (CA / CL * 100).toFixed(2) + '%' : null;
      if (mt === '비유동부채' && num(row[mt]) === null && L !== null && CL !== null) return money(L - CL, unit);
      var v = num(row[mt]); return v === null ? null : money(v, unit);
    }

    st.secs.forEach(function (sec) {
      var doc = sec.doc, root = sec.root;

      /* 재무표: 연도 머리글 × 항목 줄(또는 반대 방향) */
      var notes1 = '';
      function fillFinance(tbl, g) {
        var ctx = ctxCell(sec, g.cells[0].tc);
        var around = g.cells.map(function (c) { return c.text; }).join(' ');
        var prev = tbl.parentNode; for (var up = 0; up < 6 && prev && prev.localName !== 'p'; up++) prev = prev.parentNode;
        var sib = prev, near = '';
        for (var k = 0; k < 3 && sib; k++) { sib = sib.previousElementSibling; if (sib && sib.localName === 'p') near = pText(sib) + ' ' + near; }
        var unit = detectUnit(around) || detectUnit(near) || '천원';
        var unitGuess = !(detectUnit(around) || detectUnit(near));
        var heads = [], blanks = [];
        g.cells.forEach(function (c) {
          var t = norm(firstLine(c.text)), all = norm(c.text);
          var y = (t.match(/20\d{2}/) || [])[0];
          if (y && t.length <= 10 && !metricOf(c.text)) heads.push({ c: c, y: y, kind: 'any' });
          else if (/^20년도?$/.test(t) || /^년도?$/.test(t)) blanks.push(c);
          else if (isRelYearHead(all.replace(/\(?(백만원|천원|원)\)?$/, ''))) heads.push({ c: c, y: relYear(all), kind: 'any', unit: unitOfHead(c.text) });
          // '금 액 (원)' · '비 율 (%)' 머리글 = 최근 연도 값 칸
          else if (/^(금액|금액원|금액천원|금액백만원|평가금액)$/.test(all)) heads.push({ c: c, y: relYear('최근'), kind: 'amount', unit: unitOfHead(c.text) || '원' });
          else if (/^(비율|비율%|평가비율)$/.test(all)) heads.push({ c: c, y: relYear('최근'), kind: 'ratio', pct: /%/.test(c.text) });
        });
        if (!heads.length && blanks.length && years.length) {
          var ys = years.slice(-blanks.length);
          blanks.sort(function (a, b) { return a.c - b.c || a.r - b.r; }).forEach(function (c, i) {
            if (!ys[i]) return; setCell(doc, c.tc, ys[i] + '년', charPrOf(c.tc)); heads.push({ c: c, y: ys[i] }); sec.changed = true;
            report.push({ ctx: ctx, field: '재무 연도 머리글', value: ys[i] + '년', how: '빈 연도 칸' });
          });
        }
        heads = heads.filter(function (h) { return h.y; });
        if (!heads.length && years.length) {
          // 연도 칸 없이 '구분 | 내용' 두 칸짜리 표 → 가장 최근 결산 연도 값
          var vh = g.cells.filter(function (c) { return /^(내용|금액|금액원|금액천원|금액백만원|내역|현황|실적)$/.test(norm(c.text)); })[0];
          if (vh) { heads.push({ c: vh, y: years[years.length - 1], kind: 'any', unit: unitOfHead(vh.text) }); notes1 = years[years.length - 1]; }
        }
        if (!heads.length) { miss(ctx, '재무현황', '표에서 연도 칸을 찾지 못했어요'); return; }
        var hasEq = g.cells.some(function (c) { return /^자기자본$/.test(norm(unnum(c.text))); });
        g.cells.forEach(function (c) {
          var mt = metricOf(c.text); if (!mt) return;
          if (mt === '자본총계' && hasEq && /^총자본$/.test(norm(unnum(firstLine(c.text))))) mt = '자산총계';   // 총자본 = 부채 + 자본
          var isRatio = /비율/.test(mt);
          heads.forEach(function (h) {
            if ((h.kind === 'amount' && isRatio) || (h.kind === 'ratio' && !isRatio)) return;
            var target = null;
            if (h.c.r < c.r && h.c.c !== c.c) target = g.at(c.r, h.c.c);
            else if (h.c.c < c.c && h.c.r !== c.r) target = g.at(h.c.r, c.c);
            if (!target || target === c || target === h.c || hasTable(target.tc) || metricOf(target.text)) return;
            if (!isBlank(target.text) && !isNoteOnly(target.text)) return;
            var row = finByYear[h.y];
            if (!row) { miss(ctx, mt + ' ' + h.y + '년', '재무현황에 ' + h.y + '년 자료가 없어요'); return; }
            var v = finValue(row, mt, h.unit || unit);
            if (v !== null && notes1) report.push({ ctx: ctx, field: '재무 기준연도', value: notes1 + '년 결산', how: '연도 칸이 없어 가장 최근 결산 연도 값을 넣음' }), notes1 = '';
            if (v === null) { miss(ctx, mt + ' ' + h.y + '년', '재무현황에 값이 없어요'); return; }
            if (h.pct) v = v.replace(/%$/, '');
            if (setCellKeep(doc, target.tc, v, charPrOf(target.tc) || charPrOf(c.tc))) {
              sec.changed = true; target.text = v;
              report.push({ ctx: ctx, field: mt + ' (' + h.y + '년)', value: v, how: /비율/.test(mt) ? '자동 계산' : '단위 ' + (h.unit || unit) + (unitGuess && !h.unit ? ' (표에 단위가 없어 천원으로 넣음)' : '') + ' · 버림' });
            }
          });
        });
      }

      // ① 표: 항목 이름 칸 → 오른쪽(또는 아래) 빈칸
      desc(root, 'tbl').forEach(function (tbl) {
        var g = grid(tbl);
        var isFin = g.cells.some(function (c) { var m = metricOf(c.text); return m === '부채비율' || m === '유동비율' || m === '자산총계'; });
        if (isFin) fillFinance(tbl, g);
        g.cells.forEach(function (c) {
          // 일반현황 표 속 '매출액 (최근년도)' · '매출액 (2025년)' 칸
          if (!isFin) {
            var nm = norm(c.text);
            var mm = nm.match(/^(매출액|연간매출액|총매출액|자산총계|총자산|자본총계|자기자본)(최근년도|최근연도|직전년도|최근회계연도|20\d{2}년?도?)?$/);
            if (mm && (mm[2] || /매출/.test(mm[1]))) {
              var tg = g.at(c.r, c.c + c.cs);
              if (tg && tg !== c && isBlank(tg.text) && !hasTable(tg.tc)) {
                var key = metricOf(mm[1]), mv = latestMoney(key, c.text), cx = ctxCell(sec, c.tc);
                if (!mv) miss(cx, key, '재무현황에 값이 없어요');
                else if (setCell(doc, tg.tc, mv, charPrOf(c.tc))) { sec.changed = true; tg.text = mv; report.push({ ctx: cx, field: key, value: mv, how: '재무현황 (원 단위)' }); }
              }
              return;
            }
          }
          var f = fieldOf(c.text); if (!f) return;
          if (isFin && f === '자본금') return;
          if (/실적증명|이행실적|경력증명/.test(norm(ctxCell(sec, c.tc))) && /^(@과업명|담당자|담당자 연락처|담당자 이메일)$/.test(f)) return;   // 과거 사업 · 발급기관 칸
          var right = g.at(c.r, c.c + c.cs), target = null;
          if (right && right !== c && isBlank(right.text) && !hasTable(right.tc)) target = right;
          else if (!right || fieldOf(right.text)) {
            var head = g.cells.filter(function (x) { return x.r === c.r && COMPANY_HEAD.indexOf(fieldOf(x.text)) > -1; }).length;
            var below = g.at(c.r + c.rs, c.c);
            if (head >= 2 && below && below !== c && isBlank(below.text) && below.c === c.c && !hasTable(below.tc)) target = below;
          }
          if (!target) return;
          var v = valueOf(f), ctx = ctxCell(sec, c.tc);
          if (!v) { miss(ctx, f, f.charAt(0) === '@' ? '과업 정보에 값이 없어요' : '회사정보에 값이 없어요'); return; }
          if (setCellLines(doc, target.tc, v, charPrOf(target.tc) || charPrOf(c.tc))) { sec.changed = true; target.text = v; report.push({ ctx: ctx, field: label(f), value: v.replace(/\n/g, ' / '), how: '표 빈칸' }); }
        });
      });

      /** 한 글자 묶음 안의 '항목 : 빈칸' 들을 채움. 콜론이 2개 이상일 때만 (1개는 아래 기존 방식) */
      function colonLine(s) {
        var re = /([^\s:：][^:：]{0,24}?)\s*[:：]/g, ms = [], m;
        while ((m = re.exec(s))) {
          var lab = m[1], start = m.index, parts = lab.split(/\s{2,}/);
          if (parts.length > 1) { var last = parts[parts.length - 1]; start = m.index + lab.lastIndexOf(last); lab = last; }
          ms.push({ lab: lab, start: start, end: m.index + m[0].length });
        }
        if (ms.length < 2) return null;
        var out = s, fills = [], misses = [];
        for (var i = ms.length - 1; i >= 0; i--) {
          var vs = ms[i].end, ve = i + 1 < ms.length ? ms[i + 1].start : s.length, val = s.slice(vs, ve);
          var seal = val.match(/\(\s*(?:인|서명|서명\s*또는\s*인)\s*\)/);
          if (!isBlank(val.replace(/\(\s*(?:인|서명|서명\s*또는\s*인)\s*\)/, ''))) continue;
          var f = fieldOf(ms[i].lab); if (!f) continue;
          var v = valueOf(f); if (!v) { misses.push(f); continue; }
          v = v.replace(/\n/g, ', ');
          out = out.slice(0, vs) + ' ' + v + (seal ? '      ' + seal[0] : '') + (i + 1 < ms.length ? '      ' : '') + out.slice(ve);
          fills.push({ f: f, v: v });
        }
        return { text: out, fills: fills.reverse(), miss: misses };
      }

      // ② 문단: '상 호 :      ' 처럼 콜론 뒤가 비어 있는 줄
      desc(root, 'p').forEach(function (p) {
        var ts = ownTs(p); if (!ts.length) return;
        var tx = ts.map(function (t) { return t.textContent; }).join('');
        var ctx0 = sec.ctxOf.get(p) || '본문';
        // 한 줄에 항목이 여럿: '전 화 :            팩 스 :         '
        var multi = false;
        ts.forEach(function (t) {
          var r = colonLine(t.textContent);
          if (!r || !r.fills.length) return;
          t.textContent = r.text; multi = true;
          r.fills.forEach(function (x) { report.push({ ctx: ctx0, field: label(x.f), value: x.v, how: '콜론 뒤 빈칸' }); });
          r.miss.forEach(function (f) { miss(ctx0, f, '회사정보에 값이 없어요'); });
        });
        if (multi) { dropLayout(p); sec.changed = true; return; }
        var m = tx.match(/^\s*([^:：]{1,16}?)\s*[:：]\s*(\(\s*(?:인|서명|서명\s*또는\s*인)\s*\)|인)?\s*$/);
        if (!m) return;
        var f = fieldOf(m[1]); if (!f) return;
        var v = valueOf(f), ctx = sec.ctxOf.get(p) || '본문';
        if (!v) { miss(ctx, f, '회사정보에 값이 없어요'); return; }
        var tIdx = -1; ts.forEach(function (t, i) { if (/[:：]/.test(t.textContent)) tIdx = i; });
        if (tIdx < 0) return;
        var t = ts[tIdx], s = t.textContent, ci = Math.max(s.lastIndexOf(':'), s.lastIndexOf('：'));
        var tail = s.slice(ci + 1).match(/\(\s*(?:인|서명|서명\s*또는\s*인)\s*\)|인\s*$/);
        t.textContent = s.slice(0, ci + 1) + ' ' + v + (tail ? '      ' + tail[0].trim() : '');
        dropLayout(p); sec.changed = true;
        report.push({ ctx: ctx, field: label(f), value: v, how: '콜론 뒤 빈칸' });
      });

      // ③ 작성일자: '2026년   월   일', '20  년  월  일', '2026.   .   .'
      if (data.date) {
        var d = data.date.split('-'), Y = d[0], M = String(+d[1]), D = String(+d[2]);
        desc(root, 'p').forEach(function (p) {
          ownTs(p).forEach(function (t) {
            var s = t.textContent, n = s
              .replace(/(20\d{2}|20\s+)\s*년(\s+)월(\s+)일/g, function () { return Y + '년 ' + M + '월 ' + D + '일'; })
              .replace(/(20\d{2}|20\s{0,3})\s*\.\s{2,}\.\s{2,}\.?/g, function () { return Y + '. ' + M + '. ' + D + '.'; });
            if (n !== s) { t.textContent = n; dropLayout(p); sec.changed = true; report.push({ ctx: sec.ctxOf.get(p) || '본문', field: '작성일자', value: Y + '. ' + M + '. ' + D + '.', how: '날짜 빈칸' }); }
          });
        });
      }
    });
    return { report: report, missing: missing };
  }

  /* ───── 3. AI에게 보낼 표 모으기 (빈칸이 있는 표만) ───── */
  function slots(st) {
    var out = [];
    st.secs.forEach(function (sec, si) {
      desc(sec.root, 'tbl').forEach(function (tbl, ti) {
        var g = grid(tbl), id = 's' + si + 't' + ti;
        var blank = g.cells.filter(function (c) { return (isBlank(c.text) || isGuide(c.text) || writeArea(c.tc)) && !hasTable(c.tc) && !isNarrow(c.tc); });
        var filled = g.cells.filter(function (c) { return !isBlank(c.text); });
        if (!blank.length || !filled.length) return;           // 빈칸이 없거나, 글자가 하나도 없는 표(장식용)는 건너뜀
        st.tables[id] = { sec: sec, tbl: tbl };
        // 표 바로 위 설명 문단 (예: '(단위: 천원)', '※ 최근 3년 이내')
        var holder = tbl.parentNode; for (var up = 0; up < 6 && holder && holder.localName !== 'p'; up++) holder = holder.parentNode;
        var near = [], sib = holder;
        for (var k = 0; k < 3 && sib; k++) { sib = sib.previousElementSibling; if (sib && sib.localName === 'p') { var tx = pText(sib).trim(); if (tx) near.unshift(tx.slice(0, 120)); } }
        // 표 바로 아래 유의사항 (주) 1. … / ※ … / 1) … — 채우는 방법이 적혀 있는 경우가 많음
        var after = [], nx = holder;
        for (var k2 = 0; k2 < 8 && nx; k2++) {
          nx = nx.nextElementSibling;
          if (!nx || nx.localName !== 'p') break;
          if (desc(nx, 'tbl').length) break;
          var ax = pText(nx).trim();
          if (!ax) continue;
          if (/^(【|\[|〈|<)?\s*(별지|서식)/.test(ax)) break;
          if (ax.length < 25 && !/기재|작성|첨부|제출|표기|포함|할\s*것|하여야|바람|불가|가능|한함|생략|단위/.test(ax)) break;   // 다음 제목·날짜·서명 줄
          var isNote = /^(주\s*\)|※|\*|-\s|·|ㆍ|\d{1,2}\s*\)|\d{1,2}\.\s|[①-⑳]|\(\d\)|[가-하]\s*[.)]|\(?\s*(유의|작성|기재)\s*(사항|요령|방법))/.test(ax) || (ax.length < 120 && /기재|작성|표기|단위|해당\s*없|한함|생략/.test(ax));
          if (!isNote) break;
          after.push(ax.slice(0, 220));
        }
        var rows = {};
        g.cells.forEach(function (c) { (rows[c.r] = rows[c.r] || []).push(c); });
        var maxR = Math.max.apply(null, g.cells.map(function (c) { return c.r + c.rs - 1; }));
        var lines = ['### 표 ' + id + ' · 서식: ' + ctxCell(sec, g.cells[0].tc) + ' · 행 ' + (maxR + 1) + '개(r0~r' + maxR + ')'];
        if (near.length) lines.push('표 위 설명: ' + near.join(' / '));
        if (after.length) lines.push('표 아래 유의사항(반드시 따를 것): ' + after.join(' / '));
        Object.keys(rows).map(Number).sort(function (a, b) { return a - b; }).slice(0, 80).forEach(function (r) {
          lines.push('r' + r + ': ' + rows[r].sort(function (a, b) { return a.c - b.c; }).map(function (c) {
            var wa = writeArea(c.tc);
            var t = hasTable(c.tc) ? '[표 안의 표]' : wa ? '"' + wa.head + '" 아래 __(빈 줄 ' + wa.lines.length + '줄: 줄마다 한 항목, 한 줄 약 ' + wa.per + '자, \\n으로 구분)' : isGuide(c.text) ? '__(예시 "' + c.text.replace(/\s+/g, ' ').trim() + '" → 실제 값으로 바꿔 쓰기)' : isBlank(c.text) ? (isNarrow(c.tc) ? '[좁은 칸·쓰지 말 것]' : '__' + (cellRoom(c.tc) < 120 ? '(약 ' + Math.max(2, Math.floor(cellRoom(c.tc) / 2)) + '자)' : '')) : '"' + c.text.replace(/\s+/g, ' ').trim().slice(0, 140) + '"';
            return 'c' + c.c + (c.cs > 1 ? '(' + c.cs + '칸)' : '') + (c.rs > 1 ? '(' + c.rs + '줄)' : '') + '=' + t;
          }).join(' | '));
        });
        out.push({ id: id, text: lines.join('\n'), blanks: blank.length });
      });
    });
    return out;
  }
  /** 표 묶음 나누기 — 한 번에 보내는 양을 줄여 60초 안에 답이 오게 함 */
  function chunk(list, maxChars, maxChunks) {
    var chunks = [], cur = '', n = 0;
    list.forEach(function (s) {
      if (cur && cur.length + s.text.length > maxChars) { chunks.push(cur); cur = ''; }
      cur += (cur ? '\n\n' : '') + s.text; n++;
    });
    if (cur) chunks.push(cur);
    return chunks.slice(0, maxChunks || 12);
  }

  /* ───── 4. AI가 정한 값 넣기 (빈칸에만) ───── */
  /** 표에 행 추가: after 행을 본떠 빈 행 n개를 바로 아래에 넣음 (위아래로 합쳐진 칸이 걸리면 하지 않음) */
  function addRows(tbl, after, n) {
    n = Math.max(0, Math.min(+n || 0, 30)); after = +after;
    if (!n) return false;
    var g = grid(tbl);
    if (g.cells.some(function (c) { return c.r <= after && c.r + c.rs - 1 > after; })) return false;   // 아래로 이어진 칸
    var cover = g.cells.filter(function (c) { return c.r < after && c.r + c.rs - 1 === after; });     // 위에서 내려와 이 행에서 끝나는 칸 → 같이 늘림
    var trs = kids(tbl, 'tr'), tpl = null;
    trs.forEach(function (tr) { kids(tr, 'tc').forEach(function (tc) { var a = kids(tc, 'cellAddr')[0]; if (a && +a.getAttribute('rowAddr') === after) tpl = tr; }); });
    if (!tpl) return false;
    trs.forEach(function (tr) { kids(tr, 'tc').forEach(function (tc) { var a = kids(tc, 'cellAddr')[0]; if (a && +a.getAttribute('rowAddr') > after) a.setAttribute('rowAddr', +a.getAttribute('rowAddr') + n); }); });
    // 원래 행 높이: 큰 빈 행 하나(예: 경력사항 11cm)를 n번 그대로 복사하면 표가 몇 배로 커져 쪽이 밀린다.
    // → 원래 행 높이를 새 행들이 나눠 갖게 함 (한 줄 높이보다 낮게는 안 함). 표 전체 높이는 원래와 같게 유지.
    var tplH = 0, maxCh = 1000;
    kids(tpl, 'tc').forEach(function (tc) {
      var sp = kids(tc, 'cellSpan')[0], sz = kids(tc, 'cellSz')[0];
      if (sz && (!sp || +sp.getAttribute('rowSpan') === 1)) tplH = Math.max(tplH, +sz.getAttribute('height') || 0);
      maxCh = Math.max(maxCh, CHAR_H[charPrOf(tc)] || 0);
    });
    var minH = Math.round(maxCh * 1.6) + 600, per = Math.max(minH, Math.floor(tplH / (n + 1)));
    if (tplH > per) kids(tpl, 'tc').forEach(function (tc) {
      var sp = kids(tc, 'cellSpan')[0], sz = kids(tc, 'cellSz')[0];
      if (sz && (!sp || +sp.getAttribute('rowSpan') === 1)) sz.setAttribute('height', per);
    });
    var prev = tpl, h = 0;
    for (var k = 1; k <= n; k++) {
      var tr = tpl.cloneNode(true);
      kids(tr, 'tc').forEach(function (tc) {
        kids(tc, 'cellAddr')[0].setAttribute('rowAddr', after + k);
        desc(tc, 'tbl').forEach(function (x) { x.parentNode.removeChild(x); });
        cellPs(tc).forEach(function (p, i) {
          if (i > 0) { p.parentNode.removeChild(p); return; }
          ownTs(p).forEach(function (t) { t.textContent = ''; }); dropLayout(p);
        });
        var sz = kids(tc, 'cellSz')[0]; if (sz && k === 1) h = Math.max(h, +sz.getAttribute('height') || 0);
      });
      prev.parentNode.insertBefore(tr, prev.nextSibling); prev = tr;
    }
    cover.forEach(function (c) { var sp = kids(c.tc, 'cellSpan')[0]; if (sp) sp.setAttribute('rowSpan', c.rs + n); });
    tbl.setAttribute('rowCnt', (+tbl.getAttribute('rowCnt') || trs.length) + n);
    var tsz = kids(tbl, 'sz')[0]; if (tsz && h) tsz.setAttribute('height', (+tsz.getAttribute('height') || 0) + h * (n + 1) - tplH);
    return true;
  }
  function applyFills(st, fills, adds) {
    var report = [], skipped = 0, done = {};
    (adds || []).forEach(function (a) {
      var T = st.tables[a.t]; if (!T || done[a.t]) return;
      done[a.t] = 1;
      // 아직 빈 줄이 남은 표는 늘리지 않음 (늘리면 서식 아래 줄이 다음 쪽으로 밀림)
      var gg = grid(T.tbl), spare = 0, maxR = Math.max.apply(null, gg.cells.map(function (c) { return c.r; }));
      for (var rr = 1; rr <= maxR; rr++) {
        var rcs = gg.cells.filter(function (c) { return c.r === rr; });
        if (rcs.length && rcs.every(function (c) { return isBlank(c.text) || /[▢□☐]/.test(c.text) || /^\d{1,2}$/.test(norm(c.text)) || norm(c.text).length <= 6 && /인력|참여|비고|기타/.test(c.text); }) && rcs.some(function (c) { return isBlank(c.text); })) spare++;
      }
      if (spare) { report.push({ ctx: ctxCell(T.sec, gg.cells[0].tc), field: '표 행 추가', value: '안 함', how: '빈 줄 ' + spare + '개가 남아 있어 행을 늘리지 않았어요' }); return; }
      if (addRows(T.tbl, a.after, a.n)) { T.sec.changed = true; report.push({ ctx: ctxCell(T.sec, grid(T.tbl).cells[0].tc), field: '표 행 추가', value: a.n + '행', how: 'AI (인원·실적이 칸보다 많아서)' }); }
      else report.push({ ctx: ctxCell(T.sec, grid(T.tbl).cells[0].tc), field: '표 행 추가', value: '못 함', how: '합쳐진 칸 때문에 행을 늘리지 못했어요 — 한글에서 직접 추가' });
    });
    (fills || []).forEach(function (f) {
      var T = st.tables[f.t]; if (!T) { skipped++; return; }
      var g = grid(T.tbl), c = g.at(f.r, f.c);
      var wa = c && c.r === f.r && c.c === f.c && writeArea(c.tc);
      if (wa) {   // 머리 문장은 두고 빈 줄에 한 항목씩 (빈 줄 수를 넘기지 않음)
        var ls = String(f.v).replace(/\r/g, '').split('\n').map(function (x) { return x.trim(); }).filter(String).slice(0, wa.lines.length);
        ls.forEach(function (l, k) { setPara(T.sec.doc, wa.lines[k], l, wa.cp || charPrOf(c.tc)); });
        if (ls.length) { T.sec.changed = true; report.push({ ctx: ctxCell(T.sec, c.tc), field: wa.head.slice(0, 40), value: ls.join(' / '), how: 'AI' }); }
        return;
      }
      var guide = c && isGuide(cellText(c.tc));
      if (!c || c.r !== f.r || c.c !== f.c || !(guide || isBlank(cellText(c.tc))) || hasTable(c.tc)) { skipped++; return; }
      if (isNarrow(c.tc) || String(f.v).replace(/\s/g, '').length > cellRoom(c.tc)) { skipped++; return; }   // 좁은 칸에 긴 글을 넣으면 칸이 세로로 늘어나 표가 깨짐
      if (guide) cellPs(c.tc).forEach(function (p) { if (!desc(p, 'tbl').length) ownTs(p).forEach(function (t) { t.textContent = ''; }); });   // 예시 글자 지우고 씀
      var head = g.at(0, c.c), rowLab = g.at(c.r, 0);
      var name = [rowLab && rowLab !== c ? firstLine(rowLab.text) : '', head && head !== c && head !== rowLab ? firstLine(head.text) : ''].filter(String).join(' / ').slice(0, 40);
      if (setCellLines(T.sec.doc, c.tc, f.v, charPrOf(c.tc))) {
        T.sec.changed = true;
        report.push({ ctx: ctxCell(T.sec, c.tc), field: name || ('r' + f.r + ' c' + f.c), value: f.v, how: 'AI' });
      }
    });
    return { report: report, skipped: skipped };
  }

  /* 과업지시서 · 제안요청서 본문(표 밖 글자) — AI 문맥용 */
  function bodyText(st, max) {
    var out = [];
    st.secs.forEach(function (sec) {
      desc(sec.root, 'p').forEach(function (p) { if (!ownerTbl(p, sec.root)) { var t = pText(p).trim(); if (t) out.push(t); } });
    });
    return out.join('\n').slice(0, max || 10000);
  }

  /* ───── 6. AI 없이 기준 데이터로 채우기 (투입팀 · 참여인력 · 이력 · 실적 · 연혁) ─────
   * 과업 문서에 나오는 분야 단어와 각 사람의 전문분야 · 주요경력 · 사업수행 이력이 겹치는 정도로 팀을 고르고,
   * 표 머리글을 보고 [참여인력 총괄표] · [개인 이력] · [수행 실적] · [회사 연혁] 표를 알아봐서 시트 데이터 그대로 넣어요.
   * 문장을 새로 지어야 하는 서술형 칸은 건드리지 않아요.
   */
  var KW = ['상권', '상점가', '골목', '전통시장', '시장', '소상공인', '상인', '점포', '창업', '예비창업', '스타트업', '창업기업', '교육', '멘토링', '컨설팅',
    '아카데미', '강의', '특강', 'IR', '데모데이', '투자', '크라우드펀딩', '판로', '입점', '홍보', '마케팅', 'SNS', '온라인', '언론', '보도', '콘텐츠', '영상', '숏폼',
    '디자인', '브랜드', '브랜딩', '굿즈', '서포터즈', '체험단', '인플루언서', '캠페인', '이벤트', '공모전', '경진대회', '해커톤', '행사', '축제', '박람회', '전시',
    '부스', '포럼', '컨퍼런스', '세미나', '시상식', '설명회', '워크숍', '네트워킹', '성과공유', '성과확산', '성과', '공간', '조성', '환경개선', '시설개선', '팝업',
    '관광', '과학', '디지털', 'SW', 'AI', '청년', '여성', '청소년', '농식품', '농업', '외식', '푸드', '식품', '문화', '예술', '콘서트', '무대', 'MICE', '운영사무국',
    '사무국', '정산', '행정', '모집', '심사', '도시재생', '로컬', 'ESG', '스포츠', '건강', '뷰티', '수출', '해외', '글로벌', '채널', '유튜브', '캐릭터', '기념품', '외교'];

  /** 과업 문서에서 분야 단어별 가중치 (과업명에 나오면 더 크게) */
  function keyWeights(title, text) {
    var w = {}, t = String(text || ''), ti = String(title || '');
    KW.forEach(function (k) {
      var n = t.split(k).length - 1;
      if (ti.indexOf(k) > -1) n += 6;
      if (n) w[k] = Math.min(n, 8);
    });
    return w;
  }
  function textScore(w, s) {
    s = String(s || ''); var sc = 0, hit = [];
    Object.keys(w).forEach(function (k) { if (s.indexOf(k) > -1) { sc += w[k]; hit.push(k); } });
    return { s: sc, hit: hit };
  }
  function ymd(v) { var m = String(v || '').match(/(\d{4})\D+(\d{1,2})(?:\D+(\d{1,2}))?/); return m ? [+m[1], +m[2], +(m[3] || 1)] : null; }
  function spanTxt(from, to) {
    var a = ymd(from); if (!a) return '';
    var mo = (to.getFullYear() - a[0]) * 12 + (to.getMonth() + 1 - a[1]); if (mo < 0) return '';
    return (Math.floor(mo / 12) ? Math.floor(mo / 12) + '년 ' : '') + (mo % 12) + '개월';
  }
  function yearsOf(p, to) {
    var a = ymd(p['해당분야경력시작']);
    if (a) return (to.getFullYear() - a[0]) + (to.getMonth() + 1 - a[1]) / 12;
    var m = String(p['경력기간'] || '').match(/(\d+)\s*년/); return m ? +m[1] : 0;
  }
  function ageTxt(b, to) {
    var a = ymd(b); if (!a) return '';
    var n = to.getFullYear() - a[0]; if (to.getMonth() + 1 < a[1] || (to.getMonth() + 1 === a[1] && to.getDate() < a[2])) n--;
    return '만 ' + n + '세';
  }
  function dot(v) { var a = ymd(v); return a ? a[0] + '.' + ('0' + a[1]).slice(-2) : String(v || ''); }

  /** 투입팀 고르기 — opt: { staff, hist, title, text, pm, size, picks, date } */
  function pickTeam(opt) {
    var to = opt.date ? new Date(opt.date) : new Date();
    var w = keyWeights(opt.title, opt.title + '\n' + opt.text);
    var active = (opt.staff || []).filter(function (s) { return s['성명'] && String(s['재직'] || 'Y').toUpperCase() !== 'N'; });
    var hist = opt.hist || [];
    var scored = active.map(function (p) {
      var prof = textScore(w, (p['전문분야'] || '') + ' ' + (p['주요경력'] || ''));
      var hs = hist.filter(function (h) { return h['성명'] === p['성명'] && h['구분'] === '사업수행'; });
      var hh = 0, hits = prof.hit.slice();
      hs.forEach(function (h) { var x = textScore(w, h['내용'] + ' ' + h['세부내용'] + ' ' + h['담당업무']); hh += Math.min(x.s, 10); x.hit.forEach(function (k) { if (hits.indexOf(k) < 0) hits.push(k); }); });
      // 전문분야 중 이번 과업과 가장 맞는 분야 → 역할
      var fields = String(p['전문분야'] || p['주요경력'] || '').split(/[,，]/).map(function (x) { return x.trim(); }).filter(String);
      var best = fields.map(function (f) { return { f: f, s: textScore(w, f).s }; }).sort(function (a, b) { return b.s - a.s; })[0];
      var yrs = yearsOf(p, to);
      var bonus = Math.min(hs.length, 5) * 2 + (p['최종학교'] ? 0 : -4) + (p['해당분야경력시작'] || p['경력기간'] ? 0 : -4);   // 서식에 넣을 자료가 있는 사람 우선
      return { p: p, score: prof.s * 2 + hh + bonus, hits: hits, nHist: hs.length, field: best ? best.f : '', yrs: yrs };
    });
    var by = function (n) { return scored.filter(function (x) { return x.p['성명'] === n; })[0]; };
    var rank = function (a, b) { return b.score - a.score || b.nHist - a.nHist || b.yrs - a.yrs; };
    var notes = [];
    var pmX = opt.pm && by(opt.pm);
    if (!pmX) {
      var pc = scored.filter(function (x) { return x.p['PM후보'] === 'Y'; }).sort(rank);
      pmX = pc[0] || scored.slice().sort(rank)[0];
    }
    if (!pmX) return { error: '투입인력 풀에 재직 중인 사람이 없어요.' };
    var mem = [];
    if (opt.picks && opt.picks.length) mem = opt.picks.map(by).filter(function (x) { return x && x !== pmX; });
    else {
      var size = +opt.size || 5;
      mem = scored.filter(function (x) { return x !== pmX; }).sort(rank).slice(0, Math.max(size, 5));
    }
    if (mem.length < 5) notes.push('참여인력이 ' + mem.length + '명이에요 (PM 제외 5명 이상 권장).');
    var grade = function (x) { return x.yrs >= 7 ? '책임' : x.yrs && x.yrs < 2 ? '보조' : '연구원'; };
    var why = function (x) { return (x.hits.length ? '과업과 겹치는 분야: ' + x.hits.slice(0, 5).join(', ') : '과업과 겹치는 분야 단어 없음 (직위·경력순)') + ' · 사업 이력 ' + x.nHist + '건'; };
    var team = {
      pm: { name: pmX.p['성명'], role: '사업총괄책임자(PM)', field: '사업총괄', grade: '책임', rate: '70%', duty: '사업 총괄 · 발주기관 협의 · 일정·품질 관리', reason: (opt.pm ? '직접 지정 · ' : '') + why(pmX) },
      members: mem.map(function (x) {
        var f = x.field || x.p['직위'] || '실무';
        return { name: x.p['성명'], role: f + ' 담당', field: f, grade: grade(x), rate: '50%', duty: f + ' 업무 수행', reason: (opt.picks && opt.picks.length ? '직접 선택 · ' : '') + why(x) };
      }),
      divisions: []
    };
    mem.forEach(function (x) { var f = x.field; if (f && team.divisions.indexOf(f) < 0) team.divisions.push(f); });
    notes.push('참여율은 기본값(PM 70% · 참여인력 50%)으로 넣었어요. 공고 기준이 있으면 한글에서 고쳐 주세요.');
    return { team: team, notes: notes, weights: w };
  }

  /* 표 머리글 종류 */
  var COLK = [
    ['no', /^(순번|번호|연번|NO|No|no)$/],
    ['name', /^(성명|이름|성명한글|참여자|참여자성명|인력명|참여인력성명)$/],
    ['pos', /^(직위|직급|직책|회사직책|현직위|직위직급|직급직위|직위직책)$/],
    ['dept', /^(소속|소속기관|소속회사|소속부서|소속업체)$/],
    ['birth', /^(생년월일|출생년월일|생년|생년월)$/],
    ['age', /^(연령|나이|만나이|연령세)$/],
    ['role', /^(구분|역할|역할구분|참여분야|담당분야|분야|참여구분|투입분야|업무구분|참여역할|부문|담당부문|소속부문|참여부문)$/],
    ['duty', /^(담당업무|주요업무|업무내용|수행업무|주요담당업무|담당역할|담당|역할및담당업무|담당업무및역할|담당업무및직위|직위및담당업무|담당업무직위|역할및직위)$/],
    ['rate', /^(참여율|참여율%|투입율|투입률|참여비율|투입비율)$/],
    ['period', /^(기간|사업기간|수행기간|계약기간|참여기간|용역기간|과업기간|투입기간|참여예정기간|수행기간년월)$/],
    ['career', /^(경력|경력기간|해당분야경력|해당분야근무경력|관련분야경력|경력년수|경력연수|총경력|관련경력기간|해당분야경력년수|경력년)$/],
    ['tenure', /^(근속|근속기간|재직기간|근무기간|당사근무기간|회사근속|당사근속기간|입사일)$/],
    ['edu', /^(학력|최종학력|최종학교|출신학교|학교명|학교)$/],
    ['major', /^(전공|학과|전공학과)$/],
    ['degree', /^(학위|최종학위)$/],
    ['cert', /^(자격|자격증|보유자격|자격사항|주요자격|자격및면허|자격면허|자격증명|자격종목|자격증종목|자격및종목)$/],
    ['grade', /^(기술자등급|기술등급|등급)$/],
    ['mainc', /^(주요경력|주요이력|관련경력|주요경력관련분야|경력사항|주요경력사항)$/],
    ['pname', /^(사업명|과업명|용역명|프로젝트명|계약명|수행사업명|참여사업명|사업명칭|과제명|실적명|용역건명|사업명용역명|건명)$/],
    ['client', /^(발주처|발주기관|수요기관|발주자|발주처명|발주기관명|계약상대자|기관명|발주처발주기관)$/],
    ['amount', /^(금액|계약금액|사업비|용역금액|사업금액|계약금액원|계약금액천원|계약금액백만원|금액원|금액천원|금액백만원|사업비원|사업비천원|사업비백만원|용역비|계약액)$/],
    ['year', /^(연도|년도|연월|년월|일자|연월일|년월일|시기|날짜|년)$/],
    ['joint', /^(타사와공동프로젝트수행여부|공동프로젝트수행여부|공동수행여부|공동수급여부|공동수행|공동이행여부)$/],
    ['company', /^(당시근무처|근무처|당시소속|당시소속회사|직장명|근무회사|회사명)$/],
    ['skip', /^(연락처|전화|전화번호|비고|서명|동의여부|휴대폰|이메일)$/],
    ['content', /^(주요콘텐츠|내용|주요내용|사업내용|주요연혁|연혁|연혁내용|사업개요|용역개요|개요|주요사업내용|과업내용|수행내용|주요수행내용|비고내용)$/]
  ];
  var STAFF_KINDS = ['pos', 'birth', 'age', 'role', 'duty', 'rate', 'period', 'career', 'tenure', 'edu', 'major', 'degree', 'cert', 'grade', 'mainc', 'dept'];
  function colKind(text) {
    // '경력\n사항' · '자격\n종목'처럼 두 줄로 나뉜 항목 이름은 합쳐서 먼저 봄
    var whole = norm(unnum(String(text || '').replace(/\n/g, '')));
    if (/\n/.test(String(text || '').trim()) && whole && whole.length <= 16) for (var j = 0; j < COLK.length; j++) if (COLK[j][1].test(whole)) return COLK[j][0];
    var n = norm(unnum(firstLine(text))).replace(/^\d+$/, '');
    if (!n || n.length > 16) return null;
    for (var i = 0; i < COLK.length; i++) if (COLK[i][1].test(n)) return COLK[i][0];
    return null;
  }
  function unitOf(text) { var m = String(text || '').replace(/\s/g, '').match(/(백만원|천원|원)/); return m ? m[1] : ''; }

  /** 기준 데이터로 표 채우기 — d: { team, staff, hist, chist, perf, roster, co, date, title, text, weights } */
  function dataFill(st, d) {
    var report = [], notes = [], to = d.date ? new Date(d.date) : new Date();
    var w = d.weights || keyWeights(d.title, d.title + '\n' + d.text);
    var Y = to.getFullYear();
    var team = d.team ? [{ x: d.team.pm, pm: true }].concat((d.team.members || []).map(function (m) { return { x: m, pm: false }; })) : [];
    var staffBy = function (n) {
      var s = (d.staff || []).filter(function (p) { return p['성명'] === n; })[0] || {};
      var r = (d.roster || []).filter(function (p) { return p['이름'] === n; })[0] || {};
      return { s: s, r: r };
    };
    var period = (function () {
      var m = String(d.text || '').match(/(?:사업|과업|용역|계약)\s*기간\s*[:：]?\s*([^\n]{6,60})/);
      return m ? m[1].replace(/\s{2,}/g, ' ').trim() : '계약체결일 ~ 과업 종료일';
    })();
    var used = { perf: {}, chist: {} }, personPtr = -1, curPerson = null, personCtx = '', extra = 0, curKinds = [], tblCtx = '';

    function personVal(t, kind, head) {
      var info = staffBy(t.x.name), s = info.s, r = info.r, hn = norm(firstLine(head || ''));
      switch (kind) {
        case 'name': return t.x.name;
        case 'pos': return s['직위'] || r['직위'] || '';
        case 'dept': return (d.co && d.co['상호']) || '';
        case 'birth': var bd = s['생년월일'] || r['생년월일'] || ''; if (/생년월$/.test(hn)) { var bm = ymd(bd); return bm ? bm[0] + '.' + ('0' + bm[1]).slice(-2) : bd; } return bd;
        case 'age': return ageTxt(s['생년월일'] || r['생년월일'], to);
        case 'role': if (/부문/.test(hn)) return t.pm ? '사업총괄' : (t.x.field || t.x.role || ''); return t.pm ? '사업총괄책임자' : (t.x.role || '');
        case 'duty': return (t.x.duty || '') + (/직위/.test(hn) && (s['직위'] || r['직위']) ? ' / ' + (s['직위'] || r['직위']) : '');
        case 'rate': return t.x.rate || '';
        case 'period': return period;
        case 'career': return s['해당분야경력시작'] ? spanTxt(s['해당분야경력시작'], to) : (s['경력기간'] || '');
        case 'tenure': return s['입사일'] ? spanTxt(s['입사일'], to) : '';
        case 'edu':
          var sch = s['최종학교'] || r['최종학력-학교'] || '';
          if (!sch) return String(s['최종학위/자격'] || '').split(',')[0].trim() || r['최종학력-학위'] || '';
          if (sch && curKinds.indexOf('major') < 0 && curKinds.indexOf('degree') < 0) {
            var dg = String(s['최종학위/자격'] || '').split(/[(,]/)[0].trim(), mj = s['전공'] || r['최종학력-전공'] || '';
            if (dg || mj) sch += ' (' + [mj, dg].filter(String).join(' ') + ')';
          }
          return sch;
        case 'major': return s['전공'] || r['최종학력-전공'] || '';
        case 'degree': return String(s['최종학위/자격'] || '').split(/[(,]/)[0].trim() || r['최종학력-학위'] || '';
        case 'cert':
          var c = String(s['최종학위/자격'] || '').split(',').slice(1).map(function (x) { return x.trim(); }).filter(String);
          (d.hist || []).forEach(function (h) { if (h['성명'] === t.x.name && h['구분'] === '자격' && c.indexOf(h['내용']) < 0) c.push(h['내용']); });
          return c.join(', ');
        case 'grade': return s['기술자등급'] || '';
        case 'mainc': return s['주요경력'] || '';
      }
      return '';
    }
    function put(sec, tbl, r, c, v, field, how) {
      if (!v) return false;
      var g = grid(tbl), cell = g.at(r, c);
      if (!cell || cell.r !== r || cell.c !== c || !(isBlank(cell.text) || isTpl(cell.text)) || hasTable(cell.tc)) return false;
      if (!isBlank(cell.text)) clearCell(cell.tc);
      if (setCellLines(sec.doc, cell.tc, String(v), charPrOf(cell.tc))) {
        sec.changed = true;
        var cx = ctxCell(sec, cell.tc); report.push({ ctx: cx === '본문' && tblCtx ? tblCtx : cx, field: field, value: String(v).replace(/\n/g, ' / '), how: how });
        return true;
      }
      return false;
    }
    function isTpl(text) { return /^(만세|세|년개월|년월|총명|명|_*건|년월[~～]년월\(년개월\))$/.test(String(text || '').replace(/[\s_]/g, '')); }
    /* 머리글 행 찾기 → { r, cols: [{c, kind, text}] } */
    function header(g, must, maxScan) {
      var rows = {}; g.cells.forEach(function (c) { (rows[c.r] = rows[c.r] || []).push(c); });
      var keys = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
      var mk = function (c) { return { c: c.c, cs: c.cs, kind: colKind(c.text), text: c.text, r: c.r, rs: c.rs }; };
      for (var i = 0; i < Math.min(keys.length, maxScan || 4); i++) {
        var all = rows[keys[i]];
        var cols = all.map(mk).filter(function (x) { return x.kind; });
        if (cols.length < 2 || (must && !cols.some(function (x) { return x.kind === must; }))) continue;
        // 머리글 줄은 대부분 항목 이름이어야 함 (항목·빈칸이 번갈아 나오면 개인 서식 줄)
        if (cols.length < all.length * 0.6) continue;
        var hr = keys[i] + Math.max.apply(null, all.map(function (c) { return c.rs; })) - 1;
        // 두 줄 머리글(위: 묶음 이름 / 아래: 세부 이름) — 아래 줄도 합침
        var nxt = rows[keys[i] + 1];
        if (nxt && hr > keys[i]) {
          var sub = nxt.map(mk).filter(function (x) { return x.kind; });
          sub.forEach(function (y) {
            var par = cols.filter(function (x) { return x.rs === 1 && x.c <= y.c && y.c < x.c + x.cs; })[0];
            if (par && par.kind === 'client') y.kind = /연락처|전화/.test(norm(y.text)) ? 'skip' : 'client';
          });
          if (sub.length && sub.length >= nxt.length / 2) {
            cols = cols.filter(function (x) { return x.rs > 1 || !sub.some(function (y) { return y.c >= x.c && y.c < x.c + x.cs; }); }).concat(sub);
          }
        }
        return { r: hr, cols: cols, kinds: cols.map(function (x) { return x.kind; }) };
      }
      return null;
    }
    /** 머리글 아래 데이터 행들 (합계 행 앞까지) */
    function dataRows(g, h) {
      var maxR = Math.max.apply(null, g.cells.map(function (c) { return c.r + c.rs - 1; }));
      var out = [];
      for (var r = h.r + 1; r <= maxR; r++) {
        var rowCells = g.cells.filter(function (c) { return c.r === r; });
        if (!rowCells.length) continue;
        if (rowCells.some(function (c) { return /^(합계|총계|소계|계|합 계|누계|누 계)$/.test(String(c.text).trim()); })) break;
        if (rowCells.length === 1 && rowCells[0].cs > 1 && rowCells[0].cs >= Math.max.apply(null, g.cells.map(function (c) { return c.c + c.cs; })) && !isBlank(rowCells[0].text)) break;   // 표 폭 전체 제목 줄 = 다음 묶음
        var blanks = h.cols.filter(function (col) { var c = g.at(r, col.c); return c && c.r === r && isBlank(c.text) && !hasTable(c.tc); }).length;
        out.push({ r: r, blanks: blanks });
      }
      return out;
    }
    /** 성명(또는 사업명) 칸에 이미 글이 적힌 줄이 2줄 이상이고 절반 이상이면 → 채울 서식이 아니라 내용이 있는 표 */
    function filledTable(g, h) {
      var key = h.cols.filter(function (x) { return x.kind === 'name'; })[0] || h.cols.filter(function (x) { return x.kind === 'pname'; })[0];
      if (!key) return false;
      var rows = dataRows(g, h), full = rows.filter(function (x) {
        var kc = g.at(x.r, key.c); if (!kc || kc.r !== x.r) return false;
        var t = String(kc.text || '').trim();
        return !isBlank(t) && !isGuide(t) && !/^(예|예시|ex|e\.g)[\s.):]/i.test(t) && !/^[▢□☐○◯\d\s.)]*$/.test(t);
      }).length;
      return full >= 2 && full * 2 >= rows.length;
    }
    /** 행이 모자라면 같은 모양 행을 더 붙임 */
    function grow(sec, tbl, g, h, need, label) {
      var rows = dataRows(g, h), key = h.cols.filter(function (x) { return x.kind === 'name'; })[0] || h.cols.filter(function (x) { return x.kind === 'pname'; })[0];
      // 빈 줄: 성명(또는 사업명) 칸이 비어 있는 줄 — '▢ 동의 / ▢ 거부' · '참여인력'처럼 미리 인쇄된 칸이 있어도 빈 줄로 봄
      var free = rows.filter(function (x) {
        if (key) { var kc = g.at(x.r, key.c); return kc && kc.r === x.r && isBlank(kc.text); }
        return x.blanks === h.cols.length || x.blanks >= h.cols.length - 1;
      });
      if (need <= free.length || !rows.length) return;
      var last = rows[rows.length - 1].r, add = Math.min(need - free.length, 20);
      if (addRows(tbl, last, add)) { sec.changed = true; report.push({ ctx: ctxCell(sec, g.cells[0].tc), field: '표 행 추가', value: add + '행', how: '기준 데이터 · ' + label }); }
      else notes.push(label + ' 표에 행을 더 넣지 못했어요 (합쳐진 칸) — 한글에서 직접 추가해 주세요.');
    }
    function limitYears(txt) { var m = String(txt || '').replace(/\s/g, '').match(/최근(\d{1,2})년/); return m ? +m[1] : 0; }
    function tableNotes(tbl) {
      var holder = tbl.parentNode; for (var up = 0; up < 6 && holder && holder.localName !== 'p'; up++) holder = holder.parentNode;
      var t = '', sib = holder;
      for (var k = 0; k < 3 && sib; k++) { sib = sib.previousElementSibling; if (sib && sib.localName === 'p') t += ' ' + pText(sib); }
      sib = holder;
      for (k = 0; k < 6 && sib; k++) {
        sib = sib.nextElementSibling; if (!sib || sib.localName !== 'p' || sib.getAttribute('pageBreak') === '1') break;
        t += ' ' + pText(sib);
        // 표 아래 '작성 유의사항' 상자(한 줄짜리 표)의 글도 봄 — 예: '경력 사항은 최근 3년간 참여 실적만 기재'
        desc(sib, 'tbl').forEach(function (b) { if (b.getAttribute('rowCnt') === '1') t += ' ' + desc(b, 't').map(function (x) { return x.textContent; }).join(''); });
      }
      return t;
    }
    /** '1,235,000,000 중 617,500,000 (50%)' → { total, share } (원) */
    function perfAmt(v) {
      var s = String(v || '').replace(/\n/g, ' '), nums = (s.replace(/\([^)]*\)/g, ' ').match(/[\d,]{4,}/g) || []).map(function (x) { return +x.replace(/,/g, ''); }).filter(Boolean);
      var pct = (s.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1];
      if (/중/.test(s) && nums.length >= 2) return { total: nums[0], share: nums[1] };
      if (nums.length && pct) return { total: Math.round(nums[0] / (+pct / 100)), share: nums[0] };
      return { total: nums[0] || 0, share: nums[0] || 0 };
    }
    function divMoney(n, unit) { if (!n) return ''; var div = unit === '백만원' ? 1e6 : unit === '천원' ? 1e3 : 1; return Math.floor(n / div).toLocaleString('ko-KR'); }
    function perfMoney(v, unit) {
      var s = String(v || '');
      var share = s.split(/중/)[1] || s;
      var m = share.replace(/\([^)]*\)/g, '').match(/[\d,]{4,}/); if (!m) return '';
      var n = +m[0].replace(/,/g, ''); if (!n) return '';
      var div = unit === '백만원' ? 1e6 : unit === '천원' ? 1e3 : 1;
      return Math.floor(n / div).toLocaleString('ko-KR');
    }

    /** 조직도 표: '직위, 성명, 기술등급' · '○○부문' · '000(직위)' 안내 글자를 실제 조직으로 바꿈 */
    /** 용역 수행조직도 — 「사업책임자」 상자(아래 빈칸) · 「      부문」 상자 줄(위: 직위 | 성명, 아래: 인력 · 담당업무)처럼 '직위, 성명' 칸이 없는 모양 */
    function orgBoxes(sec, tbl, g, ctx) {
      if (!team.length || g.cells.length > 40) return false;
      var holder = tbl; while (holder && holder.localName !== 'p') holder = holder.parentNode;
      var before = ''; for (var sb = holder && holder.previousElementSibling, k = 0; sb && k < 6; sb = sb.previousElementSibling, k++) {
        if (sb.localName !== 'p') continue;
        var pt = desc(sb, 'tbl').length ? '' : pText(sb);   // 바로 위 「사업책임자」 상자 같은 표는 건너뛰고 제목 글만 봄
        before = pt + ' ' + before;
        if (/조직/.test(pt) || sb.getAttribute('pageBreak') === '1') break;
      }
      if (!/수행\s*조직|사업\s*수행|과업\s*수행|용역\s*수행|참여\s*인력|투입\s*인력/.test(before + ' ' + ctx)) return false;
      var line = function (t) { var pos = personVal(t, 'pos'), s = staffBy(t.x.name).s; return [pos, t.x.name].filter(String).join(' ') + (s['기술자등급'] ? ' (' + s['기술자등급'] + ')' : ''); };
      var hd = g.cells.filter(function (c) { return /^(사업)?(총괄)?책임자$/.test(norm(c.text)); })[0];
      if (hd && g.cells.length <= 4) {
        var below = g.at(hd.r + 1, hd.c);
        if (!below || below === hd || !isBlank(below.text)) return false;
        var v = line(team[0]) + ' · 사업총괄책임자(PM)';
        if (overwrite(sec, below.tc, v)) report.push({ ctx: ctx, field: '사업수행 조직 · 총괄', value: v, how: '기준 데이터 · 투입팀' });
        return true;
      }
      var boxes = g.cells.filter(function (c) { return /^[○◯oO0ㅇ]*부문$/.test(norm(c.text)); }).sort(function (a, b) { return a.r - b.r || a.c - b.c; });
      if (boxes.length < 2 || boxes.some(function (b) { return b.r !== boxes[0].r; })) return false;
      var by = {}; team.slice(1).forEach(function (t) { var f = String(t.x.field || '실무').replace(/\s*부문$/, ''); (by[f] = by[f] || []).push(t); });
      var groups = Object.keys(by).map(function (k2) { return { name: k2, list: by[k2] }; });
      if (groups.length > boxes.length) {
        var rest = groups.splice(boxes.length - 1);
        groups.push({ name: rest.map(function (x) { return x.name; }).slice(0, 2).join('·') + (rest.length > 2 ? ' 외' : ''), list: [].concat.apply([], rest.map(function (x) { return x.list; })) });
      }
      boxes.forEach(function (b, i) {
        var gr = groups[i];
        var up = g.cells.filter(function (c) { return c.r + c.rs === b.r && c.c >= b.c && c.c < b.c + b.cs && isBlank(c.text); }).sort(function (a, b2) { return a.c - b2.c; });
        var down = g.cells.filter(function (c) { return c.r === b.r + b.rs && c.c === b.c && isBlank(c.text); })[0];
        if (!gr) { overwrite(sec, b.tc, ' '); return; }
        var lead = gr.list.slice().sort(function (x, y) { return rankOf(personVal(x, 'pos')) - rankOf(personVal(y, 'pos')); })[0];
        overwrite(sec, b.tc, gr.name + ' 부문');
        if (up.length >= 2) { overwrite(sec, up[0].tc, personVal(lead, 'pos') || '책임'); overwrite(sec, up[1].tc, lead.x.name); }
        else if (up.length === 1) overwrite(sec, up[0].tc, line(lead));
        if (down) overwrite(sec, down.tc, gr.list.map(function (t) { return line(t) + (t.x.duty ? '\n- ' + t.x.duty : ''); }).join('\n'));
        report.push({ ctx: ctx, field: '사업수행 조직 · ' + gr.name, value: gr.list.map(function (t) { return t.x.name; }).join(', '), how: '기준 데이터 · 투입팀 역할' });
      });
      return true;
    }
    function orgFill(sec, tbl, g, ctx) {
      var top = g.cells.filter(function (c) { return /^직위,?성명/.test(norm(c.text)); })[0];
      if (!top) return orgBoxes(sec, tbl, g, ctx);
      var boxes = g.cells.filter(function (c) { return /^[○◯oO0ㅇ]*부문$/.test(norm(c.text)); }).sort(function (a, b) { return a.c - b.c; });
      var near = tableNotes(tbl), isProj = /사업수행|참여인력|투입/.test(near.split('※')[0]) && team.length;
      var holder = tbl; while (holder && holder.localName !== 'p') holder = holder.parentNode;
      var before = ''; for (var sb = holder && holder.previousElementSibling, k = 0; sb && k < 2; sb = sb.previousElementSibling, k++) if (sb.localName === 'p') before = pText(sb) + ' ' + before;
      isProj = team.length && /사업수행|수행\s*조직|참여\s*인력|투입|과업\s*수행|용역\s*수행/.test(before + ' ' + ctx);
      var co = d.co || {}, ceo = String(co['대표자'] || '');
      var line = function (name, pos) { var s = staffBy(name).s; return [pos, name].filter(String).join(' ') + (s['기술자등급'] ? ' (' + s['기술자등급'] + ')' : ''); };
      var groups = [];
      if (isProj) {
        var pmPos = personVal(team[0], 'pos');
        if (overwrite(sec, top.tc, line(team[0].x.name, pmPos))) report.push({ ctx: ctx, field: '사업수행 조직 · 총괄', value: line(team[0].x.name, pmPos), how: '기준 데이터 · 투입팀' });
        var head = g.at(top.r - 1, top.c); if (head && head !== top && /^대표$/.test(norm(head.text))) overwrite(sec, head.tc, '사업총괄책임자(PM)');
        var by = {}; team.slice(1).forEach(function (t) { var f = t.x.field || '실무'; (by[f] = by[f] || []).push({ name: t.x.name, pos: personVal(t, 'pos') }); });
        groups = Object.keys(by).map(function (k) { return { name: k, list: by[k] }; });
      } else {
        var cs = staffBy(ceo).s, cpos = String(co['대표자 직위'] || cs['직위'] || '대표이사');
        if (ceo && overwrite(sec, top.tc, line(ceo, cpos))) report.push({ ctx: ctx, field: '제안사 조직 · 대표', value: line(ceo, cpos), how: '기준 데이터 · 회사정보' });
        var people = (d.roster || []).length ? d.roster.map(function (r) { return { name: r['이름'], pos: r['직위'], dept: r['부서'] || '기타' }; })
          : (d.staff || []).filter(function (s) { return String(s['재직'] || 'Y').toUpperCase() !== 'N'; }).map(function (s) { return { name: s['성명'], pos: s['직위'], dept: String(s['전문분야'] || '기타').split(',')[0].trim() }; });
        var by2 = {}; people.filter(function (x) { return x.name && x.name !== ceo; }).forEach(function (x) { (by2[x.dept] = by2[x.dept] || []).push(x); });
        groups = Object.keys(by2).map(function (k) { return { name: k, list: by2[k] }; });
      }
      groups.sort(function (a, b) { return b.list.length - a.list.length; });
      if (boxes.length && groups.length > boxes.length) {
        var rest = groups.splice(boxes.length - 1);
        groups.push({ name: rest.length > 2 ? rest[0].name + ' 외 ' + (rest.length - 1) + '개' : rest.map(function (x) { return x.name; }).join('·'), list: [].concat.apply([], rest.map(function (x) { return x.list; })) });
      }
      boxes.forEach(function (b, i) {
        var gr = groups[i];
        var mem = g.cells.filter(function (c) { return c.r > b.r && c.c === b.c && /^([○◯oO0ㅇ]+직위|직위,?성명)$/.test(norm(c.text)); })[0];
        if (!gr) { overwrite(sec, b.tc, ' '); if (mem) overwrite(sec, mem.tc, ' '); return; }
        overwrite(sec, b.tc, gr.name + (isProj ? '' : ' (' + gr.list.length + '명)'));
        var lines = gr.list.sort(function (x, y) { return rankOf(x.pos) - rankOf(y.pos); }).map(function (x) { return line(x.name, x.pos); });
        if (mem) overwrite(sec, mem.tc, lines.join('\n'));
        report.push({ ctx: ctx, field: (isProj ? '사업수행 조직 · ' : '제안사 조직 · ') + gr.name, value: lines.join(', '), how: isProj ? '기준 데이터 · 투입팀 역할' : ((d.roster || []).length ? '기준 데이터 · 통합명부 부서' : '기준 데이터 · 투입인력 전문분야') });
      });
      if (!isProj && !(d.roster || []).length) notes.push('제안사 조직도는 통합명부를 못 읽어 투입인력의 전문분야로 묶었어요 — 실제 부서와 다르면 고쳐 주세요.');
      return true;
    }

    st.secs.forEach(function (sec) {
      desc(sec.root, 'tbl').forEach(function (tbl) {
        var g = grid(tbl), ctx = ctxCell(sec, g.cells[0].tc); tblCtx = ctx;
        var h = header(g);
        // 한 표에 여러 묶음(예: '해당분야 근무경력' 아래 '주요사업 참여 경력')이 있으면 사업명 머리글을 아래쪽까지 찾음
        if (!h || h.kinds.indexOf('pname') < 0) { var hp = header(g, 'pname', 99); if (hp && (!h || hp.r > h.r)) h = hp; }
        var has = function (k) { return !!h && h.kinds.indexOf(k) > -1; };
        curKinds = h ? h.kinds : g.cells.map(function (c) { return colKind(c.text); }).filter(String);

        /* ⓪ 일반현황 칸: 주요 연혁 · 설립년도 · 사업기간 · 인력구성 · 조직도 · 신인도 */
        if (orgFill(sec, tbl, g, ctx)) return;
        g.cells.forEach(function (c) {
          var lab = norm(unnum(c.text)), rt = g.at(c.r, c.c + c.cs);
          if (!rt || rt === c || rt.r !== c.r || hasTable(rt.tc)) return;
          var tp = String(rt.text).replace(/[\s_]/g, '');
          if (/^(주요연혁|회사연혁|연혁|주요연혁및실적)$/.test(lab) && isBlank(rt.text)) {
            var cp = (d.chist || []).filter(function (x) { return x['내용']; }).map(function (x) { return { x: x, s: textScore(w, x['분야'] + ' ' + x['내용']).s }; })
              .sort(function (a, b) { return b.s - a.s || String(b.x['연도']).localeCompare(String(a.x['연도'])); }).slice(0, 15).map(function (y) { return y.x; })
              .sort(function (a, b) { return String(b['연도']).localeCompare(String(a['연도'])); });
            if (cp.length && overwrite(sec, rt.tc, cp.map(function (x) { return x['연도'] + '  ' + x['내용'] + (x['발주기관'] ? ' (' + x['발주기관'] + ')' : ''); }).join('\n')))
              report.push({ ctx: ctx, field: '주요 연혁', value: cp.length + '줄', how: '기준 데이터 · 회사연혁' });
            return;
          }
          var est = ymd((d.co || {})['설립일']);
          if (/설립/.test(lab) && /^년월$/.test(tp) && est) { var v1 = est[0] + '년 ' + ('0' + est[1]).slice(-2) + '월'; if (overwrite(sec, rt.tc, v1)) report.push({ ctx: ctx, field: firstLine(c.text), value: v1, how: '기준 데이터 · 회사정보 설립일' }); return; }
          if (/사업기간|업력/.test(lab) && /^년월[~～]년월\(년개월\)$/.test(tp) && est) {
            var v2 = est[0] + '년 ' + ('0' + est[1]).slice(-2) + '월 ~ ' + Y + '년 ' + ('0' + (to.getMonth() + 1)).slice(-2) + '월 (' + spanTxt(est[0] + '.' + est[1], to) + ')';
            if (overwrite(sec, rt.tc, v2)) report.push({ ctx: ctx, field: firstLine(c.text), value: v2, how: '기준 데이터 · 설립일 ~ 작성일' }); return;
          }
          if (/인력구성|인원현황|임직원|종업원/.test(lab) && /^총?명$/.test(tp)) {
            var cnt = (d.roster || []).length || +String((d.co || {})['종업원수'] || '').replace(/\D/g, '') || 0;
            if (cnt && overwrite(sec, rt.tc, '총 ' + cnt + ' 명')) report.push({ ctx: ctx, field: firstLine(c.text), value: '총 ' + cnt + ' 명', how: (d.roster || []).length ? '기준 데이터 · 통합명부 재직자 수' : '기준 데이터 · 회사정보 종업원수' });
          }
        });
        if (g.cells.some(function (c) { return /^처분(사유|일시|기간|내용)/.test(norm(c.text)); }) && /해당\s*(사항이?\s*)?없/.test(tableNotes(tbl))) {
          var hr0 = Math.max.apply(null, g.cells.filter(function (c) { return /^처분/.test(norm(c.text)); }).map(function (c) { return c.r + c.rs - 1; }));
          var first = g.cells.filter(function (c) { return c.r === hr0 + 1 && isBlank(c.text) && !hasTable(c.tc); }).sort(function (a, b) { return a.c - b.c; })[0];
          if (first && overwrite(sec, first.tc, '해당 없음')) { report.push({ ctx: ctx, field: '신인도', value: '해당 없음', how: '기준 데이터 · 처분 이력이 있으면 고쳐 주세요' }); notes.push('신인도 확인서에 「해당 없음」을 넣었어요 — 지체상금 · 제재 처분 이력이 있으면 고쳐 주세요.'); }
          return;
        }

        /* 이미 내용이 적힌 본문 표(예: '과업명 | 시기' 추진 일정표)는 서식이 아니므로 목록을 채우지 않음 */
        if (h && !personLab(g) && filledTable(g, h)) return;

        /* ① 개인 이력서 서식 (성명 · 생년월일 … 항목 이름 옆 빈칸) */
        var nameLab = personLab(g);
        if (nameLab) {
          personPtr++; curPerson = team[personPtr] || null; personCtx = ctx;
          if (!curPerson) { if (team.length) extra++; return; }
          var pinfo = staffBy(curPerson.x.name), ps0 = pinfo.s, pr0 = pinfo.r;
          var school = String(ps0['최종학교'] || pr0['최종학력-학교'] || '').trim(), major = String(ps0['전공'] || pr0['최종학력-전공'] || '').trim();
          var grad = String(ps0['졸업년월'] || pr0['최종학력-졸업년월'] || '').trim();
          // 칸 안에 항목 이름이 인쇄된 학력 칸: '○○ 학교 ○○ 전공' · '○○대학교 ○○전공(졸업연월)' / '○○대학원 ○○전공( )' · '졸업일자 :'
          var eduCells = g.cells.filter(function (c) { return /^(대학교|대학원|학교)전공(\(\))?$/.test(String(c.text || '').replace(/\s+/g, '')); });
          var grad2 = /대학원/.test(school) || /석사|박사/.test(String(ps0['최종학위/자격'] || pr0['최종학력-학위'] || ''));
          var eduTo = eduCells.filter(function (c) { return /^대학원/.test(String(c.text).replace(/\s+/g, '')); })[0];
          eduTo = grad2 && eduTo ? eduTo : (eduCells.filter(function (c) { return !/^대학원/.test(String(c.text).replace(/\s+/g, '')); })[0] || eduTo);
          g.cells.forEach(function (c) {
            var tn = String(c.text || '').replace(/\s+/g, '');
            if (c === eduTo && (school || major)) {
              var sv = (school ? (/학교$|대학$|대학원$|원$/.test(school) ? school : school + ' 학교') : '') + (major ? '   ' + major + (/전공$/.test(major) ? '' : ' 전공') : '')
                + (/\(\)$/.test(tn) && grad ? ' (' + dot(grad) + ')' : '');
              if (overwrite(sec, c.tc, sv.trim())) report.push({ ctx: ctx, field: curPerson.x.name + ' · 학력', value: sv.trim(), how: '기준 데이터 · 투입인력' });
            } else if (/^졸업(일자|년월|연월|년도|일)?[:：]?$/.test(tn) && grad) {
              var gv = String(c.text).replace(/\s+$/, '').replace(/[:：]?$/, function (m) { return (m || ' :') + ' '; }) + dot(grad);
              if (overwrite(sec, c.tc, gv.trim())) report.push({ ctx: ctx, field: curPerson.x.name + ' · 졸업일자', value: dot(grad), how: '기준 데이터 · 투입인력' });
            }
          });
          g = grid(tbl);
          g.cells.forEach(function (c) {
            var k = colKind(c.text); if (!k || ['pname', 'client', 'amount', 'year', 'content', 'no', 'company'].indexOf(k) > -1) return;
            var rt = g.at(c.r, c.c + c.cs); if (!rt || rt === c || colKind(rt.text)) return;
            put(sec, tbl, rt.r, rt.c, personVal(curPerson, k, c.text), curPerson.x.name + ' · ' + firstLine(c.text).trim(), '기준 데이터 · 개인 이력');
          });
          h = header(g, 'pname', 99);           // 같은 표 안에 경력 목록이 있으면 아래로 계속
          if (!h) return;
          has = function (k) { return h.kinds.indexOf(k) > -1; };
        }
        if (!h) return;

        /* ② 참여인력 총괄표 */
        if (has('name') && h.kinds.filter(function (k) { return STAFF_KINDS.indexOf(k) > -1; }).length >= 2 && !has('pname')) {
          if (!team.length) return;
          grow(sec, tbl, g, h, team.length, '참여인력');
          g = grid(tbl);
          var rows = dataRows(g, h), nameCol = h.cols.filter(function (x) { return x.kind === 'name'; })[0];
          var roleCol = h.cols.filter(function (x) { return x.kind === 'role'; })[0];
          var queue = team.filter(function (t) { return !t.pm; }), pmUsed = false, seq = 0, lastLabel = '';
          rows.forEach(function (row) {
            var nc = g.at(row.r, nameCol.c); if (!nc || nc.r !== row.r || !isBlank(nc.text)) return;
            var label = '';
            if (roleCol) { var rc = g.at(row.r, roleCol.c); if (rc && !isBlank(rc.text)) label = rc.text; }
            if (!label) { var c0 = g.at(row.r, 0); if (c0 && c0 !== nc && !isBlank(c0.text) && !/^\d+$/.test(c0.text.trim())) label = c0.text; }
            // 비고 칸 등에 미리 인쇄된 '대표자' · '책임자(PM)' · '참여인력' 같은 줄 이름
            var rowTag = g.cells.filter(function (c) { return c.r === row.r && c !== nc && !isBlank(c.text) && !/[▢□☐○]/.test(c.text) && norm(c.text).length <= 12; }).map(function (c) { return norm(c.text); }).join(' ');
            var t;
            var ceoN = String((d.co || {})['대표자'] || '');
            if (/대표자|대표이사/.test(rowTag + ' ' + norm(label)) && ceoN) t = { x: { name: ceoN, role: '대표자', field: '', duty: '' }, ceo: true };
            else if (!pmUsed && (/총괄|책임자|PM|사업책임/.test(label + ' ' + rowTag) || !label && !/참여/.test(rowTag))) { t = team[0]; pmUsed = true; }
            else t = queue.shift();
            if (!t) return;
            seq++;
            if (label && !/총괄|책임자|PM|사업책임/.test(label)) lastLabel = label;
            else if (!label && !t.pm && lastLabel && roleCol) put(sec, tbl, row.r, roleCol.c, firstLine(lastLabel), t.x.name + ' · ' + firstLine(roleCol.text).trim(), '기준 데이터 · 참여인력');
            h.cols.forEach(function (col) {
              if (col.kind === 'no') return put(sec, tbl, row.r, col.c, String(seq), '순번', '기준 데이터 · 참여인력');
              var pc = g.at(row.r, col.c), pv = personVal(t, col.kind, col.text);
              put(sec, tbl, row.r, col.c, col.kind === 'name' ? pv : shortTo(pv, pc && pc.tc), t.x.name + ' · ' + firstLine(col.text).trim(), '기준 데이터 · 참여인력');
            });
          });
          return;
        }

        /* ③ 사업 목록 표: 개인 경력 또는 회사 수행실적 */
        if (has('pname') && (has('period') || has('client') || has('amount') || has('duty') || has('year'))) {
          var isCareer = !has('amount') && curPerson && (nameLab || ctx === personCtx || /경력|이력/.test(ctx));
          if (isCareer) {
            var cy = limitYears(tableNotes(tbl));
            var hs = (d.hist || []).filter(function (x) { return x['성명'] === curPerson.x.name && x['구분'] === '사업수행' && (!cy || +String(x['종료'] || x['시작']).slice(0, 4) >= Y - cy); })
              .map(function (x) { return { x: x, s: textScore(w, x['내용'] + ' ' + x['세부내용']).s }; })
              .sort(function (a, b) { return b.s - a.s || String(b.x['시작']).localeCompare(String(a.x['시작'])); });
            // 같은 표 위쪽 '해당분야 근무경력' 묶음(회사명 | 근무기간 | 담당업무): 제안사 근무 한 줄
            var hc = (function () {
              var rows = {}; g.cells.forEach(function (c) { if (c.r < h.r) (rows[c.r] = rows[c.r] || []).push(c); });
              var rr = Object.keys(rows).map(Number).filter(function (r) { return rows[r].some(function (c) { return colKind(c.text) === 'company'; }) && rows[r].some(function (c) { return /tenure|period/.test(colKind(c.text) || ''); }); })[0];
              return rr == null ? null : rows[rr];
            })();
            if (hc) {
              var ps1 = staffBy(curPerson.x.name).s, row1 = Math.max.apply(null, hc.map(function (c) { return c.r + c.rs - 1; })) + 1;
              hc.forEach(function (col) {
                var k = colKind(col.text);
                var v = k === 'company' ? ((d.co && d.co['상호']) || '') : (k === 'tenure' || k === 'period') ? (ps1['입사일'] ? dot(ps1['입사일']) + ' ~ 현재' : '')
                  : k === 'duty' ? [personVal(curPerson, 'pos'), curPerson.x.duty || curPerson.x.field || ''].filter(String).join(' / ') : '';
                put(sec, tbl, row1, col.c, v, curPerson.x.name + ' 근무경력 · ' + firstLine(col.text).trim(), '기준 데이터 · 투입인력');
              });
            }
            var free0 = dataRows(g, h).filter(function (x) { return x.blanks; }).length;
            var want = Math.min(hs.length, Math.max(free0, 8));   // 주요사업 경력은 5건 이상(자료가 있으면 8건까지)
            grow(sec, tbl, g, h, want, curPerson.x.name + ' 경력');
            g = grid(tbl);
            var pick = hs.slice(0, Math.max(want, 0)).map(function (y) { return y.x; }).sort(function (a, b) { return String(b['시작']).localeCompare(String(a['시작'])); });
            if (hs.length && hs.length < 5) notes.push(curPerson.x.name + '님 사업수행 이력이 ' + hs.length + '건뿐이라 경력 표에 ' + hs.length + '건만 넣었어요 — 「인력이력」에 더 넣으면 5건 이상 채워요.');
            if (!hs.length) notes.push(curPerson.x.name + '님 사업수행 이력이 ' + (cy ? '최근 ' + cy + '년 안에 ' : '') + '없어 경력 표를 비웠어요 — 기준 데이터의 「인력이력」에 추가해 주세요.');
            dataRows(g, h).filter(function (x) { return x.blanks; }).forEach(function (row, i) {
              var x = pick[i]; if (!x) return;
              h.cols.forEach(function (col) {
                var v = col.kind === 'no' ? String(i + 1) : col.kind === 'pname' ? x['내용'] : col.kind === 'client' ? x['발주처'] : col.kind === 'period' ? [dot(x['시작']), dot(x['종료'])].filter(String).join(' ~ ')
                  : col.kind === 'company' ? ((d.co && d.co['상호']) || '') : col.kind === 'duty' || col.kind === 'role' ? (x['담당업무'] || '') + (/직위/.test(norm(col.text)) && personVal(curPerson, 'pos') ? ' / ' + personVal(curPerson, 'pos') : '') : col.kind === 'content' ? x['세부내용'] : col.kind === 'year' ? String(x['시작']).slice(0, 4) : '';
                put(sec, tbl, row.r, col.c, v, curPerson.x.name + ' 경력 · ' + firstLine(col.text).trim(), '기준 데이터 · 개인 이력');
              });
            });
            return;
          }
          // 회사 수행실적
          var nt = tableNotes(tbl), yrs = limitYears(nt + ' ' + ctx);
          var unit = unitOf(h.cols.filter(function (x) { return x.kind === 'amount'; }).map(function (x) { return x.text; }).join('')) || ((nt + ' ' + ctx).replace(/\s/g, '').match(/단위[^가-힣]{0,3}(백만원|천원|원)/) || [])[1] || '원';
          var ntn = (nt + ' ' + ctx).replace(/\s/g, '');
          var minAmt = (function () { var m = ntn.match(/(\d+)억원?이상/); if (m) return +m[1] * 1e8; m = ntn.match(/(\d+)천만원이상/); if (m) return +m[1] * 1e7; m = ntn.match(/([\d,]+)백만원이상/); return m ? +m[1].replace(/,/g, '') * 1e6 : 0; })();
          var mustDone = /완료|준공/.test(ntn);
          var pool = (d.perf || []).filter(function (x) {
            if (!x['과업명'] || used.perf[x['과업명']]) return false;
            if (minAmt && (perfAmt(x['금액']).total || 0) < minAmt) return false;
            if (mustDone) { var ds = String(x['계약기간'] || '').match(/(20\d{2})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})/g); var e = ds && ymd(ds[ds.length - 1]); if (!e || new Date(e[0], e[1] - 1, e[2]) >= to) return false; }
            if (/발급\s*불가|실적발급불가/.test(x['실적증명 발급 상태'] || '')) return false;
            if (yrs && +x['연도'] && +x['연도'] < Y - yrs) return false;
            return true;
          }).map(function (x) { return { x: x, s: textScore(w, x['과업명'] + ' ' + x['용역 개요']).s }; })
            .sort(function (a, b) { return b.s - a.s || (+b.x['연도'] || 0) - (+a.x['연도'] || 0); });
          // [INTLAS] 유사실적: 제안요청서의 유사용역 기준으로 AI가 고른 실적(d.perfPick, 순번 목록)만, 고른 순서대로.
          // 키워드 점수로 빈 행을 채우지 않는다(김신우: "단순 키워드로 추가하지 않음").
          var picked = Array.isArray(d.perfPick) && d.perfPick.length ? d.perfPick.map(String) : null;
          if (picked) pool = pool.filter(function (y) { return picked.indexOf(String(y.x['순번'])) > -1; })
            .sort(function (a, b) { return picked.indexOf(String(a.x['순번'])) - picked.indexOf(String(b.x['순번'])); });
          var seenN = {}; pool = pool.filter(function (y) { if (seenN[y.x['과업명']]) return false; seenN[y.x['과업명']] = 1; return true; });
          var freeP = dataRows(g, h).filter(function (x) { return x.blanks; }).length;
          var wantP = Math.min(pool.length, picked ? Math.max(freeP, pool.length) : (freeP >= 3 ? freeP : 5));
          // 서식에 빈 줄이 넉넉하면(5줄 이상) 행을 늘리지 않음 — 늘리면 표 아래 유의사항이 다음 쪽으로 밀림
          if (picked && freeP >= 5 && wantP > freeP) { notes.push('유사실적 ' + wantP + '건 중 서식 빈 줄 ' + freeP + '개만 넣었어요 — 더 넣으려면 한글에서 행을 추가해 주세요.'); wantP = freeP; }
          grow(sec, tbl, g, h, wantP, '수행실적');
          g = grid(tbl);
          var chosen = pool.slice(0, wantP).map(function (y) { return y.x; }).sort(function (a, b) { return (+b['연도'] || 0) - (+a['연도'] || 0); });
          dataRows(g, h).filter(function (x) { return x.blanks; }).forEach(function (row, i) {
            var x = chosen[i]; if (!x) return;
            used.perf[x['과업명']] = 1;
            h.cols.forEach(function (col) {
              var ov = String(x['용역 개요'] || ''); if (/^(공란|확인 불가)$/.test(ov.trim())) ov = '';
              var v = col.kind === 'no' ? String(i + 1) : col.kind === 'pname' ? x['과업명'] : col.kind === 'client' ? String(x['발급기관'] || '').replace(/\s+/g, ' ').trim()
                : col.kind === 'period' ? (x['계약기간'] || x['계약일자'] || '').replace(/\s+/g, ' ').trim() : col.kind === 'amount' ? (has('joint') ? divMoney(perfAmt(x['금액']).total, unitOf(col.text) || unit) : perfMoney(x['금액'], unitOf(col.text) || unit))
                  : col.kind === 'joint' ? (function (a) { return a.share && a.total && a.share < a.total ? '공동수행 (인트윈 지분 ' + Math.round(a.share / a.total * 100) + '%)' : '-'; })(perfAmt(x['금액']))
                  : col.kind === 'year' ? x['연도'] : col.kind === 'content' ? ov.replace(/\s+/g, ' ').slice(0, 120) : '';
              if (col.kind === 'content') { var vc = g.at(row.r, col.c); if (vc && vc.r === row.r) v = cutTo(v, vc.tc); }
              put(sec, tbl, row.r, col.c, v, '실적 · ' + firstLine(col.text).trim(), '기준 데이터 · 수행실적');
            });
          });
          var amtCol = h.cols.filter(function (x) { return x.kind === 'amount'; })[0];
          if (amtCol && chosen.length) {
            g = grid(tbl);
            var sumRow = g.cells.filter(function (c) { return c.r > h.r && /^(합계|총계|계|합 계)$/.test(String(c.text).trim()); })[0];
            if (sumRow) {
              var u = unitOf(amtCol.text) || unit, tot = 0;
              chosen.forEach(function (x) { tot += +String(perfMoney(x['금액'], u)).replace(/,/g, '') || 0; });
              put(sec, tbl, sumRow.r, amtCol.c, tot.toLocaleString('ko-KR'), '실적 · 합계', '기준 데이터 · 수행실적');
            }
          }
          g = grid(tbl);
          g.cells.forEach(function (c) { if (c.r > h.r && /^_*건$/.test(String(c.text).replace(/[\s_]/g, '')) && chosen.length) { if (overwrite(sec, c.tc, chosen.length + ' 건')) report.push({ ctx: ctx, field: '실적 · 누계', value: chosen.length + ' 건', how: '기준 데이터 · 수행실적' }); } });
          if (has('joint') && chosen.some(function (x) { var a = perfAmt(x['금액']); return a.share && a.total && a.share < a.total; })) notes.push('공동수행 실적은 지분율만 넣었어요 — 함께 수행한 회사 상호를 「공동프로젝트」 칸에 직접 적어 주세요.');
          if (minAmt || mustDone) notes.push('수행실적은 ' + [minAmt ? (minAmt / 1e8) + '억원 이상' : '', mustDone ? '완료된 사업' : '', yrs ? '최근 ' + yrs + '년' : ''].filter(String).join(' · ') + ' 조건으로 ' + chosen.length + '건 골랐어요.');
          if (picked) notes.push('수행실적 표에 제안요청서의 유사용역 기준에 맞는 실적 ' + chosen.length + '건만 넣었어요' + (yrs ? ' (최근 ' + yrs + '년 조건 적용)' : '') + ' — 키워드만 겹치는 실적은 넣지 않았어요.');
          else if (pool.length > wantP) notes.push('수행실적 표에 관련 높은 순으로 ' + wantP + '건 넣었어요 (후보 ' + pool.length + '건' + (yrs ? ', 최근 ' + yrs + '년 조건 적용' : '') + ') — 유사실적 판단(AI)을 쓰지 않아 키워드 기준으로 골랐으니 꼭 확인해 주세요.');
          return;
        }

        /* ④ 회사 연혁 표 (연도 + 내용) */
        if (has('year') && has('content') && !has('name') && !has('pname')) {
          var cpool = (d.chist || []).filter(function (x) { return x['내용'] && !used.chist[x['내용']]; })
            .map(function (x) { return { x: x, s: textScore(w, x['분야'] + ' ' + x['내용']).s }; })
            .sort(function (a, b) { return b.s - a.s || String(b.x['연도']).localeCompare(String(a.x['연도'])); });
          var freeC = dataRows(g, h).filter(function (x) { return x.blanks; }).length;
          var wantC = Math.min(cpool.length, freeC >= 4 ? freeC : 8);
          grow(sec, tbl, g, h, wantC, '연혁');
          g = grid(tbl);
          var ch = cpool.slice(0, wantC).map(function (y) { return y.x; }).sort(function (a, b) { return String(b['연도']).localeCompare(String(a['연도'])); });
          var hasClient = has('client');
          dataRows(g, h).filter(function (x) { return x.blanks; }).forEach(function (row, i) {
            var x = ch[i]; if (!x) return;
            used.chist[x['내용']] = 1;
            h.cols.forEach(function (col) {
              var v = col.kind === 'year' ? x['연도'] : col.kind === 'content' ? x['내용'] + (!hasClient && x['발주기관'] ? ' (' + x['발주기관'] + ')' : '') : col.kind === 'client' ? x['발주기관'] : col.kind === 'no' ? String(i + 1) : '';
              put(sec, tbl, row.r, col.c, v, '연혁 · ' + firstLine(col.text).trim(), '기준 데이터 · 회사연혁');
            });
          });
        }
      });
    });
    if (extra) notes.push('개인 이력 서식이 투입팀(' + team.length + '명)보다 ' + extra + '개 많아요 — 남는 서식은 비웠어요.');
    if (team.length && personPtr + 1 > 0 && personPtr + 1 < team.length) notes.push('개인 이력 서식은 ' + (personPtr + 1) + '명분만 있어 앞에서부터 채웠어요 (투입팀 ' + team.length + '명).');
    return { report: report, notes: notes };
  }

  /* ───── 7. 서식 다듬기: ○○○ 바꾸기 · 항목만 있는 줄 · 표지 · 조직도 · 일반현황 칸 ───── */

  /** 문단 글자를 바꿀 때 바뀐 부분만 고쳐서 글자 모양(굵게 등)을 최대한 유지 */
  function editP(p, fn) {
    var ts = ownTs(p); if (!ts.length) return false;
    var old = ts.map(function (t) { return t.textContent; }).join(''), nw = fn(old);
    if (nw == null || nw === old) return false;
    var a = 0; while (a < old.length && a < nw.length && old[a] === nw[a]) a++;
    var b = 0; while (b < old.length - a && b < nw.length - a && old[old.length - 1 - b] === nw[nw.length - 1 - b]) b++;
    var oe = old.length - b, ins = nw.slice(a, nw.length - b);
    var starts = [], pos = 0; ts.forEach(function (t) { starts.push(pos); pos += t.textContent.length; });
    var idx = ts.length - 1;
    for (var i = 0; i < ts.length; i++) if (a < starts[i] + ts[i].textContent.length) { idx = i; break; }
    ts.forEach(function (t, i) {
      var s = t.textContent, st0 = starts[i], en = st0 + s.length;
      if (i === idx) {
        var right = oe < en ? s.slice(Math.max(oe, a) - st0) : '';
        t.textContent = s.slice(0, Math.max(0, a - st0)) + ins + right;
      } else {
        var cs = Math.max(a, st0), ce = Math.min(oe, en);
        if (ce > cs) t.textContent = s.slice(0, cs - st0) + s.slice(ce - st0);
      }
    });
    dropLayout(p);
    return true;
  }
  function clearCell(tc) { cellPs(tc).forEach(function (p) { ownTs(p).forEach(function (t) { t.textContent = ''; }); }); }
  /** 안내 글자(○○부문 · 000(직위) · 년 월 …)가 있던 칸을 값으로 바꿈 */
  function overwrite(sec, tc, v) {
    var ref = charPrOf(tc); clearCell(tc);
    var ok = setCellLines(sec.doc, tc, String(v), ref);
    if (ok) sec.changed = true;
    return ok;
  }
  function inBox(p) {
    // 표 칸 안 문단이면: 1×1 상자 표이거나, 문단이 여러 개인 본문형 칸일 때만 '항목만 있는 줄'로 봄
    var tc = p.parentNode; while (tc && tc.localName !== 'tc' && tc.localName !== 'sec') tc = tc.parentNode;
    if (!tc || tc.localName !== 'tc') return true;
    var tbl = tc.parentNode; while (tbl && tbl.localName !== 'tbl') tbl = tbl.parentNode;
    if (tbl && tbl.getAttribute('rowCnt') === '1' && tbl.getAttribute('colCnt') === '1') return true;
    return cellPs(tc).length >= 3;
  }
  var RANK = ['대표이사', '대표', '부사장', '전무', '상무', '이사', '본부장', '실장', '센터장', '부장', '차장', '팀장', '과장', '파트장', '책임', '선임매니저', '대리', '매니저', '주임', '사원', '연구원', '인턴'];
  function rankOf(pos) { var i = RANK.indexOf(String(pos || '').trim()); return i < 0 ? 50 : i; }

  /** 개인 이력 서식인지: '성명' 옆이 빈칸 + 직책 · 학력 · 경력 같은 항목이 2개 이상 */
  function personLab(g) {
    var lab = g.cells.filter(function (c) {
      if (colKind(c.text) !== 'name') return false;
      var rt = g.at(c.r, c.c + c.cs); return rt && rt !== c && isBlank(rt.text) && !colKind(rt.text);
    })[0];
    if (!lab) return null;
    var ks = {}; g.cells.forEach(function (c) { var k = colKind(c.text); if (k) ks[k] = 1; });
    var n = ['pos', 'edu', 'career', 'cert', 'grade', 'age', 'mainc', 'major', 'degree', 'tenure', 'duty'].filter(function (k) { return ks[k]; }).length;
    return n >= 2 ? lab : null;
  }

  /** 참여인력 이력 서식이 팀 인원보다 적으면 서식(제목 · 표 · 유의사항)을 통째로 복사해 붙임 */
  function cloneForms(st, n) {
    var found = [];
    st.secs.forEach(function (sec) { desc(sec.root, 'tbl').forEach(function (tbl) { if (personLab(grid(tbl))) found.push({ sec: sec, tbl: tbl }); }); });
    if (!found.length || found.length >= n) return { added: 0, found: found.length };
    var last = found[found.length - 1], sec = last.sec, top = last.tbl;
    while (top.parentNode && top.parentNode !== sec.root) top = top.parentNode;
    if (top.parentNode !== sec.root) return { added: 0, found: found.length };
    var isTitle = function (tx) { return /^[\[<【(〔]?\s*(별지|서식|별첨|양식)/.test(tx); };
    // 서식 하나가 표 여러 개로 나뉜 경우(예: 인적사항 표 + 경력 표 + 작성 유의사항 표) 뒤따르는 표도 같은 서식으로 봄
    var tailTbl = function (tb) {
      var g = grid(tb); if (personLab(g)) return false;
      var ks = {}; g.cells.forEach(function (c) { var k = colKind(c.text); if (k) ks[k] = 1; });
      if (ks.pname && !ks.amount && (ks.period || ks.client || ks.duty || ks.role || ks.year)) return true;          // 경력 · 사업 목록 표
      var tx = g.cells.map(function (c) { return c.text; }).join(' ').trim();
      return tb.getAttribute('rowCnt') === '1' && !isTitle(tx) && /^(\d+\s*[.)]|※|\*|주\s*[)）:]|[-○ㅇ·])/.test(tx);   // 유의사항 상자
    };
    // 앞쪽: '[서식 제22호]' · '참여인력 이력사항' 같은 제목 줄
    var start = top, cand = top, k = 0, gotTitle = false;
    for (var prev = top.previousElementSibling; prev && k < 4; prev = prev.previousElementSibling, k++) {
      if (prev.localName !== 'p' || desc(prev, 'tbl').length || desc(prev, 'secPr').length) break;
      var tx = pText(prev).trim(); if (tx.length > 40) break;
      cand = prev; if (isTitle(tx)) { gotTitle = true; break; }
    }
    if (gotTitle) start = cand;
    // 뒤쪽: 표 아래 ※ 유의사항
    var end = top;
    for (var nx = top.nextElementSibling, j = 0; nx && j < 24; nx = nx.nextElementSibling, j++) {
      if (nx.localName !== 'p' || desc(nx, 'secPr').length || nx.getAttribute('pageBreak') === '1') break;
      var tbs = kids(nx, 'run').reduce(function (a, r) { return a.concat(kids(r, 'tbl')); }, []);
      if (desc(nx, 'tbl').length && (!tbs.length || !tbs.every(tailTbl))) break;
      if (!tbs.length && isTitle(pText(nx).trim())) break;
      end = nx;
    }
    var block = []; for (var x = start; ; x = x.nextElementSibling) { block.push(x); if (x === end) break; }
    var need = n - found.length, after = end;
    for (var i = 0; i < need; i++) {
      block.forEach(function (orig, bi) {
        var cp = orig.cloneNode(true);
        if (bi === 0) cp.setAttribute('pageBreak', '1');
        desc(cp, 'tbl').forEach(function (tb) { tb.setAttribute('id', String(1000000000 + Math.floor(Math.random() * 900000000))); });
        var op = [orig].concat(desc(orig, 'p')), np = [cp].concat(desc(cp, 'p'));
        op.forEach(function (o, oi) { if (np[oi] && sec.ctxOf.has(o)) sec.ctxOf.set(np[oi], sec.ctxOf.get(o)); });
        after.parentNode.insertBefore(cp, after.nextSibling); after = cp;
      });
    }
    sec.changed = true;
    return { added: need, found: found.length };
  }

  /** 서명 줄 ○○○ · 항목만 있는 줄 · 표지 날짜 · 표지 대표자 (인) */
  function textFill(st, d) {
    var co = d.co || {}, report = [];
    var CO = String(co['상호'] || ''), CEO = String(co['대표자'] || '');
    var dt = String(d.date || '').split('-');
    var LAB = [
      ['주소', /^(주소|소재지|주사무소소재지|본사소재지|영업소재지|본점소재지)$/],
      ['상호', /^(상호|업체명|회사명|상호명|법인명|업체명칭|상호또는법인명칭)$/],
      ['대표자', /^(대표자|대표자성명|대표이사|응모대표자|성명)$/],
      ['사업자등록번호', /^사업자(등록)?번호$/],
      ['법인등록번호', /^법인(등록)?번호$/],
      ['서약자', /^(서약자|확약자)$/]
    ];
    var labVal = function (k) { return k === '서약자' ? (CO + '  대표 ' + CEO).trim() : String(co[k] || '').trim(); };
    st.secs.forEach(function (sec) {
      var jv = '', lastCtx = '';
      desc(sec.root, 'p').forEach(function (p) {
        var ctx = sec.ctxOf.get(p) || '본문';
        if (ctx !== lastCtx) { lastCtx = ctx; jv = ''; }
        var isJV = /공동수급|합의각서|협정서/.test(norm(ctx));
        var tx = pText(p); if (!tx.trim()) return;
        if (isJV) { if (/공동수급체\s*대표자/.test(tx)) jv = 'rep'; else if (/구성원/.test(tx) && tx.trim().length < 20) jv = 'mem'; }

        // ① 서명 줄: '○○○회사  대표 ○○○ (서명 또는 날인)' · 'ooo 회사 대표 ooo' · '0000 회사 대표 0 0 0 (인)'
        if (!isJV && CO && /대표/.test(tx) && /(서명|날인|\(\s*인\s*\)|직인|서\s*약\s*자)/.test(tx)) {
          if (editP(p, function (s) {
            return s.replace(/(?:[○◯]{2,}|ㅇ{2,}|[oO]{3,}|0{3,})\s*(?:회사|사)(?=[\s,)]|$)/g, CO)
              .replace(/(대표(?:자|이사)?\s*[:：]?\s*)((?:[○◯ㅇ]\s?){2,4}|(?:[oO]\s?){3}|(?:0\s?){3})(?=\s|\(|$)/g, function (m, a) { return a + CEO + ' '; });
          })) { sec.changed = true; report.push({ ctx: ctx, field: '서명 줄', value: pText(p).trim(), how: '기준 데이터 · ○○○ 바꾸기' }); return; }
        }
        // ② 표지 날짜 '2026.   .'
        var dm = tx.match(/^\s*(20\d{2})\s*\.\s+\.\s*$/);
        if (dm && dt.length >= 2) {
          if (editP(p, function (s) { return s.replace(/(20\d{2})\s*\.\s+\.\s*$/, dt[0] + '. ' + (+dt[1]) + '.'); })) { sec.changed = true; report.push({ ctx: ctx, field: '표지 날짜', value: dt[0] + '. ' + (+dt[1]) + '.', how: '기준 데이터 · 작성일자' }); }
          return;
        }
        // ③ '주  소' · '상  호' · '대표자      (인)' · '서 약 자      인(사용인감)'처럼 항목 이름만 있는 줄
        if (isJV && jv !== 'rep') return;
        if (!inBox(p)) return;
        var m = tx.match(/^(\s*)([^\s:：(][^:：(]{0,14}?)(\s*[:：]?)\s*(\(\s*인\s*\)|인\s*\([^)]*\)|\(\s*서명[^)]*\)|\(\s*직인\s*\))?\s*$/);
        if (!m) return;
        var nl = norm(m[2]), key = null;
        LAB.forEach(function (L) { if (!key && L[1].test(nl)) key = L[0]; });
        if (!key || (nl === '성명' && !isJV)) return;
        var v = labVal(key); if (!v) return;
        var line = m[1] + m[2] + (m[3].trim() ? m[3] + ' ' : '    ') + v + (m[4] ? '      ' + m[4].trim() : '');
        if (editP(p, function () { return line; })) { sec.changed = true; report.push({ ctx: ctx, field: m[2].replace(/\s+/g, ' '), value: v, how: '기준 데이터 · 항목만 있는 줄' }); }
      });
      // ④ 표지 · 서명 칸: 머리글 '대표자' 아래 '(인)'만 있는 칸
      desc(sec.root, 'tbl').forEach(function (tbl) {
        var g = grid(tbl);
        // 위임장 등: 왼쪽 묶음 칸이 '응모 대표자' · '신청인'인 줄의 성명 · 생년월일 · 주소 · 업체명 · 연락처
        g.cells.forEach(function (c) {
          var grp = g.cells.filter(function (x) { return x.c + x.cs <= c.c && x.r <= c.r && c.r < x.r + x.rs && x.rs > 1; }).sort(function (a, b) { return b.c - a.c; })[0];
          if (!grp || !/^(응모)?대표자$|^신청인$|^제안자$|^위임자$/.test(norm(grp.text))) return;
          var lab = norm(c.text), rt = g.at(c.r, c.c + c.cs);
          if (!rt || rt === c || !isBlank(rt.text) || hasTable(rt.tc)) return;
          var ceoS = (d.staff || []).filter(function (x) { return x['성명'] === CEO; })[0] || {};
          var v = /^성명$/.test(lab) ? CEO : /^생년월일$/.test(lab) ? String(co['대표자 생년월일'] || ceoS['생년월일'] || '') : /^(주소|소재지)$/.test(lab) ? String(co['주소'] || '')
            : /^(업체명|상호|회사명)$/.test(lab) ? CO : /^(연락처|전화|전화번호)$/.test(lab) ? String(co['전화번호'] || '') : '';
          if (v && overwrite(sec, rt.tc, v)) report.push({ ctx: ctxCell(sec, c.tc), field: norm(grp.text) + ' · ' + firstLine(c.text), value: v, how: '기준 데이터 · 회사정보' });
        });
        g.cells.forEach(function (c) {
          if (!/^\(\s*인\s*\)$/.test(String(c.text).trim()) || !CEO) return;
          var up = g.at(c.r - 1, c.c); if (!up || up === c || !/^대표자?$/.test(norm(up.text))) return;
          var p = cellPs(c.tc)[0];
          if (p && editP(p, function (s) { return s.replace(/^\s*(\(\s*인\s*\))/, CEO + '          $1'); })) { sec.changed = true; report.push({ ctx: ctxCell(sec, c.tc), field: '표지 대표자', value: CEO, how: '기준 데이터 · 표지' }); }
        });
      });
    });
    return { report: report };
  }

  /* ───── 5. 저장 ───── */
  /* ───── 칸 맞춤: 채운 글이 칸보다 길면 글자 크기를 줄여 원래 표 높이 안에 들어가게 함 ─────
     칸이 늘어나면 표가 한 쪽을 넘어 다음 쪽으로 통째로 밀리고 서식 제목만 빈 쪽에 남는다(레이아웃 깨짐).
     채운 칸은 줄 배치 정보(linesegarray)가 지워져 있으므로 그것으로 알아본다. 원래 칸은 건드리지 않는다. */
  var FIT_MIN = 0.6, FIT_MIN_HEIGHT = 600; // 최소 60% · 6pt
  function charW(ch) {
    var c = ch.charCodeAt(0);
    // 한글 글꼴마다 영문·숫자 폭이 달라 넉넉하게 잡음 (모자라게 잡으면 한 줄이 두 줄이 되어 쪽이 밀림)
    if (ch === ' ' || ch === '\t') return 0.36;
    if (c < 0x80) return /[0-9]/.test(ch) ? 0.62 : /[A-Z]/.test(ch) ? 0.72 : /[a-z]/.test(ch) ? 0.58 : 0.5;
    if (c >= 0x2010 && c <= 0x206f) return 0.6; // 문장부호
    return 1.04;
  }
  /** 문단 하나가 폭(width, 글자높이 단위)에서 몇 줄이 되는지 (어절 단위 줄바꿈) */
  function linesOf(text, width) {
    if (!text) return 1;
    width = Math.max(1, width || 0);   // 폭이 0 이하면 무한 반복이 되므로 최소 한 글자
    var lines = 1, x = 0;
    String(text).split(/( )/).forEach(function (w) {
      if (!w) return;
      var ww = 0; for (var i = 0; i < w.length; i++) ww += charW(w[i]);
      if (w === ' ') { if (x > 0) x += ww; return; }
      if (x > 0 && x + ww > width) { lines++; x = 0; }
      if (ww > width) { var k = Math.ceil(ww / width) - 1; lines += k; ww -= k * width; } // 한 어절이 한 줄보다 길면 글자 단위로 끊김
      x += ww;
    });
    return lines;
  }
  function fitCells(st) {
    var hpath = 'Contents/header.xml'; if (!st.zip[hpath]) return 0;
    var hx = strFromU8(st.zip[hpath]);
    var cps = {}, maxId = -1, re = /<hh:charPr\b[^>]*\bid="(\d+)"[\s\S]*?<\/hh:charPr>/g, m;
    while ((m = re.exec(hx))) {
      var x = m[0], ratio = +((x.match(/<hh:ratio\b[^>]*\bhangul="(\d+)"/) || [])[1] || 100), sp = +((x.match(/<hh:spacing\b[^>]*\bhangul="(-?\d+)"/) || [])[1] || 0);
      cps[m[1]] = { xml: x, h: +((x.match(/\bheight="(\d+)"/) || [])[1] || 1000), k: (ratio / 100) * (1 + sp / 100),
        deco: /<hh:bold\s*\/>|<hh:italic\s*\/>/.test(x) || /<hh:underline\b[^>]*\btype="(?!NONE)[A-Z_]+"/.test(x) };
      maxId = Math.max(maxId, +m[1]);
    }
    var pps = {}, maxPp = -1; re = /<hh:paraPr\b[^>]*\bid="(\d+)"[\s\S]*?<\/hh:paraPr>/g;
    while ((m = re.exec(hx))) {
      var ls = m[0].match(/<hh:lineSpacing\b[^>]*type="PERCENT"[^>]*value="(\d+)"/);
      var ml = m[0].match(/<hc:left\b[^>]*value="(-?\d+)"/), mr = m[0].match(/<hc:right\b[^>]*value="(-?\d+)"/), mi = m[0].match(/<hc:intent\b[^>]*value="(-?\d+)"/);
      var ind = mi ? +mi[1] : 0;
      // 첫 줄 들여쓰기(+)는 첫 줄 폭을, 내어쓰기(-)는 둘째 줄부터의 폭을 줄인다 → 넉넉히 양쪽 다 빼고 계산
      var lr = (ml ? Math.max(0, +ml[1]) : 0) + (mr ? Math.max(0, +mr[1]) : 0);
      pps[m[1]] = { xml: m[0], ind: ind, lr: lr, ls: ls ? +ls[1] : 160, side: lr + Math.abs(ind) };
      maxPp = Math.max(maxPp, +m[1]);
    }
    var madeP = {}, addedP = [];
    function noIndent(id) { // 글을 넣은 칸의 첫 줄 들여쓰기 없애기 (빈 서식에 남은 들여쓰기 때문에 전화번호 같은 짧은 값도 두 줄이 됨)
      if (madeP[id]) return madeP[id];
      var q = pps[id]; if (!q || q.ind <= 0) return id;
      var nid = String(++maxPp);
      addedP.push(q.xml.replace(/\bid="\d+"/, 'id="' + nid + '"').replace(/(<hc:intent\b[^>]*value=")-?\d+"/g, '$10"'));
      pps[nid] = { xml: '', ind: 0, lr: q.lr, ls: q.ls, side: q.lr };
      return (madeP[id] = nid);
    }
    var made = {}, added = [], count = 0;
    function derived(id, s, abs, plain) {   // s: 배율, abs: 정확한 높이(있으면 우선), plain: 굵게·기울임·밑줄 없앰
      var c = cps[id]; if (!c) return id;
      var h = Math.max(FIT_MIN_HEIGHT, Math.round(abs || c.h * s));
      plain = plain && c.deco;
      if (h === c.h && !plain) return id;
      var key = id + '@' + h + (plain ? 'p' : ''); if (made[key]) return made[key];
      var nid = String(++maxId), x = c.xml.replace(/\bid="\d+"/, 'id="' + nid + '"').replace(/\bheight="\d+"/, 'height="' + h + '"');
      if (plain) x = x.replace(/<hh:bold\s*\/>/g, '').replace(/<hh:italic\s*\/>/g, '').replace(/(<hh:underline\b[^>]*\btype=")[A-Z_]+"/, '$1NONE"');
      added.push(x);
      cps[nid] = { xml: x, h: h, k: c.k, deco: false };
      return (made[key] = nid);
    }
    // 같은 표(복사된 같은 서식 포함)에 넣은 글은 글자 크기·모양을 하나로 맞춤 — 칸마다 따로 줄이면 6pt·11pt가 섞여 보임
    var unify = [];   // { tbl, p, s }
    // 원래 한 줄이던 문단(표 칸·본문 모두): 새 글이 원래 줄 폭(horzsize)에 들어가면 원래 줄 배치를 되돌리고,
    // 조금 넘치면(75%까지) 글자를 줄여 한 줄로 맞춤 → "주 소 : …" 같은 줄이 두 줄이 되어 서식이 다음 쪽으로 밀리는 것 방지
    var docs = st.secs.map(function (x) { return x.doc; });
    DROPPED = DROPPED.filter(function (p) {
      var di = docs.indexOf(p.ownerDocument); if (di < 0) return true;   // 다른 문서 것은 남겨 둠
      var saved = SAVED_LS.get(p), segs = saved ? kids(saved, 'lineseg') : [];
      if (!p.parentNode || kids(p, 'linesegarray').length || segs.length !== 1 || isBlank(pText(p))) return false;
      if (desc(p, 'tbl').length || desc(p, 'pic').length) return false;
      var w = +segs[0].getAttribute('horzsize') || 0; if (w <= 0) return false;
      var runs = kids(p, 'run'), wid = 0;
      runs.forEach(function (run) {
        var cp = cps[run.getAttribute('charPrIDRef')] || { h: 1000, k: 1 }, t = kids(run, 't').map(function (x) { return x.textContent; }).join('');
        for (var i = 0; i < t.length; i++) wid += charW(t[i]) * cp.h * cp.k * 1.06;
      });
      var sc = wid <= w ? 1 : w / wid;
      if (sc < 0.75) return false;                       // 많이 넘치면 한글이 여러 줄로 배치 (칸 맞춤에서 처리)
      var s2 = sc < 1 ? Math.floor(sc * 20) / 20 : 1;     // 0.05 단위로 내림
      var tb = upTbl(p);
      if (tb) unify.push({ tbl: tb, p: p, s: s2 });
      else if (s2 < 1) runs.forEach(function (run) { var id = run.getAttribute('charPrIDRef'); if (id != null) run.setAttribute('charPrIDRef', derived(id, s2)); });
      if (s2 < 1) count++;
      segs[0].setAttribute('textpos', '0');
      p.appendChild(saved); st.secs[di].changed = true;
      return false;
    });
    function upTbl(n) { for (n = n && n.parentNode; n; n = n.parentNode) if (n.localName === 'tbl') return n; return null; }
    function formKey(tbl) {   // 복사된 같은 서식은 같은 열쇠: 행·열 수 + 앞쪽 원래 글자
      var fixed = [];
      desc(tbl, 'tc').some(function (tc) {
        var ps = cellPs(tc), t = ps.filter(function (p) { return kids(p, 'linesegarray').length; }).map(pText).join('').replace(/\s+/g, '');
        if (t) fixed.push(t); return fixed.length >= 4;
      });
      return tbl.getAttribute('rowCnt') + 'x' + tbl.getAttribute('colCnt') + '|' + fixed.join('|');
    }
    function applyUnify() {
      var groups = {}, keys = new Map();
      unify.forEach(function (u) {
        if (!u.p.parentNode) return;
        var k = keys.get(u.tbl); if (k == null) { k = formKey(u.tbl); keys.set(u.tbl, k); }
        (groups[k] = groups[k] || []).push(u);
      });
      Object.keys(groups).forEach(function (k) {
        var g = groups[k], runs = [];
        g.forEach(function (u) { kids(u.p, 'run').forEach(function (run) { if (run.getAttribute('charPrIDRef') != null && !isBlank(kids(run, 't').map(function (x) { return x.textContent; }).join(''))) runs.push({ run: run, s: u.s }); }); });
        if (!runs.length) return;
        // 목표 크기 = 이 서식에서 가장 작게 줄인 글자 크기 (원래 더 작은 글자는 키우지 않음)
        var target = Infinity, plainN = 0;
        runs.forEach(function (x) { var c = cps[x.run.getAttribute('charPrIDRef')] || { h: 1000 }; target = Math.min(target, Math.max(FIT_MIN_HEIGHT, Math.round(c.h * x.s))); if (!c.deco) plainN++; });
        var plain = plainN * 2 >= runs.length;   // 대부분 보통 글씨면 굵게·밑줄 섞인 것도 보통으로
        runs.forEach(function (x) {
          var id = x.run.getAttribute('charPrIDRef'), c = cps[id] || { h: 1000 };
          var nid = derived(id, 1, Math.min(c.h, target), plain);
          if (nid !== id) x.run.setAttribute('charPrIDRef', nid);
        });
      });
      st.secs.forEach(function (sec) { sec.changed = true; });
    }
    function margins(tc, tbl) {
      var cm = kids(tc, 'cellMargin')[0], im = kids(tbl, 'inMargin')[0];
      var src = tc.getAttribute('hasMargin') === '1' && cm ? cm : (im || cm);
      function g(a) { return src ? +src.getAttribute(a) || 0 : 141; }
      return { w: g('left') + g('right'), h: g('top') + g('bottom') };
    }
    function laidHeight(tc) { // 원래 칸의 실제 글 높이 (한글이 저장해 둔 줄 배치)
      var hgt = 0;
      cellPs(tc).forEach(function (p) {
        kids(p, 'linesegarray').forEach(function (a) {
          kids(a, 'lineseg').forEach(function (l) { hgt = Math.max(hgt, (+l.getAttribute('vertpos') || 0) + (+l.getAttribute('vertsize') || 0)); });
        });
      });
      return hgt;
    }
    st.secs.forEach(function (sec) {
      desc(sec.root, 'tbl').forEach(function (tbl) {
        var rows = kids(tbl, 'tr'), rowH = [], cells = [];
        rows.forEach(function (tr) {
          kids(tr, 'tc').forEach(function (tc) {
            var a = kids(tc, 'cellAddr')[0], sp = kids(tc, 'cellSpan')[0], sz = kids(tc, 'cellSz')[0];
            if (!a || !sz) return;
            var r = +a.getAttribute('rowAddr'), rs = sp ? +sp.getAttribute('rowSpan') || 1 : 1, mg = margins(tc, tbl);
            var ps = cellPs(tc), touched = ps.some(function (p) { return !kids(p, 'linesegarray').length && !isBlank(pText(p)); });
            cells.push({ tc: tc, r: r, rs: rs, sz: sz, mg: mg, touched: touched });
            if (rs === 1 && !touched) rowH[r] = Math.max(rowH[r] || 0, +sz.getAttribute('height') || 0, laidHeight(tc) + mg.h);
            else if (rs === 1) rowH[r] = Math.max(rowH[r] || 0, +sz.getAttribute('height') || 0);
          });
        });
        // 남는 높이(slack): 아무 칸도 여러 줄에 걸치지 않고, 글을 넣지 않은 행에서 칸 높이 − 실제 글 높이.
        // 글을 넣은 칸이 늘어나는 만큼 여기서 줄여 표 전체 높이를 원래대로 유지 (예: '주요연혁' 큰 빈 칸)
        var covered = {}, rowCells = {};
        cells.forEach(function (c) { for (var r = c.r; r < c.r + c.rs; r++) { if (c.rs > 1) covered[r] = 1; (rowCells[r] = rowCells[r] || []).push(c); } });
        var slack = {}, slackLeft = 0;
        Object.keys(rowCells).forEach(function (r) {
          if (covered[r]) return;
          var m = Infinity;
          rowCells[r].forEach(function (c) {
            if (c.touched || hasTable(c.tc) || desc(c.tc, 'pic').length) { m = 0; return; }
            var lh = laidHeight(c.tc); if (!lh) { m = 0; return; }
            m = Math.min(m, (+c.sz.getAttribute('height') || 0) - c.mg.h - lh);
          });
          if (m > 300 && m < Infinity) { slack[r] = Math.floor(Math.min(m * 0.9, (+rowCells[r][0].sz.getAttribute('height') || 0) * 0.3)); slackLeft += slack[r]; }
        });
        var used = 0;
        cells.forEach(function (c) {
          if (!c.touched || hasTable(c.tc)) return;
          var avail = -c.mg.h; for (var r = c.r; r < c.r + c.rs; r++) avail += rowH[r] || 0;
          avail = Math.max(avail, (+c.sz.getAttribute('height') || 0) - c.mg.h);
          var width = (+c.sz.getAttribute('width') || 0) - c.mg.w;
          if (width <= 0 || avail <= 0) return;
          var ps = cellPs(c.tc).filter(function (p) { return !desc(p, 'tbl').length && !desc(p, 'pic').length; });
          ps.forEach(function (p) { if (!kids(p, 'linesegarray').length && !isBlank(pText(p))) unify.push({ tbl: tbl, p: p, s: 1 }); });
          ps.forEach(function (p) {
            if (kids(p, 'linesegarray').length || isBlank(pText(p))) return;   // 원래 글은 그대로
            var id = p.getAttribute('paraPrIDRef'), q = pps[id] || { ind: 0, lr: 0 };
            var run = kids(p, 'run')[0], cp = cps[run && run.getAttribute('charPrIDRef')] || { h: 1000, k: 1 };
            var unit = cp.h * cp.k * 1.06, txt = pText(p);
            // 한 줄에 들어가면: 원래 줄 배치를 되돌려 한글이 칸을 다시 계산하지 않게 함
            var saved = SAVED_LS && SAVED_LS.get(p);
            if (saved && kids(saved, 'lineseg').length === 1 && linesOf(txt, (width - q.lr - Math.max(0, q.ind)) / unit) === 1) {
              var seg = kids(saved, 'lineseg')[0]; seg.setAttribute('textpos', '0');
              p.appendChild(saved); sec.changed = true; return;
            }
            // 첫 줄 들여쓰기 때문에 넘치면 들여쓰기를 없앰
            if (q.ind > 0 && linesOf(txt, (width - q.lr - q.ind) / unit) > linesOf(txt, (width - q.lr) / unit)) {
              var nid = noIndent(id);
              if (nid !== id) { p.setAttribute('paraPrIDRef', nid); sec.changed = true; }
            }
          });
          function need(s) {   // 줄마다 글자 높이 × 줄 간격(%) — 문단이 여러 개여도 문단 사이 줄 간격을 넣고, 마지막 줄만 글자 높이
            var last = 0;
            var tot = ps.reduce(function (sum, p) {
              var run = kids(p, 'run')[0], cp = cps[run && run.getAttribute('charPrIDRef')] || { h: 1000, k: 1 };
              var pp = pps[p.getAttribute('paraPrIDRef')] || { ls: 160, side: 0 }, h = Math.max(FIT_MIN_HEIGHT, cp.h * s);
              var n = linesOf(pText(p), Math.max(width * 0.3, width - pp.side) / (h * cp.k) / 1.06);
              last = h * (pp.ls - 100) / 100;
              return sum + h * n * pp.ls / 100;
            }, 0);
            return tot - Math.max(0, last);
          }
          if (need(1) <= avail * 1.02) return;
          // 한글이 실제로 그리는 높이가 추정보다 조금 큰 경우가 있어 10% 여유, 남는 높이는 80%까지만 씀
          var SAFE = 1.1, ex1 = need(1) * SAFE - avail, spare = Math.max(0, (slackLeft - used) * 0.8);
          if (ex1 <= spare) { used += ex1; sec.changed = true; return; }   // 같은 표의 남는 높이로 흡수 (글자 크기 그대로)
          if (st.diag) st.diag.push({ ctx: sec.ctxOf.get(cellPs(c.tc)[0]) || '', text: cellText(c.tc).slice(0, 80), avail: avail, need1: Math.round(need(1)), needMin: Math.round(need(FIT_MIN)), width: width });
          var s = 1, best = FIT_MIN;
          var room = avail + spare;
          for (s = 0.95; s >= FIT_MIN - 1e-9; s = Math.round((s - 0.05) * 100) / 100) { if (need(s) * SAFE <= room) { best = s; break; } }
          used += Math.max(0, Math.min(spare, need(best) * SAFE - avail));
          unify.forEach(function (u) { if (u.tbl === tbl && ps.indexOf(u.p) > -1) u.s = Math.min(u.s, best); });
          sec.changed = true; count++;
        });
        if (used > 0) {   // 남는 높이가 큰 행부터 줄임
          var left = Math.ceil(used);
          Object.keys(slack).sort(function (a, b) { return slack[b] - slack[a]; }).forEach(function (r) {
            if (left <= 0) return;
            var h0 = +rowCells[r][0].sz.getAttribute('height') || 0;
            var d = Math.min(slack[r], left, Math.floor(h0 * 0.3)); left -= d;   // 한 행은 30%까지만 줄임 (빈 행이 너무 납작해지지 않게)
            rowCells[r].forEach(function (c) { c.sz.setAttribute('height', String((+c.sz.getAttribute('height') || 0) - d)); });
          });
          var tsz = kids(tbl, 'sz')[0];
          if (tsz && tsz.getAttribute('height')) tsz.setAttribute('height', String(Math.max(0, (+tsz.getAttribute('height')) - (Math.ceil(used) - Math.max(0, left)))));
          sec.changed = true;
        }
      });
    });
    applyUnify();
    if (addedP.length) {
      hx = hx.replace(/<\/hh:paraProperties>/, addedP.join('') + '</hh:paraProperties>')
        .replace(/(<hh:paraProperties\b[^>]*itemCnt=")(\d+)"/, function (_, a, n) { return a + (+n + addedP.length) + '"'; });
      st.zip[hpath] = strToU8(hx);
    }
    if (added.length) {
      hx = hx.replace(/<\/hh:charProperties>/, added.join('') + '</hh:charProperties>')
        .replace(/(<hh:charProperties\b[^>]*itemCnt=")(\d+)"/, function (_, a, n) { return a + (+n + added.length) + '"'; });
      st.zip[hpath] = strToU8(hx);
    }
    return count;
  }

  async function save(st) {
    st.fitted = fitCells(st);
    st.secs.forEach(function (sec) {
      if (!sec.changed) return;
      var x = new XMLSerializer().serializeToString(sec.doc);
      st.zip[sec.path] = strToU8((sec.decl && !/^<\?xml/.test(x) ? sec.decl : '') + x);
    });
    // 한글이 요구하는 형식: mimetype이 ZIP 첫 항목 + 무압축(STORE), 나머지는 DEFLATE
    var out = {}, mt = st.zip.mimetype || strToU8('application/hwp+zip');
    out.mimetype = [mt, { level: 0 }];
    Object.keys(st.zip).forEach(function (k) { if (k !== 'mimetype') out[k] = [st.zip[k], { level: 6 }]; });
    return zipSync(out);
  }

  /* 예전 방식 (규칙으로만 채우고 바로 저장) */
  async function fill(file, data) {
    var st = await open(file), r = ruleFill(st, data);
    return { blob: await save(st), report: r.report, missing: r.missing };
  }

  return { open: open, addRows: addRows, ruleFill: ruleFill, pickTeam: pickTeam, dataFill: dataFill, cloneForms: cloneForms, textFill: textFill, slots: slots, chunk: chunk, applyFills: applyFills, bodyText: bodyText, save: save, fill: fill, _fieldOf: fieldOf, _metricOf: metricOf };
})();
