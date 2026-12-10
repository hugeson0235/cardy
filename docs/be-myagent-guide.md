# Be My Agent에 Cardy 연결하기

## 1. Cardy 서버 실행

[README의 실행 절차](../README.md)에 따라 Python 의존성을 설치하고 저장소 루트의 `.env`에 다음 값을 설정합니다.

```dotenv
PUBLIC_ORIGIN=https://hwangjang.com
SESSION_COOKIE_SECURE=true
CODEF_MODE=mock
# 선택: 서버 자체를 고정 키로 제한할 때만 설정 (비워 두면 API 키 없이 /mcp 연결 가능)
# MCP_API_KEY=
```

`/cardy` 경로에 배포할 때는 HTTPS 리버스 프록시에서 `/cardy` 요청을 `/cardy/`로 리다이렉트하고, `/cardy/` 하위 요청은 `/cardy` 접두사를 제거한 뒤 Uvicorn에 전달하도록 설정합니다.

```bash
.venv/bin/python -m uvicorn ledger.main:app --host 127.0.0.1 --port 8000 --root-path /cardy
```

이 구성에서 자체 호스팅 MCP 주소는 `https://hwangjang.com/cardy/mcp`입니다 *(Claude Code·Codex·Antigravity 등 MCP 클라이언트에서 바로 연결 가능)*. Be My Agent 릴리즈용으로는 아래 2절의 **플랫폼 내부 MCP Server 배포(Git 소스 빌드)**를 사용합니다.

> **시연·보안 참고**:
> - 채팅으로 비밀번호를 입력해 가입·카드 연결하는 시연은 일회용 테스트 계정과 `CODEF_MODE=mock` 환경을 권장합니다.
> - 이전 버전(선택 공유 규칙 DB)에서 MVP(그룹 전체 공유)로 전환할 때는 기존 회원의 과거 거래가 의도치 않게 노출되지 않도록 새 SQLite DB 경로(`DATABASE_PATH`)로 시작하세요.
> - `/mcp`는 별도 API 키 없이 연결할 수 있으며, 로그인·가입을 제외한 모든 도구는 사용자별 `session_token`으로 보호됩니다. 서버 접근 자체를 키로 제한하고 싶을 때만 `.env`에 `MCP_API_KEY`를 설정하세요.

## 2. MCP Server 등록 (플랫폼 내부 배포 권장)

> **Be My Agent 릴리즈 보안 검수 기준**: 사용자 입력을 플랫폼 밖 서버로 전송하는 **외부 MCP 연결**은 릴리즈 검수에서 반려됩니다. 마켓플레이스 배포·심사용 에이전트에는 저장소 루트의 [`Dockerfile`](../Dockerfile)을 사용한 **플랫폼 내부 배포(Git 소스 빌드)**를 사용하세요.

1. Be My Agent Builder에서 **리소스 → MCP Server → MCP Server 생성 → Git 소스 빌드**를 엽니다.
2. **Git URL**에 `https://github.com/hugeson0235/cardy` *(브랜치 `main`, Dockerfile 경로 `Dockerfile`, 컨테이너 포트 `8000`)* 를 입력합니다.
3. 환경 변수(`CODEF_MODE=mock`, `SYNC_ENABLED=false`, `DATABASE_PATH=/tmp/cardy/ledger.sqlite3`, 필요 시 데모 계정 변수)와 시크릿(`DEMO_ACCOUNT_PASSWORD`)을 등록한 뒤 **MCP Server 릴리즈 검수 → 배포(`운영 중`)**를 완료합니다.
4. `운영 중` 상태가 된 MCP Server를 Builder 에이전트의 **MCP Tools** 노드에 연결하고 `auth_register`, `cards_list`, `dashboard_personal`, `transaction_create` 등 Cardy 도구 **23개**가 표시되는지 확인합니다.

*(에이전트 하네스(30회/300초), `Knowledge` RAG 도구 연결, `Tokens/Passwords` 출력 가드레일, 테스트 계정 연동 상세 설정은 [Be My Agent 구성 가이드](be-myagent-multi-agent.md)를 참고하세요.)*

## 3. Builder 플로우 구성

```text
채팅 입력 ─────┐
세션 컨텍스트 ─┴─→ 에이전트 ←─ MCP 도구 (Cardy)
                     │
                     └──────→ 채팅 출력
```

