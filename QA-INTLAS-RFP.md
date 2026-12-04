# QA — 제안요청서 자동 채우기 (round 1, 김신우 매니저 피드백)

브랜치 `intlas/rfp` (기준 306ba36). 합성 데이터만 사용. 배포·푸시·DB 변경 없음(마이그레이션 없음).

## 항목별 처리와 검증

| # | 피드백 | 처리 | 테스트(`tests/rfp/feedback.test.js`) |
|---|---|---|---|
| 1 | 주요사업실적 [구분] → 공공기관 | 실적 표의 `구분` 열(머리글이 `구분`, `구분(민간/공공기관)` 등)을 `clientType` 필드로 인식, 값 `공공기관`. 표 안에 민간·공공 선택지 문구가 없으면 채우지 않음(다른 뜻의 구분 열 보호) | 1·2·3·4, 1(선택지 없음) |
| 2 | 계약금액 천 단위 쉼표 | `formatAmount`: `125,000,000`. 머리글·`(단위: 천원)`에 천원/백만원/억원이 있으면 그 단위로 환산. 한글 단위 섞인 값(1.2억)은 원문 유지 | 2 |
| 3 | 비고 열 빈칸 | `비고`는 설명 별칭에서 빼고 `remark` 필드로 인식 → 쓰지 않음 | 1·2·3·4 |
| 4 | 발주처 | `client`가 비면 `issuer`(records.js, safeValue, 추천·평가 모두) | 1·2·3·4, 8 |
| 5 | 조직도 칸 늘리기 + UI | `expandOrg`: 부문이 모자라면 마지막 부문 상자(라벨+딸린 칸)를 오른쪽에 복제(가로지르는 PM 상자는 넓히고, 오른쪽 칸은 밀고, 표 너비는 유지하도록 칸 너비 비례 축소, 새 라벨은 `○○ 분야`로 초기화 후 부문 이름 기입). 한 부문의 인원 칸이 모자라면 그 부문 마지막 자리표시 줄을 아래로 복제. UI: `조직도 설정`(OrgEditor) — PM·대표 선택, 부문 추가/삭제/이름/부문장, 사람별 소속 부문·담당업무·전담/참여·수행능력. 설정은 `plan`으로 채우기에 그대로 전달 | 5 |
| 6 | 주요업무 수행능력 | 새 필드 `capability`(머리글 `주요업무 수행능력`). 규칙: 담당업무별 문구(예: 총괄(PM) → "사업 총괄·일정/품질 관리, 행사 운영 총괄, 콘텐츠 기획, 발주처 협의·보고"), 사업 분야는 제안요청서 제목·머리말로 판정. Claude: `capability` 필드 추가, 응답에 실적 제목이 그대로 들어 있으면 규칙 문구로 대체. 이름은 계속 S/P 번호만 전송 | 6 (규칙, AI 요청 본문에 이름 없음) |
| 7 | 총괄표 전원 반영 | 원인: 세로로 합친 칸(예: `구분`)이 데이터 행을 가로지르면 행 복제를 포기해 빈 행 수만큼만 채워짐. `cloneRows`가 가로지르는 칸의 rowSpan을 늘리고 복제 행에서는 빼도록 수정 | 7 (세로 병합, 빈 행 1개+합계 줄) |
| 8 | 추천 이유 | `recommend`가 실적·인력마다 `reasons` 반환. UI: 자동 선택 직후 `선택한 이유` 블록과 선택된 항목 아래 이유 줄 | 8 |
| 9 | 평가기준 분석 | `evaluation.js`: 평가요소(건수·금액·발주처 유형·기간 구간/배점) 파싱, 요소별 최소 실적으로 최고 구간에 닿는 조합 선택, 불필요한 실적 제거, 점수·부족분 설명. UI `평가기준으로 실적 고르기`: 요소별 후보·근거·체크 시 증감 점수, 체크 즉시 재계산, `선택한 실적 N건으로 서식 채워 내려받기` 한 번에 | 9 ×3, evaluate/team-plan 액션 |

## 실행 결과
- `npm run test:rfp` — 통과(기존 75 + 신규 포함)
- `npm run test:portal` — 28 통과
- `npm run build` — 성공
- 화면 컴포넌트(EvalPanel, OrgEditor)는 SWC로 변환해 `renderToString` 스모크 확인(별도 브라우저 E2E는 하지 않음)

