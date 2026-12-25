# Desktop 변경 이력

이 저장소의 기본 브랜치는 3.0.1부터 Herdr Desktop용입니다. 예전 TUI 설치 파일은 이전 커밋에서 확인할 수 있습니다.

The default branch switched to Ultra-herdr Desktop at 3.0.1. The previous TUI plugin remains in Git history.

- Set up your own Herdr Core profiles with `tools/configure.py`. Local identities stay outside Git.
- Pick the Codex account locally on each device. Missing or invalid account choices never select a different account.
- Version 3.0.1 checks the task and Core acknowledgement before clearing unread results. Version 3.0.0 unified status, quota and deployment checks across profiles.

## 3.8.1 — 2026-12-25

- 프로젝트 목록에서 연결된 하위 워크트리가 부모 프로젝트 바로 아래에 2단 트리 연결선(`├─`·`└─`)·들여쓰기·전용 브랜치 배지 및 인라인 브랜치명과 함께 하위 프로젝트 계층으로 표시되도록 개선했다. 하위 워크트리에서 작업이 진행되거나 완료되면 부모 프로젝트 묶음 전체가 해당 최신 작업순 위치로 함께 이동하며, 원격 Git 조회 완료 전에도 `.herdr/worktrees/` 경로를 기준으로 즉시 부모 아래에 배치된다.
- Nested linked sub-worktrees directly beneath their parent project with 2-level tree connectors (`├─` / `└─`), indentation, a dedicated branch badge, and inline branch labels, lifting the parent project cluster to the sub-worktree's latest activity timestamp and inferring `.herdr/worktrees/` hierarchy immediately before remote Git checks complete.

## 3.8.0 — 2026-12-25

- 에이전트 목록과 프로젝트 목록의 기본 정렬을 기기별 블록 분리 대신 전체 기기 통합 최신 작업순 자동 정렬로 개편했다. 확인 필요·작업 중·미확인 완료 항목을 최우선으로 두고, 대기 세션과 프로젝트는 기기 구분 없이 가장 최근에 작업한 시각순으로 자동 정렬되며 상단 기기 막대는 1줄 필터·새 프로젝트 바로 압축했다.
- Switched Agents and Projects to unified cross-device recent-work sorting by default: needs-attention, working, and unread-done items appear first, followed by idle sessions and projects ordered chronologically across all connected machines under a compact 1-row machine filter strip.

## 3.7.10 — 2026-12-25

- Windows 중첩 ConPTY 환경에서 AGY 세션의 초기 OSC 7501 상태 보고가 누락되던 문제를 해결해 Herdr 터미널 내부 AGY 실행 시 네이티브 상태 보고(`AGY_CLI_OSC7501=on`)를 자동 활성화하고, 실행 중인 세션도 색상 호스트 핫리로드만으로 상태가 즉시 복구되도록 보완했다. 정리(`settled`)된 비활성 탭에서도 작업 중·확인 필요 세션은 세션 트리에 유지한다.
- Fixed missing AGY OSC 7501 status reporting under nested Windows ConPTY by enabling `AGY_CLI_OSC7501=on` inside Herdr terminals with zero-downtime hot-reload recovery, and kept `working` / `blocked` sessions visible inside settled inactive tabs.

## 3.7.9 — 2026-12-25

- 이중 ConPTY 및 원격 연결 구간에서 청크 경계로 쪼개진 마우스 휠·클릭 SGR 시퀀스가 입력창 텍스트로 유입되던 현상을 차단하고, Herdr 내부의 불필요한 창 크기 조회(`\x1b[18t`) 폴링을 중단했다.
- Reassembled split SGR mouse sequences across chunk boundaries and expiry flushes so scroll fragments never leak into terminal prompts, and disabled `\x1b[18t` window-size polling inside Herdr panes.

## 3.7.8 — 2026-12-24

