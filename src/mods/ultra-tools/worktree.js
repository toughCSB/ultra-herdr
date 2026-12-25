import {exec, panes, props, run} from "herdr";
import {button, input, label, line, note} from "./ui.js";
import {addWorktree, worktreeSource} from "./worktree.mjs";

export class Worktree {
  constructor(host) {
    this.host = host;
  }
  start(cx) {
    const host = this.host;
    host.job(cx, async cx => {
      const p = props() ?? {};
      const tabs = new Set(host.space?.tabs.map(tab => tab.id));
      const cwd = p.folder || panes().find(pane => tabs.has(pane.tab) && pane.cwd)?.cwd || host.space?.folder;
      if (!host.space || !cwd) throw Error("프로젝트 폴더를 찾을 수 없습니다.");
      this.source = await worktreeSource(exec, cwd, host.on);
      if (!host.closed) {
        cx.notify();
        cx.timer.after(100, () => { if (!host.closed) host.field.focus(); });
      }
    });
  }
  submit(cx) {
    const host = this.host;
    const branch = host.field.value().trim();
    if (!this.source || !branch) return;
    host.job(cx, async () => {
      const folder = await addWorktree(exec, this.source, branch);
      run("space.new", {folder, machine: this.source.on ?? ""});
      host.dismiss();
    });
  }
  render() {
    const host = this.host;
    if (!this.source) return [];
    return [
      line().child(label(this.source.directory + "/")),
      note("브랜치가 이미 있으면 해당 브랜치를 엽니다. 새 브랜치는 현재 HEAD에서 시작합니다."),
      line().child(input(host.field)).child(button("worktree-create", "만들기", (_,cx) => this.submit(cx),
        true, !host.busy && !!host.field.value().trim())),
    ];
  }
}
