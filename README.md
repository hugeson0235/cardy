<div align="center">
  <img src="docs/assets/logo.svg" alt="Cardy Logo" width="76" height="76" />
  <h1>Cardy</h1>
  <p><strong>AI 에이전트 기반 K-가계부</strong></p>
  <p>
    국내 카드 거래를 자동으로 수집·분류하고, 개인과 그룹의 지출을 한눈에 파악하세요.<br />
    내장된 <strong>Cardy Agent</strong>에게 자연어로 요청하면 영수증 기록부터 지출 분석, 분류 수정, 그룹 가계부 생성까지 바로 실행합니다.
  </p>
  <p>
    <a href="https://hwangjang.com/cardy/"><img src="https://img.shields.io/badge/Live%20Demo-Cardy-2563EB?style=flat-square" alt="Live Demo" /></a>
    <a href="https://youtu.be/jHYF7F__Me0"><img src="https://img.shields.io/badge/YouTube-%EC%8B%9C%EC%97%B0%20%EC%98%81%EC%83%81-FF0000?style=flat-square&amp;logo=youtube&amp;logoColor=white" alt="Cardy 시연 영상 (YouTube)" /></a>
    <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&amp;logo=python&amp;logoColor=white" alt="Python 3.11+" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React 19" />
    <img src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&amp;logo=fastapi&amp;logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/MCP-2025--06--18-475569?style=flat-square" alt="MCP 2025-06-18" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-475569?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/REST%20API-26-2374C9?style=flat-square" alt="REST API 26개" />
    <img src="https://img.shields.io/badge/MCP%20tools-23-2374C9?style=flat-square" alt="MCP 도구 23개" />
    <img src="https://img.shields.io/badge/Backend%20tests-194-2374C9?style=flat-square" alt="백엔드 테스트 194개" />
    <img src="https://img.shields.io/badge/Notion%20themes-10-2374C9?style=flat-square" alt="Notion 테마 10종" />
  </p>
  <p>
    <a href="https://hwangjang.com/cardy/">라이브 서비스</a> ·
    <a href="#시연-영상">시연 영상</a> ·
    <a href="#주요-기능">주요 기능</a> ·
    <a href="#uiux-쇼케이스">UI/UX 쇼케이스</a> ·
    <a href="#시스템-아키텍처">아키텍처</a> ·
    <a href="#mcp-quickstart">MCP Quickstart</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="docs/be-myagent-guide.md">Be My Agent 가이드</a>
  </p>
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png" />
    <img src="docs/assets/hero-light.png" alt="Notion 블루 대시보드, Cardy Agent 월간 요약, 모바일 가계부" width="100%" />
  </picture>
</div>

---

## 시연 영상

<div align="center">
  <a href="https://youtu.be/jHYF7F__Me0">
    <img src="https://img.youtube.com/vi/jHYF7F__Me0/maxresdefault.jpg" alt="Cardy 시연 영상 (YouTube에서 보기)" width="100%" />
  </a>
  <p>
    <a href="https://youtu.be/jHYF7F__Me0"><strong>▶ YouTube에서 전체 시연 영상 보기 ↗</strong></a>
    &nbsp;·&nbsp;
    <a href="https://hwangjang.com/cardy/"><strong>라이브 서비스 체험하기 ↗</strong></a>
  </p>
</div>

### UI 인터랙션 미리보기

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cardy-demo-dark.gif" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/cardy-demo-light.gif" />
    <img src="docs/assets/cardy-demo-light.gif" alt="월별 지출, 영수증 등록, 채팅 전환, 테마 변경을 보여 주는 Cardy 데모" width="100%" />
  </picture>
  <p>
    <sub>
      01 · 월별 지출 대시보드 (Notion 블루)<br />
      02 · 영수증 사진 첨부 · MCP 외화 자동 환산<br />
      03 · 플로팅 ↔ 전체화면 대화 유지<br />
      04 · Notion 10색 팔레트 · 모드 전환 (라이트 → 다크 / 다크 → 라이트)
    </sub>
  </p>
  <p>
    전체 해상도 UI 데모 (MP4 · 1280×764) ·
    <a href="docs/assets/cardy-demo-light.mp4"><strong>라이트 모드에서 시작</strong></a>
    &nbsp;·&nbsp;
    <a href="docs/assets/cardy-demo-dark.mp4"><strong>다크 모드에서 시작</strong></a>
  </p>