- 새 Worktree 생성(`ultra-new-menu` 및 `ultra-tools/worktree.js`) 시 스페이스가 실행되는 기기의 원본 저장소 아래 `.herdr/worktrees/<브랜치>`에 체크아웃하고 Git 로컬 제외 목록(`info/exclude`)을 자동 등록하도록 추가했다.
- Added repository-local worktree creation under `<repo>/.herdr/worktrees/<branch>` on the target space's machine (`ultra-new-menu` and `ultra-tools/worktree.js`) with automatic `.git/info/exclude` registration and Windows reserved-name protection.

## 3.7.0–3.7.7 — 2026-12-22

- Codex·Claude Code·AGY의 실시간 하단 입력창과 스크롤백 내 제출된 사용자 대화 카드를 고대비 반전 3줄 이상 풀폭 패딩 카드로 통일해 에이전트 답변과 즉시 구분되도록 개선했다(`agent-colors-host.cjs` 및 `composer-colors.cjs`). 새 탭·복구·셸 직접 실행 모두 지원하며, 창 크기 변경(`SIGWINCH`) 동기화 재출력과 Windows Claude 보조 상태 전달을 함께 보강했다.
- Added high-contrast full-width 3-row padded composer and scrollback user-message cards across Codex, Claude Code, and AGY (`agent-colors-host.cjs` and `composer-colors.cjs`), covering new tabs, resumed sessions, and direct shell launches with resize-artifact cleanup and Windows Claude status forwarding.

## 3.6.6 — 2026-12-21

- 예측 제안 칩 클릭·단축키(`Ctrl+Shift+1~3`) 수락 및 프롬프트 데스크(`ultra-tools/desk.js`) 붙여넣기에서 Herdr 모드 샌드박스의 클립보드 읽기 권한 거부를 안전하게 처리하고, 클릭 핸들러 안에서 동기 클립보드 쓰기 → `pane.focus` → `terminal.paste`(자동 전송 금지 유지)를 실행하며 같은 턴의 확인 상태 전환(`done` → `idle`) 중에도 제안 칩이 유지되도록 보강했다.
- Fixed Composer Prediction chip/shortcut acceptance and Prompt Desk paste under Herdr's clipboard-read sandbox by safely guarding `read_from_clipboard()`, restoring terminal focus synchronously before `terminal.paste` without auto-submitting, and keeping `turnKey` stable across `done` -> `idle` acknowledgement.

## 3.6.5 — 2026-12-21

- macOS GUI `Herdr.app` 비로그인 셸 환경을 위한 플랫폼별 `node` 바이너리 탐색·캐시, `pywin32` 없이 동작하는 표준 라이브러리 `ctypes` 기반 Windows 자격 증명 조회, 환경변수 키 인증 오류(`400/401/403`) 시 자격 증명 저장소 폴백 재시도를 추가했다.
- Added cross-platform `node` binary discovery and caching for GUI app environments, stdlib `ctypes` Windows Credential Manager lookup without `pywin32`, and automatic credential-store fallback retries on HTTP 400/401/403.

## 3.6.4 — 2026-12-21

- 프롬프트 예측 제안 1순위 모델을 `gemini-helium`(`thinkingLevel: "LOW"`, `thought` 파트 제외)으로, 2순위 폴백 모델을 `gpt-6-luna`(`max_completion_tokens: 480`)로 갱신하고 3순위 한국어 문맥 휴리스틱 폴백을 유지했다.
- Upgraded Composer Predictions Tier 1 to `gemini-helium` (`thinkingLevel: "LOW"`, filtering `thought` parts) and Tier 2 to `gpt-6-luna` (`max_completion_tokens: 480`), backed by the Korean heuristic fallback.

## 3.6.0–3.6.3 — 2026-12-21

