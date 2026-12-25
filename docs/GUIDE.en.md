# Ultra-herdr Desktop 3.8.1 User Guide

[한국어](GUIDE.ko.md) · [English README](../README.en.md) · [Korean README](../README.md)

Ultra-herdr organizes Herdr desktop projects, agent sessions, panes, and tools in one layout. For installation, account setup, and machine connections, use the README. **작업**, **관리**, **패널**, and **설정** below are the labels shown in the app. This guide keeps the original Korean menu text so you can find each command. Availability depends on the selected machine, its connection, and optional installed mods.

## Find your way around

| Area | What it shows |
| --- | --- |
| Projects / project list | Project clusters across all connected machines sorted by urgency (needs attention, working, unread done) and most recent work, with linked sub-worktrees indented under their parent project alongside inline branch names. |
| Agents / agent list | Visible agents and child work sorted across machines by urgency first and most recent completion time next. Click an item to focus its existing pane. |
| Top left **작업 · 관리 · 패널 · 설정** | Entry points to all Ultra tools. In the narrow sidebar, the grid **도구** button opens the four categories. |
| Bottom **보관함 · theme buttons · 설정 조회** | Archived projects, theme selection, and current settings. |
| Top **Editor · Files · Search · Git** | Power Tools editor, file browser, content search, and Git views. |

1. Use the **+** next to a project or **작업 → 새 작업 시작**. Choose a machine, folder, and agent.
2. An already open project gets a new tab. A new folder opens in a new space. Restore an archived project from **보관함** first.
3. To return to a conversation, open **작업 → 에이전트 전환**, search for its project/tab/machine/agent, then use ↑/↓ and Enter. This focuses an existing pane.

The space folder is the project location used by project tools. An already running shell or agent keeps its own working directory. Check that directory before running commands. Ray lets you fold one project's session list or all lists. Background shells without a pane, archived projects, editors, and folded tabs can be absent from the open session tree.

## Work state and themes

| Indicator | Meaning |
| --- | --- |
| Working / spinner | The agent is working. |
| Blocked / exclamation | It may need input or confirmation. Read the original pane. |
| Done / check | A result has not yet been reviewed. Open the pane to read it. |
| No marker | Idle, or no verified state is available. |

State is based on visible panes and verified agent signals. Ultra does not guess a completion when the record cannot be read. Child work belongs under its owner rather than being counted twice. Losing a machine connection does not by itself end its sessions.

| Theme | What changes |
| --- | --- |
| **Ray** | Black terminal background, warm accents, project colors and icons, a session tree, and split location previews. Orange marks the current pane in a split map. Blue marks other panes. |
| **Nova** | Emphasizes status icons and project cards. Its top weekly usage summary appears only when a recent valid reading exists. |
| **Blue · Pink · Brown** | Different palettes and input area color adjustments. The feature menus stay available. |
| **Default** | Follows the system light/dark appearance (paper/graphite). |

Select a theme with the bottom buttons on each machine. **설정 조회 → 테마 가독성** previews text and input contrast. A terminal program can still draw its own colors. Nova preserves the existing input color of a remote terminal. **설정 → 프로젝트 꾸미기** changes the local Ray project's icon and color.

## 작업 (Work)

| On-screen command | What to do |
| --- | --- |
| **전체 에이전트 사용량** | Review overall or provider-specific usage, projects, models, machines, sessions, and the yearly calendar. Choosing a provider recalculates that view. |
| **모델 사용 한도** | Open a provider icon or limit ring for remaining percentage, time window, reset time, and any reported model limits. |
| **에이전트 전환** | Search open panes by project, tab, machine, or agent. The current session is placed last. Archived and background work is omitted. |
| **프로젝트 할 일** | Enter a task and press Enter. Toggle completion, edit, or delete it. Each space has its own list. |
| **새 작업 시작** | Choose machine, folder, and agent to open a new tab or space. |
| **통합 타임라인** | Search requests and responses from open Codex, Claude Code, and AGY panes. Open an item to see recorded files and command names, then use **세션으로 이동** to return. |
| **미리보기** | Select or enter a development server address to open in a browser. Native previews require a prepared Simulator or adb/scrcpy device. |
| **확장 관리** | Inspect Codex and Claude extension/MCP settings on the selected machine. Confirm individual changes before they run. This menu is absent on HOME. |
| **OmniSearch · 세션 검색** | Search sessions with the installed optional mod. |
| **Auto Title · 탭 이름** | Use the optional mod to organize tab titles automatically. |
| **skillshare · 스킬 관리** | Open the installed panel. **Overview** shows Skills, Agents, MCP, Plugins, Hooks, and Extras. Its Library and sync features are separate. |
| **Agenttrail · 작업 지도** | View agent work flow in the optional panel. |
| **Cockpit · 브라우저** | Open the optional Mac browser panel. |