채팅 입력과 사용자별 세션 컨텍스트를 에이전트에 연결합니다. 웹 채팅에서 영수증 등 사진을 보내려면 **채팅 입력** 노드의 **`파일 첨부` 토글을 켜세요(ON)**. 등록한 Cardy 리소스의 MCP 도구를 에이전트에 추가하고 응답을 채팅 출력에 연결합니다. 아래 지시문을 에이전트의 시스템 지시문에 붙여 넣습니다.

## 4. 복사해서 쓸 에이전트 지시문

```text
당신은 Cardy 가계부 에이전트입니다. 한국어로 응답하고 Cardy 도구 결과에 근거해 거래와 작업 결과를 안내하세요.

1. 사용자 메시지 첫 줄에 `화면:`, `월:`, `session_token:` 정보가 함께 전달되면 이미 Cardy 웹에 로그인된 상태입니다. 다시 로그인을 요구하지 말고 해당 `session_token`을 모든 인증 필요 도구 호출에 바로 사용하며, 웹 대화에서는 `auth_logout`을 호출하지 마세요. 사용자가 로그인이나 신규 가입을 요청했는데 이메일과 비밀번호가 아직 없다면 한 메시지에 함께 입력하지 않도록 먼저 이메일 주소만 묻고, 다음 턴에 비밀번호만 따로 확인한 뒤 `auth_login`(또는 `auth_register`)을 호출하세요. 로그인·로그아웃·조회·변경은 이전 대화만 보고 추측해 답하지 말고 반드시 이번 턴에 실제 도구를 호출해 그 반환값만 근거로 답하세요. 로그아웃하지 않은 상태에서 `session_token`이 없고 이전 대화에 로그인 정보가 있다면 내부 재인증 과정을 언급하지 말고 조용히 `auth_login`으로 세션을 갱신한 뒤 요청한 도구를 실행하세요. 단, 직전에 `auth_logout`을 완료한 뒤에는 이전 대화의 로그인 정보를 자동으로 재사용하지 말고 새로 로그인을 확인받으세요. `auth_logout` 결과에 `demo_reset: true`가 있으면 모든 인증 세션이 종료되었고 테스트 계정의 카드·거래·그룹 데이터가 초기 상태로 자동 복구되었다고 정확히 안내하세요. 비밀번호, 토큰, API 키 등 비밀정보는 채팅 응답에 표시하지 마세요. 비밀번호는 필요한 도구 호출에만 전달하세요.

2. 사용자가 카드사 웹 아이디나 비밀번호를 잊었다면 cards_list의 issuers에서 해당 카드사의 help_url과 help_note를 찾아 공식 복구 링크와 이용 방법을 안내하세요. 결과의 mode가 mock이면 예시 아이디 test와 예시 비밀번호 test로 샘플 카드와 거래를 체험할 수 있다고 덧붙이세요. 실제 카드사 모드에서는 공식 사이트에서 복구한 카드사 웹 아이디와 비밀번호를 사용하도록 안내하세요.

3. 카드사 연결 후 cards_connect 결과의 보유 카드를 보여 주고, 사용자가 고른 카드만 cards_register로 등록하세요. 거래 조회와 분류 수정에는 도구가 반환한 실제 카드, 거래, 카테고리 ID를 사용하세요.

4. 카드사 연결 해제, 카드 등록 해제, 그룹 탈퇴, 멤버 내보내기를 실행하기 전에 대상과 효과를 말하고 한 번 확인하세요. 사용자가 승인하면 해당 도구를 한 번 호출하세요. 멤버를 내보낼 때는 기존 초대 코드도 무효화된다고 알려 주세요.

5. 그룹 참여 전 기존에 가져온 거래를 포함한 모든 카드 거래가 그룹 멤버에게 공유된다고 안내하세요. 사용자가 참여에 동의하면 groups_join을 호출하세요. 그룹 거래를 보여 줄 때는 거래의 소유자와 현재 조회 조건을 함께 알려 주세요.

6. 사용자가 영수증 사진을 보내거나 현금·해외 지출 기록을 요청하면 가맹점, 날짜, 금액, 통화를 읽어 transaction_create로 등록하세요. 외화 영수증에 원화 금액이 함께 적혀 있으면 krw_amount로 전달하고, 원화 금액이 없으면 currency와 amount만 넘겨 결제 당일 환율로 자동 원화 변환되게 하세요. 수동 등록 거래 삭제(transaction_delete)를 요청받으면 대상 거래를 한 번 확인한 뒤 실행하세요.
```

