const $=id=>document.getElementById(id);
async function run(action) {
  const token=$('token').value.trim();
  $('token').value='';
  $('connect').disabled=$('disconnect').disabled=true;
  $('result').textContent='확인 중…';
  try {
    const res=await fetch('/api/fan/'+action,{
      method:action==='status'?'GET':'POST',headers:{'X-Twin':'1','Content-Type':'application/json'},
      body:action==='connect'?JSON.stringify({token,remember:$('remember').checked}):undefined
    });
    const data=await res.json();
    const errors={auth:'토큰이 만료됐거나 올바르지 않아요.',setup:'현재 연결된 계정이 없어요.',
      scope:'기기 목록과 상태 읽기 권한을 확인하세요.',missing:'전원과 풍량을 지원하는 환기 기기를 찾지 못했어요.',
      ambiguous:'대상 기기를 하나로 확인할 수 없어요.',busy:'요청 처리 중이에요. 잠시 후 다시 시도하세요.',
      limit:'요청이 많아요. 잠시 후 다시 시도하세요.'};
    $('result').textContent=!res.ok?(errors[data.error]||'상태를 확인하지 못했어요. 네트워크와 권한을 확인하세요.'):
      action==='disconnect'?'로컬 연결을 해제했어요.':'연결됨 · 환기 '+(data.power==='on'?'켜짐':'꺼짐')+' · 풍량 설정 '+(data.speed??'미확인');
  } catch { $('result').textContent='로컬 서버 연결을 확인하세요.'; }
  finally { $('connect').disabled=$('disconnect').disabled=false; }
}
if (location.origin==='http://127.0.0.1:5365' && location.pathname==='/setup') {
  $('notice').hidden=true;
  $('localSetup').hidden=false;
  $('token').disabled=false;
  $('connect').onclick=()=>run('connect');
  $('disconnect').onclick=()=>run('disconnect');
  run('status');
}