</div>

---

## 주요 기능

| 대화로 움직이는 가계부 | 국내 카드 거래 자동 수집 |
| --- | --- |
| **Cardy Agent**가 한국어 MCP 도구 23개로 수동 거래 등록·삭제, 지출 요약, 거래 새로고침, 분류 수정, 그룹 가계부 생성을 수행합니다. 작업이 완료되면 웹 화면이 자동으로 갱신됩니다. | **CODEF**로 연결한 카드사에서 원하는 카드만 선택해 등록할 수 있습니다. 해외 외화 결제는 카드사 원화 금액을 우선 사용하고, 없을 때는 결제 당일 환율로 자동 원화 변환해 기록합니다. |
| **한국 소비 패턴 맞춤 자동 분류** | **함께 쓰는 그룹 가계부** |
| 가맹점 근거 분석과 선택형 AI 분류 워커를 조합해 거래를 **11개 대분류 · 32개 소분류**로 자동 정리합니다. 사용자가 한 번 수동으로 수정한 분류는 최우선으로 유지됩니다. | 초대 코드로 그룹에 참여하면 멤버들의 카드 거래가 그룹 가계부에 함께 집계됩니다. 그룹장이 코드를 발급·재발급하고 구성원을 관리하며, 모든 거래에 소유자가 표시됩니다. |

---

## UI/UX 쇼케이스

### 1. Cardy Agent — 플로팅에서 전체화면으로

우하단 플로팅 위젯과 좌측 사이드바의 전체화면 `#/chat`을 오가도 진행 중인 대화, 작성 중인 메시지, 첨부 사진이 그대로 이어집니다. 채팅 입력에는 `shadcn/ui`의 `Input Group`을, 사진 미리보기와 메시지에는 `shadcn AI Elements`의 `Attachment`와 `Message`를 사용합니다.

웹에서 영수증이나 현금 거래를 수동으로 등록하려면 **Cardy Agent**에게 요청하세요. **사진 첨부**로 영수증을 보내면 에이전트가 가맹점, 결제일, 금액, 통화를 읽고 MCP의 `transaction_create`를 호출합니다. 영수증에 원화 금액이 있으면 그 금액을 우선 적용하고, 외화 금액만 있으면 결제일 기준 환율을 적용해 원화로 환산합니다. 수동으로 등록한 거래는 에이전트에게 삭제를 요청할 수 있습니다.

데모 속 **BLUE BOTTLE NYC** 영수증은 **2026-11-20**에 결제한 **USD 12.50**을 **1 USD = ₩1,339.44**로 환산해 **₩16,743**으로 기록합니다. 거래 상세에서 **원래 외화**와 **환율 기준**을 확인할 수 있습니다. 가계부에는 원래 통화·금액, 적용 환율·기준일·출처, 수동 등록 여부를 함께 저장합니다.

데모는 Be My Agent 모의 응답과 고정 환율을 사용해 실제 MCP 거래 등록과 가계부 자동 갱신 과정을 보여 줍니다.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mockup-agent-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/mockup-agent-light.png" />
    <img src="docs/assets/mockup-agent-light.png" alt="플로팅 채팅의 receipt-nyc.png 첨부와 전체화면의 ₩16,743 거래 등록 결과" width="100%" />
  </picture>
</p>

### 2. 월별 지출 분석 — 요약부터 거래 상세까지

