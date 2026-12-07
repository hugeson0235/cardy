<div align="center">
  <img src="docs/assets/logo.svg" alt="Cardy Logo" width="76" height="76" />
  <h1>Cardy</h1>
  <p><strong>AI 에이전트 기반 K-가계부</strong></p>
  <p>
    국내 카드 거래를 자동으로 수집·분류하고, 개인과 그룹의 지출을 한눈에 파악하세요.<br />
    내장된 <strong>Cardy Agent</strong>에게 자연어로 요청하면 지출 분석부터 분류 수정, 그룹 가계부 생성까지 바로 실행합니다.
  </p>
  <p>
    <a href="https://hwangjang.com/cardy/"><img src="https://img.shields.io/badge/Live%20Demo-Cardy-2563EB?style=flat-square" alt="Live Demo" /></a>
    <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&amp;logo=python&amp;logoColor=white" alt="Python 3.11+" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&amp;logo=fastapi&amp;logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/MCP-2025--06--18-475569?style=flat-square" alt="MCP 2025-06-18" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://hwangjang.com/cardy/">라이브 서비스</a> ·
    <a href="#데모-영상">데모 영상</a> ·
    <a href="#주요-기능">주요 기능</a> ·
    <a href="#uiux-쇼케이스">UI/UX 쇼케이스</a> ·
    <a href="#시스템-아키텍처">아키텍처</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="docs/be-myagent-guide.md">Be My Agent 가이드</a>
  </p>
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png" />
    <img src="docs/assets/hero-light.png" alt="Cardy 데스크톱 및 모바일 UI/UX 목업" width="100%" />
  </picture>
</div>

---

## 데모 영상

<div align="center">
  <img src="docs/assets/cardy-demo.gif" alt="Cardy 실시간 동작 데모" width="100%" />
  <p>
    <sub>
      <strong>01</strong> 월별 지출 대시보드 ·
      <strong>02</strong> Cardy Agent · MCP 실시간 그룹 생성 ·
      <strong>03</strong> 플로팅 ↔ 전체화면 대화 유지 ·
      <strong>04</strong> 다크 모드 전환
    </sub>
  </p>
  <p>
    <a href="docs/assets/cardy-demo.mp4"><strong>▶ 전체 해상도 데모 영상 보기 (MP4 · 1280×764)</strong></a>
    &nbsp;·&nbsp;
    <a href="https://hwangjang.com/cardy/"><strong>라이브 서비스 체험하기 ↗</strong></a>
  </p>
</div>

---

## 주요 기능

| 대화로 움직이는 가계부 | 국내 카드 거래 자동 수집 |
| --- | --- |
| **Cardy Agent**가 자연어 요청과 영수증 사진 첨부에 맞춰 한국어 MCP 도구 23개를 호출해 지출 요약, 거래 새로고침, 분류 수정, 수동 거래 등록, 그룹 가계부 생성을 수행합니다. 작업이 완료되면 웹 화면이 자동으로 갱신됩니다. | **CODEF**로 연결한 카드사에서 원하는 카드만 선택해 등록할 수 있습니다. 해외 외화 결제는 카드사 원화 금액을 우선 사용하고, 없을 때는 결제 당일 환율로 자동 원화 변환해 기록합니다. |
| **한국 소비 패턴 맞춤 자동 분류** | **함께 쓰는 그룹 가계부** |
| 가맹점 근거 분석과 선택형 AI 분류 워커를 조합해 거래를 **11개 대분류 · 32개 소분류**로 자동 정리합니다. 사용자가 한 번 수동으로 수정한 분류는 최우선으로 유지됩니다. | 초대 코드로 그룹에 참여하면 멤버들의 카드 거래가 그룹 가계부에 함께 집계됩니다. 그룹장이 코드를 발급·재발급하고 구성원을 관리하며, 모든 거래에 소유자가 표시됩니다. |

---

## UI/UX 쇼케이스

### 1. Cardy Agent — 플로팅에서 전체화면으로

우하단 플로팅 위젯과 좌측 사이드바의 전체화면 `#/chat`을 오가도 진행 중인 대화·입력·첨부 사진이 그대로 이어집니다. 공식 `shadcn/ui`와 `shadcn AI Elements`(`Attachment`, `Prompt Input`, `Message`)로 구성해 영수증 사진 첨부와 라이트·다크·Notion 10색 테마를 일관되게 지원합니다.

