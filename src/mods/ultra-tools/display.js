import {layout, run, shared, setShared, theme} from "herdr";
import {button, label, line, list, note, row} from "./ui.js";

const KEY = "ultra.display.v1";
const toolbar = [
  ["editor", "Editor", "현재 탭의 파일 편집기"],
  ["files", "Files", "프로젝트 파일"],
  ["search", "Search", "프로젝트 검색"],
  ["changes", "Git · Changes", "변경 내역"],
  ["chat", "대화", "에이전트 메시지와 작업 위임"],
  ["notes", "Notes", "프로젝트 메모"],
];
const blocks = [
  ["usage-side", "사이드바 사용량", "에이전트 사용량"],
  ["back-forward", "하단 뒤로 · 앞으로", "이동 기록"],
  ["quick-actions-status", "하단 빠른 작업", "명령 바로가기"],
  ["spotify-status", "하단 Spotify", "Mac에서만 표시"],
];

function node(root, id) {
  if (!root || typeof root !== "object") return null;
  if (root.id === id) return root;
  for (const child of root.children ?? []) {
    const found = node(child, id);
    if (found) return found;
  }
  return null;
}

function shown(id) {
  const choices = shared(KEY);
  return choices?.toolbar?.[id] !== false;
}

export class Display {
  constructor(host) { this.host = host; }

  setToolbar(id, visible, cx) {
    const saved = shared(KEY);
    const current = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    const previous = current.toolbar && typeof current.toolbar === "object" && !Array.isArray(current.toolbar) ? current.toolbar : {};
    setShared(KEY, {...current, toolbar: {...previous, [id]: visible}});
    cx.notify();
  }

  setBlock(id, visible, cx) {
    if (!node(layout(), id)) return;
    run(visible ? "layout.show" : "layout.hide", {id});
    cx.notify();
  }

  render(cx) {
    const root = layout(), t = theme();
    const top = toolbar.map(([id, name, description]) => {
      const visible = shown(id);
      const available = id === "editor" || Boolean(node(root, id === "changes" ? "changes" : id));
      return row("display-top-"+id).h(43)
        .child(label(name))
        .child(note(available ? description : "이 기기에서 사용할 수 없음").w(170))
        .child(button("display-top-switch-"+id, visible ? "표시 중" : "숨김", (_, cx) => this.setToolbar(id, !visible, cx), visible, available));
    });
    const lower = blocks.map(([id, name, description]) => {
      const item = node(root, id), visible = Boolean(item && !item.hidden);
      return row("display-block-"+id).h(43)
        .child(label(name))
        .child(note(item ? description : "이 기기에서 사용할 수 없음").w(170))
        .child(button("display-block-switch-"+id, visible ? "표시 중" : "숨김", (_, cx) => this.setBlock(id, !visible, cx), visible, Boolean(item)));
    });
    return [
      line().child(label("상단 버튼").font_semibold().text_color(t.accent))
        .child(note("숨긴 기능은 도구 메뉴에서 열 수 있습니다.")),
      list("display-settings").gap(4)
        .children([...top,
          line().h(32).pt(8).child(label("사이드바 · 하단 표시").font_semibold().text_color(t.accent)),
          ...lower]),
      note("변경 사항은 이 Herdr 앱의 개인 설정에 저장됩니다."),
    ];
  }
}
