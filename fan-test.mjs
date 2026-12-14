import {connectFan} from './local/smartthings.mjs';
const $=id=>document.getElementById(id);
let fan=null, generation=0, busy=false;
function view(text){
  $('status').textContent=text;
  $('controls').hidden=!fan;
  $('login').hidden=!!fan;
  for(const el of document.querySelectorAll('input,button'))el.disabled=busy;
}
function clear(){
  generation++;
  fan=null;
  busy=false;
  $('token').value='';
  view('연결 대기');
}
const errors={auth:'토큰이 만료되었거나 올바르지 않아요.',scope:'기기 조회 및 제어 권한을 확인하세요.',
  missing:'호환되는 환기 장치가 없어요.',ambiguous:'대상 기기를 한 대로 특정할 수 없어요.',
  limit:'조회 제한에 도달했어요. 잠시 후 다시 시도하세요.',rejected:'명령이 거절됐어요.'};
async function run(action){
  if(busy)return;
  const id=generation;
  busy=true;
  const command=action==='on'||action==='off';
  view(command?'장치 응답 확인 중…':'연결 상태 확인 중…');
  let message;
  try{
    if(action==='connect'){
      const pending=connectFan($('token').value.trim());
      $('token').value='';
      const candidate=await pending;
      if(id!==generation)return;
      fan=candidate;
    }
    const state=await fan[action==='connect'?'status':action]();
    message='환기 '+(state.power==='on'?'켜짐':'꺼짐')+' · 풍량 설정 '+(state.speed??'미확인');
  }catch(e){
    if(id!==generation)return;
    if(e.message==='auth')fan=null;
    message=errors[e.message]||'응답을 확인하지 못했어요. 네트워크와 기기 상태를 확인하세요.';
    if(command)message+=' SmartThings 앱에서 실제 전원을 확인하세요.';
  }finally{
    if(id===generation){busy=false;view(message);}
  }
}
if(window.top===window.self && location.origin==='https://joom3n.github.io' && location.pathname==='/physical0920/fan-test.html'){
  for(const command of ['connect','on','off'])$(command).onclick=()=>run(command);
  $('refresh').onclick=()=>run('status');
  $('clear').onclick=clear;
  window.addEventListener('pagehide',clear);
  clear();
}else $('status').textContent='공식 테스트 페이지를 새 탭으로 열어 주세요.';
