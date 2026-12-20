import { DEVICE } from "./release.js";
import { currentTheme, novaEnabled, chip, glyph, sidebarColors } from "./nova.js";
import { find, narrow } from "./brand.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, shared, layout } from "herdr";
import * as herdr from "herdr";

// Text, button, active tab, popover. Keep these accents local to Ray.
const shades={
  work:["#ffc791","#3e3025","#59402a","#211f1d"],
  manage:["#93d6ff","#20374c","#264e6b","#18232f"],
  panels:["#86e6c4","#193c36","#235348","#152a29"],
  settings:["#d4baff","#352e49","#51416e","#242131"]
};
const sections=[
  ["work","작업","ui-clipboard-list","solid"],
  ["manage","관리","ui-layout-dashboard","accent"],
  ["panels","패널","ui-panels-top-left","done"],
  ["settings","설정","settings","ansi5"]
];
const extras={
  splits:["분할 미니맵","페인 위치 · 이동"],
  notes:["프로젝트 메모","Markdown"],
  prompts:["자주 쓰는 지시문","초안 삽입"],
  sessions:["이전 세션 · 복구","대화 이어하기"],
  monitor:["실행 현황","CPU · 메모리 · 사용량"],
  dashboard:["통합 대시보드","작업 · 파일 · 링크"],
  chat:["에이전트 대화","메시지 · 기록"],
  collab:["질문 · 작업 위임","보내기 전 확인"],
  quota:["모델 사용 한도","잔여량 · 초기화"],
  prs:["GitHub PR","내 요청 · 리뷰"],
  identity:["프로젝트 꾸미기","Ray · 로고와 색상"],
  display:["화면 구성","버튼 · 패널"],
  alerts:["휴대폰 알림","기기별 설정"],
};
const tools = {
  switcher: ["에이전트 전환", "최근 순"],
  todo: ["프로젝트 할 일", "목록"],
  launch: ["새 작업 시작", "기기 · 폴더 · 에이전트"],
  timeline: ["통합 타임라인", "Codex · Claude · AGY"],
  preview: ["미리보기", "웹 · 모바일"],
  extensions: ["확장 관리", "플러그인 · MCP"],
};

// Dialog geometry belongs to the caller: the same ultra-tools view has several entry points.
const dialogSizes = {
  splits:[700,548], notes:[850,580], prompts:[850,714], sessions:[850,760],
  monitor:[850,760], dashboard:[850,760], chat:[600,720], collab:[850,760],
  quota:[476,545], prs:[850,760], identity:[850,706], display:[850,602],
  alerts:[850,408], switcher:[680,480], todo:[680,540], launch:[680,540],
  preview:[680,540], extensions:[680,540]
};
const menuHeights = { pane:500, tab:320, space:500 };

export function overlayForTool(tool, recent, focused) {
  if (tool==="usage" || /^usage-(?:claude|codex|agy|grok|opencode)$/.test(tool))
    return {mod:"agent-usage",kind:"dialog",width:1280,height:.93,props:{provider:tool.slice(6)}};
  if (/^quota-(?:claude|codex|agy|grok|opencode)$/.test(tool))
    return {mod:"ultra-tools",kind:"dialog",width:476,height:545,
      props:{tool:"quota",provider:tool.slice(6)}};
  if (tool==="pane-menu" || tool==="tab-menu" || tool==="project-menu") {
    const tab=tool==="project-menu"?"space":tool.split("-")[0];
    if (!focused?.[tab]) return null;
    const target=tab==="pane"?{pane:focused.pane,terminal:focused.terminal}:{id:focused[tab]};
    return {mod:"ultra-tools",kind:"popup",width:316,height:menuHeights[tab],
      props:{tool:"menu",tab,target}};
  }
  if (tool==="tools" || tool==="tools-work" || tool==="tools-manage" || tool==="tools-panels" || tool==="tools-settings")
    return {mod:"ultra-chrome",kind:"popup",width:368,height:494,
      props:{communityTools:true,recent,category:tool.split("-")[1]}};
  if (Object.hasOwn(extras,tool)) {
    const [width,height]=dialogSizes[tool];
    return {mod:"ultra-tools",kind:"dialog",width,height,props:{tool}};
  }
  if (tool==="timeline" || tool==="timeline-all")
    return {mod:"ultra-tools",kind:"dialog",width:790,height:0.8,
      props:{tool:"timeline",scope:"all"}};
  if (Object.hasOwn(tools,tool)) {
    const [width,height]=dialogSizes[tool];
    return {mod:"ultra-tools",kind:"dialog",width,height,props:{tool,recent}};
  }
  return null;
}

