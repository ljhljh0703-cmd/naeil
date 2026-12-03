# 내일은내일 모드

Claude Code 2.1.326 이상에서 입력창 위에 작업판 상태 한 줄을 표시합니다. 작업판 MCP를 통해 지금 할 일, 마일스톤 진행, 할 일을 잡은 세션, 작가 확인 대기 수를 읽습니다.

## 설치

저장소에서 `npm ci`와 `npm run build`를 실행합니다. Claude Code를 시작할 환경에 다음 값을 넣습니다.

| 환경 변수 | 값 |
|---|---|
| `NAEIL_MODE_MCP_ENTRY` | 저장소의 `dist/mcp-server.js` 절대 경로 |
| `NAEIL_MODE_API_KEY` | 작업판에서 발급받아 사용 중인 모드용 AI API 키 |
| `NAEIL_URL` | 작업판 주소. 같은 PC에서는 기본값 `http://127.0.0.1:3700`, 다른 기기에서는 작업판의 Tailscale HTTPS 주소 |

저장소 루트에서 PowerShell 7, Bash 또는 Zsh로 설치합니다.

```sh
claude plugin marketplace add "$PWD/mods" && claude plugin install naeil@naeil-local
```

## 명령

| 명령 | 동작 |
|---|---|
| `/naeil 끝` | 한 줄에 보이는 할 일의 완료를 보고합니다. 외부 입력은 작가 확인을 기다립니다. |
| `/naeil 막힘 <이유>` | 기술 문제로 표시하고 진행 메모에 이유를 남깁니다. |
| `/naeil 이어하기` | 지금 할 일의 인수인계 문서를 엽니다. |
| `/naeil 숨기기`, `/naeil 보이기` | 이 세션에서 한 줄을 숨기거나 다시 표시합니다. |

작업판 설정에서 **클로드 코드 모드 연결**을 끄면 연결한 모든 세션에서 한 줄을 숨깁니다. 작업판과 일반 MCP는 계속 기록을 받습니다. AI가 설정을 바꾸려면 일반 MCP의 `setSetting`에 이유를 한 줄 적습니다.

`claude plugin disable naeil`로 플러그인을 끌 수 있습니다. 열린 세션에서 `/reload-plugins`를 실행하거나 새 세션을 시작하면 반영됩니다. 서버에 연결하지 못하면 한 줄에서 연결 상태를 안내하며 Claude Code 입력은 계속 사용할 수 있습니다.