- 코딩 에이전트 터미널(`agy`·`codex`·`claude`·`omo` 등, 일반 셸 제외)의 턴이 완료될 때 최근 문맥(이전 400자 + 마지막 답변 앞 600자·끝 600자)에서 한국어 후속 지시·질문 1~3개를 비동기로 생성하는 네이티브 GPUI 예측 제안 바(`ultra-chrome/predictions.js`)를 추가했다.
- 5,000ms 단일 마감 시간 공유 3단계 파이프라인, SHA-256 기반 48개 LRU 캐시(LLM 15분·휴리스틱 45초 TTL), 참조 카운팅 `inFlight` 공유 및 취소 격리, 고시인성 하늘색 제안 칩과 테마 일치 외곽 바, 단축키(`Ctrl+Shift+1~3`, 닫기 `Ctrl+Shift+0`), 무깜빡임 30px 고정 슬롯 및 인라인 실행을 적용했다.
- Added the native GPUI Composer Predictions bar (`ultra-chrome/predictions.js`) for coding agent panes: extracts stripped TUI context (400-char prior + 600+600 head/tail), runs a 5,000ms 3-tier pipeline with a 48-entry SHA-256 LRU cache and ref-counted `inFlight` abort isolation, inserts drafts without auto-submitting via click or `Ctrl+Shift+1..3` (`Ctrl+Shift+0` dismiss), and eliminates hot-reload/SIGWINCH flicker.

## 3.5.2 — 2026-12-20

- 분할 페인 등 좁은 열 너비에서 축약·중간 생략(`◈ 01900002…0004`)된 Codex HUD 대화 ID를 정확히 식별하고, 로컬 상태 전환 시 즉시 완료 스캔과 상단 탭·페인 헤더 상태 동기화를 수행한다.
- Detects truncated and middle-elided Codex HUD conversation IDs in narrow split panes, triggers immediate completion scans on local status transitions, and syncs unread/blocked status across tabs and pane headers.

## 3.5.1 — 2026-12-16

- Codex 입력창 색상 오버레이(`composer-colors.cjs`)에 DEC Synchronized Output(`\x1b[?2026h`..`\x1b[?2026l`)과 열 너비(`cols`) 가드를 추가해 스트리밍 중 화면 깨짐과 열 초과 줄바꿈 점프를 방지했다.
- 보관함·사이드바·기기·복구 백그라운드 폴링에서 상태 변화가 없을 때 불필요한 `shared.json` 재기록과 전체 UI 재렌더링(`cx.notify()`)을 제거했다.
- Wrapped the Codex composer color overlay in DEC Synchronized Output (`?2026h`..`?2026l`) with column-width guards to prevent mid-render tearing and wrap jumps, and eliminated idle `shared.json` rewrites and redundant UI redraws across background pollers.

## 3.5.0 — 2026-12-16

- 프로젝트 즐겨찾기(기기 간 표시 순서 포함)와 프로젝트 상단 고정을 각 머신의 Core 문서(`ultra-herdr-sidebar`)로, 에이전트 고정을 터미널 Core 레이블(`ultra.agent.pin`)로 실시간 동기화한다.
- Syncs project favorites (including cross-device order) and project pins via per-machine Core documents (`ultra-herdr-sidebar`), and agent pins via Core terminal labels (`ultra.agent.pin`).

## 3.4.0 — 2026-12-15

- 프로젝트 행의 별표·새 탭 버튼을 정리해 즐겨찾기 관리와 우클릭 메뉴로 통합하고, 왼쪽 아이콘에 작은 금색 별 배지를 표시한다. 각 기기별 프로젝트·세션·에이전트를 확인 필요·작업 중 우선으로 정렬하고 Ray 상태 배경색을 구분한다.
- Moved favorite and new-tab actions to the manager and context menu with a gold star badge on project icons, prioritized needs-attention and working rows per machine, and added distinct Ray status backgrounds.

## 3.3.1 — 2026-12-15

- 사용량 링 카드 여백을 확보하고 AGY 링 클릭으로 주간·5시간 한도를 전환할 수 있게 했다.
- Improved quota ring card spacing and added click-to-toggle weekly/5h cadence switching on the AGY ring.

