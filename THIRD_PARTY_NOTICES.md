# Third-party notices / 제3자 고지

This is the modified Ultra-herdr Desktop 3.8.1 source distribution. The repository's existing [LICENSE](LICENSE) retains the original project's MIT notice. It does not replace the licenses or notices that apply to the third-party portions listed below. References to installed software describe integration requirements; they do not mean that those complete products are bundled here.

수정된 Desktop 3.8.1 공개본입니다. 저장소의 기존 MIT `LICENSE`는 유지하며, 아래 포함 부분의 별도 라이선스와 고지를 대신하지 않습니다. 설치 연동 제품 전체를 이 저장소에 포함한다는 뜻은 아닙니다.

## Herdr Power Tools and Herdr-derived code

Portions of `src/mods/agent-usage/`, `src/mods/file-explorer/`, `src/mods/git-panel/`, `src/mods/go-to-file/`, `src/mods/project-search/`, `src/mods/tabs-names/`, and `src/mods/pane-names/` are modified from Herdr Power Tools (source revision `2905ddac`) and, through it or directly, Herdr mods, and `src/mods/ultra-new-menu/` plus branch slug rules in `src/mods/ultra-tools/worktree.mjs` adapt Herdr v0.1.21's built-in mods. Changes include Ultra-herdr project-folder selection, repository-local worktree creation, multi-agent usage statistics, and tab and pane presentation. These derived portions remain subject to Apache License 2.0 and the applicable upstream attribution. See the retained [Power Tools Apache-2.0 license](docs/licenses/power-tools-LICENSE.txt), [Power Tools/Herdr notice](docs/licenses/power-tools-NOTICE.txt), and [Herdr app notice](docs/licenses/herdr-app-NOTICE.txt). File-level change comments provide further detail. Herdr itself and the full Power Tools installation are external prerequisites and are not bundled in this source distribution.

해당 모드의 Power Tools·Herdr 유래 부분은 수정본입니다. Apache-2.0 원문과 원저작물 고지는 위 두 파일을 참조하세요. Herdr 앱과 Power Tools 전체 설치본은 별도입니다.

## skillshare

`src/mods/skillshare/main.js` and `loader.js` adapt the upstream skillshare Herdr integration; `inventory.py`, `overview.js`, and `extensions.py` extend this integration in Ultra-herdr. The upstream code is MIT licensed; see the retained [skillshare MIT license](docs/licenses/skillshare-MIT.txt). Other skillshare files required by an installed mod, the skill library, and user configuration are not bundled here.

`skillshare` 연동 파일은 원본을 수정·확장했습니다. MIT 원문은 위 파일에 있으며, 설치본의 나머지 파일과 개인 스킬·설정은 포함하지 않습니다.

## Icons and provider marks

- `src/mods/ultra-chrome/ui-*.svg` uses Lucide icons under ISC; some icons derive from Feather under MIT. The [Lucide and Feather license record](src/mods/ultra-chrome/ui-license.json) contains the source reference and full notices. The same notices also cover the following SVGs marked as Lucide in that directory, listed here separately from the ui-* manifest.
  `check.svg`, `chevron-down.svg`, `chevron-right.svg`, `circle-check.svg`, `clock.svg`, `folder.svg`, `git-branch.svg`, `layers.svg`, `minus.svg`, `panel-left.svg`, `pin-off.svg`, `pin.svg`, `plus.svg`, `settings.svg`, `square-pen.svg`, `square.svg`, `x.svg`.
- The five `src/mods/ultra-chrome/pm-*.svg` provider marks are copied from Provider Monitor's glyph set. The [Provider Monitor license record](src/mods/ultra-chrome/pm-license.json) contains the upstream MIT notices and icon provenance. The license notices for the icon packaging do not grant rights in third-party trademarks. Marks identify products and do not imply affiliation or endorsement.

`ui-*.svg`의 Lucide·Feather 고지와 다섯 `pm-*.svg`의 Provider Monitor 고지는 각각 연결한 파일에 있습니다. 제품 로고·상표는 식별 목적으로 사용하며, 관련 상표권은 별개입니다. 위에 별도로 열거한 Lucide 표기 SVG에도 같은 고지를 적용합니다.