**통합 타임라인** reads the latest 60 items for the current session, up to 12 per session for this project, and up to 8 per session across machines. It excludes archived and pane-less background work. Automatic refresh can pause while searching or reading details. Return to the list and refresh. A session whose record cannot be identified displays an error.

## 관리 (Manage)

| On-screen command | What to do / check |
| --- | --- |
| **분할 미니맵** | See positions in a tab with multiple panes. Click a cell or list item to focus a pane. A single-pane tab has no miniature map. |
| **프로젝트 메모** | Write a project note. Refresh to see changes from another machine. Compare both versions if a conflict appears. |
| **자주 쓰는 지시문** | Save machine-wide or project-specific prompts and filter by agent. Inserting text does not press Enter, so review it before sending. |
| **이전 세션 · 복구** | Check machine, folder, and conversation ID. Focus an open conversation or explicitly resume a stopped one. |
| **실행 현황** | Inspect connected machines' processes, pane output, CPU, memory, and usage. Recheck the exact child process before stopping it. |
| **통합 대시보드** | Browse requests, commands, changed files, links, and usage associated with timeline items by machine and agent. |
| **에이전트 대화** | Read verified agent-to-agent messages and collected results. Copy content or move to the original conversation. It reads on open or refresh. |
| **질문 · 작업 위임** | Confirm target and message, send, then review replies in this machine's delivery history. |
| **모델 사용 한도** | Same remaining-limit view as in **작업**. |
| **GitHub PR** | Read open, owned, and review-requested PRs through `gh` logged in on the project machine. Check project and account first. |
| **프로젝트 꾸미기** | Choose a Ray project icon/color. PNG images must be at most 1 MiB and 2048 px on each side. |
| **화면 구성** | Show or hide toolbar, selected sidebar, and bottom items. |
| **휴대폰 알림** | Off by default. Register an ntfy.sh topic on each machine and consent to sending state changes. Anyone who knows the topic can subscribe. |

## 패널 (Panels) and Power Tools

The **패널** menu contains **분할 미니맵**, **대화 · 에이전트**, **Editor · 편집기**, **Files · 파일**, **Search · 검색**, **Git · 변경**, **Notes · 메모**, and **화면 구성**. For chat, Files, Search, Git, and Notes, choose **위쪽 열기** (open above) or **아래쪽 열기** (open below). Clicking a top Files/Search/Git/Notes button opens the upper area. Shift-click opens the lower area. Clicking the same button again closes that area.

| Tool | Basic use |
| --- | --- |
| **Editor** | Edit a file in its pane. Check the path and target machine before saving. |
| **Files** | Browse project files. One click reuses a temporary tab. Double-click keeps the file open. The file undo shortcut can reverse a move or rename. |
| **Search** | Search project file contents, then open a result in the editor. |
| **Git** | Review the project's branch and changed files. Remote-only actions require a Git remote. |
| **Notes** | View project notes beside your work. |
| **Quick Actions** | Use the bottom shortcut or Alt+Q for repeat commands. Verify the target pane and command before running one. |
| **Back and Forward** | Move through visited positions. Mac: ⇧⌘←/→. Windows: Alt+Shift+←/→. |
| **Spotify Mini** | On Mac, show music status or open the mini player. Check the separate music account connection if needed. |