월 총지출과 전월 대비 증감률, 거래 건수, 하루 평균 지출을 세 장의 요약 카드로 정리합니다. 전월 비교 누적 지출 차트, 4단계 일별 히트 달력, 11개 대분류·32개 소분류 도넛 차트에서 날짜나 카테고리를 눌러 즉시 필터링하고, 거래 표에서 검색하거나 분류를 바로 수정할 수 있습니다.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mockup-analytics-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/mockup-analytics-light.png" />
    <img src="docs/assets/mockup-analytics-light.png" alt="4단계 블루 히트 달력, 10개 대분류 도넛, BLUE BOTTLE NYC 거래 내역" width="100%" />
  </picture>
</p>

### 3. 국내 7개 카드사 연동 & 함께 쓰는 그룹 가계부

비밀번호 방식으로 연결할 수 있는 국내 7개 카드사(**KB국민·삼성·NH농협·BC·신한·우리·전북카드**)를 지원하며, 카드사별 공식 아이디/비밀번호 복구 링크와 안내를 함께 제공합니다. 카드 등록이나 연결을 해제해도 기존 거래 기록은 안전하게 보존됩니다.

그룹 가계부의 거래 표에서 **구성원**을 먼저 선택하면 해당 구성원의 카드만 카드 필터에 표시됩니다. 구성원 선택을 바꾸거나 해제하면 카드 선택도 초기화됩니다.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mockup-cards-groups-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/mockup-cards-groups-light.png" />
    <img src="docs/assets/mockup-cards-groups-light.png" alt="카드 관리와 우리집 가계부의 구성원 선택 전후 카드 필터" width="100%" />
  </picture>
</p>

### 4. 라이트·다크 모드와 Notion 10색 테마

처음 열면 **라이트 모드 + Notion 블루**가 적용됩니다. 상단의 **테마 색상** 메뉴에서 Notion 팔레트 10가지 중 하나를 고르고, 옆의 해·달 버튼으로 라이트·다크 모드를 전환할 수 있습니다. 색상과 모드 설정은 브라우저에 저장됩니다.

두 모드의 10가지 팔레트 모두 주요 버튼, 사이드바 강조 영역, 달력 히트맵에서 글자와 배경의 명암비가 **4.5:1 이상**인 것을 확인했습니다. [WCAG 2.2 AA 일반 텍스트 기준](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)

---

## 시스템 아키텍처

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture-light.png" />
    <img src="docs/assets/architecture-light.png" alt="Cardy 3D 아이소메트릭 시스템 아키텍처 (Isoflow)" width="100%" />
  </picture>
</p>
<p align="center">
  <sub>원본 편집 파일: <a href="docs/diagrams/cardy-architecture.isoflow.json"><code>docs/diagrams/cardy-architecture.isoflow.json</code></a> (Isoflow / FossFLOW 호환)</sub>
</p>

### 에이전트 오케스트레이션 · Knowledge RAG · MCP 흐름

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agent-flow-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/agent-flow-light.png" />
    <img src="docs/assets/agent-flow-light.png" alt="Cardy 에이전트 오케스트레이션, Knowledge RAG 및 MCP 실행 흐름 (D2)" width="720" />
  </picture>
</p>
<p align="center">
  <sub>원본 소스: <a href="docs/diagrams/cardy-agent-flow.d2"><code>docs/diagrams/cardy-agent-flow.d2</code></a> (D2 ELK)</sub>
</p>

