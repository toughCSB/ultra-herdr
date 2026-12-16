<div align="center">

# Ultra-herdr Desktop

**어느 기기에서 어떤 에이전트가 내 답을 기다리는지, 한 화면에서 확인하세요.**

[한국어](README.md)　·　[English](README.en.md)　｜　[설치](#설치하기)　·　[메뉴와 단축키](docs/GUIDE.ko.md)　·　[업데이트와 복원](#업데이트와-복원)

[**3.5.1**](CHANGELOG.md)　 /　 Herdr Desktop　 /　 macOS · Windows

</div>

[![Ray 테마에서 Mac과 Windows 프로젝트 트리, 에이전트 상태, 왼쪽 코드 변경 내역과 오른쪽 테스트 결과를 한 화면에 표시](docs/screenshots/hero.png)](docs/screenshots/hero.png)

*실제 Herdr Desktop에서 촬영한 Ray 테마입니다. 프로젝트·에이전트·대화·한도에는 예시 데이터를 사용했습니다. 이미지를 누르면 크게 볼 수 있습니다.*

Ultra-herdr는 Herdr 데스크톱 앱에 프로젝트 트리, 에이전트 상태, 분할 화면과 작업 도구를 더합니다. 예를 들어 위 화면에서는 **Design System**의 분홍색 느낌표가 답변을 기다리는 작업입니다. **Orbit Console**의 테스트 결과를 그대로 둔 채 그 항목을 눌러 원래 대화로 이동할 수 있습니다.

> [!IMPORTANT]
> 현재 `main`은 **데스크톱 모드**입니다. 예전 TUI 플러그인을 설치해 두셨다면 데스크톱용으로 새 폴더에 설치하세요. 이전 [TUI 코드](https://github.com/toughCSB/ultra-herdr/tree/0e1d6d4a90db2a6ab7c02a7f815c4fcb7a13c1f3)와 릴리스는 이력으로 남아 있습니다. 두 환경의 설정을 자동으로 이전하지 않습니다.

## 처음 열었을 때

**위 화면과 똑같이 보려면** 처음 설치한 뒤 사이드바 맨 아래에서 **Ray**를 누르세요. 다른 테마로 시작할 수 있습니다.

1. **기기 옆 +**에서 프로젝트 폴더를 고릅니다. 이미 열린 프로젝트에 세션을 추가하려면 **프로젝트 옆 +**를 누릅니다. Files와 Git의 기준은 스페이스에 지정한 폴더입니다.
2. **확인 필요**부터 봅니다. 분홍색 느낌표는 입력이나 승인을 요청하는 작업, 노란 회전 표시는 작업 중, 초록 체크는 아직 읽지 않은 결과입니다. 대기 중인 세션은 그대로 두셔도 됩니다.
3. **작업 → 에이전트 전환**에서 이름을 검색하고 Enter를 누릅니다. 같은 대화를 새로 실행하지 않고 원래 페인으로 이동합니다.
4. 나중에 볼 프로젝트는 우클릭해 **잠시 보관**을 고릅니다. 목록에서만 숨겨지며 작업은 계속 실행됩니다. **보관함 → 다시 꺼내기**로 돌아오세요.

| 에이전트 전환 | 분할 미니맵 |
| --- | --- |
| [![기기·프로젝트·에이전트로 페인 찾기](docs/screenshots/switcher.png)](docs/screenshots/switcher.png) | [![한 탭의 두 페인과 활성 위치](docs/screenshots/splits.png)](docs/screenshots/splits.png) |
| Mac **⌥⌘J** · Windows **Alt+Shift+J** | **관리 → 분할 미니맵**에서 이동할 칸을 누르세요. |

## 한도와 작업 기록

| 모델 사용 한도 | 통합 타임라인 |
| --- | --- |
| [![Claude 5시간·주간·모델별 잔여량과 초기화 시각](docs/screenshots/quota.png)](docs/screenshots/quota.png) | [![Codex·Claude·AGY 요청과 결과를 기기별로 모은 타임라인](docs/screenshots/timeline.png)](docs/screenshots/timeline.png) |
| **작업 → 모델 사용 한도**에서 남은 비율과 초기화 시각을 봅니다. | **작업 → 통합 타임라인**에서 요청을 찾아 상세 내역과 원래 대화를 엽니다. |

- **얼마나 남았나요?** 기본 숫자는 잔여율입니다. Claude는 바깥 링이 주간, 안쪽이 5시간입니다. 아이콘을 누르면 두 기간이 바뀝니다. 숫자를 누르거나 우클릭해 자세히 보세요. `W`는 주간, `5h`는 5시간, `M`은 월간입니다.
- **어디에 많이 썼나요?** **작업 → 전체 에이전트 사용량**에서 기간과 제공자를 바꿔 모델·프로젝트·기기·세션별 통계와 달력을 봅니다. Claude, Codex, AGY, Grok, OpenCode Go를 지원하며 Copilot은 기록이 있을 때 나타납니다. 수집된 기록만 합산하며 비용은 추정치입니다.
- **어떤 작업이었나요?** 타임라인은 열린 Codex·Claude Code·AGY의 최근 기록을 검색합니다. **관리 → 에이전트 대화**에서는 에이전트끼리 주고받은 메시지와 수집된 위임 결과를 읽습니다.

## 네 가지 메뉴

| 메뉴 | 자주 하는 일 |
| --- | --- |
| **작업** | 새 작업 시작, 에이전트 전환, 통합 타임라인, 할 일, 사용 통계, 개발 서버 미리보기 |
| **관리** | 분할 미니맵, 이전 세션 복구, 실행 현황과 CPU·메모리, 통합 대시보드, 지시문, 질문·작업 위임, GitHub PR |
| **패널** | Editor, Files, Search, Git, 대화, Notes를 열고 오른쪽 위·아래에 배치 |
| **설정** | 프로젝트 꾸미기, 화면 구성, 이름 가리기, 알림, 글꼴·단축키 조회, 기기별 설치 상태 확인 |

| 관리 메뉴 | Files와 Git 동시 보기 |
| --- | --- |
| [![관리 메뉴의 메모, 지시문, 세션 복구와 위임 기능](docs/screenshots/manage.png)](docs/screenshots/manage.png) | [![오른쪽 위에는 파일 트리, 아래에는 Git 브랜치와 바뀐 파일](docs/screenshots/panels.png)](docs/screenshots/panels.png) |
| 폭이 좁으면 격자 모양 **도구** 버튼을 누르세요. | **패널**에서 Files는 위쪽, Git은 아래쪽으로 여세요. |

<details>
<summary><b>프로젝트 꾸미기와 보관함 화면 보기</b></summary>

| 프로젝트 꾸미기 | 보관함 |
| --- | --- |
| [![프로젝트 아이콘과 세션별 색상 선택](docs/screenshots/identity.png)](docs/screenshots/identity.png) | [![기기와 프로젝트 메모로 검색하고 다시 꺼내기](docs/screenshots/archive.png)](docs/screenshots/archive.png) |
| Ray에서 아이콘, 색, 첫 글자 또는 로컬 PNG를 고릅니다. | 기기·메모로 검색하고 선택한 프로젝트를 복원합니다. |

**Ray**는 프로젝트 안에 세션을 트리로 표시합니다. **Nova**는 상태 카드 중심입니다. 아래쪽에서 **Blue · Pink · Brown · Nova · Ray · Default**를 바꿔 보세요. 설정은 기기별입니다.

</details>

[모든 메뉴·우클릭·단축키와 문제 해결 보기 →](docs/GUIDE.ko.md)

## 설치하기

이 저장소에는 Ultra 모드 6개, 테마, 레이아웃, 단축키, 일부 연동 코드와 설치 도구가 있습니다. **Herdr 앱과 Power Tools 전체판은 먼저 설치**해야 합니다. 한 대만 사용해도 됩니다.

### 1. 내 기기에 맞는 구성 고르기

[Herdr Desktop](https://herdr.dev)과 Core를 실행하고 `herdr-app`, `hc`, Git, Python 3.11 이상, Node.js, ripgrep을 준비하세요. Windows에서는 Git for Windows와 `python` 명령을 사용합니다. 화면은 Herdr Desktop 0.1.21 기준입니다.

| 프로필 | 대상 | 먼저 준비할 모드 |
| --- | --- | --- |
| `Mac` | macOS | [Power Tools 전체판][pt], [skillshare][skills], [Agenttrail][trail], [Cockpit Browser][cockpit] |
| `HOME` | Windows 기본 구성 | [Power Tools 전체판][pt]. 추가 모드 없이 시작하려는 Windows 사용자에게 권장합니다. |
| `SV` | Windows 확장 구성 | [Power Tools 전체판][pt], [skillshare][skills], [Agenttrail][trail], 별도 `omo-newline` 모드 |

프로필명은 레이아웃 구분용입니다. 실제 PC 이름을 바꿀 필요는 없습니다. [프로필별 준비 사항과 연동 버전](docs/SETUP.ko.md)을 먼저 확인하세요. **Mac·SV의 skillshare는 설치 검사에 포함됩니다.** 전체 Power Tools와 skillshare는 연결된 원본 버전을 기준으로 검사합니다.

### 2. 새 폴더에 내려받고 변경 목록 확인하기

기존 플러그인이나 개인 설정 폴더와 다른 위치에서 실행하세요. Git 커밋을 검사하므로 **ZIP 대신 Git으로 복제**합니다.

```sh
git clone https://github.com/toughCSB/ultra-herdr.git ultra-herdr-desktop
cd ultra-herdr-desktop
```

**Mac**에서 다음 순서로 실행합니다.

```sh
python3 -B tools/ultra.py verify
python3 -B tools/configure.py Mac
python3 -B tools/ultra.py plan Mac
```

**Windows**에서 직접 설치할 때는 다음을 사용합니다. 확장 구성을 준비했다면 아래 모든 `HOME`을 `SV`로 바꾸세요.

```powershell
$env:PYTHONUTF8 = "1"
python -B tools/ultra.py verify
python -B tools/configure.py HOME
python -B tools/ultra.py plan HOME
```

등록 정보는 이 복제본의 `.state/devices.local.json`에만 저장됩니다. `plan`의 **changed** 목록에서 바뀔 모드·테마·단축키를 확인하세요. 원본 버전이나 로컬 수정이 충돌하면 중단하고 [설치 문제 해결](docs/SETUP.ko.md)을 확인하세요.

### 3. 적용하고 앱에서 열기

**Mac**

```sh
python3 -B tools/ultra.py apply Mac
herdr-app do layout.switch --name ultra-herdr
python3 -B tools/ultra.py status Mac --check
```

**Windows**

```powershell
python -B tools/ultra.py apply HOME
herdr-app do layout.switch --name ultra-herdr
python -B tools/ultra.py status HOME --check
```

`apply` 결과의 **receipt.backup** 값을 보관하세요. 앱 창에서 **Ctrl+Shift+L**로도 레이아웃을 전환할 수 있습니다. `APPLIED`는 파일 일치, `active`는 레이아웃 활성, `passed`는 로딩 검사 통과입니다. 마지막으로 왼쪽 네 메뉴와 오른쪽 Files·Git을 직접 열어 보세요.

### 4. 한도와 다른 기기 연결하기

- **Codex**는 대상 기기의 Provider Monitor에 등록된 계정 이메일 한 줄을 사용자 홈 아래 `.config/herdr-app/ultra-codex-account.txt`에 저장합니다. 비밀번호·토큰은 쓰지 마세요. 일치하는 계정이 없으면 다른 계정으로 넘어가지 않습니다.
- 한도 자료가 없거나 만료되면 **—**로 표시됩니다. Provider Monitor와 에이전트별 로그인·기록은 별도로 준비해야 합니다.
- **다른 PC**는 Herdr에서 먼저 연결합니다. 이미 등록한 Core 또는 SSH로 여러 기기를 관리하는 절차, 외부 도구와 선택 기능은 [설치 가이드](docs/SETUP.ko.md)를 참고하세요.

## 업데이트와 복원

| 원하는 작업 | 방법 |
| --- | --- |
| 버전 확인 | **설정 → 설정 조회 → 기기 상태** 또는 `python3 -B tools/ultra.py status Mac --check` |
| 업데이트 | 수정 사항이 없는 복제본에서 `git pull --ff-only` 후 `verify → plan → 변경 목록 확인 → apply → status` 순서로 기기마다 진행 |
| 기본 화면으로 돌아가기 | `herdr-app do layout.switch --name main`으로 전환합니다. 설치 파일은 유지됩니다. |
| 직전 설치 되돌리기 | 기본 레이아웃으로 전환하고 `python3 -B tools/ultra.py rollback Mac --backup BACKUP_ID`를 실행합니다. **BACKUP_ID**는 해당 기기의 실제 백업 ID로 바꾸세요. |

Windows에서는 `python3`을 `python`으로, `Mac`을 등록한 프로필로 바꾸세요. 백업은 모드 변경에 한정됩니다. 프로젝트나 대화의 백업은 별도로 관리하세요.

## 문서와 소스

[사용 가이드](docs/GUIDE.ko.md) · [설치·기기 연결·개인정보](docs/SETUP.ko.md) · [변경 이력](CHANGELOG.md) · [개발 및 검사](AGENTS.md) · [English](README.en.md)

[프로젝트 MIT 라이선스](LICENSE) 및 [외부 코드·아이콘 고지](THIRD_PARTY_NOTICES.md)를 확인하세요. Herdr와 각 연동 도구의 설치 및 계정은 별도입니다.

[pt]: https://github.com/stefanoginella/herdr-powertools/tree/2905ddac1f0cd9d98af061bb5db2b0e5f8addae6
[skills]: https://github.com/runkids/skillshare/tree/f9af9ffdfb70c550afe5d438afb53d0aa9fb79b8/herdr/skillshare-mod
[trail]: https://github.com/sodiumsun/agenttrail
[cockpit]: https://github.com/quaresc/cockpit
