# 카드노트

카드 지출을 통계·달력·거래 내역으로 확인하고 그룹마다 공유할 범위를 자연어로 정하는 웹 가계부입니다. 화면은 React, Vite, Tailwind CSS와 [shadcn/ui](https://ui.shadcn.com/)를 사용합니다. FastAPI가 화면과 API를 제공하고 SQLite에 장부를 저장합니다.

## 실행

Python 3.11 이상과 Node.js 22.12 이상이 필요합니다. 프로젝트 폴더에서 화면을 빌드한 뒤 서버를 실행하세요.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run publish:ui
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
python -m uvicorn ledger.main:app --host 127.0.0.1 --port 8000
```

Python 환경에 `pip` 또는 `ensurepip`가 없으면 화면을 빌드한 뒤 [uv](https://docs.astral.sh/uv/getting-started/installation/)로 서버를 실행할 수 있습니다.

```bash
uv venv --python python3
uv pip install -r requirements.txt
cp .env.example .env
.venv/bin/python -m uvicorn ledger.main:app --host 127.0.0.1 --port 8000
```

브라우저에서 <http://127.0.0.1:8000>을 엽니다. 회원가입한 뒤 **카드 관리**에서 카드사를 선택하고 샘플 카드를 연결하세요. 원하는 카드를 체크해 등록하면 개인 가계부에서 승인과 취소 내역을 확인할 수 있습니다. 기본 `mock` 모드는 샘플 내역을 제공하며 금융기관 계정이 필요 없습니다.

화면을 수정할 때는 FastAPI 서버와 함께 `npm --prefix frontend run dev`를 실행하세요. Vite는 API를 기본으로 `http://127.0.0.1:8000`에 전달합니다. 개발 서버의 포트를 바꾼 경우 `CARDNOTE_API_URL`로 API 주소를 지정할 수 있습니다.

`/agent/`처럼 하위 경로에 배포하려면 Uvicorn 실행 명령에 `--root-path /agent`를 추가하세요. 리버스 프록시에서 `/agent`를 `/agent/`로 리디렉션하고, `/agent/` 아래 요청은 접두사 `/agent`를 제거해 앱으로 전달하세요. HTTPS 배포에서는 `SESSION_COOKIE_SECURE=true`와 `PUBLIC_ORIGIN=https://ledger.example.com`처럼 공개 출처를 설정하세요.

## 장부와 자동 분류

- 개인과 그룹의 통계·달력·거래 내역은 같은 월과 조회 조건을 사용합니다. 통계의 누적 지출 꺾은선에서 같은 날짜까지의 순결제액을 전월과 비교하고 선택한 날짜의 거래를 열 수 있습니다. 이번 달이 진행 중이면 지난달의 같은 일수와 비교합니다. 순결제액은 통화별로 구분하며 취소·부분취소와 잠정 금액을 반영합니다.
- 가져온 거래는 바로 장부에 표시됩니다. 서버는 과거 거래와 새 거래에 대해 사용자 수정, 가맹점 매핑과 업종 단서, Letsur의 판단을 활용합니다. 근거로 뒷받침되는 수준까지 분류하고, 불확실한 결과에는 **검토 필요**를 표시합니다. **분류 대기**, **분류 오류**, **식별 불가**는 장부에서 구분하며, 거래 상세에서 가능한 경우 근거를 볼 수 있습니다. 이전 자동 분류는 새 기준으로 다시 처리합니다.
- 거래 상세에서 대분류와 소분류를 고치거나 미분류로 둘 수 있습니다. 직접 저장한 분류는 갱신과 재시도 이후에도 적용되며 개인·그룹의 카테고리 집계에 반영됩니다. 분류 결과와 화면의 조회 조건은 그룹 공유 권한과 독립적입니다.
- 거래 내역에서는 기간, 카드, 카테고리, 금액 범위를 조합하고 표시한 결과를 CSV로 받을 수 있습니다. 거래 상세의 개인 메모·태그와 가맹점 자동 분류 규칙은 사용자별로 저장됩니다.

## 그룹과 공유 조건

- **내 공유 범위**에 `커플 관련된 거래를 자동으로 판단해서 공유해줘`처럼 요청할 수 있습니다. 검토 화면은 적용할 조건, 해석에 사용한 가정, 현재 일치 건수를 표시합니다. `영화는 빼고 주말 외식과 카페만`처럼 초안을 수정할 수 있습니다.
- 규칙에는 본인 카드, 거래 유형, 대분류·소분류, 가맹점, 승인 금액, 날짜와 요일을 사용할 수 있습니다. ‘그리고’, ‘또는’, 제외 조건을 조합하며, 정보가 부족하면 해당 조건의 일치로 판정하지 않습니다. 모든 거래 공유는 명시적으로 요청해야 합니다.
- **이 범위로 공유**를 눌러야 검토한 규칙이 과거와 이후 거래에 적용됩니다. 초안 작성 중에는 기존 범위가 유지됩니다. 카테고리 분류가 바뀌면 카테고리에 근거한 공유 여부도 다시 계산됩니다.
- 그룹 통계의 카테고리에서 멤버별 금액과 해당 거래를 열 수 있습니다. 달력의 날짜 상세에는 멤버별 순결제액과 같은 범위의 거래가 표시됩니다. 공유 중지, 탈퇴, 멤버 제거는 그룹의 세 보기에 반영됩니다.
- 그룹장이 **초대 보내기**를 누르면 서버가 일회용 링크를 발송합니다. 초대받은 주소로 로그인하고 이메일 인증을 마쳐야 참여할 수 있습니다. 초대 목록에서 발송·수락 상태를 확인하고 유효한 초대를 재전송하거나 취소할 수 있습니다.
- 초대 화면에서 새 멤버의 과거 공유 내역 열람 범위를 안내합니다. 그룹의 활동에서 구성원 변경과 내가 확정한 공유 범위의 적용을 확인할 수 있습니다.

## Letsur 에이전트 설정

서버에 `LETSUR_API_KEY`와 `LETSUR_MODEL`을 설정합니다. Letsur 에셋에서 Chat Completions, 도구 호출, JSON 응답을 지원하는 모델을 확인한 뒤 에셋 코드를 그대로 지정합니다. `gpt-6-luna`도 현재 스페이스 에셋에 표시되고 세 기능이 확인되는 경우에만 설정할 수 있습니다. 운영자 키 하나를 자동 분류와 공유 해석에 사용합니다. [Letsur 모델 선택](https://docs.platform.letsur.ai/ai-gateway/catalog) · [Letsur 인증](https://docs.platform.letsur.ai/platform-api/ai-gateway/authentication) · [Chat Completions](https://docs.platform.letsur.ai/platform-api/ai-gateway/reference/chat-completions)

분류 요청은 정규화한 가맹점명과 판단에 필요한 거래 유형을 보냅니다. 조회 도구는 같은 사용자의 분류 수정 기록이나 검증된 가맹점 매핑만 읽습니다. 공유 해석에는 입력한 문장과 해당 사용자의 등록 카드 이름, 내부 ID, 카드사 코드를 사용합니다. 서버는 모델이 제안한 조건의 구조, 카드 소유권과 그룹 멤버십을 검증한 뒤 규칙에서 검토 문장을 생성합니다. 거래의 동행 여부처럼 데이터에 없는 정보는 가정으로 제시하며 사용자가 확인해야 적용합니다. 모델 연결이 없어도 카드 동기화와 장부 조회가 동작합니다. 서버가 명확히 해석한 공유 범위는 모델 장애 중에도 검토할 수 있습니다.

시연에서는 기본 `CODEF_MODE=mock`으로 카드를 등록하고, 통계에서 카테고리를 열어 거래 상세와 분류 근거를 보여준 다음 그룹에서 공유 문장을 입력합니다. 확인 버튼을 누르기 전후의 그룹 장부를 비교해 적용 시점을 확인할 수 있습니다. 사용 조건을 확인한 카드사 워드마크와 정확히 일치하는 상품 이미지는 앱에서 직접 제공합니다. 그 외에는 카드사 이름을 넣은 CardNote 기본 카드 디자인을 사용합니다. [카드 이미지 출처와 이용 조건](docs/card-assets.md)

## CODEF 연결

1. CODEF에서 사용할 환경의 API 키와 RSA 공개키를 발급받습니다. `.env`에서 `CODEF_MODE`를 `sandbox`, `demo` 또는 `live`로 지정하고 세 자격증명을 입력한 뒤 서버를 재시작합니다. 이미 사용하던 DB가 있다면 모드별로 다른 `DATABASE_PATH`를 지정하세요.
2. **카드 관리**에서 **카드사 연결**을 선택합니다. 카드사 웹 아이디와 비밀번호로 보유 카드를 조회하고, **보유 카드 관리**에서 등록할 카드를 여러 장 선택할 수 있습니다. 카드 상세에서 **등록 해제**하면 새 거래 수집이 중단되고 이미 가져온 거래와 기존 공유 범위는 유지됩니다. 수동 갱신은 **내 가계부**에 있습니다.
3. `demo`와 `live`에서 조회할 수 있는 기관과 상품은 CODEF 키에 부여된 권한과 계약 조건에 따릅니다. `sandbox`에서는 CODEF가 제공하는 테스트 아이디와 비밀번호를 사용합니다.

`mock`, `sandbox`, `demo`, `live`에서 선택할 수 있는 카드사는 KB국민카드(`0301`), 삼성카드(`0303`), NH농협카드(`0304`), BC카드(`0305`), 신한카드(`0306`), 우리카드(`0309`), 전북카드(`0315`)입니다.

지원 카드사라도 로그인 중 추가 인증을 요구하면 연결이 중단됩니다. 이미 가져온 카드와 거래는 계속 조회할 수 있습니다. [CODEF 개인카드 기관별 지원 범위](https://docs.google.com/spreadsheets/d/1VxZKdL_mNzQDh31DEdzwFDo94TvBfWVeemgRHY2P6Yk/edit#gid=1775180334) · [카드사별 로그인 안내](https://developer.codef.io/products/card/overview)

웹 아이디와 비밀번호는 연결 요청을 처리하는 동안만 사용하며 이때 CODEF에 전달합니다. 이후 동기화에 필요한 `Connected ID`와 카드 조회 식별자는 암호화해 사용자별로 저장합니다. 최초 등록 시 카드사별 조회 한도 안에서 최근 3개월분을 가져옵니다. 거래 상태와 금액은 카드사가 제공한 승인·취소 정보에서 계산합니다. 부분취소 금액을 제공하지 않는 거래는 잠정 금액으로 표시되며 통화별 합계에도 잠정 내역 수가 표시됩니다.

카드별 승인 조회에는 CODEF가 제공하는 카드번호가 필요합니다. 번호가 없거나 같은 번호로 반환되어 서로 구분할 수 없는 카드는 카드별로 가져올 수 없습니다. [CODEF 보유카드](https://developer.codef.io/products/card/common/p/account) · [CODEF 승인내역](https://developer.codef.io/products/card/common/p/approval)

원거래를 찾을 수 없는 별도 취소는 취소 날짜에 표시합니다. 이후 일치하는 원거래가 확인되면 합쳐서 집계하고, 개별 거래를 공유하던 필터도 연결된 원거래에 적용합니다.

[CODEF 인증](https://developer.codef.io/common-guide/rest-api) · [계정 연결](https://developer.codef.io/common-guide/connected-id/register) · [보유카드](https://developer.codef.io/products/card/common/p/account) · [승인내역](https://developer.codef.io/products/card/common/p/approval)

## 자동 갱신

`SYNC_ENABLED=true`이면 서버가 한국시간 기준 매일 `SYNC_HOUR_KST` 이후 동기화 대상 사용자를 확인합니다. 기본값은 **04:00**, 확인 주기는 60초입니다. 브라우저를 닫아도 서버 프로세스가 켜져 있으면 동기화합니다. 사용자는 개인 가계부나 카드 화면에서 수동 갱신할 수 있습니다. 같은 사용자의 동시 작업을 직렬화하고 승인과 취소를 기존 거래에 반영합니다. 한 카드사의 갱신이 실패해도 다른 카드사의 갱신 결과는 저장하며, 예약 재시도는 그날 아직 갱신되지 않은 카드사를 대상으로 합니다.

상시 운영하려면 서버를 서비스 관리자로 실행하고 DB와 암호화 키를 영속 디스크에 보관하세요. 장시간 중단 뒤 가져올 수 있는 범위와 승인내역 반영 시점은 카드사 API에 따릅니다. CODEF의 자동 호출 허용 범위도 운영 전 확인해야 합니다. [승인내역 운영 조건](https://developer.codef.io/products/card/common/p/approval)

## 환경 변수

| 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `DATABASE_PATH` | `data/ledger.sqlite3` | SQLite DB 경로 |
| `DATA_ENCRYPTION_KEY` | 로컬 키 자동 생성 | Fernet 키. 생략하면 DB와 같은 위치의 `.key` 파일을 사용 |
| `SESSION_COOKIE_SECURE` | `false` | HTTPS 서비스에서는 `true` |
| `PUBLIC_ORIGIN` | 요청의 출처 | 리버스 프록시 뒤에서 사용하는 공개 URL의 출처. 예를 들어 `https://ledger.example.com` |
| `CODEF_MODE` | `mock` | `mock`, `sandbox`, `demo`, `live` |
| `CODEF_CLIENT_ID`, `CODEF_CLIENT_SECRET` | 비어 있음 | CODEF 키. `mock` 외 모드에서 필요 |
| `CODEF_PUBLIC_KEY` | 비어 있음 | CODEF RSA 공개키의 Base64 값 또는 PEM |
| `CODEF_TIMEOUT_SECONDS` | `45` | CODEF 요청 제한 시간 |
| `SYNC_ENABLED` | `true` | 자동 갱신 활성화 |
| `SYNC_HOUR_KST` | `4` | 한국시간 0~23시 |
| `SYNC_INTERVAL_SECONDS` | `60` | 예약 작업 확인 간격 |
| `LETSUR_BASE_URL` | `https://gw.letsur.ai/v1` | Letsur Chat Completions 기본 URL |
| `LETSUR_MODEL` | 비어 있음 | 도구 호출과 JSON 응답을 지원하는 Letsur 에셋 코드 |
| `LETSUR_API_KEY` | 비어 있음 | 자동 분류와 공유 해석에 사용하는 운영자용 서버 시크릿 |
| `CARDNOTE_SUPPORT_EMAIL` | 비어 있음 | 문의 페이지에 공개할 주소. 설정 시 접수된 문의를 이 주소에도 전달 |

DB 파일과 해당 암호화 키는 함께 백업해야 합니다. 공유 환경은 TLS를 사용하고 `.env`, DB, 키 파일을 소스 배포에 포함하지 마세요.

## 이메일 인증과 초대 메일

새 계정은 가입한 주소에 도착한 인증 링크를 완료해야 카드 등록 또는 그룹 참여를 할 수 있습니다. 인증 링크는 24시간, 그룹 초대는 7일 동안 유효하며 모두 한 번만 사용할 수 있습니다. 메일을 다시 요청해도 새 메일 발송이 실패하면 이미 받은 링크는 원래 유효기간까지 쓸 수 있습니다. 기존 계정은 이전대로 이용할 수 있습니다.

- 운영 환경은 `MAIL_MODE=smtp`, `MAIL_FROM`에 승인된 발신 주소, `SMTP_HOST`에 SMTP 주소를 지정하세요. `SMTP_PORT` 기본값은 `587`, `SMTP_SECURITY` 기본값은 `starttls`입니다. 발송 서비스가 암시적 TLS를 제공하면 `SMTP_SECURITY=ssl`과 해당 포트(일반적으로 `465`)를 지정합니다. 인증이 필요한 서비스는 `SMTP_USERNAME`과 `SMTP_PASSWORD`를 서버에 함께 설정합니다. 링크에 올바른 서비스 주소가 들어가도록 `PUBLIC_ORIGIN`도 지정하세요.
- `MAIL_MODE=mailbox`는 개발과 테스트용입니다. 외부 메일 발송 없이 DB와 같은 위치의 `<DB 이름>.mailbox` 폴더에 `.eml` 파일을 씁니다. `MAIL_TEST_DIRECTORY`로 경로를 변경할 수 있습니다. 이 폴더는 공개 웹 경로 밖에 두세요.
- 메일 모드 미지정 시 공개 주소와 보안 쿠키가 없는 `mock` 환경은 테스트 메일함을 사용합니다. 다른 환경은 `disabled`로 시작하고, 새 인증 메일과 그룹 초대에 발송 불가 상태를 표시합니다.
- 로그인 화면의 비밀번호 재설정은 일회용 링크를 보냅니다. **내 계정**에서 로그인 이메일을 바꿀 때는 현재 비밀번호와 새 이메일 주소 확인이 필요합니다. 내 계정에서 대기 중인 이메일 변경과 확인 기한을 보거나 요청을 취소할 수 있습니다.
- 문의 페이지에서 제출한 내용은 서버의 `support_requests`에 접수 번호와 함께 저장됩니다. 운영자는 선택한 지원 이메일이나 비공개 SQLite 데이터베이스에서 접수 내용을 확인할 수 있습니다.

## 내 계정과 카드 데이터

데스크톱의 좌하단 프로필이나 모바일 화면의 프로필 아이콘으로 **내 계정**을 엽니다. 사진은 미리보기에서 위치와 크기를 맞춰 저장합니다. 그룹에서는 표시 이름과 사진을 볼 수 있습니다.

내 계정에서 개인 데이터 JSON을 내려받을 수 있습니다. 계정을 삭제하려면 카드 관리에서 모든 카드사 연결을 해제하고 현재 비밀번호로 다시 확인하세요. 카드사 연결을 해제하면 새 거래 수집이 중단되며, 카드 관리의 연결 해제 카드에서 이전 거래를 열 수 있습니다.

## 테스트와 라이선스

```bash
python -m unittest discover -s tests -v
```

테스트는 모의 카드 제공자 또는 모의 HTTP 응답을 사용합니다. 소스는 MIT 라이선스로 제공됩니다. [라이선스 전문](LICENSE)