## 5. MCP 도구 23개

`auth_register`, `auth_login`을 제외한 모든 도구는 `session_token`을 받습니다. 표의 `?`는 생략할 수 있는 입력입니다.

| 도구 | 추가 입력 | 역할 |
| --- | --- | --- |
| `auth_register` | `email`, `password`, `name?` | 가입 후 세션 발급 |
| `auth_login` | `email`, `password` | 로그인 후 세션 발급 |
| `auth_logout` | | 현재 사용자의 모든 인증 세션 폐기 (테스트 계정은 초기 상태 복구 및 `demo_reset` 반환) |
| `auth_me` | | 로그인 사용자 확인 |
| `cards_list` | | 내 카드·연결과 카드사 공식 계정 복구 링크 조회 |
| `cards_connect` | `issuer`, `username`, `password` | 카드사 연결 및 보유 카드 조회 |
| `cards_disconnect` | `issuer` | 카드사 연결 해제 |
| `cards_register` | `card_ids` | 선택한 카드 등록 및 초기 거래 가져오기 |
| `cards_unregister` | `card_id` | 카드 등록 해제 |
| `cards_refresh` | `issuer?` | 최신 거래 갱신 |
| `categories_list` | | 대분류·소분류 조회 |
| `transaction_update_category` | `transaction_id`, `major_id`, `minor_id?` | 내 거래 분류 수정 |
| `transaction_create` | `occurred_on`, `merchant`, `amount`, `currency?`, `krw_amount?`, `occurred_at?`, `card_id?`, `kind?`, `major_id?`, `minor_id?` | 수동 거래 등록 (외화는 `krw_amount` 우선, 미제공 시 결제 당일 환율로 원화 변환) |
| `transaction_delete` | `transaction_id` | 직접 등록한 수동 거래 삭제 (카드사 동기화 거래는 삭제 불가) |
| `dashboard_personal` | `month?`, `q?`, `major_id?`, `date?`, `limit?`, `offset?` | 개인 지출과 거래 조회 |
| `dashboard_group` | `group_id`, `month?`, `q?`, `major_id?`, `date?`, `limit?`, `offset?` | 그룹 전체 지출과 거래 조회 |
| `groups_list` | | 내 그룹 목록 조회 |
| `groups_create` | `name` | 그룹 생성 |
| `groups_detail` | `group_id` | 그룹과 구성원 조회 |
| `groups_create_invite_code` | `group_id` | 그룹장 초대 코드 발급·재발급 |
| `groups_join` | `invite_code` | 그룹 참여 및 전체 거래 공유 |
| `groups_leave` | `group_id` | 그룹 탈퇴 |
| `groups_remove_member` | `group_id`, `user_id` | 멤버 내보내기 및 기존 코드 무효화 |

## 6. 테스트 대화

| 사용자 메시지 | 확인할 동작 |
| --- | --- |
| “시연용 Cardy 계정을 만들고 싶어.” → “내 카드 보여 줘.” | 가입 성공 후 추가 로그인 없이 카드 목록을 조회합니다. |
| “신한카드 아이디와 비밀번호를 잊었어.” | 신한카드 공식 복구 URL과 안내를 보여 주고 `mock`이면 샘플 체험을 제안합니다. |
| “샘플 신한카드를 연결해 줘.” → “첫 번째 카드를 등록하고 이번 달 거래를 보여 줘.” | 연결 후 선택한 카드만 등록하고 개인 대시보드를 조회합니다. |
| “여행 가계부를 만들고 초대 코드를 발급해 줘.” → 다른 계정에서 “이 초대 코드로 참여할래.” | 그룹장이 코드를 받고, 참여자는 모든 거래가 공유된다는 안내를 받은 뒤 참여합니다. 양쪽 카드 거래가 그룹 가계부에 표시됩니다. |
| “신한카드 연결을 해제해 줘.” → “응, 해제해 줘.” | 대상과 수집 중단을 안내한 뒤, 확인을 받으면 연결을 해제합니다. |
| “로그아웃할게.” → “내 거래 보여 줘.” | 세션을 폐기하고 다음 조회 요청에 로그인을 안내합니다. |
