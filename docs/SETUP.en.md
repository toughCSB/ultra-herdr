# Setup and machine connections

[English README](../README.en.md) · [한국어 설치 안내](SETUP.ko.md) · [User guide](GUIDE.en.md)

For one device, complete section 1 and return to [installation](../README.en.md#installation). Read section 2 if you want to manage more than one machine from a single clone.

## 1. Before installation

1. Start Herdr Desktop once on the target device. Back up settings and modified mods. The app home defaults to `.config/herdr-app` under your home directory. If you use `HERDR_APP_HOME`, the app, Core and installer must agree on it.
2. Check Core with `hc server status` and the window and layout with `herdr-app status`. Check your tools with `git --version`, `node --version`, `rg --version` and `python3 --version` (`python --version` on Windows).
3. Install the linked packages **on each target** using their instructions. Keep backups of your current versions and changes. Ultra does not download complete third-party packages.

| Dependency | Profile and purpose |
| --- | --- |
| [Herdr Power Tools][pt] · `2905ddac` | All profiles. Provides file browsing and editing, search, Git, tabs and usage. On Mac follow the full install guide. On Windows run `py -3 docs\install-windows.py` from a clone at the linked commit. Spotify Mini is unnecessary on Windows. |
| [skillshare][skill] · 0.38.6 | Required on Mac and SV. Prepare both the Herdr mod and the CLI. Keep `mod.json`, `model.js`, `jobs.js`, `channel.js`, `operations.js` and `version.js` in `mods/skillshare`. Ultra does not install a personal skill library or credentials. |
| [Agenttrail][trail] · 0.4.1 | Task map panel in the Mac and SV layouts. |
| [Cockpit Browser][cockpit] · 1.10.4 | Browser panel in the Mac layout. |
| `omo-newline` | Separate OmO input helper referenced by SV. It is not bundled here. Choose HOME on Windows if you do not have this mod. |
| [OmniSearch][omni] · 0.18.0 and [Auto Title][title] · 0.26.1 | Optional on Mac and SV. Configure past conversation indexing and automatic title services separately. |

**Check the revisions behind the links.** Package managers may fetch a newer default branch. Even line-ending changes can cause a protected file to fail validation. Back up local edits, then compare versions. Leave the hashes and `release.json` intact.

## 2. Register several machines

Connect a machine in **설정 → 머신 추가** in the app. Check its name and connection with `hc machine ls`. Prepare the app and dependencies on each remote host. The following example uses a Mac as the controller. **Run only the lines for your own connections.**

```sh
python3 -B tools/configure.py Mac
python3 -B tools/configure.py SV --machine sv
python3 -B tools/configure.py HOME --ssh home
python3 -B tools/ultra.py plan SV
```

- Replace `sv` with your existing Core machine name and `home` with a working SSH alias with a verified host key. The SSH target must be able to run `hc` and `python`. Registration does not create accounts, connections or credentials.
- Assign one profile per Core. Omit both transport flags to install directly on the computer. Registering all intended devices before planning lets the installer build the device comparison data together.
- Review the plan and apply per profile, for example `python3 -B tools/ultra.py apply SV`. **Switch layouts in the target app**. Run `python3 -B tools/ultra.py status Mac SV HOME --check` with only the registered names. The in-app device panel prefers connected Cores and uses the `home` SSH alias for its HOME fallback.
- Viewing a remote space and installing Ultra on the remote desktop are independent. The interface follows the layout of the app you are looking at.

## 3. Data and privacy

| Location or feature | What to know |
| --- | --- |
| `.state/` in the clone | Registration, plans and status cache. Git ignores this directory. Generated bundles can contain device IDs, paths and SSH aliases. Keep those private as well. |
| `~/.local/state/ultra-herdr/releases/` on each target | `installed.json` is the receipt. `backups/<ID>.json` contains rollback data for managed files. Only the `layout:ultra-herdr` section is merged into `keys.json`. |
| Provider Monitor and Codex | Save one email address such as `me@example.com` as UTF-8 in `.config/herdr-app/ultra-codex-account.txt` under the user's home, even with a custom app home. Rename the file to clear the selection. |
| Usage and timeline | The mode reads available usage records and session logs on connected devices. Claude and AGY session identification may need `lsof` on Mac or `psutil` on Windows. Review visible projects, commands and conversations before screen sharing. |
| Opt-in tools | GitHub PRs use the target's signed-in `gh`. Phone notifications are off by default. Enabling them sends a device label and counts to `ntfy.sh`. Keep the topic private. External mods have their own storage and sync settings. |

The optional Codex composer color adapter requires a compatible Codex HUD. Review the [installer](../tools/install_composer_adapter.py) first. Run `python3 tools/install_composer_adapter.py` on the target (`python` on Windows). HUD backups live in `~/.local/state/ultra-herdr/composer-adapter/` and are separate from a mode rollback.

## 4. Troubleshooting installation

| Message or symptom | Next step |
| --- | --- |
| `UNCONFIGURED` | Register only the profiles you plan to use with `configure.py`. |
| `Review Power Tools` or `Review installed skillshare` | Check the pinned versions, back up edits and install any missing base packages. |
| `Core identity mismatch` or `App home mismatch` | Confirm the target and folder. Only register again after confirming a replacement or reinstallation. Create a fresh plan. |
| `Plan` error or `DRIFT` | Check whether a commit, file or receipt changed. Review differences and plan again. Preserve uncommitted work. |
| `inactive` or `unavailable` | Open the target app and switch to `ultra-herdr`. The files can match while another layout is open. |
| Power loss or forced termination | Inspect the receipt, backups, `operation.lock` and any running installer. Keep the lock until you have verified the operation state. Use the correct device's backup. |

[Installation](../README.en.md#installation) · [Restore a previous installation](../README.en.md#update-and-restore)

[pt]: https://github.com/stefanoginella/herdr-powertools/tree/2905ddac1f0cd9d98af061bb5db2b0e5f8addae6#install
[skill]: https://github.com/runkids/skillshare/blob/f9af9ffdfb70c550afe5d438afb53d0aa9fb79b8/herdr/skillshare-mod/RECIPE.md
[trail]: https://github.com/sodiumsun/agenttrail/blob/3785d4ea62ca58b9ded853b2e4c3b99f12c02c97/herdr/agenttrail/RECIPE.md
[cockpit]: https://github.com/quaresc/cockpit/blob/00d9975543cc63bbc8aed3f67e0736380e6267dc/packages/browser/RECIPE.md
[omni]: https://github.com/dmnkf/herdr-omnisearch/blob/d018fd2cad8eff1389ed89bb9cb2a9816f493591/omnisearch/RECIPE.md
[title]: https://github.com/kryptamine/herdr-auto-title/blob/32bd1b8c571b97e73287eb3c341823cfc6a826df/mod/RECIPE.md