- **세션 격리 및 테스트 계정 단일 DB 연동**: Cardy 웹 로그인은 `HttpOnly` 세션 쿠키를 사용합니다. 테스트 계정은 Be My Agent의 **Cardy MCP 서버**와 **메인 에이전트**에 직접 연결되어 운영 엔드포인트 대화와 Cardy 웹 화면이 단일 DB로 실시간 동기화되며, 일반 계정은 자체 SQLite DB와 CODEF 카드 연결로 완전 분리됩니다.
- **플랫폼 내부 완결형 에이전트 구성**: Be My Agent 플랫폼 내부의 **`cardy` 메인 에이전트**(`claude-opus-5-5`, Vision 영수증·외화 판독 및 11/32 자동 분류)에 **에이전트 하네스**(최대 도구 호출 30회 · 최대 실행 시간 300초), 플랫폼 Git 빌드로 배포한 **Cardy MCP 서버**(`Streamable HTTP /mcp` · 23개 도구 · AI Safe Evaluator 100% 통과), **Knowledge RAG**(`korean-cards-benefits.md` · 도구 모드 · Top-K 5)를 외부 URL 없이 연결했습니다. ([Be My Agent 구성 가이드](docs/be-myagent-multi-agent.md) · [7개 카드사 Knowledge 문서](docs/knowledge/korean-cards-benefits.md))
- **응답 비밀정보 마스킹 & 출력 가드레일**: 채팅 프록시는 응답 본문에 세션 쿠키, 대화 토큰, API 키 원문이 포함되면 안전한 안내 문구로 즉시 치환하며, Be My Agent Builder의 **`Tokens/Passwords` 출력 가드레일**(`PII` OFF로 그룹 가계부 구성원 이름·이메일 오탐 방지)과 함께 동작합니다. ([Be My Agent 구성 가이드](docs/be-myagent-multi-agent.md#step-1-cardy-메인-에이전트-캔버스-배선))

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
| **카드** | **6개** · `/api/cards`, `connections`, `register`, `refresh` 등 | **6개** · `cards_list`, `cards_connect`, `cards_disconnect`, `cards_register`, `cards_unregister`, `cards_refresh` |
| **거래 · 분류** | **4개** · `/api/categories`, `/api/transactions` (수동 등록·삭제·분류 수정) | **4개** · `categories_list`, `transaction_update_category`, `transaction_create`, `transaction_delete` |
| **대시보드** | **2개** · `/api/dashboard/personal`, `/api/dashboard/groups/{group_id}` | **2개** · `dashboard_personal`, `dashboard_group` |
| **그룹** | **7개** · `/api/groups`, `invite-code`, `join`, `leave`, `members` 등 | **7개** · `groups_list`, `groups_create`, `groups_detail`, `groups_create_invite_code`, `groups_join`, `groups_leave`, `groups_remove_member` |
| **웹 채팅** | **3개** · `/api/chat/status`, `/api/chat`, `/api/chat/{conversation_id}` | — |

REST API 26개 외에 상태 확인용 `GET /healthz`를 제공합니다. MCP 서버(`/mcp`)는 별도 API 키 없이 Streamable HTTP URL만으로 바로 연결할 수 있으며, 각 사용자 데이터는 `auth_login` / `auth_register`로 발급받은 `session_token`으로 보호됩니다. 플랫폼 배포와 플로우 구성은 [Be My Agent 연결 가이드](docs/be-myagent-guide.md) 및 [Be My Agent 구성 가이드](docs/be-myagent-multi-agent.md)를 참고하세요.

---

## MCP Quickstart

Cardy MCP 서버는 **Streamable HTTP (`MCP 2025-06-18`)** 방식을 지원하며, **별도 API 키나 헤더 없이** URL만으로 바로 연결할 수 있습니다.

- **라이브 MCP URL**: `https://hwangjang.com/cardy/mcp` *(로컬 실행 시: `http://127.0.0.1:8000/mcp`)*

### Claude Code

```bash
claude mcp add --transport http cardy https://hwangjang.com/cardy/mcp
```

연결 확인은 `claude mcp list` 또는 세션 내 `/mcp` 명령으로 할 수 있습니다. 프로젝트 단위로 공유하려면 프로젝트 루트의 `.mcp.json`에 아래 설정을 추가합니다.

```json
{
  "mcpServers": {
    "cardy": {
      "type": "http",
      "url": "https://hwangjang.com/cardy/mcp"
    }
  }
}
```

### Codex (OpenAI Codex CLI)

```bash
codex mcp add cardy --url https://hwangjang.com/cardy/mcp
```

연결 확인은 `codex mcp list` 또는 세션 내 `/mcp` 명령으로 할 수 있습니다. 설정 파일(`~/.codex/config.toml` 또는 프로젝트 `.codex/config.toml`)에 직접 추가할 수도 있습니다.

```toml
[mcp_servers.cardy]
url = "https://hwangjang.com/cardy/mcp"
```

### Antigravity

전역 설정 파일 `~/.gemini/config/mcp_config.json`에 아래 항목을 추가합니다.

```json
{
  "mcpServers": {
    "cardy": {
      "url": "https://hwangjang.com/cardy/mcp"
    }
  }
}
```

저장 후 세션을 새로 열거나 **Additional Options (`...`) > MCP Servers**에서 `cardy` 도구 23개가 연결되었는지 확인할 수 있습니다.

### 연결 후 바로 써 보기

클라이언트 연결이 끝나면 대화창에 바로 요청해 보세요.

1. `"Cardy에 내 이메일로 가입(또는 로그인)하고 등록된 카드 목록 보여 줘."`
2. `"이번 달 지출 합계랑 카테고리별 비중, 미분류 거래를 정리해 줘."`
3. `"방금 결제한 스타벅스 5,800원 거래를 오늘 날짜로 가계부에 기록해 줘."`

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
│   ├── card_benefits.py     # 일반 계정용 국내 7개 카드사 혜택 Knowledge 검색기
│   ├── local_agent.py       # 일반 계정용 Letsur 기반 Cardy Agent (21개 도구·Vision·가드레일)
│   ├── fx.py                # 결제 당일 과거 환율 조회 및 SQLite 캐시 (원화 변환)
│   ├── dashboard.py         # 개인·그룹 월별 지출 집계 및 거래 필터 조회
│   ├── groups.py            # 그룹 생성, 초대 코드, 멤버 관리
│   ├── demo.py              # 선택형 테스트 계정 초기화 (로그아웃 시 모의 카드 데이터 복구)
│   ├── demo_proxy.py        # 테스트 계정 전용 원격 Cardy MCP 서버 프록시 (단일 DB 동기화)
│   ├── chat.py              # Be My Agent 인증 채팅 프록시 & 대화 세션 스토어
│   ├── mcp.py               # Streamable HTTP /mcp 서버 (도구 23개)
│   ├── mcp_safety.py        # MCP 도구 입출력 프롬프트 인젝션·역할 가장 방어 및 정제
│   ├── db.py                # SQLite 연결 관리
│   └── static/              # FastAPI가 서빙하는 UI 빌드 산출물 위치
├── frontend/                # React + TypeScript + Vite + shadcn/ui 웹 앱
│   ├── src/pages/           # 가계부, Cardy Agent(/chat), 카드·그룹 관리 화면
│   ├── src/components/      # 대시보드 차트·달력·표, 플로팅 채팅, shadcn/ui
│   ├── src/hooks/           # 인증, 그룹, 공유 채팅 세션(ChatProvider), 테마
│   └── scripts/             # 빌드 산출물을 ledger/static에 원자적 반영 (publish:ui)
├── docs/
│   ├── assets/                 # README 라이트·다크 목업, 아키텍처·흐름도 및 데모 영상
│   ├── diagrams/               # Isoflow(.isoflow.json) · D2(.d2) 원본 다이어그램 소스
│   ├── knowledge/              # Knowledge RAG용 국내 7개 카드사 혜택·전월 실적 문서
│   ├── be-myagent-guide.md     # Be My Agent MCP 연결 및 도구 23개 레퍼런스 가이드
│   └── be-myagent-multi-agent.md # Be My Agent cardy 에이전트·하네스·Knowledge·가드레일 구성 가이드
├── tests/                   # 백엔드 단위·통합 테스트 (194개)
├── Dockerfile               # Be My Agent 「MCP Server 배포」(Git 소스 빌드)용 컨테이너 이미지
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
2. **카드 관리**에서 카드사를 선택합니다. 기본 `CODEF_MODE=mock` 환경에서는 아이디·비밀번호에 각각 `test`를 입력하면 샘플 카드를 바로 연결할 수 있습니다.
3. 원하는 카드를 등록하면 **내 가계부**에 샘플 거래와 차트·달력이 즉시 표시됩니다.

프런트엔드를 핫 리로드로 개발할 때는 백엔드를 실행한 상태에서 별도 터미널에 `npm --prefix frontend run dev`를 실행합니다. 웹 내장 `Cardy Agent` 채팅을 활성화하려면 `.env`에 `BMA_AGENT_URL`·`BMA_API_KEY`(Be My Agent) 또는 `LETSUR_API_KEY`·`LETSUR_CHAT_MODEL`(OpenAI 호환 게이트웨이)을 설정합니다.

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
| **AI 채팅** | `BMA_AGENT_URL`, `BMA_API_KEY` | *(빈 값)* | 웹 내장 `Cardy Agent` 채팅에서 호출할 배포된 Be My Agent URL과 API 키 |
| | `BMA_TIMEOUT_SECONDS` | `60` | Be My Agent 응답 대기 제한 시간 (5~300초) |
| **테스트 계정** | `DEMO_ACCOUNT_EMAIL`, `DEMO_ACCOUNT_PASSWORD` | *(빈 값)* | 선택형 테스트 계정 (모의 카드 데이터 및 로그아웃 자동 초기화 활성화) |
| | `DEMO_ACCOUNT_NAME`, `DEMO_INVITE_CODE` | `심사위원`, `TEST-TEST` | 테스트 계정 표시 이름 및 그룹 참여용 고정 초대 코드 |
| | `DEMO_MCP_URL`, `DEMO_MCP_API_KEY` | *(빈 값)* | 테스트 계정의 Cardy 웹 요청을 플랫폼 배포 Cardy MCP 서버로 프록시할 주소와 API 키 |
| | `DEMO_BMA_AGENT_URL`, `DEMO_BMA_API_KEY` | *(빈 값)* | 테스트 계정의 Cardy Agent 채팅에서 호출할 운영 엔드포인트와 API 키 |
| **AI 자동 분류 · 일반 계정 채팅** | `LETSUR_BASE_URL` | `https://gw.letsur.ai/v1` | OpenAI 호환 AI 게이트웨이 HTTPS 기본 URL |
| | `LETSUR_API_KEY`, `LETSUR_MODEL` | *(빈 값)* | AI 자동 분류(`categorizer`) API 키 및 모델 코드 (예: `claude-sonnet-5-5`) |
| | `LETSUR_CHAT_MODEL`, `LETSUR_GUARDRAIL_MODEL` | *(빈 값)* | 일반 계정 Cardy Agent 채팅 모델(예: `claude-opus-5-5`) 및 출력 가드레일 모델(예: `claude-sonnet-5-5`) |
| | `LETSUR_CHAT_TIMEOUT_SECONDS`, `LETSUR_CHAT_MAX_TOOL_CALLS` | `120`, `30` | 일반 계정 채팅 턴 제한 시간(10~300초) 및 최대 도구 호출 횟수(1~50회) |

</details>

---

## 테스트 및 빌드 검증

```bash
# 백엔드 단위·통합 테스트 (194개)
.venv/bin/python -m unittest discover -s tests -v

# 프런트엔드 타입체크 및 프로덕션 빌드
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

---

## 라이선스

이 프로젝트는 [MIT License](LICENSE)를 따릅니다.
