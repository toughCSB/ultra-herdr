import {div} from "gpui-kit";
import {v_flex, TextView} from "gpui-base";
import {label, line, note} from "./ui.js";

export function compactTokens(value) {
  if (value < 1000) return String(value);
  const n = value >= 999950 ? 1000000 : 1000;
  return Math.round(value*10/n)/10 + (n === 1000 ? "K" : "M");
}

// Codex includes the structured answer envelope in some turn histories.
export function promptText(value) {
  const text=String(value??"").trim();
  const tag="<send_user_message_question_reply>";
  if (!text.startsWith(tag)) return text;
  try {
    const answers=JSON.parse(text.slice(tag.length).split("</send_user_message_question_reply>")[0]);
    const clean=answers.filter(x=>typeof x.answer==="string").map(x=>x.answer);
    if(clean.length)return clean.join(" · ");
  } catch {} // A list excerpt can end partway through the JSON.
  return text.match(/"answer"\s*:\s*"([^"\\]+)"/)?.[1] ?? text;
}

const oneLine = s => String(s??"").replace(/\s+/g," ").trim();

export function milestone(t,r,i,latest,time,stats,open) {
  const s=r.source, working=r.status==="working";
  const color=working?t.working:r.status==="error"?t.blocked:latest?t.solid:t.dim;
  return line().items_stretch().gap(9)
    .child(v_flex().w(14).flex_none().items_center()
      .child(div().h(13).w(2).when(!latest,e=>e.bg(t.border)))
      .child(div().size(10).rounded_full().border(2).border_color(color)
        .when(working||latest,e=>e.bg(color)))
      .child(div().flex_1().w(2).bg(t.border)))
    .child(v_flex().id("turn-"+i).flex_1().min_w(0).mb(8).gap(5).px(13).py(10).rounded(9)
      .bg(working||latest?t.raised:t.surface).border_1().border_color(working?t.working:t.border)
      .cursor_pointer().hover(e=>e.bg(t.hover)).on_click(open)
      .child(line().text_size(11.5)
        .child(div().font_semibold().text_color(t.accent).child(s.agent))
        .child(div().bg(t.background).px(6).rounded(4).text_color(t.muted).child(s.machine))
        .child(label(s.project+"  ›  "+s.tab+"  ·  "+s.query.id).text_color(t.muted))
        .child(note(time)))
      .child(div().text_size(14).font_semibold().truncate().child(oneLine(promptText(r.prompt))))
      .when(!!r.reply,e=>e.child(note(oneLine(r.reply))))
      .child(line().child(note(stats).text_color(working?t.working:t.dim)).child(div().flex_1())
        .child(note("자세히  ›").text_color(t.accent))));
}

export function detailBlock(id,t,title,text,markdown) {
  // Display local text only. Never embed transcript images, HTML or launch recorded links.
  const body = markdown ? TextView.markdown(id,String(text).replace(/!\[/g,"! ["))
    .raw_html(false).on_link_click(()=>{}).selectable(true).scrollable(false)
    : div().w_full().whitespace_normal().child(text);
  return v_flex().flex_none().gap(8).p(14).rounded(9).bg(t.surface).border_1().border_color(t.border)
    .child(div().text_size(12).font_semibold().text_color(t.accent).child(title))
    .child(body);
}