## 리뷰 반영
- 소수점 금액(`50000000.00`)·숫자 여러 개 문자열을 잘못 이어 붙이던 문제 수정(엄격한 숫자 한 덩어리만 인정).
- 행 복제: 위에서 시작한 세로 병합만 늘리고, 해당 행에서 시작해 아래로 걸친 병합은 복제 거부. 열 복제: 너비 계산을 행별 최대로, 0이면 거부.
- 인력 선택이 바뀐 뒤 오래된 작성안이 오면 빠진 사람은 규칙 값으로 보충. 평가 후보는 '전체 실적' 항목이 있으면 비슷하지 않은 실적도 포함.
- `구분`=공공기관은 요청대로 항상 기입(선택지 문구가 표에 있을 때만). 민간 발주 실적이 섞이면 사람이 확인.

## 알려진 한계 / 감독자 확인 사항
- 평가기준 해석은 문장 패턴 기반(`N건 이상 M점`, `N억원 이상 M점`, `최근 N년`, `공공기관 N점·민간 N점`). 서식이 매우 다르면 `평가요소를 찾지 못했습니다`로 안내하고 유사도 순으로만 고른다. **실제 제안요청서 몇 건으로 파싱 결과를 확인해 주세요.**
- 공공기관 여부는 발주처 이름으로 추정(`looksPublic`). 명부에 유형 컬럼이 없어서이며 UI에 "추정"으로 표시. (서식의 `구분` 칸은 요청대로 항상 `공공기관`.)
- 조직도 칸 늘리기는 HWPX 셀 주소 기반이라 한컴에서 모양(쪽 넘침)을 확인해야 한다. 칸 너비는 표 전체 너비가 유지되도록 줄인다.
- 실제 Claude(`claude-opus-5-5`) 호출은 키가 없는 환경이라 가짜 클라이언트로만 검증.
- 마이그레이션·DB 변경 없음. 새 API 액션: `team-plan`, `evaluate`(둘 다 기존 인증·권한 경로, 후보는 RLS 조회 결과만 사용).

---

# ROUND 2 — 김신우 매니저 피드백 (서식 4종 + 렌더 확인)

실제 제안요청서(`~/intlas-private/science_rfp.hwpx`, 비공개)로 렌더를 보고 고쳤다. 저장소 테스트는 같은 구조를 합성 데이터로 다시 만든 것이다(`tests/rfp/round2.test.js`). 비공개 파일·렌더·내려받은 도구는 저장소에 없다.

## 공통 규칙
- 칸에 `확인 필요`·자리표시 글을 넣지 않는다. 채우지 못한 값은 칸을 비우고, 채우기 결과의 **"확인할 것"** 목록(화면 `rfp-checks`)에 사람별로 알린다.
- 서식의 예시 행(`△△△사업 용역`, `00000사업 용역`, `0000.00.00.`, `(줄 추가 가능)`)은 실제 행으로 바꾸고, 쓰지 않은 예시·빈 행은 지운다. 모자라면 행을 복제한다.
- 채운 글은 서식 글자모양의 검정 복사본(크기 동일). 파란 예시 글자모양(`#0000FF`)을 쓰지 않는다. 기존 `dark()`가 파랑을 '어둡다'로 잘못 판정하던 것도 고쳤다(채널 최대 64 미만만 검정).
- 행 높이는 내용에 맞춘다(`fitRow`: 한글=글자 크기, 영문·숫자 0.52배, 줄 간격 160%). 날짜 범위는 `2026.09.18.~` / `2027.01.31.` 두 줄.
- 쓴 칸의 검증 위치는 표를 늘리고 줄이는 작업이 끝난 뒤 문서에서 정한다(재열기 검증 유지).
- Claude에는 이름·연령·전화·이메일·생년월일을 보내지 않는다(S/P 번호만, 기존 규칙). `age`·`phone`·`email`은 채우기 전용 레코드에만 있고 `candidates`/`recommend`/`org` 응답에는 나가지 않는다.

