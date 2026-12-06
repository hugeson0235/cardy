# Cardy — AI 에이전트 기반 K-가계부

**Cardy**는 국내 카드사 거래 내역을 자동으로 수집·분류하고, 대시보드와 대화형 AI 에이전트(**Cardy Agent**)로 개인·그룹 지출을 함께 관리하는 한국어 웹 가계부입니다.

- **라이브 서비스**: <https://hwangjang.com/cardy/>
- **Be My Agent 연결 가이드**: [docs/be-myagent-guide.md](docs/be-myagent-guide.md)
- **라이선스**: [MIT License](LICENSE)

---

## 주요 기능

### 1. Cardy Agent (대화형 AI 가계부)
- **플로팅 & 전체화면 채팅 UI**: 로그인 후 우하단 플로팅 채팅 위젯과 좌측 사이드바의 `Cardy Agent` 전체화면 페이지(`/chat`)를 오가며 대화할 수 있습니다. 최대화·최소화 전환 시 진행 중인 대화와 작성 중인 입력이 그대로 유지됩니다.
- **MCP 기반 실제 작업 실행**: 내장 Streamable HTTP `/mcp` 서버가 가계부 핵심 기능 **21개**를 한국어 MCP 도구로 제공합니다. 대화로 지출을 조회하거나 거래 분류를 수정하고, 그룹 가계부를 만들거나 거래를 새로고침하면 웹 화면도 자동으로 갱신됩니다.
- **인증·세션 격리 및 가드레일**: 웹 브라우저는 `HttpOnly` 세션 쿠키를 사용하고, `/api/chat` 프록시는 대화 전용 단기 토큰(2시간 TTL)을 별도 발급·만료 처리하며 응답에서 민감 문자열을 제거합니다. Be My Agent 측 출력 가드레일(PII·토큰/비밀번호 차단)과 함께 동작하도록 설계했습니다.

### 2. 국내 카드사 연동 & 자동 동기화
- **CODEF 기반 카드 연결**: 비밀번호 방식으로 연결할 수 있는 국내 7개 카드사(**KB국민·삼성·NH농협·BC·신한·우리·전북카드**)를 지원하며, 카드사별 공식 아이디/비밀번호 복구 링크와 안내를 함께 제공합니다.
- **유연한 실행 모드**: `mock` / `sandbox` / `demo` / `live` 모드를 지원합니다. 기본 `mock` 모드에서는 외부 인증 없이 샘플 카드와 거래 내역으로 전체 흐름을 바로 체험할 수 있습니다.
- **선택 등록 & 거래 보존**: 보유 카드 중 원하는 카드만 골라 등록·수집하며, 매일 한국시간(KST) 04시 자동 동기화와 수동 새로고침을 지원합니다. 카드 등록이나 카드사 연결을 해제해도 기존 거래 기록은 삭제되지 않습니다.

### 3. AI 자동 카테고리 분류 & 수동 수정 유지
- **한국 소비 패턴 맞춤 분류 체계**: **11개 대분류 · 32개 소분류**(식비, 교통·차량, 쇼핑, 주거, 공과금·통신, 여행·여가, 의료·건강, 교육·육아, 선물·기부, 금융 비용, 기타)를 제공합니다.
- **백그라운드 자동 분류 워커**: 가맹점 증거 기반 규칙 분류와 선택적 AI 게이트웨이(OpenAI 호환 Chat Completions)를 조합해 신규 거래를 자동으로 분류합니다. 사용자가 한 번 수동으로 수정한 분류는 최우선으로 유지됩니다.

### 4. 지출 분석 대시보드 & 그룹 가계부
- **월별 지출 대시보드**: 요약 카드 3종(월 총 지출 및 전월 대비 증감률, 거래 건수, 하루 평균 지출), 전월 비교 누적 지출 차트, 일별 지출 4단계 히트 달력, 대분류·소분류 도넛 차트, 검색·필터·상세 분류 수정이 가능한 거래 표를 제공합니다.
- **함께 쓰는 그룹 가계부**: 가족·커플·여행 모임용 그룹을 만들고 그룹장이 초대 코드를 발급·재발급할 수 있습니다. 초대 코드로 참여하면 멤버들의 카드 거래가 그룹 가계부에 함께 집계되며, 거래별 소유자 확인과 멤버 내보내기·탈퇴를 지원합니다.
- **반응형 UI & 테마**: 데스크톱과 모바일 환경에 맞춰 동작하며 라이트·다크 테마를 지원합니다.

---

