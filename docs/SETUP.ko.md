# 설치 준비와 기기 연결

[한국어 README](../README.md) · [English setup](SETUP.en.md) · [메뉴 안내](GUIDE.ko.md)

한 대로 시작한다면 **1번**만 확인하고 [설치 순서](../README.md#설치하기)로 돌아가세요. 여러 기기를 같은 복제본에서 관리하려면 **2번**도 읽어 주세요.

## 1. 설치 전 확인

1. 대상 기기에서 Herdr Desktop을 한 번 열고, 설정 폴더와 수정한 모드를 백업하세요. 기본 경로는 사용자 홈 아래 `.config/herdr-app`입니다. `HERDR_APP_HOME`을 사용한다면 앱과 Core, 설치 명령에서 같은 폴더를 가리켜야 합니다.
2. `hc server status`로 Core 연결을, `herdr-app status`로 창과 현재 레이아웃을 확인합니다. `git --version`, `node --version`, `rg --version`과 `python3 --version`(Windows는 `python --version`)도 확인하세요.
3. 아래 링크의 배포본을 **대상 기기**에 설치합니다. 모드가 제공하는 설치 설명을 따르고 설치 전 확인한 버전과 개인 수정을 보존하세요. Ultra 설치기는 다른 프로젝트의 전체 패키지를 내려받지 않습니다.

| 준비물 | 대상과 용도 |
| --- | --- |
| [Herdr Power Tools][pt] · `2905ddac` | 모든 프로필. 파일 탐색·편집, 검색, Git, 탭, 사용량. Mac은 연결한 문서의 전체 설치 절차를 따르세요. Windows는 해당 커밋을 복제한 폴더에서 `py -3 docs\install-windows.py`를 사용할 수 있습니다. Windows에 Spotify Mini는 필요 없습니다. |
| [skillshare][skill] · 0.38.6 | Mac·SV 필수. Herdr 모드와 CLI를 각각 준비합니다. `mods/skillshare` 안의 `mod.json`, `model.js`, `jobs.js`, `channel.js`, `operations.js`, `version.js`가 필요합니다. Ultra는 스킬 원본이나 인증 정보를 복사하지 않습니다. |
| [Agenttrail][trail] · 0.4.1 | Mac·SV 레이아웃의 작업 지도 패널입니다. |
| [Cockpit Browser][cockpit] · 1.10.4 | Mac 레이아웃의 브라우저 패널입니다. |
| `omo-newline` | SV 전용 OmO 입력 도우미입니다. 이 저장소에는 포함하지 않습니다. 별도 설치본이 없는 Windows PC는 HOME을 고르세요. |
| [OmniSearch][omni] · 0.18.0, [Auto Title][title] · 0.26.1 | Mac·SV의 선택 기능입니다. 과거 대화 검색이나 자동 제목 서비스는 각 도구에서 따로 설정합니다. |

**버전 충돌을 피하려면** 링크가 가리키는 커밋을 사용하세요. 설치 관리자가 최신 기본 브랜치를 가져올 수 있습니다. 파일 내용이나 줄바꿈이 달라지면 보호 검사가 중단할 수 있습니다. 로컬 변경을 백업하고 원본 버전을 대조하세요. 확인을 건너뛰려고 해시나 `release.json`을 고치지 마세요.

## 2. 여러 기기를 연결할 때

앱의 **설정 → 머신 추가**에서 기기를 연결하고 `hc machine ls`에서 이름과 연결 상태를 봅니다. 원격 프로필도 그 기기의 앱과 필수 모드가 준비돼 있어야 합니다. 다음은 Mac에서 관리하는 예입니다. **연결된 기기에 해당하는 줄만** 실행하세요.

```sh
python3 -B tools/configure.py Mac
python3 -B tools/configure.py SV --machine sv
python3 -B tools/configure.py HOME --ssh home
python3 -B tools/ultra.py plan SV
```

- `sv`는 이미 연결된 Core 기기명이고 `home`은 키와 호스트 확인이 끝난 SSH 별칭입니다. 이름은 실제 값으로 바꿉니다. SSH 경로는 원격에서 `hc`와 `python`을 실행할 수 있어야 합니다. 설치기는 새 계정·연결·인증을 만들지 않습니다.
- 같은 Core를 두 프로필에 중복 등록할 수 없습니다. 기기에서 직접 설치하려면 `--machine`과 `--ssh`를 생략하세요. 관리할 기기를 먼저 등록하면 각 기기의 상태 화면에서 비교할 기준을 같이 만들 수 있습니다.
- 계획을 확인한 뒤 `python3 -B tools/ultra.py apply SV`처럼 기기마다 따로 적용합니다. **레이아웃 전환은 대상 앱에서** 합니다. `python3 -B tools/ultra.py status Mac SV HOME --check`에서 등록한 이름만 남겨 검사하세요. 기기 상태 패널은 연결된 Core를 우선하며 HOME의 SSH 대체 경로는 `home` 별칭을 사용합니다.
- 한 기기의 스페이스를 원격으로 보는 것과 그 기기 앱에 Ultra를 설치하는 것은 별개입니다. UI는 지금 보고 있는 앱의 레이아웃을 따릅니다.

## 3. 어떤 정보가 어디에 남나요?

| 위치 또는 기능 | 내용 |
| --- | --- |
| 복제본의 `.state/` | 기기 등록·계획·상태 캐시가 들어갑니다. Git에서 제외됩니다. 생성한 배포 폴더에도 등록한 기기 ID, 경로, SSH 별칭이 들어갈 수 있으므로 공유하지 마세요. |
| 대상 기기의 `~/.local/state/ultra-herdr/releases/` | `installed.json`은 설치 영수증이고 `backups/<ID>.json`은 이번 설치가 관리하는 파일의 복원 자료입니다. `keys.json`에서는 `layout:ultra-herdr` 영역만 병합합니다. |
| Provider Monitor와 Codex | 이메일 한 줄을 해당 사용자 홈의 `.config/herdr-app/ultra-codex-account.txt`에 UTF-8로 저장하세요. 예를 들어 `me@example.com` 형식입니다. 이 파일은 앱 홈을 바꿔도 같은 위치에서 읽습니다. 선택을 해제하려면 파일을 다른 이름으로 옮기세요. |
| 통계·타임라인 | 연결한 기기의 로컬 사용 내역과 세션 기록을 읽습니다. Claude·AGY 세션 식별에는 Mac의 `lsof` 또는 Windows의 `psutil`이 필요할 수 있습니다. 프로젝트·명령·대화가 화면에 표시되므로 공유 전에 확인하세요. |
| 선택 기능 | GitHub PR은 해당 기기의 로그인된 `gh`를 사용합니다. 휴대폰 알림은 기본 꺼짐이며 켜면 기기 표시와 건수가 `ntfy.sh`로 전송됩니다. 토픽은 비공개로 다루세요. 외부 모드의 저장과 동기화는 각 모드의 설정을 따릅니다. |

Codex 입력창 색상 보정은 호환되는 Codex HUD가 있을 때만 사용하는 별도 옵션입니다. [설치기](../tools/install_composer_adapter.py)를 먼저 검토한 뒤 대상 기기에서 `python3 tools/install_composer_adapter.py`를 실행합니다. Windows에서는 `python`을 씁니다. HUD 백업은 `~/.local/state/ultra-herdr/composer-adapter/`에 남으며 일반 모드 복원과 별개입니다.

## 4. 설치가 멈췄다면

| 메시지 또는 증상 | 확인할 내용 |
| --- | --- |
| `UNCONFIGURED` | 아직 등록하지 않은 프로필입니다. 사용할 프로필만 `configure.py`로 등록하세요. |
| `Review Power Tools` 또는 `Review installed skillshare` | 연결된 버전과 실제 설치 파일을 비교합니다. 수정본을 보관하고 누락된 패키지를 먼저 준비하세요. |
| `Core identity mismatch` 또는 `App home mismatch` | 실제 대상과 폴더를 대조하세요. 재설치나 기기 교체가 맞을 때만 다시 등록하고 계획을 새로 만드세요. |
| `Plan` 오류, `DRIFT` | 계획 이후 커밋·파일·설치 기록이 바뀌었는지 확인합니다. 변경을 검토한 뒤 다시 계획합니다. 작업 중인 파일을 강제로 초기화하지 마세요. |
| `inactive`, `unavailable` | 대상 앱을 열고 `ultra-herdr` 레이아웃으로 전환합니다. 설치 파일이 일치해도 앱에 다른 레이아웃이 열려 있을 수 있습니다. |
| 정전이나 강제 종료 | 설치 영수증, 백업, `operation.lock`과 실행 중인 설치 작업을 확인하세요. 잠금 파일을 임의로 지우거나 다른 기기 백업을 덮어쓰지 마세요. |

[처음 설치로 돌아가기](../README.md#설치하기) · [원상 복구](../README.md#업데이트와-복원)

[pt]: https://github.com/stefanoginella/herdr-powertools/tree/2905ddac1f0cd9d98af061bb5db2b0e5f8addae6#install
[skill]: https://github.com/runkids/skillshare/blob/f9af9ffdfb70c550afe5d438afb53d0aa9fb79b8/herdr/skillshare-mod/RECIPE.md
[trail]: https://github.com/sodiumsun/agenttrail/blob/3785d4ea62ca58b9ded853b2e4c3b99f12c02c97/herdr/agenttrail/RECIPE.md
[cockpit]: https://github.com/quaresc/cockpit/blob/00d9975543cc63bbc8aed3f67e0736380e6267dc/packages/browser/RECIPE.md
[omni]: https://github.com/dmnkf/herdr-omnisearch/blob/d018fd2cad8eff1389ed89bb9cb2a9816f493591/omnisearch/RECIPE.md
[title]: https://github.com/kryptamine/herdr-auto-title/blob/32bd1b8c571b97e73287eb3c341823cfc6a826df/mod/RECIPE.md