## 서식별
1. **주요사업실적(별지 서식1)** — 두 줄 머리글(`발 주 처` 아래 `구분`·`발주처명`)을 하위 라벨로 열에 맞춤. `구분`=공공기관(선택지 문구가 없어도, 발주처 머리글 아래일 때), 발주처명=`client`(없으면 `issuer`), 완료여부=이행완료, 비고 빈칸, 계약금액 쉼표·우측 정렬(서식 문단 그대로), 사업기간 `YYYY.MM.DD.~` 두 줄(읽을 수 없으면 원문, 없으면 빈칸).
2. **참여인력 총괄표** — 연령=만 나이(`records.js`: `p2_people_private.birth_date`, 관리자 RLS; 못 읽으면 빈칸 + 화면에 사유), 주요업무 수행능력=담당업무별 짧은 말(예: `행사 운영 총괄·일정 관리`, 사업명·`외 N건` 없음, AI도 24자 초과·실적 제목 포함이면 규칙 문구로 대체), 자격증(명부에 열이 없어 비어 있고 확인 목록에 표시), 비고 빈칸, 남는 `부문` 빈 행 삭제.
3. **참여인력 이력사항(별지 서식5)** — `(별지 서식5` 문단(쪽 나눔)부터 다음 쪽 나눔 앞까지를 사람 수만큼 복제(총괄표 순서, 번호 재부여, 각 블록 새 쪽). 참여구분=`PM`/`<부문> 담당`(조직도 설정), 성명·소속(부서)·직책·연령, 학력: 학사 이하는 대학교 줄, 석·박사는 대학원 줄에 `<학교> <전공> 전공 (<학위>)`(학부 정보가 명부에 없어 대학교 줄은 비움), 지도교수 줄은 대표·PM의 석·박사만 `*지도교수 : `(안내 문구 제거), 해당분야근무경력=당사 재직기간, 인력구분=내부직원, 사업참여기간=RFP 사업기간, 참여율=조직도 설정 입력(기본 100%). 경력 표: 그 사람 입사 후 회사 실적 최대 12행(본 과업과 가까운 순), 참여기간 `YYYY.MM~YYYY.MM`, 비고 빈칸, 행 높이 내용 기준(고정 30084 제거)·한 쪽 예산 초과 시 뒤 행 삭제. 렌더에서 6명 모두 한 쪽씩 확인.
4. **개인정보 동의서(별지 서식9)** — 입찰공고명=RFP 사업명(`사업명` 칸 다음 줄 → 「…」 → 파일명, 화면 사업명 입력이 우선), 인원마다 소속·직위·성명·휴대전화(`p2_people.phone`, 열이 없으면 `p2_people_private.phone`)·이메일, **동의함 ■ 체크(사용자 결정)**·동의하지 않음 □·서명 빈칸, 인원이 많으면 줄 복제, 인원 없는 줄은 체크하지 않음. 날짜줄은 연도가 없을 때만 올해.

## 렌더 확인 (LibreOffice + H2Orestart, 홈 디렉터리 설치)
설치(sudo 없음, 모두 `~/intlas-private/tools/` — 저장소 밖):
```
# 1) LibreOffice 25.2.7 deb 묶음을 풀어서(dpkg -x) 쓴다. 25.8은 이 환경에서 확장 Java 로더가 중단돼 25.2를 썼다.
curl -O https://downloadarchive.documentfoundation.org/libreoffice/old/25.2.7.2/deb/x86_64/LibreOffice_25.2.7.2_Linux_x86-64_deb.tar.gz
tar xzf LibreOffice_25.2.7.2_Linux_x86-64_deb.tar.gz && mkdir lo && for d in */DEBS/*.deb; do dpkg -x "$d" lo; done
# 2) 25.2는 libxml2.so.2/libicu74가 필요하다(호스트는 더 새 버전). Ubuntu noble deb을 풀어 LD_LIBRARY_PATH로 건다.
curl -O http://archive.ubuntu.com/ubuntu/pool/main/libx/libxml2/libxml2_2.9.14+dfsg-1.3ubuntu3_amd64.deb
curl -O http://archive.ubuntu.com/ubuntu/pool/main/i/icu/libicu74_74.2-1ubuntu3_amd64.deb   # dpkg -x 로 compat/root 에 풀기
# 3) JRE 11 (Temurin) 을 풀고 JAVA_HOME 으로 지정
curl -L -o jre11.tar.gz "https://api.adoptium.net/v3/binary/latest/11/ga/linux/x64/jre/hotspot/normal/eclipse"
# 4) H2Orestart 0.8.1 확장 등록
curl -L -O https://github.com/ebandal/H2Orestart/releases/download/v0.8.1/H2Orestart.oxt
lo/opt/libreoffice25.2/program/unopkg add --suppress-license -env:UserInstallation=file://$PWD/profile252 H2Orestart.oxt
mkdir -p ~/.H2Orestart
```
**H2Orestart 0.8.1이 이 문서에서 죽는 이유와 우회**(원본 문서는 수정하지 않고 렌더용 복사본만 고친다): ① `header.xml`의 `<hc:gradation>`에서 NullPointerException, ② `tabItem pos`가 int 범위 초과(`4294707008`), ③ `cellMargin left/right/top/bottom="-1"`에서 NumberFormatException. 어느 하나라도 있으면 soffice가 `Unspecified Application Error`로 끝난다. 아래 스크립트가 세 가지를 고친다.
```python
#!/usr/bin/env python3   # prep_hwpx.py in.hwpx out.hwpx
import re, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
zin = zipfile.ZipFile(src)
with zipfile.ZipFile(dst, 'w') as zout:
    for n in ['mimetype'] + [n for n in zin.namelist() if n != 'mimetype']:
        data = zin.read(n)
        if re.search(r'section\d+\.xml$', n):
            data = data.replace(b'left="-1" right="-1" top="-1" bottom="-1"', b'left="141" right="141" top="141" bottom="141"')
        if n.endswith('header.xml'):
            data = re.sub(rb'<hc:gradation\b.*?</hc:gradation>', b'', data, flags=re.S)
            data = re.sub(rb'(<hh:tabItem\b[^>]*?\bpos=")(\d{10,})(")', rb'\g<1>0\g<3>', data)
        zout.writestr(n, data, compress_type=zipfile.ZIP_STORED if n == 'mimetype' else zipfile.ZIP_DEFLATED)
```
렌더: `python3 prep_hwpx.py in.hwpx tmp.hwpx && LD_LIBRARY_PATH=compat/root/usr/lib/x86_64-linux-gnu JAVA_HOME=jre11 lo/opt/libreoffice25.2/program/soffice -env:UserInstallation=file://$PWD/profile252 --headless --convert-to pdf --outdir out tmp.hwpx && pdftoppm -f 67 -l 67 -r 70 -png out/tmp.pdf out/p` (한 번 도는 데 약 20초).