## 시스템 아키텍처

```mermaid
flowchart LR
    User["사용자 (웹 / 모바일)"] --> Web["Cardy Web UI (React · shadcn/ui · AI Elements)"]
    Web -->|"REST API /api/* (HttpOnly 쿠키)"| Backend["Cardy Backend (FastAPI · SQLite)"]
    Web -->|"/api/chat (플로팅 · 전체화면)"| Backend

    Backend -->|"카드·거래 동기화"| Codef["CODEF API (mock / demo / live)"]
    Backend -->|"백그라운드 거래 분류"| Categorizer["AI 분류 게이트웨이 (선택 구성)"]
    Backend -->|"대화 프록시 (단기 토큰)"| BMA["Be My Agent (cardy 에이전트 + 가드레일)"]
    BMA -->|"Streamable HTTP /mcp"| Backend
```

---

## 기술 스택

| 영역 | 구성 |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, shadcn/ui, shadcn AI Elements, Recharts, TanStack Table, Vaul |
| **Backend** | Python 3.11+, FastAPI, Uvicorn, SQLite, httpx, cryptography (Fernet 암호화) |
| **Agent & MCP** | Streamable HTTP MCP (`2025-06-18`), Kakao Enterprise Be My Agent, OpenAI 호환 AI 게이트웨이 |
| **Card Data** | CODEF Connected ID (`mock` / `sandbox` / `demo` / `live`) |

---

## API 및 MCP 구성

### REST API (24개 + `/healthz`)

| 도메인 | 개수 | 주요 엔드포인트 |
| --- | :---: | --- |
| 인증 (`auth`) | 4 | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| 카드 (`cards`) | 6 | `GET /api/cards`, `POST /api/cards/connections`, `DELETE /api/cards/connections/{issuer}`, `POST /api/cards/register`, `DELETE /api/cards/{card_id}/registration`, `POST /api/cards/refresh` |
| 분류 (`categories`) | 2 | `GET /api/categories`, `PUT /api/transactions/{transaction_id}/category` |
| 대시보드 (`dashboard`) | 2 | `GET /api/dashboard/personal`, `GET /api/dashboard/groups/{group_id}` |
| 그룹 (`groups`) | 7 | `GET/POST /api/groups`, `GET /api/groups/{group_id}`, `POST /api/groups/{group_id}/invite-code`, `POST /api/groups/join`, `POST /api/groups/{group_id}/leave`, `DELETE /api/groups/{group_id}/members/{user_id}` |
| AI 채팅 (`chat`) | 3 | `GET /api/chat/status`, `POST /api/chat`, `DELETE /api/chat/{conversation_id}` |

### Streamable HTTP MCP (`/mcp`, 한국어 도구 21개)

- 인증 4개(`auth_*`), 카드 6개(`cards_*`), 분류 2개(`categories_list`, `transaction_update_category`), 대시보드 2개(`dashboard_personal`, `dashboard_group`), 그룹 7개(`groups_*`)를 제공합니다.
- 서버 연결에는 `X-MCP-API-Key` 헤더를, 개별 사용자 작업에는 `auth_register` / `auth_login`으로 발급된 `session_token`을 사용합니다.
- 전체 도구 스키마, Be My Agent Builder 플로우 구성, 권장 시스템 지시문은 [Be My Agent 연결 가이드](docs/be-myagent-guide.md)에서 확인할 수 있습니다.

---

## 프로젝트 구조

```text
cardy/
├── ledger/                  # FastAPI 백엔드 & SQLite 도메인 로직
│   ├── main.py              # 앱 생성, 라우터·정적 UI 마운트, 백그라운드 워커 수명주기
│   ├── identity.py          # 회원가입·로그인, HttpOnly 쿠키 & 단기 세션 토큰
│   ├── cards.py             # 카드사 연결, 보유 카드 등록, 거래 동기화
│   ├── codef.py             # CODEF 클라이언트 (mock / sandbox / demo / live)
│   ├── issuers.py           # 국내 카드사 지원 매트릭스 및 공식 복구 안내
│   ├── categories.py        # 11개 대분류·32개 소분류 체계 및 자동 분류 워커
│   ├── category_evidence.py # 가맹점 기반 휴리스틱 분류 근거 추출
│   ├── assistant_gateway.py # 선택적 OpenAI 호환 AI 분류 게이트웨이
│   ├── dashboard.py         # 개인·그룹 월별 지출 집계 및 거래 필터 조회
│   ├── groups.py            # 그룹 생성, 초대 코드, 멤버 관리
│   ├── chat.py              # Be My Agent 인증 채팅 프록시 & 세션 스토어
│   ├── mcp.py               # Streamable HTTP /mcp 서버 (도구 21개)
│   ├── config.py            # 환경 변수 로드 및 검증
│   └── db.py                # SQLite 연결 관리
├── frontend/                # React + TypeScript + Vite + shadcn/ui 웹 앱
│   ├── src/pages/           # 가계부, Cardy Agent 전체화면(/chat), 카드·그룹 관리
│   ├── src/components/      # 대시보드 차트·달력·표, 플로팅 채팅, shadcn/ui 컴포넌트
│   ├── src/hooks/           # 인증, 그룹, 공유 채팅 세션(ChatProvider), 테마 훅
│   └── scripts/             # 빌드 산출물을 ledger/static으로 원자적 반영 (publish:ui)
├── docs/                    # Be My Agent 연동 및 에이전트 설정 가이드
└── tests/                   # 백엔드 단위·통합 테스트 (101개)
```

