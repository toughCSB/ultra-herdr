const directory = ".herdr/worktrees";

function git(exec, cwd, on, args, timeout) {
  return exec("git", args, {cwd, on, timeout});
}

function requireSuccess(result, message) {
  if (result.code !== 0) throw Error(result.stderr.trim() || result.stdout.trim() || message);
  return result.stdout;
}

export async function worktreeSource(exec, cwd, on) {
  // Git lists the main checkout first, even when invoked in a linked checkout.
  const listing = requireSuccess(await git(exec, cwd, on, ["worktree", "list", "--porcelain", "-z"]),
    "워크트리 목록을 읽을 수 없습니다.");
  const [path, ...attributes] = listing.split("\0\0", 1)[0].split("\0");
  if (!path.startsWith("worktree ")) throw Error("원본 저장소를 찾을 수 없습니다.");
  const main = path.slice("worktree ".length);
  const bare = attributes.includes("bare");
  const root = bare ? main.replace(/\/\.bare\/?$/, "/") : main;
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(root);
  return {cwd, on, root, bare, windows, directory: root.replace(/\/$/, "") + "/" + directory};
}

// Slug rules from Herdr 0.1.21's worktree mod. See docs/licenses/herdr-app-NOTICE.txt.
function branchFolder(branch, windows) {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) {
    // Windows device names are reserved even with a file extension.
    return windows && /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
      ? "branch-" + name : name;
  }
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

// Run on the checkout's machine. Only the local Git exclude file is changed.
const prepareUnix = `set -eu
for path in .herdr .herdr/worktrees "$2"; do
  if [ -L "$path" ] || { [ -e "$path" ] && [ ! -d "$path" ]; }; then
    echo "Worktree directory is not a regular directory: $path" >&2
    exit 1
  fi
done
[ "$1" = bare ] && exit 0
tracked=$(git ls-files -- .herdr/worktrees)
[ -z "$tracked" ] || { echo ".herdr/worktrees contains tracked files." >&2; exit 1; }
if git check-ignore -q -- .herdr/worktrees/; then exit 0; else [ "$?" = 1 ] || exit 1; fi
exclude=$(git rev-parse --path-format=absolute --git-path info/exclude)
[ ! -L "$exclude" ] || { echo "Git's info/exclude is a symbolic link." >&2; exit 1; }
mkdir -p "$(dirname "$exclude")"
if ! grep -qFx '/.herdr/worktrees/' "$exclude" 2>/dev/null; then
  printf '\\n/.herdr/worktrees/\\n' >> "$exclude"
fi
git check-ignore -q -- .herdr/worktrees/ || { echo "Git does not ignore .herdr/worktrees/. Check .gitignore." >&2; exit 1; }
`;

const prepareWindows = (bare, destination) => `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
foreach ($path in '.herdr', '.herdr/worktrees', '${destination}') {
  $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
  if ($item -and (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) {
    throw "Worktree directory is not a regular directory: $path"
  }
}
${bare ? "exit 0" : `
$tracked = git ls-files -- .herdr/worktrees
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if ($tracked) { throw '.herdr/worktrees contains tracked files.' }
git check-ignore -q -- .herdr/worktrees/
if ($LASTEXITCODE -eq 0) { exit 0 }
if ($LASTEXITCODE -ne 1) { exit $LASTEXITCODE }
$exclude = git rev-parse --path-format=absolute --git-path info/exclude
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$item = Get-Item -LiteralPath $exclude -Force -ErrorAction SilentlyContinue
if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Git's info/exclude is a symbolic link." }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($exclude)) | Out-Null
if (!(Test-Path -LiteralPath $exclude) -or ([IO.File]::ReadAllLines($exclude) -notcontains '/.herdr/worktrees/')) {
  [IO.File]::AppendAllText($exclude, [Environment]::NewLine + '/.herdr/worktrees/' + [Environment]::NewLine)
}
git check-ignore -q -- .herdr/worktrees/
if ($LASTEXITCODE -ne 0) { throw 'Git does not ignore .herdr/worktrees/. Check .gitignore.' }
`}
`;

export async function addWorktree(exec, source, branch) {
  const {cwd, on, root, bare, windows} = source;
  if (!branch || branch.startsWith("-")) throw Error("Git 브랜치 이름을 확인하세요.");
  const ref = "refs/heads/" + branch;
  requireSuccess(await git(exec, cwd, on, ["check-ref-format", ref]), "Git 브랜치 이름을 확인하세요.");
  const exists = await git(exec, cwd, on, ["show-ref", "--verify", "--quiet", ref]);
  if (exists.code !== 0 && exists.code !== 1) requireSuccess(exists, "Git 브랜치를 확인할 수 없습니다.");
  const name = branchFolder(branch, windows);
  const destination = directory + "/" + name;
  const prepared = windows
    ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", prepareWindows(bare, destination)], {cwd:root, on})
    : await exec("sh", ["-c", prepareUnix, "worktree", bare ? "bare" : "checkout", destination], {cwd:root, on});
  requireSuccess(prepared, "워크트리 생성 폴더를 준비할 수 없습니다.");
  const target = source.directory + "/" + name;
  const args = exists.code === 0 ? ["--", target, branch] : ["-b", branch, "--", target, "HEAD"];
  requireSuccess(await git(exec, cwd, on, ["worktree", "add", ...args], 600_000), "git worktree add failed.");
  return target;
}