확인한 쪽(합성 6명·8건으로 채운 결과를 `~/intlas-private/renders/`에서 육안 확인, 원본과 같은 쪽 비교): 서식1 표(67쪽), 투입인력 총괄표(72쪽), 실행조직도(71쪽), 서식5 이력사항 6쪽(각 한 쪽, 경력 12행이 쪽 안에 들어감), 서식9 동의서(86쪽). 고친 것: 행 높이 추정이 크게 나와 서식1 행이 6682로 부풀던 것(숫자 너비 0.52·구두점 0.3으로 보정), 파란 예시 글자모양, 쓰지 않은 예시·빈 행. LibreOffice 렌더는 근사치이므로 **최종 확인은 한컴오피스**에서(5글자 합성 이름이 4글자 칸에서 줄바꿈되는 것은 합성 이름 탓).

## 알려진 한계 / 감독자 확인
- 자격증: 명부(p2_people)에 열이 없어 비워 두고 확인 목록에 올린다. 열이 생기면 `certificates` 필드(배열 또는 문자열)만 레코드에 실으면 된다.
- 학력: 명부에 최종 학위 한 건뿐이라 석·박사는 대학원 줄에만 적고 대학교 줄은 비운다(학부 정보를 지어내지 않기 위해).
- 경력 표: 회사 실적을 사람에게 배정하는 자료가 없어 입사 후 연도의 회사 실적을 본 과업과 가까운 순으로 넣고 `담당업무`는 그 사람의 조직도 담당업무다. 개인 참여 여부는 제출 전에 확인해야 한다.
- 동의서 `소속`은 부서(없으면 회사명)로 채운다.
- 한컴오피스에서의 줄바꿈·쪽 넘침은 LibreOffice와 다를 수 있다.

## ROUND 2 리뷰 반영
- 연령·연락처가 들어간 채움 결과는 팀 공유 작업함에 자동 저장하지 않는다(`report.sensitive`, 작업함은 모든 활성 계정이 읽음).
- 일(day)이 없는 기간은 `2025.03.`처럼 일을 지어내지 않는다. 글자모양 복사본의 높이도 추정에 반영. 쪽 나눔이 없을 때 이력사항 블록 범위 제한, 경력 표의 여러 빈 행 정리. 사업명은 6자 이상일 때만 입력값을 쓴다.
- 완료여부 `이행완료`는 요청대로 항상 기입한다(종료일이 미래인 실적이 섞이면 사람이 확인).
- `phone` 열: 이 저장소 마이그레이션에는 없어(UI 브랜치에서 추가 예정) 없으면 조용히 비우고 확인 목록에 올린다.
