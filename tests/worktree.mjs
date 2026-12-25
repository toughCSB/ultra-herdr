import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {addWorktree, worktreeSource} from "../src/mods/ultra-tools/worktree.mjs";

const normalizedPath = path => (process.platform === "win32" ? path.replaceAll("\\", "/") : path).normalize("NFC");

function execute(command, args, {cwd}) {
  const result = spawnSync(command, args, {cwd, encoding:"utf8"});
  if (result.error) throw result.error;
  return {code:result.status, stdout:result.stdout, stderr:result.stderr};
}

function git(cwd, ...args) {
  const {code, stdout, stderr} = execute("git", args, {cwd});
  assert.equal(code, 0, stderr);
  return stdout.trim();
}

test("creates checkouts under the original repo from both main and legacy worktrees", async t => {
  const temp = realpathSync.native(mkdtempSync(join(tmpdir(), "ultra-worktree-")));
  t.after(() => rmSync(temp, {recursive:true, force:true}));
  const repo = join(temp, "공유 Project");
  const legacy = join(temp, "old checkout");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "commit", "--allow-empty", "-qm", "initial");
  git(repo, "worktree", "add", "-qb", "legacy", legacy);
  git(legacy, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "commit", "--allow-empty", "-qm", "legacy change");
  git(repo, "branch", "existing");

  const fromMain = await worktreeSource(execute, repo, null);
  const fromLegacy = await worktreeSource(execute, legacy, null);
  assert.equal(fromLegacy.directory, fromMain.directory);
  assert.equal(normalizedPath(fromMain.directory), normalizedPath(join(repo, ".herdr/worktrees")));

  const created = await addWorktree(execute, fromLegacy, "topic/한글");
  const existing = await addWorktree(execute, fromMain, "existing");
  assert.equal(normalizedPath(realpathSync.native(created)), normalizedPath(join(repo, ".herdr/worktrees/topic-한글")));
  assert.equal(git(created, "rev-parse", "HEAD"), git(legacy, "rev-parse", "HEAD"));
  assert.equal(git(existing, "branch", "--show-current"), "existing");
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.equal(git(legacy, "branch", "--show-current"), "legacy");
  assert.equal(readFileSync(join(repo, ".git/info/exclude"), "utf8")
    .split(/\r?\n/).filter(line => line === "/.herdr/worktrees/").length, 1);

  symlinkSync(temp, join(fromMain.directory, "linked"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(addWorktree(execute, fromMain, "linked"), /not a regular directory/);
  await assert.rejects(addWorktree(execute, fromMain, "../invalid"), /Git 브랜치 이름/);
});

test("keeps the Windows drive and sends worktree operations to the source machine", async () => {
  const repo = "D:/Demo Work/Project/Orbit-Console";
  const cwd = "C:/Users/Test/.herdr/worktrees/Orbit-Console/Orbit_v4";
  const calls = [];
  const execute = (command, args, options) => {
    calls.push({command,args,...options});
    return {
      code:args[0] === "show-ref" ? 1 : 0,
      stdout:args[1] === "list" ? `worktree ${repo}\0HEAD abc\0branch refs/heads/main\0\0` : "",
      stderr:"",
    };
  };
  const source = await worktreeSource(execute, cwd, "sv");
  const created = await addWorktree(execute, source, "AUX.txt");
  assert.equal(created, repo + "/.herdr/worktrees/branch-AUX.txt");
  assert.equal(calls.find(call => call.command === "powershell.exe").cwd, repo);
  assert.ok(calls.every(call => call.on === "sv"));
  assert.deepEqual(calls.at(-1).args, ["worktree", "add", "-b", "AUX.txt", "--", created, "HEAD"]);
});
