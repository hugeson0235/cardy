# Cardy

Cardy는 카드 거래를 모아 지출을 파악하고 그룹 가계부를 함께 보는 한국어 웹 가계부입니다.

- **웹 UI**는 React·TypeScript·Vite·Tailwind CSS로 만들고, 화면은 shadcn/ui 공식 블록(login-01, signup-01, dashboard-01, Area·Pie 차트, Calendar)을 바탕으로 구성합니다. 사이드바에서 내 가계부, 그룹 가계부, 카드 관리, 그룹 관리를 열고, 가계부에서는 요약 카드, 누적 지출과 전월 비교, 일별 달력, 대분류·소분류별 비중, 거래 표로 월별 지출을 확인합니다. 라이트·다크 테마를 지원합니다.
- **FastAPI와 SQLite**는 인증 4개, 카드 6개, 카테고리 2개, 대시보드 2개, 그룹 7개로 총 **21개 REST API**를 제공합니다. 웹 로그인은 HttpOnly 세션 쿠키를 사용합니다. 초대 코드로 그룹에 참여하면 과거 거래를 포함한 모든 카드 거래가 그룹에 공유됩니다.
- **Streamable HTTP `/mcp`**는 같은 백엔드 기능을 한국어 MCP 도구 21개로 제공합니다. Builder는 서버 API 키로 연결하고, 도구 호출에는 가입 또는 로그인에서 발급받은 사용자별 `session_token`을 사용합니다. [Be My Agent 연결 가이드](docs/be-myagent-guide.md) · [MCP 전송 규격](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)

## 실행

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

브라우저에서 <http://127.0.0.1:8000>을 엽니다. 가입 후 **카드 관리**에서 카드사를 선택하고 카드사 웹 아이디와 비밀번호에 각각 `demo`를 입력해 연결합니다. 기본 `mock` 모드에서는 보유 카드 중 하나를 등록하면 샘플 거래가 개인 가계부에 표시됩니다.

## 환경 변수

| 변수 | 기본값 및 용도 |
| --- | --- |
| `DATABASE_PATH` | `data/ledger.sqlite3`. 사용자·거래·세션을 저장하는 SQLite 파일 |
| `DATA_ENCRYPTION_KEY` | 카드 연결 정보 암호화용 Fernet 키. 생략하면 DB 옆에 키 파일을 생성 |
| `PUBLIC_ORIGIN`, `SESSION_COOKIE_SECURE` | HTTPS 배포 시 공개 출처(예를 들어 `https://hwangjang.com`)와 `true` 지정 |
| `MCP_API_KEY` | 외부 연결용 서버 키. 공개 배포 시 설정하고 Builder의 `X-MCP-API-Key` 헤더에 같은 값 지정 |
| `CODEF_MODE` | 기본값 `mock`. `sandbox`, `demo`, `live` 사용 가능 |
| `CODEF_CLIENT_ID`, `CODEF_CLIENT_SECRET`, `CODEF_PUBLIC_KEY` | `mock` 외 모드에 필요한 CODEF 인증 정보 |
| `CODEF_TIMEOUT_SECONDS` | CODEF 요청 제한 시간. 기본 45초 |
| `SYNC_ENABLED`, `SYNC_HOUR_KST`, `SYNC_INTERVAL_SECONDS` | 자동 거래 갱신 설정. 기본 활성화, 한국시간 04시, 60초 주기 확인 |
| `LETSUR_BASE_URL`, `LETSUR_API_KEY`, `LETSUR_MODEL` | 선택 사항인 Letsur AI 자동 분류 설정. 기본 URL은 `https://gw.letsur.ai/v1` |

## 테스트

```bash
.venv/bin/python -m unittest discover -s tests -v
```

[MIT 라이선스](LICENSE)