---

## 로컬 실행

Python 3.11 이상과 Node.js 22.12 이상이 필요합니다. 저장소 루트에서 실행합니다.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run publish:ui
cp -n .env.example .env
.venv/bin/python -m uvicorn ledger.main:app --host 127.0.0.1 --port 8000
```

실행 후 브라우저에서 <http://127.0.0.1:8000>을 엽니다.

1. 계정을 만든 뒤 **카드 관리**에서 원하는 카드사를 선택합니다.
2. 기본 `CODEF_MODE=mock` 환경에서는 아이디·비밀번호에 각각 `demo`를 입력해 연결한 뒤 보유 카드를 등록하면 샘플 거래가 가계부에 바로 반영됩니다.
3. 프론트엔드만 핫 리로드로 개발할 때는 별도 터미널에서 `npm --prefix frontend run dev`를 실행합니다.

---

## 환경 변수

`.env.example`을 `.env`로 복사해 필요한 항목을 설정합니다.

| 구분 | 변수 | 기본값 및 설명 |
| --- | --- | --- |
| **기본 / 보안** | `DATABASE_PATH` | `data/ledger.sqlite3`. 사용자·카드·거래·세션을 저장하는 SQLite 경로 |
| | `DATA_ENCRYPTION_KEY` | 카드 연결 정보 암호화용 Fernet 키 (미지정 시 DB 옆에 키 파일 자동 생성) |
| | `PUBLIC_ORIGIN`, `SESSION_COOKIE_SECURE` | HTTPS 배포 시 공개 출처(예: `https://hwangjang.com`)와 `true` 설정 |
| **CODEF / 동기화** | `CODEF_MODE` | `mock` (`sandbox`, `demo`, `live` 선택 가능) |
| | `CODEF_CLIENT_ID`, `CODEF_CLIENT_SECRET`, `CODEF_PUBLIC_KEY` | `mock` 외 모드에서 필요한 CODEF 인증 정보 |
| | `CODEF_TIMEOUT_SECONDS` | CODEF 요청 제한 시간 (기본 `45`초) |
| | `SYNC_ENABLED`, `SYNC_HOUR_KST`, `SYNC_INTERVAL_SECONDS` | 자동 거래 동기화 설정 (기본 `true`, KST `4`시, `60`초 간격 확인) |
| **MCP / AI 채팅** | `MCP_API_KEY` | `/mcp` 서버 인증 키. 공개 배포 시 필수이며 Builder의 `X-MCP-API-Key` 헤더와 동일하게 설정 |
| | `BMA_AGENT_URL`, `BMA_API_KEY` | 웹 내장 `Cardy Agent` 채팅에서 호출할 배포된 Be My Agent 엔드포인트와 API 키 |
| | `BMA_TIMEOUT_SECONDS` | Be My Agent 응답 대기 제한 시간 (기본 `60`초) |
| **AI 자동 분류** | `LETSUR_BASE_URL`, `LETSUR_API_KEY`, `LETSUR_MODEL` | 선택 사항인 AI 거래 자동 분류 설정 (기본 URL `https://gw.letsur.ai/v1`) |

---

## 테스트 및 빌드 검증

```bash
# 백엔드 단위·통합 테스트 (101개)
.venv/bin/python -m unittest discover -s tests -v

# 프론트엔드 타입체크 및 프로덕션 빌드
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

---

## 라이선스

이 프로젝트는 [MIT 라이선스](LICENSE)를 따릅니다.
