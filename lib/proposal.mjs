// 제안서 구성 — PptCompose.gs 의 "슬라이드 유형을 고르고 문구만 채운다"는 원칙을 규칙 기반으로 옮긴 것.
// 디자이너 템플릿(Google Slides)과 외부 AI는 쓰지 않는다. 결과는 편집용 초안(.pptx)이다.
import { zipSync, strToU8 } from 'fflate';

export const THEMES = {
  navy: { label: '네이비', bg: 'FFFFFF', title: '1B3A6B', text: '1E293B', accent: '2453A5' },
  forest: { label: '그린', bg: 'FFFFFF', title: '1F5C45', text: '1E293B', accent: '2E8B6A' },
  graphite: { label: '그레이', bg: 'FFFFFF', title: '2B2F36', text: '2B2F36', accent: '6B7585' },
};

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const lines = (text) => String(text ?? '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length >= 8 && l.length <= 140 && !/[·․…]{3,}/.test(l));

export function findLines(text, pattern, limit = 6) {
  const seen = new Set(), out = [];
  for (const l of lines(text)) { if (pattern.test(l) && !seen.has(l)) { seen.add(l); out.push(l); } if (out.length >= limit) break; }
  return out;
}

/** 제안 요건 요약: 사업명·평가항목·과업·제출서식. 본문에 없으면 빈 배열로 두고 추측하지 않는다. */
export function extractSpec({ text = '', forms = [] }) {
  return {
    scope: findLines(text, /과업\s*(?:범위|내용)|사업\s*(?:내용|개요|목적)|추진\s*(?:내용|방향)|운영|기획/, 6),
    criteria: findLines(text, /평가\s*(?:항목|기준)|배점|\d+\s*점/, 8),
    period: findLines(text, /사업\s*기간|계약\s*기간|수행\s*기간|납기|착수/, 3),
    forms: forms.slice(0, 12).map((f) => clean(f.title ?? f, 80)),
  };
}

/** 슬라이드 구성: [{ type, title, bullets[] }] */
export function buildOutline({ bidName, spec, staff = [], performance = [], company = '' }) {
  const todo = (what) => `[작성 필요] ${what}`;
  const slides = [
    { type: 'cover', title: clean(bidName, 120) || '제안서', bullets: [company ? clean(company, 60) : '제안사명을 입력하세요', '제안서'] },
    { type: 'toc', title: '목차', bullets: ['사업 이해', '수행 전략', '추진 일정', '투입 인력', '유사 수행실적', '기대효과'] },
    { type: 'understanding', title: '사업 이해', bullets: spec.scope.length ? spec.scope : [todo('사업 배경과 목적')] },
    { type: 'strategy', title: '수행 전략', bullets: spec.criteria.length ? spec.criteria.map((c) => `평가 대응: ${c}`) : [todo('평가항목별 대응 전략')] },
    { type: 'schedule', title: '추진 일정', bullets: spec.period.length ? spec.period : [todo('착수~완료 일정')] },
  ];
  slides.push({ type: 'staff', title: '투입 인력', bullets: staff.length ? staff.map((p) => [p.name, p.department, p.position].filter(Boolean).join(' · ')) : [todo('참여 인력을 선택하세요')] });
  slides.push({ type: 'performance', title: '유사 수행실적', bullets: performance.length
    ? performance.map((p) => [p.title, p.client, p.year].filter(Boolean).join(' · ')) : [todo('유사 실적을 선택하세요')] });
  slides.push({ type: 'effect', title: '기대효과', bullets: [todo('정량·정성 기대효과')] });
  if (spec.forms.length) slides.push({ type: 'forms', title: '제출 서식 체크', bullets: spec.forms });
  return slides.map((s) => ({ ...s, bullets: s.bullets.map((b) => clean(b, 160)).slice(0, 8) }));
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const W = 12192000, H = 6858000, EMU = 12700;
const run = (text, { size, color, bold }) => `<a:r><a:rPr lang="ko-KR" sz="${size * 100}"${bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/></a:rPr><a:t>${esc(text)}</a:t></a:r>`;
const box = (id, name, x, y, w, h, paras) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;

function slideXml(slide, theme, number) {
  const cover = slide.type === 'cover';
  const title = box(2, '제목', 60 * EMU, (cover ? 200 : 30) * EMU, W - 120 * EMU, (cover ? 180 : 80) * EMU,
    `<a:p>${run(slide.title, { size: cover ? 36 : 28, color: theme.title, bold: true })}</a:p>`);
  const bar = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="강조선"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${60 * EMU}" y="${(cover ? 190 : 112) * EMU}"/><a:ext cx="${120 * EMU}" cy="${6 * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${theme.accent}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  const body = box(4, '본문', 60 * EMU, (cover ? 400 : 140) * EMU, W - 120 * EMU, (cover ? 120 : 330) * EMU,
    slide.bullets.map((b) => `<a:p><a:pPr${cover ? '' : ' marL="285750" indent="-285750"'}>${cover ? '' : '<a:buChar char="•"/>'}</a:pPr>${run(b, { size: cover ? 18 : 18, color: /^\[작성 필요\]/.test(b) ? 'B42318' : theme.text })}</a:p>`).join(''));
  const no = cover ? '' : box(5, '쪽번호', W - 120 * EMU, H - 50 * EMU, 60 * EMU, 30 * EMU, `<a:p><a:pPr algn="r"/>${run(String(number), { size: 11, color: theme.accent })}</a:p>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${bar}${title}${body}${no}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (items) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const theme = (t) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Atlas"><a:themeElements><a:clrScheme name="Atlas"><a:dk1><a:srgbClr val="${t.text}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="${t.title}"/></a:dk2><a:lt2><a:srgbClr val="F4F6FA"/></a:lt2><a:accent1><a:srgbClr val="${t.accent}"/></a:accent1><a:accent2><a:srgbClr val="${t.title}"/></a:accent2><a:accent3><a:srgbClr val="6B7585"/></a:accent3><a:accent4><a:srgbClr val="2E8B6A"/></a:accent4><a:accent5><a:srgbClr val="D4A72C"/></a:accent5><a:accent6><a:srgbClr val="B42318"/></a:accent6><a:hlink><a:srgbClr val="${t.accent}"/></a:hlink><a:folHlink><a:srgbClr val="6B7585"/></a:folHlink></a:clrScheme><a:fontScheme name="Atlas"><a:majorFont><a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Atlas"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/** 슬라이드 목록 → .pptx 바이트(Uint8Array). PowerPoint/한컴오피스/Keynote에서 열리는 최소 구성. */
export function buildPptx(slides, themeKey = 'navy') {
  const t = THEMES[themeKey] ?? THEMES.navy;
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8(rels([['rId1', 'officeDocument', 'ppt/presentation.xml']])),
    'ppt/presentation.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...slides.map((_, i) => [`rId${i + 2}`, 'slide', `slides/slide${i + 1}.xml`])])),
    'ppt/slideMasters/slideMaster1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${t.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': strToU8(rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']])),
    'ppt/slideLayouts/slideLayout1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout ${NS} type="blank"><p:cSld name="빈 화면"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': strToU8(rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])),
    'ppt/theme/theme1.xml': strToU8(theme(t)),
  };
  slides.forEach((slide, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = strToU8(slideXml(slide, t, i + 1));
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = strToU8(rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']]));
  });
  return zipSync(files);
}