Power Tools must be installed on the relevant machine. Windows requires Git for Windows, Node.js, and ripgrep. Its editor does not preview local PDFs or images. Use the file context menu to open them in the default app. Mac and SV check for skillshare and include an Agenttrail panel. OmniSearch and Auto Title are optional. Cockpit and Spotify Mini are Mac-only. HOME has a smaller set of optional panels and no **확장 관리**. See the README for installation and account instructions.

## 설정 (Settings)

| On-screen command | What it does |
| --- | --- |
| **화면 구성** | Choose visible toolbar and other screen items. |
| **프로젝트 꾸미기** | Set the Ray project icon and color. |
| **휴대폰 알림** | Review per-machine sending scope and consent. |
| **이름 가리기 / 이름 가리기 해제** | Hide names in lists and tabs. Terminal contents, files, archive dialogs, and settings inspection still show real information. |
| **Herdr 설정** | Open the app's basic settings. |
| **Power Tools 설정** | Open editor and file-related settings. |
| **설정 조회** | Search this machine's shortcuts, inspect theme/font, machine status, and readability. Press Esc to close. |
| **머신 추가** | Open the machine connection screen. Setup steps are in the README. |

## Context menus, archive, and recovery

Right-click a project, tab, or agent/terminal pane to see actions for that target. If the terminal program consumes right-click, use Shift-right-click or **우클릭을 Herdr 메뉴로 전환** in the pane menu.

| Target | Main actions (on-screen text) |
| --- | --- |
| Pane | **복사**, **붙여넣기**, **전체 선택**, **터미널 내용 검색**, **오른쪽에 분할**, **아래에 분할**, **이 페인 확대 / 분할 화면으로 돌아가기**, **페인 이름 변경**, **페인 닫기**. A child terminal may also have **상위 에이전트로 돌려보내기**. |
| Tab | **이 프로젝트에 새 탭**, **탭 이름 변경**, **탭을 왼쪽으로 이동**, **탭을 오른쪽으로 이동**, **탭 닫기**. |
| Project | **프로젝트 이름 변경**, **프로젝트 메모**, **이전 세션**, **아이콘과 색상 변경**, **보관함 메모**, **잠시 보관**, **프로젝트 닫기**, **프로젝트 폴더를 탐색기로 열기**. Git projects may add **새 Worktree**, **Worktree 열기**, and **Worktree 제거** when applicable. |

**잠시 보관** hides a project from the list while its running sessions continue. Open the bottom **보관함**, search, and click **다시 꺼내기** to restore it. A disconnected machine must reconnect before restoration. **저장 대기 N건** counts archive/restore/note writes awaiting persistence. It is not a count of agent work. Compare both sides if a sync conflict appears. **페인 닫기**, **탭 닫기**, and **프로젝트 닫기** can end contained terminals. Read the target in the confirmation. Check path and local changes before **Worktree 제거**.

For **관리 → 이전 세션 · 복구**, search the list and compare the machine, working folder, and conversation ID before selecting a record. An already open conversation is focused in place. For stopped Codex or Claude sessions, only choose restart after checking the original shell and an empty input area. After a reboot, a local open Codex pane can automatically resume the same verified conversation ID only when its original shell is empty. A normal exit, draft text, other running program, mismatched ID, or duplicate ID prevents automatic resume. A failed record lookup does not trigger a guessed “latest” conversation.

## Keyboard shortcuts

These come from the Mac, SV, and HOME profiles. If an OS/app shortcut conflicts, use **설정 → 설정 조회** to inspect the currently applied keys.

