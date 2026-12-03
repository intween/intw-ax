# INTWEEN Atlas (인트윈 아틀라스)

인트윈 기획실 업무 허브. 이전 이름: 제안요청서 AX / 인트윈 기획실.

제안 업무용 통합명부, 실적 관리와 RFP 문서 도구를 제공하는 Next.js 앱입니다. 인력과 실적은 Supabase RLS에 따라 조회하며 문서 도구도 같은 범위를 사용합니다.

## 권한

| 로그인 계정 | 기본 접근 | Owner가 부여할 수 있는 접근 |
| --- | --- | --- |
| 확인된 사내 `@intw.co.kr` | Editor · 일치하는 본인 명부, 본인 실적 및 프로필 | Editor · 전체 자료 |
| 확인된 외부 Google 계정 | 승인 대기 | Member · 본인 실적 및 프로필, 또는 Editor · 전체 자료 |
| 비공개 허용 목록의 Google 계정 | Owner · 전체 자료 및 권한 관리 | Owner 허용 목록은 DB 관리자 관리 |

자기 실적은 담당자 이메일이 확인된 로그인 이메일과 일치하는 기록입니다. 전체 자료를 관리할 수 있는 계정에서 담당자를 지정할 수 있습니다. 프로필은 직접 입력하며, 확인된 사내 이메일에 대응하는 명부 정보는 입력란의 예시로만 표시합니다.

## 실행 및 검증

Node.js 22 이상을 사용합니다. 환경변수 이름은 [.env.example](.env.example)을 참고하세요.

```sh
npm ci
npm run test:portal
npm run test:rfp
npm run build
npm run dev
```

테스트는 합성 데이터와 임시 로컬 PostgreSQL을 사용합니다. 실제 명부·실적·문서, 비밀키, 관리자 계정 목록은 소스, 테스트 및 작업 로그에 넣지 않습니다.

### 엑셀과 문서

- 관리 권한이 있는 계정에서 XLSM/XLSX 시트를 선택하고 검증 결과를 확인한 뒤 반영합니다. 통합명부의 식별자는 관리번호, 실적의 식별자는 실적 ID(원본 순번 포함)입니다. 같은 식별자를 가져오면 해당 행을 갱신하며 오류가 있으면 일괄 반영을 취소합니다. 시트·행 오류가 있을 때는 양식의 필수 열과 값을 확인하세요.
- 통합명부는 원본의 기준 시트를 사용합니다. 조회용 시트까지 가져오면 같은 인력이 중복될 수 있습니다. 이메일이 없는 행은 관리번호로 보존되며 자기 명부와 연결되지 않습니다.
- 내려받기에는 계정이 조회할 수 있는 범위만 포함됩니다. XLSM 매크로를 실행하지 않습니다.
- RFP 작업실에서 HWP 5·HWPX·텍스트 PDF 본문을 읽고 버전을 비교합니다. 화면에서 선택한 인력·실적으로 빈 HWPX를 채우고 재열기 검증 후 내려받습니다. 증명서는 재직 명부로 작성합니다.
- 보호된 HWP와 스캔 PDF, 한컴 렌더링, 서류 유효기간 영구 저장, 외부 AI 조직도, 공고 수집 및 PPT 자동작성은 별도 상태로 인벤토리에 기록했습니다. 현재 조직도는 명부 재직기간을 활용한 규칙 기반 초안이며 분야 경력은 별도 확인이 필요합니다. [기능 인벤토리](modules/rfp/inventory.js)

## 기존 프로젝트 배포

- Git 기능 브랜치는 [intween/intw-ax](https://github.com/intween/intw-ax)에만 올립니다. 로컬 `origin`에 push URL이 여러 개면 canonical URL을 직접 지정합니다.
- 기존 [Vercel intw-ax 프로젝트](https://vercel.com/intween-temp/intw-ax)의 보호 설정을 유지합니다. 기존 설정 문서상 연결 저장소는 `khkimintw/intw-ax`입니다. 실제 Preview 연결은 프로젝트 설정에서 확인합니다.
- 기존 Supabase 프로젝트 `oancjcvjtpbipodewjki`에 P2 마이그레이션을 적용합니다. 복구된 기존 테이블은 그대로 보존하고 앱 클라이언트 역할의 접근만 회수합니다. P2 테이블에서 구 자료를 가져오지 않습니다.
- 운영자가 Google OAuth를 기존 Supabase 프로젝트에서 설정하고 Google 외 로그인 공급자를 비활성화합니다. Google 설정의 콜백은 Supabase Auth 콜백을 사용하고, Supabase 리디렉션 허용 목록에는 검증할 포털 주소의 정확한 `/auth/callback`을 등록합니다. 비밀값은 해당 공급자 설정에서 입력합니다. [Supabase Google 로그인 설정](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- DB 관리자 터미널에서 `scripts/provision-p2-owners.sh`를 실행해 지정된 네 Owner 이메일을 비공개로 입력합니다. 연결 비밀번호는 로컬 `pgpass`에서 제공하고, 프로젝트 인증서를 검증할 수 있도록 `PGSSLROOTCERT` 또는 PostgreSQL 클라이언트 신뢰 저장소를 설정합니다. 입력값을 채팅이나 파일에 붙여넣지 않습니다.
- 보호된 Preview에서 실제 Google 로그인·계정별 읽기와 쓰기·엑셀 반영을 확인한 후에만 production을 게시합니다. 실제 파일은 합성 시트로 흐름을 먼저 확인하고 민감 열이 제거된 상태에서 승인된 운영 화면을 통해서만 가져옵니다.
