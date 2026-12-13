# Desktop 변경 이력

이 저장소의 기본 브랜치는 3.0.1부터 Herdr Desktop용입니다. 예전 TUI 설치 파일은 이전 커밋에서 확인할 수 있습니다.

The default branch switched to Ultra-herdr Desktop at 3.0.1. The previous TUI plugin remains in Git history.

- Set up your own Herdr Core profiles with `tools/configure.py`. Local identities stay outside Git.
- Pick the Codex account locally on each device. Missing or invalid account choices never select a different account.
- Version 3.0.1 checks the task and Core acknowledgement before clearing unread results. Version 3.0.0 unified status, quota and deployment checks across profiles.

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
