# Ultra-herdr Desktop development

[한국어](README.md) · [English](README.en.md)

## 변경 위치

- 데스크톱 모드는 `src/mods/ultra-*`, 공통 코드는 `src/shared/`, 테마는 `src/themes/`에서 관리합니다. 공통 사이드바와 기기별 레이아웃·키는 `profiles/`에 있습니다.
- 배포용 소스가 바뀌면 `VERSION`과 `CHANGELOG.md`를 갱신하고 아래 검사를 실행합니다. 문서 변경은 다시 봉인하지 않습니다.
- `devices.json`은 공개 템플릿입니다. 기기 등록은 `tools/configure.py`를 사용합니다. 계정·기기 ID·세션 기록·실제 작업 화면·빌드 결과·`.state/`는 커밋하지 마세요.
- 외부 수정본은 출처·변경 표시·라이선스와 `tools/device.py`의 보호 검사를 유지합니다. 한글·영어 문서 및 실제 사용 흐름을 함께 확인합니다.

## Development checks

Edit the six Ultra mods under `src/mods/`, common modules in `src/shared/`, themes in `src/themes/` and profile inputs in `profiles/`. The installer assembles the shared sidebar and copies helpers to their consumers.

```sh
python3 -B tools/ultra.py verify
python3 -B -m unittest discover -s tests -v
git diff --check
```

Run `node --test tools/test_composer_colors.cjs` for composer changes with the compatible HUD installed. When changing a release input, bump `VERSION`, update `CHANGELOG.md` and run `python3 -B tools/ultra.py seal` before verification. Documentation edits do not require a new seal.

Keep public templates free of device and account data. Register devices through `tools/configure.py`. Never publish local plans, generated bundles, private logs or screenshots of personal workspaces. Preserve upstream notices and installer protection checks.

Installation requires a clean, committed tree. Review each device's plan and keep the backup ID. Verify the files, active layout, load checks and actual app separately. Do not disturb existing sessions or drafts.
