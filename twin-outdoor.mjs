// 도시 대표 좌표만 사용한다. GPS나 집 주소를 요청하지 않는다.
const regions={
  서울:[37.57,126.98],인천:[37.46,126.71],수원:[37.26,127.03],성남:[37.42,127.13],용인:[37.24,127.18],
  춘천:[37.88,127.73],강릉:[37.75,128.88],청주:[36.64,127.49],대전:[36.35,127.38],세종:[36.48,127.29],
  전주:[35.82,127.15],광주:[35.16,126.85],대구:[35.87,128.6],울산:[35.54,129.31],
  부산:[35.18,129.08],창원:[35.23,128.68],제주:[33.5,126.53]
};
const labels=['좋음','보통','나쁨','매우 나쁨'];
export function dust(pm25,pm10){
  if(![pm25,pm10].every(x=>Number.isFinite(x)&&x>=0))return null;
  const grade=(v,a,b,c)=>v<=a?0:v<=b?1:v<=c?2:3;
  const fine=grade(pm25,15,35,75),coarse=grade(pm10,30,80,150);
  return {pm25,pm10,fine:labels[fine],coarse:labels[coarse],label:labels[Math.max(fine,coarse)],high:Math.max(fine,coarse)>=2};
}
export function parseDust(current,now){
  const t=current?.time*1000;
  if(!Number.isFinite(current?.time)||!Number.isFinite(t)||t>now+300000||now-t>=5400000)return null;
  const reading=dust(current.pm2_5,current.pm10);
  return reading?{...reading,t}:null;
}
export function adaptAdvice(tip,open,out){
  if(tip.tone==='wait')return tip;
  const needs=tip.tone==='watch'||tip.tone==='warn';
  if(out?.high && open===true)
    return {...tip,tone:'warn',title:'실외 미세먼지가 높아요',detail:tip.power==='on'?'창문을 닫고 장치의 필터 상태를 확인하세요.':
      needs?'창문을 닫고 필터가 있는 환기 장치를 고려해 보세요.':'창문을 닫고 실내 공기질을 지켜보세요.'};
  if(!needs||tip.power==='on')return tip;
  if(!out)return {...tip,title:tip.tone==='watch'?'가볍게 환기해 볼까요?':tip.title,
    detail:'실외 정보를 받지 못했어요. 바깥 공기를 먼저 확인하세요.'};
  if(out.high)return {...tip,detail:'실외 먼지가 높아요. 창문보다 필터가 있는 환기 장치를 고려하세요.'};
  return {...tip,detail:open===null?'창문 상태를 확인한 뒤 자연 환기를 고려해 보세요.':
    open?'창문이 열려 있어요. 공기질 변화를 지켜보세요.':'실외 먼지 '+out.label+' · 창문을 열어 볼까요?'};
}
export function mountOutdoor($,isDemo,refresh){
  const city=$('dustCity'),mode=$('demoDust');
  let current=null,busy=false,version=0,failed=false;
  for(const name of Object.keys(regions))city.add(new Option(name,name));
  try{const saved=localStorage.getItem('room-dust-city');if(Object.hasOwn(regions,saved))city.value=saved}catch{}
  const mock=[dust(9,22),dust(27,54),dust(56,106),dust(94,165),null];
  function show(){
    const demo=isDemo();
    const value=demo?mock[+mode.value]:current && Date.now()-current.t<5400000?current:null;
    const status=value?.label??(!demo&&busy?'조회 중':'확인 불가');
    $('dustOpen').textContent=(demo?'예시':city.value)+' · 실외 먼지 '+status+'  ›';
    $('dustOpen').dataset.grade=value?.high?'high':value?'ok':'unknown';
    $('dustFine').textContent=value?value.pm25+' · '+value.fine:'—';
    $('dustCoarse').textContent=value?value.pm10+' · '+value.coarse:'—';
    const caption=demo?'시뮬레이션용 예시예요. 실측 기록에는 저장되지 않아요.':
      value?city.value+' · '+new Date(value.t).toLocaleString('ko-KR',{hour:'2-digit',minute:'2-digit'})+' 기준 모델 추정치'+(failed?' · 갱신 실패':''):
      busy?'실외 공기질을 확인하고 있어요.':'새 정보를 받지 못해 창문 환기 추천을 보류해요.';
    if($('dustCaption').textContent!==caption)$('dustCaption').textContent=caption;
    $('demoDustWrap').hidden=!demo;
    $('cityWrap').hidden=demo;
    $('dustRetry').disabled=busy;
    return value;
  }
  async function load(){
    if(isDemo())return;
    const id=++version;
    busy=true;failed=false;show();
    const [lat,lon]=regions[city.value];
    const url='https://air-quality-api.open-meteo.com/v1/air-quality?latitude='+lat+'&longitude='+lon+'&current=pm2_5,pm10&timeformat=unixtime';
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),9000);
    try{
      const res=await fetch(url,{signal:controller.signal,referrerPolicy:'no-referrer'});
      if(!res.ok)throw new Error('dust');
      const result=parseDust((await res.json()).current,Date.now());
      if(!result)throw new Error('unavailable');
      if(id===version)current=result;
    }catch{if(id===version)failed=true}
    finally{
      clearTimeout(timeout);
      if(id===version){busy=false;show();refresh()}
    }
  }
  city.onchange=()=>{
    current=null;
    try{localStorage.setItem('room-dust-city',city.value)}catch{}
    load();refresh();
  };
  mode.onchange=()=>{show();refresh()};
  $('dustRetry').onclick=load;
  $('dustOpen').onclick=()=>{show();$('dustDialog').showModal()};
  setInterval(load,900000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy&&!show())load()});
  return {show,load,reset(){mode.value='1'}};
}
