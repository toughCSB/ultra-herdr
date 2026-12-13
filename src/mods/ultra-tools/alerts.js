import {shared,setShared} from "herdr";
import {button,line,note,label,input,list} from "./ui.js";
import {DEVICE} from "./release.js";

const KEY="ultra.alerts.v1";
export class Alerts {
  constructor(host){this.host=host;}
  start(){
    const saved=shared(KEY);
    this.done=saved?.done===true;
    this.host.field.set_value(saved?.topic??"");
  }
  render(){
    const v=this.host, current=shared(KEY), last=shared("ultra.alerts.result");
    const topic=v.field.value().trim(), valid=/^[a-zA-Z0-9_-]{24,64}$/.test(topic);
    return [line().child(label(DEVICE+" 휴대폰 알림   ·   "+(current?.enabled?"켜짐":"꺼짐")))
      .child(button("off","알림 끄기",(_,cx)=>{
        setShared(KEY,{enabled:false});this.arm=null;v.field.set_value("");v.message="알림을 해제했습니다.";cx.notify();
      },false,!!current?.enabled)),
      list("alerts-help").children([
        note("1. 휴대폰의 ntfy 앱에서 ntfy.sh 서버에 임의의 긴 토픽을 구독하세요."),
        note("2. 아래에 같은 토픽을 넣고 전송 범위를 선택하세요. 영문·숫자·하이픈·밑줄 24~64자"),
        line().child(input(v.field)),
        line().child(button("needs","확인 필요만",(_,cx)=>{this.done=false;this.arm=null;cx.notify();},!this.done))
          .child(button("both","확인 필요 + 미확인 완료",(_,cx)=>{this.done=true;this.arm=null;cx.notify();},this.done)),
        note("3. 활성화하면 이 PC의 새 상태 변경만 ntfy.sh로 보냅니다. 같은 토픽을 세 기기에서 사용할 수 있습니다."),
        note("전송 정보는 Mac·SV·HOME 기기 구분, 상태와 건수입니다. 폴더·프로젝트명·대화는 보내지 않습니다."),
        note("토픽은 이 앱에 저장됩니다. 토픽을 아는 사람은 알림을 볼 수 있으므로 공유하지 마세요."),
        note(last?.at?"마지막 전송 "+new Date(last.at).toLocaleString()+" · "+(last.ok?"성공":"실패"):"이 기기에서 기록된 전송 없음"),
        line().child(button("enable",this.arm===topic?"ntfy.sh 전송 동의 후 켜기":"설정 확인",(_,cx)=>{
          if(this.arm!==topic){this.arm=topic;cx.notify();return;}
          setShared(KEY,{generation:Date.now(),enabled:true,topic,done:this.done});
          this.arm=null;v.message="이 기기의 알림이 켜졌습니다.";cx.notify();
        },true,valid))])];
  }
}