<p align="center">
  <img src="docs/assets/mockup-agent.png" alt="Cardy Agent 플로팅 및 전체화면 채팅 목업" width="100%" />
</p>

### 2. 월별 지출 분석 — 요약부터 거래 상세까지

월 총지출과 전월 대비 증감률, 거래 건수, 하루 평균 지출을 세 장의 요약 카드로 정리합니다. 전월 비교 누적 지출 차트, 4단계 일별 히트 달력, 11개 대분류·32개 소분류 도넛 차트에서 날짜나 카테고리를 눌러 즉시 필터링하고, 거래 표에서 검색하거나 분류를 바로 수정할 수 있습니다.

<p align="center">
  <img src="docs/assets/mockup-analytics.png" alt="Cardy 월별 지출 분석 및 일별 히트 달력·도넛 차트 목업" width="100%" />
</p>

### 3. 국내 7개 카드사 연동 & 함께 쓰는 그룹 가계부

비밀번호 방식으로 연결할 수 있는 국내 7개 카드사(**KB국민·삼성·NH농협·BC·신한·우리·전북카드**)를 지원하며, 카드사별 공식 아이디/비밀번호 복구 링크와 안내를 함께 제공합니다. 카드 등록이나 연결을 해제해도 기존 거래 기록은 안전하게 보존됩니다.

<p align="center">
  <img src="docs/assets/mockup-cards-groups.png" alt="Cardy 카드 관리 및 그룹 가계부 목업" width="100%" />
</p>

---

## 시스템 아키텍처

```mermaid
flowchart LR
    User["사용자 (웹 · 모바일)"] --> Web["Cardy Web UI (React · shadcn/ui · AI Elements)"]
    Web -->|"REST /api/* · HttpOnly 쿠키"| API["Cardy Server (FastAPI)"]
    Web -->|"채팅 /api/chat · HttpOnly 쿠키"| API
    API <-->|"계정 · 세션 · 거래 · 분류"| DB[("SQLite")]
    API -->|"카드·거래 동기화 (sandbox · demo · live)"| CODEF["CODEF API"]
    API -->|"샘플 카드·거래 (mock)"| Mock["내장 모의 데이터"]
    API -->|"선택형 AI 자동 분류"| Letsur["AI 분류 게이트웨이"]
    API -->|"채팅 프록시 · 2시간 단기 토큰"| BMA["Be My Agent (cardy + 출력 가드레일)"]
    BMA -->|"Streamable HTTP /mcp"| API
```

