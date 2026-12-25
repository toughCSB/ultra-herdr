<div align="center">

# Ultra-herdr Desktop

**See which agent needs your attention, on which machine, and jump straight to its pane.**

[한국어](README.md)　·　[English](README.en.md)　｜　[Install](#installation)　·　[Menu and keyboard guide](docs/GUIDE.en.md)　·　[Update and restore](#update-and-restore)

[**3.8.1**](CHANGELOG.md)　 /　 Herdr Desktop　 /　 macOS · Windows

</div>

[![Ray on Herdr Desktop with project trees, agent states, a Git diff on the left and test results on the right](docs/screenshots/hero.png)](docs/screenshots/hero.png)

*Captured in Herdr Desktop with the Ray theme. Projects, agents, conversations and usage figures are sample data. Select any screenshot to see it full size.*

Ultra-herdr brings projects, agent sessions, split terminals and development tools into one Herdr window. In the screenshot, **Design System** has a pink exclamation mark. That agent is waiting for input. Click its row to return to the conversation while the tests in **Orbit Console** stay open.

> [!IMPORTANT]
> The default branch now contains the **desktop mode**. If you used the TUI plugin, install this version in a new folder. The [previous TUI source](https://github.com/toughCSB/ultra-herdr/tree/0e1d6d4a90db2a6ab7c02a7f815c4fcb7a13c1f3) and earlier releases remain available. Settings are not migrated automatically.

## Your first session

**To match the screenshot**, select **Ray** at the bottom of the sidebar after installation. The initial theme can be different.

1. Choose **+ next to a machine** to start a project in a folder. To add a session to an existing project, use **+ next to the project**. Files and Git use the space's project folder.
2. Check **확인 필요** first. A pink exclamation point indicates a possible question or approval request. A yellow spinner marks ongoing work and a green check indicates an unread result. Idle sessions can wait.
3. Open **작업 → 에이전트 전환** (Work → Switch agent), search by name and press Enter to return to the existing pane.
4. Right-click a project and select **잠시 보관** to hide it while its sessions keep running. Go to **보관함 → 다시 꺼내기** to bring it back.

| Switch agents | Split minimap |
| --- | --- |
| [![Find panes by machine, project and agent](docs/screenshots/switcher.png)](docs/screenshots/switcher.png) | [![Two panes with the active pane highlighted](docs/screenshots/splits.png)](docs/screenshots/splits.png) |
| Mac **⌥⌘J** · Windows **Alt+Shift+J** | Choose a pane in **관리 → 분할 미니맵**. |

## Limits and activity

| Model limits | Unified timeline |
| --- | --- |
| [![Claude five-hour, weekly and model-specific allowance and reset times](docs/screenshots/quota.png)](docs/screenshots/quota.png) | [![Codex, Claude and AGY requests and results across machines](docs/screenshots/timeline.png)](docs/screenshots/timeline.png) |
| **작업 → 모델 사용 한도** shows remaining allowance and reset times. | **작업 → 통합 타임라인** opens request details and links back to the original session. |

- **How much is left?** Rings show the remaining percentage by default. Claude starts with the week on the outside and five hours on the inside. Click the icon to swap periods. Click the number or right-click for details. `W` means weekly, `5h` means five hours and `M` means monthly.
- **Where did it go?** Open **작업 → 전체 에이전트 사용량** (Agent Usage). Pick a time range and provider to compare projects, models, machines, sessions and calendar days. Claude, Codex, AGY, Grok and OpenCode Go are supported. Copilot appears when records exist. Totals cover available records only. Costs are estimates.
- **What happened?** Search recent activity from open Codex, Claude Code and AGY sessions. **관리 → 에이전트 대화** shows recorded messages between agents and the results of delegated work.

## Four menus

Korean labels are included so you can match them to the app.

| Menu | What you can do |
| --- | --- |
| **작업 · Work** | Start a session, switch agents, view the timeline, manage tasks, review usage or preview a development server. |
| **관리 · Manage** | Find split panes, recover sessions, inspect processes and resource use, open the dashboard, save prompts, delegate work and review GitHub PRs. |
| **패널 · Panels** | Open Editor, Files, Search, Git, conversations and Notes. Stack supported panels on the right. |
| **설정 · Settings** | Customize projects and controls, hide names, enable notifications or inspect fonts, shortcuts and device installations. |

| Manage menu | Files and Git together |
| --- | --- |
| [![Manage menu with notes, prompts, recovery and delegation](docs/screenshots/manage.png)](docs/screenshots/manage.png) | [![File tree at the top and a Git branch with changed files below](docs/screenshots/panels.png)](docs/screenshots/panels.png) |
| On a narrow sidebar, look for the **도구** grid button. | Open Files above Git from **패널**. |

<details>
<summary><b>See project customization and the archive</b></summary>

| Project appearance | Archive |
| --- | --- |
| [![Choose project icons and session colors](docs/screenshots/identity.png)](docs/screenshots/identity.png) | [![Find and restore an archived project by machine or memo](docs/screenshots/archive.png)](docs/screenshots/archive.png) |
| Choose an icon, color, initial or local PNG for Ray. | Search by machine or memo and restore the selected project. |

**Ray** groups sessions into a project tree. **Nova** emphasizes status cards. Choose **Blue · Pink · Brown · Nova · Ray · Default** at the bottom of the sidebar. Theme preferences are local to each device.

</details>

[Explore all menus, context actions, keyboard shortcuts and troubleshooting →](docs/GUIDE.en.md)

## Installation

This repository provides seven Ultra mods, themes, layouts, shortcuts, integration patches and installation tools. **Install Herdr and the full Power Tools package first.** One computer is enough.

### 1. Pick a profile

Start [Herdr Desktop](https://herdr.dev) and Core. Make sure `herdr-app`, `hc`, Git, Python 3.11 or later, Node.js and ripgrep are available. On Windows, use Git for Windows and the `python` command. The screenshots use Herdr Desktop 0.1.21.

| Profile | Platform | Prepare first |
| --- | --- | --- |
| `Mac` | macOS | [Full Power Tools][pt], [skillshare][skills], [Agenttrail][trail] and [Cockpit Browser][cockpit] |
| `HOME` | Standard Windows | [Full Power Tools][pt]. Start here on Windows if you want the fewest add-ons. |
| `SV` | Extended Windows | [Full Power Tools][pt], [skillshare][skills], [Agenttrail][trail] and the separate `omo-newline` mod |

These are profile labels. Keep your computer's existing name. Read the [prerequisites and integration versions](docs/SETUP.en.md) before proceeding. **Mac and SV check for skillshare at installation.** The installer checks Power Tools and skillshare against the linked versions.

### 2. Clone and review the plan

Use a new folder outside your previous plugin or settings directory. The installer checks the Git commit, so use a **Git clone** rather than a ZIP download.

```sh
git clone https://github.com/toughCSB/ultra-herdr.git ultra-herdr-desktop
cd ultra-herdr-desktop
```

**Mac**

```sh
python3 -B tools/ultra.py verify
python3 -B tools/configure.py Mac
python3 -B tools/ultra.py plan Mac
```

**Windows** on the target PC. Replace every `HOME` with `SV` only if you prepared the extended profile.

```powershell
$env:PYTHONUTF8 = "1"
python -B tools/ultra.py verify
python -B tools/configure.py HOME
python -B tools/ultra.py plan HOME
```

Registration stays in the clone's ignored `.state/devices.local.json`. Review the mods, themes and shortcuts under **changed**. On version or local-edit conflicts, stop and check the [setup guide](docs/SETUP.en.md).

### 3. Apply and activate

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

Save **receipt.backup** from the apply output. You can also cycle layouts with **Ctrl+Shift+L** in the app. Look for `APPLIED` for matching files, `active` for the layout and `passed` for the load checks. Open the four sidebar menus, Files and Git in the app to verify the result.

### 4. Connect usage data and other machines

- **Codex** uses one account. Put its Provider Monitor email address on a single line in `.config/herdr-app/ultra-codex-account.txt` under the home directory on each target machine. Never put a password or token there. If the account cannot be matched, the selector will not pick another account.
- **—** indicates a missing or expired reading. Provider Monitor and agent sign-ins or records are separate prerequisites for that data.
- **More machines** can be connected in Herdr. See the [setup guide](docs/SETUP.en.md) for existing Core or SSH connections, optional tools and local data.

## Update and restore

| Goal | Steps |
| --- | --- |
| Check the installation | Open **설정 → 설정 조회 → 기기 상태** or run `python3 -B tools/ultra.py status Mac --check`. |
| Update | Run `git pull --ff-only` in a clean clone. For each machine, verify the source, create and review a plan, apply and check status. |
| Switch to the original interface | Run `herdr-app do layout.switch --name main`. The installed files remain available. |
| Undo the most recent installation | Switch to the original layout and run `python3 -B tools/ultra.py rollback Mac --backup BACKUP_ID`. Substitute the actual backup ID from that device. |

On Windows, use `python` and your registered profile. Backups cover installer changes only. Back up your projects and conversations separately.

## Documentation and source

[User guide](docs/GUIDE.en.md) · [Setup, devices and privacy](docs/SETUP.en.md) · [Changelog](CHANGELOG.md) · [Development and tests](AGENTS.md) · [한국어](README.md)

See the [project MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md). Herdr and the integrated tools require their own installations and accounts.

[pt]: https://github.com/stefanoginella/herdr-powertools/tree/2905ddac1f0cd9d98af061bb5db2b0e5f8addae6
[skills]: https://github.com/runkids/skillshare/tree/f9af9ffdfb70c550afe5d438afb53d0aa9fb79b8/herdr/skillshare-mod
[trail]: https://github.com/sodiumsun/agenttrail
[cockpit]: https://github.com/quaresc/cockpit