## 3.3.0 — 2026-12-15

- 사용량 위젯을 AGY·Codex·Claude·Grok·OpenCode Go 카드 순으로 개편하고, Windows 기본 Codex 계정 검증과 AGY 모델 그룹별 상세 한도 조회를 추가했다.
- Reorganized the usage widget into per-provider cards, added Windows default Codex account verification, and added detailed per-group AGY quota inspection.

## 3.2.1 — 2026-12-14

- Codex가 비동기 질문(`request_user_input_async`) 응답을 기다리는 동안 사이드바 상태를 **확인 필요**로 표시한다.
- Surfaces unanswered asynchronous Codex questions as needs-attention until replied to.

## 3.2.0 — 2026-12-14

- 프로젝트 목록 상단에 **즐겨찾기** 섹션과 순서 관리를 추가하고, 고정 배지 및 Ray 14px 상태 아이콘을 통일했다.
- Added the **Favorites** section with custom ordering, pin badges on project/agent icons, and unified 14px Ray status markers.

## 3.1.0 — 2026-12-14

- 기기별 최근 작업 정렬, 프로젝트 우클릭 상단 고정, Ray 선택·상태 강조와 상태 카운트 순환 이동을 추가했다.
- Added per-machine recent-work sorting, project pinning, Ray selection/status highlights, and clickable status-count cycling.

## 3.0.2 — 2026-12-13

- 첫 설치를 되돌린 뒤 정상적으로 제거된 모드까지 로딩 검사해 실패로 표시하던 문제를 수정했다. 복원된 기존 모드와 평상시 설치·상태 검사는 유지한다.
- Fixed a false load error after reverting a first installation. Restored Ultra mods are still checked.

## 3.0.1 — 2026-12-13

- 이전 버전의 미확인 완료 기록도 원래 작업 번호, 현재 작업 번호, Core의 확인 번호가 모두 일치할 때만 읽음으로 반영한다. Codex는 대화와 작업 ID 확인을 계속 사용한다.

## 3.0.0 — 2026-12-13

- 기기별 개발 번들로 JS 회귀 검사를 실행한다. HOME에 설치되지 않는 도구, 플랫폼별 단축키와 입력창 색 검사도 포함한다.
- 프로젝트·에이전트·검색·보관함에서 작업 목록, 상태 우선순위, 기기와 에이전트 표기를 공통 규칙으로 계산한다.
- 기기 동기화 때 미확인 완료가 사라지거나, 같은 작업의 상태 번호만 바뀌어 보관함에 다시 나타나던 문제를 고쳤다. 가려진 창의 선택 상태를 결과 확인으로 처리하지 않는다.
- 한도 조회·게시와 계정 검증을 통합했다. 한도 화면은 6시간, 실행 현황과 Nova 요약은 1시간 기준을 유지한다.
- 명시적으로 선택한 테마로만 상태 색을 결정한다. JS의 테마 저장과 Python의 설치 검사는 동일한 레이아웃 예제로 검증한다.
- 브랜드·도구 메뉴·푸터·세션 복구를 분리하고 창 크기와 명령 연결을 정리했다.
- 공용 사이드바를 빌드할 때 각 기기 설정을 합친다. 기존 기기별 레이아웃 출력은 바이트 단위로 유지한다.
- 모듈 배치와 검사 대상, 기기별 접속 경로를 통합했다. 기존 Power Tools 보호 검사와 백업·복원 절차를 유지한다.

## 2.9.4 — 2026-12-13

- Ray 상단을 한 줄 제목으로 정리하고 Codex·Claude 주간 사용 문구를 제거했다. 기간은 한도 링 아래 숫자 옆에 표시하며 Codex 계정 번호는 마우스를 올려 확인한다.
- 사용량과 에이전트 상태, 도구 버튼의 좌우 여백을 맞췄다. 네 도구는 아이콘 색으로 구분하고 좁은 사이드바에서는 아이콘을 우선 표시한다.