- **세션 격리**: 웹 로그인은 `HttpOnly` 세션 쿠키를 사용하며, `/api/chat` 백엔드 프록시는 대화 전용 단기 토큰(2시간 TTL)을 별도 발급합니다. 새 대화 초기화 또는 웹 로그아웃 시 즉시 폐기됩니다.
- **응답 비밀정보 마스킹**: 채팅 프록시는 응답 본문에 세션 쿠키, 대화 토큰, `BMA_API_KEY`, `MCP_API_KEY` 원문이 포함되면 안전한 안내 문구로 즉시 치환합니다.
- **출력 가드레일**: Be My Agent Builder에서 개인정보(PII) 및 토큰·비밀번호 출력 차단 가드레일과 함께 동작하도록 구성했습니다. ([에이전트 지시문 예시](docs/be-myagent-guide.md#4-복사해서-쓸-에이전트-지시문))

---

## 기술 스택

| 영역 | 기술 |
| --- | --- |
| **Frontend** | React 19 · TypeScript · Vite 8 · Tailwind CSS v4 · shadcn/ui · shadcn AI Elements · Vaul |
| **Charts & Table** | Recharts · TanStack Table |
| **Backend** | Python 3.11+ · FastAPI · Uvicorn · SQLite · httpx · cryptography (Fernet) |
| **Card Integration** | CODEF Connected ID (`mock` / `sandbox` / `demo` / `live`) |
| **Agent & AI** | Kakao Enterprise Be My Agent · Streamable HTTP MCP (`2025-06-18`) · OpenAI 호환 AI 게이트웨이 |

---

## API 및 MCP 구성

| 도메인 | REST API (26개) | Streamable HTTP `/mcp` (한국어 도구 23개) |
| --- | --- | --- |
| **인증** | **4개** · `/api/auth/register`, `login`, `logout`, `me` | **4개** · `auth_register`, `auth_login`, `auth_logout`, `auth_me` |
| **카드** | **6개** · `/api/cards`, `connections`, `register`, `refresh` 등 | **6개** · `cards_list`, `connect`, `disconnect`, `register`, `unregister`, `refresh` |
| **거래 · 분류** | **4개** · `/api/categories`, `/api/transactions` (수동 등록·삭제·분류 수정) | **4개** · `categories_list`, `transaction_update_category`, `transaction_create`, `transaction_delete` |
| **대시보드** | **2개** · `/api/dashboard/personal`, `/api/dashboard/groups/{id}` | **2개** · `dashboard_personal`, `dashboard_group` |
| **그룹** | **7개** · `/api/groups`, `invite-code`, `join`, `leave`, `members` 등 | **7개** · `groups_list`, `create`, `detail`, `create_invite_code`, `join`, `leave`, `remove_member` |
| **웹 채팅** | **3개** · `/api/chat/status`, `/api/chat`, `/api/chat/{id}` | — |

상태 확인 엔드포인트로 `GET /healthz`를 제공합니다. Be My Agent Builder는 `X-MCP-API-Key` 헤더로 `/mcp`에 연결하며, 전체 도구 인자와 플로우 구성 방법은 [Be My Agent 연결 가이드](docs/be-myagent-guide.md)에서 확인할 수 있습니다.

<details>
<summary><strong>프로젝트 디렉터리 구조 보기</strong></summary>

```text
cardy/
├── ledger/                  # FastAPI 백엔드 & SQLite 도메인 모듈
│   ├── main.py              # 앱 생성, 라우터·정적 UI 마운트, 백그라운드 워커 수명주기
│   ├── config.py            # 환경 변수 로드 및 검증
│   ├── identity.py          # 회원가입·로그인, HttpOnly 쿠키 & 단기 세션 토큰
│   ├── cards.py             # 카드사 연결, 선택 카드 등록, 거래 동기화
│   ├── codef.py             # CODEF 클라이언트 및 내장 mock 데이터
│   ├── issuers.py           # 국내 7개 카드사 지원 매트릭스 및 공식 복구 안내
│   ├── categories.py        # 11개 대분류·32개 소분류 체계 및 자동 분류 워커
│   ├── category_evidence.py # 가맹점 기반 휴리스틱 분류 근거 추출
│   ├── assistant_gateway.py # 선택형 OpenAI 호환 AI 분류 클라이언트
│   ├── fx.py                # 결제 당일 과거 환율 조회 및 SQLite 캐시 (원화 변환)
│   ├── dashboard.py         # 개인·그룹 월별 지출 집계 및 거래 필터 조회
│   ├── groups.py            # 그룹 생성, 초대 코드, 멤버 관리
│   ├── chat.py              # Be My Agent 인증 채팅 프록시 & 대화 세션 스토어
│   ├── mcp.py               # Streamable HTTP /mcp 서버 (도구 23개)
│   ├── db.py                # SQLite 연결 관리
│   └── static/              # FastAPI가 서빙하는 UI 빌드 산출물 위치
├── frontend/                # React + TypeScript + Vite + shadcn/ui 웹 앱
│   ├── src/pages/           # 가계부, Cardy Agent(/chat), 카드·그룹 관리 화면
│   ├── src/components/      # 대시보드 차트·달력·표, 플로팅 채팅, shadcn/ui
│   ├── src/hooks/           # 인증, 그룹, 공유 채팅 세션(ChatProvider), 테마
│   └── scripts/             # 빌드 산출물을 ledger/static에 원자적 반영 (publish:ui)
├── docs/
│   ├── assets/              # README UI/UX 목업 이미지 및 데모 영상
│   └── be-myagent-guide.md  # Be My Agent 연동 및 시스템 지시문 가이드
├── tests/                   # 백엔드 단위·통합 테스트 (121개)
├── .env.example
└── LICENSE
```

</details>

---

## 빠른 시작

**Python 3.11 이상**과 **Node.js 22.12 이상**이 필요합니다. 저장소 루트에서 아래 순서대로 실행합니다.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
test -f .env || cp .env.example .env

npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run publish:ui

.venv/bin/python -m uvicorn ledger.main:app --host 127.0.0.1 --port 8000
```

1. <http://127.0.0.1:8000>을 열고 Cardy 계정을 생성합니다.
2. **카드 관리**에서 카드사를 선택합니다. 기본 `CODEF_MODE=mock` 환경에서는 아이디·비밀번호에 각각 `demo`를 입력하면 샘플 카드를 바로 연결할 수 있습니다.
3. 원하는 카드를 등록하면 **내 가계부**에 샘플 거래와 차트·달력이 즉시 표시됩니다.

프런트엔드를 핫 리로드로 개발할 때는 백엔드를 실행한 상태에서 별도 터미널에 `npm --prefix frontend run dev`를 실행합니다. 웹 내장 `Cardy Agent` 채팅을 활성화하려면 `.env`에 `BMA_AGENT_URL`과 `BMA_API_KEY`를 설정합니다.

<details>
<summary><strong>환경 변수 및 기본값 보기</strong></summary>

백엔드는 실행 디렉터리의 `.env`를 읽습니다. ([.env.example](.env.example) · [ledger/config.py](ledger/config.py))

| 구분 | 변수 | 기본값 | 설명 |
| --- | --- | --- | --- |
| **기본 / 보안** | `DATABASE_PATH` | `data/ledger.sqlite3` | 사용자·카드·거래·세션을 저장하는 SQLite 경로 |
| | `DATA_ENCRYPTION_KEY` | *(자동 생성)* | CODEF Connected ID와 카드 번호 암호화용 Fernet 키 (미지정 시 DB 옆에 `.key` 자동 생성) |
| | `PUBLIC_ORIGIN` | *(빈 값)* | HTTPS 공개 출처 (예: `https://hwangjang.com`) |
| | `SESSION_COOKIE_SECURE` | `false` | `true` 설정 시 세션 쿠키에 `Secure` 속성 적용 |
| **CODEF / 동기화** | `CODEF_MODE` | `mock` | `mock`, `sandbox`, `demo`, `live` 중 선택 |
| | `CODEF_CLIENT_ID`, `CODEF_CLIENT_SECRET`, `CODEF_PUBLIC_KEY` | *(빈 값)* | `mock` 외 모드에서 필수인 CODEF 인증 정보 |
| | `CODEF_TIMEOUT_SECONDS` | `45` | CODEF 요청 제한 시간 (1~300초) |
| | `SYNC_ENABLED`, `SYNC_HOUR_KST`, `SYNC_INTERVAL_SECONDS` | `true`, `4`, `60` | 일일 예약 거래 동기화 설정 (한국시간 기준) |
| **MCP / AI 채팅** | `MCP_API_KEY` | *(빈 값)* | `/mcp` 서버 인증 키 (`PUBLIC_ORIGIN` 또는 `SESSION_COOKIE_SECURE=true` 환경에서는 필수) |
| | `BMA_AGENT_URL`, `BMA_API_KEY` | *(빈 값)* | 웹 내장 `Cardy Agent` 채팅에서 호출할 배포된 Be My Agent URL과 API 키 |
| | `BMA_TIMEOUT_SECONDS` | `60` | Be My Agent 응답 대기 제한 시간 (5~300초) |
| **AI 자동 분류** | `LETSUR_BASE_URL` | `https://gw.letsur.ai/v1` | 선택형 AI 분류 게이트웨이 HTTPS 기본 URL |
| | `LETSUR_API_KEY`, `LETSUR_MODEL` | *(빈 값)* | 선택형 AI 분류 API 키 및 모델 코드 |

</details>

---

## 테스트 및 빌드 검증

```bash
# 백엔드 단위·통합 테스트 (121개)
.venv/bin/python -m unittest discover -s tests -v

# 프런트엔드 타입체크 및 프로덕션 빌드
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

---

## 라이선스

이 프로젝트는 [MIT License](LICENSE)를 따릅니다.