export function showTool(tool, recent) {
  const focus = /^(?:pane|tab|project)-menu$/.test(tool) ? herdr.focused() : undefined;
  const spec=overlayForTool(tool,recent,focus);
  if (spec) herdr.openOverlay(spec);
}

export function sidebarViews(view) {
    const root=layout(), t=sidebarColors(theme(),root), width=find(root,"sidebar")?.size?.px??305;
    const collapsed=narrow(root);
    const actions=collapsed?[["work","도구","ui-layout-grid","foreground"]]:sections;
    const bright=!novaEnabled(root),ray=currentTheme(root)==="ultra-ray";
    const iconOnly=collapsed||width<(ray?229:217);
    const spacing=width<222?3:(ray?4:5);
    const iconSize=iconOnly?17:(ray?14:15);
    return h_flex().size_full().bg(t.chrome).px(collapsed?3:8).gap(spacing).items_center()
      .children(actions.map(([key,name,icon,tone])=>{
        const shade=ray?shades[key]:null;
        const ink=shade?.[0]??(bright?t.foreground:t[tone]??t.foreground);
        return h_flex().id("ultra-action-"+key).flex_1().min_w(0).h(ray?29:30).gap(width<253?3:5).items_center().justify_center()
          .bg(ray?ink+"10":t.surface).rounded(ray?6:7).border_1().border_color(ray?ink+"21":t.border)
          .hover(s=>s.bg(shade?.[2]??t.hover).border_color(ray?ink+"80":ink)).cursor_pointer()
          .tooltip(name+" 메뉴").accessibility_label(name)
          .on_mouse_down("left",(_,cx)=>cx.stop_propagation())
          .on_click(()=>showTool("tools-"+key,view.recent))
          .child(glyph(icon,ink,iconSize))
          .when(!iconOnly,e=>e.child(div().text_size(12).font_semibold().text_color(t.foreground).child(name)));
      }));
  }

