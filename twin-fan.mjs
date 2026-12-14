import {connectFan} from './smartthings.mjs';

export function mountFan($, isDemo, onStatus=()=>{}, connect=connectFan) {
  const on=$('fanOn'), off=$('fanOff'), state=$('fanState'), note=$('fanNote');
  const setup=$('fanSetup'), dialog=$('fanDialog'), input=$('fanToken'), info=$('fanInfo');
  const allowed=window.isSecureContext && window.self===window.top;
  let fan=null, demoOn=false, busy=false, reading=false, generation=0, timer;
  const errors={auth:'토큰이 만료됐거나 올바르지 않아요.',scope:'기기 목록·조회·제어 권한을 확인하세요.',
    limit:'조회 제한 · 잠시 후 재시도',unconfirmed:'기기 응답 지연',rejected:'명령 거절',
    missing:'전원과 풍량을 지원하는 ‘환기’ 기기가 없어요.',ambiguous:'환기 장치 한 대를 특정할 수 없어요.'};
  function lock(value) {
    busy=value;
    for(const id of ['simBtn','fanConnect','fanDisconnect','fanClose','fanSetup','fanRefresh'])$(id).disabled=value;
    input.disabled=value || !!fan;
    if(value)on.disabled=off.disabled=true;
  }
  function show(data,message='') {
    const demo=isDemo(), running=data?.power==='on';
    state.textContent=data?(running?'켜짐 · 풍량 '+(data.speed??'미확인'):'꺼짐'):'상태 미확인';
    note.textContent=demo?'시뮬레이션 · 실제 제어 없음':message || (running && data.speed!==3 ?
      '풍량 3 미확인 · 다시 적용 가능':'켜면 풍량 3 적용');
    on.textContent=running && data.speed!==3?'풍량 3 적용':'켜기';
    on.disabled=busy || !data || (running && data.speed===3);
    off.disabled=busy || (!running && (Boolean(data)||!fan||demo));
    setup.hidden=demo || !allowed;
    setup.textContent=fan?'연결 관리':'연결 설정';
    $('fanRefresh').disabled=busy || (!demo && !fan);
    onStatus(data?.power ?? null);
  }
  function form(){
    $('fanLogin').hidden=$('fanConnect').hidden=!!fan;
    $('fanDisconnect').hidden=!fan;
    input.disabled=busy || !!fan;
    info.textContent=fan?'연결 해제 후에도 장치 전원은 유지돼요. 필요하면 먼저 꺼 주세요.':'';
  }
  function invalidate(){
    generation++;
    clearTimeout(timer);
    reading=false;
    input.value='';
  }
  function forget(){
    invalidate();
    fan=null;
    lock(false);
    dialog.close();
    if(!isDemo())show(null,allowed?'SmartThings 연결 필요':'보안 연결에서 열어 주세요');
  }
  async function run(action='status'){
    if(busy)return;
    if(isDemo()){
      if(action!=='status')demoOn=action==='on';
      show({power:demoOn?'on':'off',speed:3});
      return;
    }
    if(!fan || !allowed || (reading && action==='status'))return;
    const id=++generation, command=action!=='status';
    clearTimeout(timer);
    reading=!command;
    if(command){
      lock(true);
      note.textContent=action==='on'?'전원과 풍량 3 확인 중…':'꺼짐 확인 중…';
    }
    let data=null, message='';
    try{ data=await fan[action](); }
    catch(e){
      if(id!==generation)return;
      if(e.message==='auth'){
        forget();
        note.textContent='토큰 만료 · 다시 연결하세요';
        return;
      }
      message=command?'전원 확인 필요 · 앱 확인':errors[e.message]||'상태 조회 실패';
    }
    if(id!==generation || isDemo())return;
    reading=false;
    if(command)lock(false);
    show(data,message);
    timer=setTimeout(()=>run(),command && !data?3500:15000);
  }
  setup.onclick=()=>{
    if(isDemo() || busy || !allowed)return;
    form();
    dialog.showModal();
    if(!fan)input.focus();
  };
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclose=()=>{input.value=''};
  $('fanClose').onclick=()=>dialog.close();
  $('fanDisconnect').onclick=()=>{if(!busy && !isDemo())forget()};
  $('fanForm').onsubmit=async e=>{
    e.preventDefault();
    if(!allowed || busy || fan || isDemo() || !dialog.open)return;
    const id=++generation;
    lock(true);
    info.textContent='환기 장치를 확인하고 있어요…';
    try{
      const pending=connect(input.value.trim());
      input.value='';
      const candidate=await pending;
      const data=await candidate.status();
      if(id!==generation || isDemo())return;
      fan=candidate;
      dialog.close();
      lock(false);
      show(data);
      timer=setTimeout(()=>run(),15000);
    }catch(e){
      if(id!==generation)return;
      input.value='';
      lock(false);
      info.textContent=errors[e.message]||'연결 실패 · 네트워크와 토큰 권한을 확인하세요.';
    }
  };
  on.onclick=()=>run('on');
  off.onclick=()=>run('off');
  $('fanRefresh').onclick=()=>run();
  const reset=()=>{
    if(busy)return;
    invalidate();
    demoOn=false;
    if(isDemo())return run();
    if(!fan)return forget();
    show(null,'상태 조회 중…');
    return run();
  };
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)run()});
  window.addEventListener('pagehide',forget);
  reset();
  return reset;
}
