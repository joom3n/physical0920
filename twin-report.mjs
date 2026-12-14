import {midnight, report, csv} from './twin-journal.mjs';

const duration=ms=>{
  if(ms===null)return '—';
  const s=Math.floor(ms/1000);
  return s<60?s+'초':s<3600?Math.floor(s/60)+'분 '+s%60+'초':Math.floor(s/3600)+'시간 '+Math.floor(s/60)%60+'분';
};
const clock=t=>new Date(t).toTimeString().slice(0,8);
const node=(tag,text)=>{
  const el=document.createElement(tag);
  el.textContent=text;
  return el;
};

export function mountReport($,getLog,isDemo,draw){
  const dialog=$('chartDialog'),chart=$('history'),parent=chart.parentElement;
  let sessions=[],serial=0,day,limit=8;
  function list(){
    const box=$('eventList');
    box.replaceChildren();
    for(const s of sessions.slice(0,limit)){
      const item=node('div',''),desc=node('div','');
      const label=s.kind==='window'?'창문 열림':'장치 가동';
      const end=s.running?'진행 중':s.boundary?'자정 기준':clock(s.end)+(s.closed?'':' · 관측 중단');
      const time=clock(s.start)+' – '+end;
      desc.append(node('strong',label),node('small',time));
      if(s.first && s.last){
        desc.append(node('small','추정 CO₂ '+s.first.eco2+' → '+s.last.eco2+' ppm · TVOC '+s.first.tvoc+' → '+s.last.tvoc+' ppb'));
      }else if(s.observed)desc.append(node('small','관측을 시작할 때 이미 '+(s.kind==='window'?'열려 있었어요':'켜져 있었어요')));
      item.append(desc,node('b',duration(s.end-s.start)));
      box.append(item);
    }
    if(!sessions.length)box.append(node('p','관측된 창문 개방이나 장치 가동이 없어요.'));
    $('moreEvents').hidden=limit>=sessions.length;
  }
  async function render(){
    const id=++serial,log=getLog(),now=Date.now();
    const offset=Number($('reportDay').value);
    day=midnight(now,offset);
    const end=offset===0?now:midnight(now)-1;
    $('reportExport').disabled=true;
    $('reportInfo').textContent='기록을 집계하고 있어요…';
    const data=await log.daily(day,end);
    if(serial!==id||!dialog.open||log!==getLog())return;
    $('reportDay').disabled=isDemo() || log.state==='memory';
    const result=report(data,day,end,offset!==0);
    sessions=result.sessions;
    for(const k of ['fan','window','poor'])$('total-'+k).textContent=duration(result.totals[k]);
    $('reportInfo').textContent=(isDemo()?'시뮬레이션 예시 · 최근 1시간만 표시하며 종료 시 사라져요.':
      log.state==='saved'?'이 브라우저에서 수신한 오늘과 어제의 실측 기록이에요.':'저장소를 사용할 수 없어 이 탭의 최근 1시간만 표시해요.')+' '+clock(now)+' 집계';
    $('reportExport').disabled=!sessions.length;
    const count=sessions.filter(s=>s.kind==='fan').length;
    $('eventCount').textContent='창문 '+(sessions.length-count)+'구간 · 장치 '+count+'구간';
    list();
  }
  function open(){
    if(dialog.open)return;
    $('reportDay').value='0';
    $('reportDay').disabled=isDemo() || getLog().state==='memory';
    limit=8;
    $('chartSlot').append(chart);
    $('reportBtn').hidden=true;
    dialog.showModal();
    dialog.scrollTop=0;
    draw();render();
  }
  $('reportBtn').onclick=$('records').onclick=open;
  $('reportDay').onchange=()=>{limit=8;render()};
  $('updateReport').onclick=render;
  $('moreEvents').onclick=()=>{limit+=12;list()};
  dialog.onclose=()=>{serial++;parent.append(chart);$('reportBtn').hidden=false;draw()};
  $('reportExport').onclick=()=>{
    const blob=new Blob([csv(sessions)],{type:'text/csv;charset=utf-8'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download='RoomAir-'+(isDemo()?'demo-':'')+new Date(day).toLocaleDateString('sv-SE')+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
}