export function communityTools(view, cx) {
    const t = theme();
    const recent = props().recent;
    const nova = novaEnabled(), ray=currentTheme()==="ultra-ray";
    const accent=ray?shades[view.category]:null;
    const color=accent?.[0]??(nova?t.solid:t.foreground);
    const icons = {usage:"ui-chart-no-axes-combined",chat:"ui-messages-square",quota:"ui-chart-pie",splits:"ui-columns-2",switcher:"layers",todo:"ui-list-checks",launch:"ui-rocket",timeline:"ui-file-clock",preview:"monitor",
      extensions:"ui-blocks",notes:"ui-notebook-pen",prompts:"ui-messages-square",sessions:"ui-calendar-clock",monitor:"ui-monitor-cog",
      dashboard:"ui-layout-dashboard",collab:"ui-users-round",prs:"ui-git-pull-request",identity:"ui-palette",display:"ui-settings-2",alerts:"ui-bell-ring",
      files:"ui-folder-open",changes:"git-branch",search:"search",titles:"square-pen",skills:"ui-book-open",map:"git-branch",web:"ui-globe",editor:"square-pen",
      appsettings:"settings",power:"ui-monitor-cog",inspect:"file-text",machine:"plus",mask:"ui-shield-check",predictions:"ui-sparkles"};
    const mac = DEVICE === "Mac";
    const row = (id, name, hint, action) => h_flex().id(id).h(35).flex_none().px(10).items_center()
      .justify_between().rounded(6).cursor_pointer().hover(el => el.bg(t.hover))
      .on_click(() => { herdr.closeOverlay(props().overlay); action(); })
      .gap(10).child(glyph(icons[id.replace(/^tool-(?:low-|panel-)?/,"")],color,17))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(name))
      .when(/^tool-(low|panel)-/.test(id),e=>e.child(glyph(id.startsWith("tool-low-")?"ui-panel-bottom":"ui-panel-top",t.muted,15)))
      .child(div().text_size(nova?11:12).text_color(t.muted).child(hint));
    const open = name => () => run("mod.open", { name });
    const toggle = id => () => run("layout.toggle", { id });
    const menu = v_flex().size_full().p(8).bg(accent?.[3]??t.popover).text_color(t.foreground).text_size(13)
      .child(nova ? h_flex().h(24).items_center().px(10).gap(7).text_color(color).font_semibold()
        .child(glyph("layers",color,14)).child("도구").child(div().flex_1()).child(chip(DEVICE,t.muted,t.raised))
        : div().px(10).h(24).text_size(12).text_color(t.muted).child("Ultra  ·  도구"))
      .child(h_flex().gap(4).h(38).flex_none().items_center()
        .children(sections.map(([key,name])=>
          h_flex().id("ultra-tool-section-"+key).h(29).flex_1().rounded(7).items_center().justify_center()
            .bg(view.category===key?(accent?.[2]??t.selected):t.surface)
            .when(ray,el=>el.text_color(shades[key][0]).when(view.category===key,e=>e.font_bold()))
            .cursor_pointer().hover(e=>e.bg(ray?shades[key][2]:t.hover))
            .on_click((_,next)=>{view.category=key;next.notify();}).child(name))));
    const section=v_flex().id("tools-page-"+view.category).flex_1().min_h(0).overflow_y_scrollbar();
    // GPUI elements cannot be changed once attached to another element.
    if(view.category==="settings"){
      section.child(row("tool-display","화면 구성","도구 모음과 표시",()=>showTool("display",recent)))
        .child(row("tool-identity","프로젝트 꾸미기","Ray · 아이콘과 색상",()=>showTool("identity",recent)))
        .child(row("tool-alerts","휴대폰 알림","전송 범위",()=>showTool("alerts",recent)))
        .child(row("tool-predictions",shared("ultra.predictions.v1")?.enabled===false?"프롬프트 예측 제안 켜기":"프롬프트 예측 제안 끄기",shared("ultra.predictions.v1")?.enabled===false?"꺼짐":"켜짐",()=>run("ultra-chrome.predictions-toggle")))
        .child(row("tool-mask",shared("names.hidden")?"이름 가리기 해제":"이름 가리기",mac?"⇧⌘H":"Ctrl Shift H",()=>run("hide-names.toggle")))
        .child(div().h(1).my(6).bg(t.border))
        .child(row("tool-appsettings","Herdr 설정","앱",()=>run("app.settings")))
        .child(row("tool-power","Power Tools 설정","편집기 · 파일",open("powertools-settings")))
        .child(row("tool-inspect","설정 조회","기기 상태 · 가독성",open("ultra-chrome")))
        .child(row("tool-machine","머신 추가","다른 기기 연결",open("machine-add")));
      return menu.child(section);
    }
    if(view.category==="manage"){
      section.children(Object.entries(extras).map(([id,[label,hint]])=>row("tool-"+id,label,hint,()=>showTool(id,recent))));
      return menu.child(section);
    }
    if(view.category==="panels"){
      section.child(row("tool-splits",...extras.splits,()=>showTool("splits",recent)));
      section.child(row("tool-panel-chat","대화 · 에이전트","위쪽 열기",()=>run("tabs-names.open-panel-chat")))
        .child(row("tool-low-chat","대화 · 에이전트","아래쪽 열기",()=>run("tabs-names.open-low-chat")));
      section.child(row("tool-editor","Editor · 편집기",mac?"⇧⌘E":"Alt E",()=>run("tabs-names.toggle-editor")));
      for(const [id,title] of [["files","Files · 파일"],["search","Search · 검색"],["changes","Git · 변경"],["notes","Notes · 메모"]]){
        section.child(row("tool-panel-"+id,title,"위쪽 열기",()=>run("tabs-names.open-panel-"+id)))
          .child(row("tool-low-"+id,title,"아래쪽 열기",()=>run("tabs-names.open-low-"+id)));
      }
      section.child(row("tool-display","화면 구성","버튼 표시",()=>showTool("display",recent)));
      return menu.child(section);
    }
    section.child(row("tool-usage","전체 에이전트 사용량",mac?"⇧⌘U":"Alt Shift U",()=>showTool("usage")));
    section.child(row("tool-quota",...extras.quota,()=>showTool("quota",recent)));
    section.children(Object.entries(tools).filter(([id])=>DEVICE!=="HOME" || id!=="extensions")
        .map(([id, [label, hint]]) => row("tool-" + id, label,
          id === "switcher" && DEVICE!=="HOME" ? (mac ? "⌥⌘J" : "Alt Shift J") : hint, () => showTool(id, recent))));
    // HOME has Power Tools but no separate community panels such as Skillshare.
    if (DEVICE==="HOME") return menu.child(section);
    section
      .child(div().h(1).my(4).bg(t.border))
      .child(row("tool-search", "OmniSearch · 세션 검색", "Ctrl Shift F", open("omnisearch")))
      .child(row("tool-titles", "Auto Title · 탭 이름", mac ? "⌥⌘T" : "Alt Shift T", open("auto-title")))
      .child(row("tool-skills", "skillshare · 스킬 관리", mac ? "⌥⌘S" : "Alt Shift S", toggle("skillshare-panel")))
      .child(row("tool-map", "Agenttrail · 작업 지도", mac ? "⌥⌘M" : "Alt Shift M", toggle("trail-panel")))
      .when(mac, el => el.child(row("tool-web", "Cockpit · 브라우저", "⌥⌘B", () => run("cockpit-browser.toggle-web"))));
    return menu.child(section);
  }
