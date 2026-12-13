export function mountFan($, isDemo, onStatus=()=>{}) {
  const local = location.origin === 'http://127.0.0.1:5365';
  const on=$('fanOn'), off=$('fanOff'), state=$('fanState'), note=$('fanNote');
  const setup=$('fanSetup');
  let demoOn=false, pending=false, generation=0, timer, reading=false;
  const errors={auth:'토큰 만료 · 다시 연결하세요',setup:'SmartThings 연결 필요',scope:'기기 권한 확인 필요',
    busy:'다른 요청 처리 중',limit:'조회 제한 · 잠시 후 재시도',unconfirmed:'기기 응답 지연',
    rejected:'명령 거절',network:'통신 오류'};
  function show(data,message='') {
    const demo=isDemo();
    const connected=Boolean(data?.power);
    const running=data?.power==='on';
    state.textContent=connected?(running?'켜짐 · 풍량 '+(data.speed??'미확인'):'꺼짐'):'상태 미확인';
    note.textContent=demo?'시뮬레이션 · 실제 제어 없음':message || (running && data.speed!==3 ?
      '풍량 3 미확인 · 다시 적용 가능':'켜면 풍량 3 적용');
    on.textContent=running && data.speed!==3?'풍량 3 적용':'켜기';
    on.disabled=pending || !connected || (running && data.speed===3);
    off.disabled=pending || (!running && data?.power==='off') || (!connected && !data?.mayBeOn);
    setup.hidden=demo || !local;
    onStatus(data?.power ?? null);
  }
  async function run(action='status') {
    if (pending) return;
    if (isDemo()) {
      if (action!=='status') demoOn=action==='on';
      show({power:demoOn?'on':'off',speed:3});
      return;
    }
    if (!local) {show(null,'이 노트북의 로컬 서버에서 연결하세요');return;}
    const command=action!=='status';
    if (!command && reading) return;
    const id=++generation;
    reading=!command;
    pending=command;
    if(command) {
      on.disabled=off.disabled=true;
      $('simBtn').disabled=true;
      note.textContent=action==='on'?'전원과 풍량 3 확인 중…':'꺼짐 확인 중…';
    }
    let value, message='';
    try {
      const res=await fetch('/api/fan/'+action,{method:command?'POST':'GET',headers:{'X-Twin':'1'},signal:AbortSignal.timeout(command?100000:9000)});
      const data=await res.json();
      if (res.ok) value=data;
      else {
        message=errors[data.error]||'상태 조회 실패';
        if (command) message+=' · 전원 재확인 필요';
      }
    } catch {message='서버 응답 없음 · 전원 확인 필요';}
    finally {
      if (id===generation) {
        pending=reading=false;
        if (command) $('simBtn').disabled=false;
        if (!isDemo()) show(value || {mayBeOn:command},message);
        clearTimeout(timer);
        timer=setTimeout(()=>run(),command && !value?3500:15000);
      }
    }
  }
  on.onclick=()=>run('on');
  off.onclick=()=>run('off');
  $('fanRefresh').onclick=()=>run();
  const reset=()=>{
    clearTimeout(timer);
    if (pending) return;
    generation++; reading=false; demoOn=false;
    if (!isDemo()) show(null,'상태 조회 중…');
    run();
  };
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)run();});
  reset();
  return reset;
}