| Action | Mac | Windows (SV/HOME) |
| --- | --- | --- |
| New / close tab | ⌘T / ⌘W | Ctrl+Shift+T / Ctrl+Shift+W |
| Split right / down | ⌘D / ⇧⌘D | Ctrl+Shift+O / Ctrl+Shift+E |
| Close / zoom pane | ⇧⌘W / ⇧⌘Enter | Ctrl+Shift+X / Ctrl+Shift+Z |
| Archive | ⇧⌘A | Ctrl+Shift+A |
| Previous / next project | ⌥⌘[ / ⌥⌘] | Ctrl+Shift+PageUp / Ctrl+Shift+PageDown |
| Project 1–9 | Ctrl+1–9 | Alt+1–9 |
| File name / Editor / Git | ⌘O / ⇧⌘E / Ctrl+⌘G | Alt+O / Alt+E / Alt+G |
| Content search / next / previous | ⇧⌘F / F4 / Shift+F4 | Alt+Shift+F / F4 / Shift+F4 |
| Usage / hide names | ⇧⌘U / ⇧⌘H | Alt+Shift+U / Ctrl+Shift+H |
| Agent switcher / Quick Actions | ⌥⌘J / Alt+Q | Alt+Shift+J / Alt+Q |
| Composer prediction 1–3 / dismiss | ⌃⇧1–3 / ⌃⇧0 | Ctrl+Shift+1–3 / Ctrl+Shift+0 |
| Undo file move/rename | ⌥⌘Z | Alt+Shift+Z |
| OmniSearch / Auto Title | Ctrl+Shift+F / ⌥⌘T | Ctrl+Shift+F / Alt+Shift+T (SV) |
| skillshare / Agenttrail | ⌥⌘S / ⌥⌘M | Alt+Shift+S / Alt+Shift+M (SV) |
| Cockpit Browser / Spotify Mini | ⌥⌘B / Ctrl+⌘M | Unavailable |

On Mac, ⌘W closes a tab. ⇧⌘W closes a pane. HOME does not include the optional mod keys in the final three rows. Mac ⌘P opens the file picker. Windows Ctrl+Shift+K opens the Ultra picker. Agent 1–9 uses Mac ⌥⌘1–9 or Windows Alt+Shift+1–9.

## Limits, accounts, and time windows

The ring's default number is **remaining percentage**. Ray shows the time-window marker next to the number. Other themes place it near the upper-left edge of the ring. W means weekly, 5h means five hours, and M means monthly. Click the icon to cycle the displayed window or open details. **—** means no usable reading. A missing model-specific limit is never filled from the shared limit.

| Provider | Available windows / conditions |
| --- | --- |
| Claude | Five-hour, weekly, and any reported model-specific limits. |
| Codex | Power Tools five-hour, weekly, and monthly values only for a verified designated account. |
| AGY | Five-hour, weekly, and reported Gemini or Claude/GPT model-family limits. |
| Grok | Weekly. |
| OpenCode Go | Five-hour, weekly, and monthly. |
| Copilot | Separate monthly view in overall usage when records exist. Premium requests are shared with other Copilot clients. Usage since the last reading may be missing. |

A reading whose reset time passed, or whose collection time is **six hours** old, is not a current limit. Process Monitor and Nova's top summary require a valid reading from the last **one hour**. AGY may show reset time as unknown when it reports 100% before use. Codex account-specific usage counts sessions created under the matching account. It does not prove billing for individual requests. Older combined records without account information can be excluded. All usage statistics are limited to verified records from connected machines.

## Troubleshooting and safety

| Symptom | Check |
| --- | --- |
| Project/session missing | Check **보관함**, collapsed project lists, whether the tab still has a pane, and the machine connection. **에이전트 전환** omits archived/background work. |
| Done or a limit missing | Read the original pane's result and refresh. The record may be unavailable or stale. Check source and window in **모델 사용 한도**. |
| Recovery failed | Check connection, folder, and conversation ID. Do not overwrite a pane containing a draft or another running program. |
| Panel/optional mod missing | Check **설정 → 화면 구성**, selected machine, and the installation state of Power Tools or that optional mod. HOME differs from Mac/SV. |
| File search or Git shows another project | Check the space folder and machine. A terminal's current directory can differ. |
| Remote colors/content differ | Check the remote session's own settings and connection. Nova does not force remote terminal colors. |

Mods and optional extensions are trusted code with access to files, commands, and network on their machine. Use trusted sources and verify the target machine, account, and sending scope before **확장 관리**, **GitHub PR**, **휴대폰 알림**, file edits, or process stops. **이름 가리기** is not a security lock or whole-screen redaction. Remote file operations, commands, and browser launches may run on the project's machine. After a connection loss, verify the original pane and archive status before assuming a session ended or a write succeeded.
