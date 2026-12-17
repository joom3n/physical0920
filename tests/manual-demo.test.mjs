import {Journal} from '../twin-journal.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createEnvironmentPanel,VentilationAdvisor} from '../twin-environment.mjs';

function start(t){
  t.mock.timers.enable({apis:['Date','setInterval'],now:100000});
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const dom={},$=key=>dom[key]??={value:'',textContent:'',dataset:{},setAttribute(){},close(){}};
  const handlers={},client={connected:true,subscribe:(topic,done)=>done(null,[{qos:0}]),on:(e,fn)=>handlers[e]=fn};
  const liveAdvisor=new VentilationAdvisor();
  const c=vm.createContext({$,URL,Journal,log:new Journal(),demoLog:new Journal(),outdoor:{load(){},reset(){}},
    backgroundSamples:0,historyProject:'test',projectKey:()=> 'test',liveAdvisor,advisor:liveAdvisor,Date,setInterval,clearInterval,
    drawHistory(){},refreshPreview(){},createEnvironmentPanel,VentilationAdvisor,목표각:0,창문열림:null,
    document:{addEventListener(){}},localStorage:{getItem(){},setItem(){}},mqtt:{connect:()=>client},
    토픽센서:()=> 'sensor',mountFan:()=>()=>{},fanConfirmed(){}});
  vm.runInContext(html.slice(html.indexOf('function recordReading'),html.indexOf('function drawBands'))+
    html.slice(html.indexOf('const air = createEnvironmentPanel')).split('</script>')[0],c);
  $('brokerInput').value='wss://example.org/mqtt';
  $('credentials').onsubmit({preventDefault(){}});handlers.connect();
  const send=(seq,eco2,extra={},retain=false)=>handlers.message('sensor',JSON.stringify({
    t:Date.now(),source:'esp32',kind:'environment',seq,eco2,aqi:2,tvoc:100,temperature:27,humidity:43,
    aht_status:'ok',climate_age_ms:0,ens_status:'normal',air_valid:true,...extra}),{retain});
  return {$,send,handlers,liveAdvisor,get demo(){return c.advisor},get live(){return c.log.data.air.filter(r=>r.eco2!=null)},journal:c.log};
}
test('background readings remain independent during manual demo, pause, reset and exit',t=>{
  const session=start(t),{$,send,liveAdvisor}=session;
  send(1,601);$('simBtn').onclick();
  assert.equal(liveAdvisor.current(Date.now()).eco2,601);
  assert.equal($('eco2').textContent,1520);
  $('simAngle').value='0';$('simAngle').oninput();
  assert.equal($('상태').textContent,'닫힘');
  $('simPause').onclick();
  for(let n=2;n<=8;n++){t.mock.timers.tick(1000);send(n,600+n);}
  assert.equal($('airState').textContent,'환기 판단 불가');
  assert.equal($('상태').textContent,'확인 불가');
  $('simPause').onclick();
  $('simAQI').value='2';$('simAQI').oninput();
  assert.equal($('eco2').textContent,620);
  $('simReset').onclick();
  send(8,777);send(9,999,{},true);send(9,888,{air_valid:false});send(10,610);
  assert.equal($('eco2').textContent,1520);
  $('simBtn').onclick();
  assert.equal($('eco2').textContent,610);
  assert.deepEqual(session.live.map(p=>p.eco2),[601,602,603,604,605,606,607,608,610]);
  assert.equal(session.journal.data.air.at(-2).eco2===null,true);
});
test('real disconnect during demo cannot revive stale sensor values on exit',t=>{
  const session=start(t),{$,send,handlers}=session;
  send(1,610);$('simBtn').onclick();$('simAuto').onclick();handlers.offline();
  t.mock.timers.tick(6000);
  assert.equal($('eco2').textContent,1520);
  $('simBtn').onclick();
  assert.equal($('eco2').textContent,'—');
  handlers.connect();send(2,625);
  assert.equal(session.journal.data.air.at(-2).eco2===null,true);
  assert.equal($('eco2').textContent,625);
});

test('real graph keeps recording through rollover while demo is visible',t=>{
  const session=start(t),{$,send}=session;
  send(65535,610);
  $('simBtn').onclick();
  send(0,620);send(65535,999);send(0,888);
  assert.equal($('eco2').textContent,1520);
  send(1,630);
  $('simBtn').onclick();
  assert.deepEqual(session.live.map(p=>p.eco2),[610,620,630]);
  assert.equal($('eco2').textContent,630);
});

test('demo air responds to window, fan and both, with bounded jitter and no real samples',t=>{
  const s=start(t),{$}=s;
  const tick=n=>{for(let i=0;i<n;i++)t.mock.timers.tick(1000);return s.demo.current(Date.now())};
  const scenario=(angle,fan)=>{
    $('simReset').onclick();
    $('simAngle').value=String(angle);$('simAngle').oninput();
    s.demo.confirm(fan,Date.now(),true);
    return tick(8);
  };
  $('simBtn').onclick();
  const closed=scenario(0,'off'),open=scenario(30,'off'),fan=scenario(0,'on'),both=scenario(90,'on');
  assert.ok(Math.abs(closed.eco2-1520)<=8);
  assert.ok(open.eco2<closed.eco2 && open.tvoc<closed.tvoc);
  assert.ok(fan.eco2<closed.eco2 && fan.aqi<4);
  assert.ok(both.eco2<fan.eco2 && both.tvoc<open.tvoc);
  const floor=tick(20);
  assert.equal(floor.aqi,1);
  assert.ok(Math.abs(floor.eco2-430)<=8);
  $('simAngle').value='0';$('simAngle').oninput();s.demo.confirm('off',Date.now(),true);
  assert.ok(tick(10).eco2>floor.eco2);
  $('simAuto').onclick();
  assert.equal(tick(5).eco2,1520);
  $('simAQI').value='2';$('simAQI').oninput();
  assert.equal(tick(5).eco2,620);
  assert.equal(s.live.length,0);
});

test('live initializing MQTT samples feed the chart and advice without changing the sensor label',t=>{
  const session=start(t),{$,send,liveAdvisor}=session;
  send(1,435,{ens_status:'initializing',air_valid:false,aqi:1,tvoc:40});
  assert.equal($('airState').textContent,'초기 안정화 중');
  assert.equal(session.live[0].eco2,435);
  assert.equal(session.live[0].tvoc,40);
  assert.equal(liveAdvisor.advice(Date.now(),false).tone,'good');
  t.mock.timers.tick(1000);
  send(2,900,{ens_status:'initializing',air_valid:false,aqi:4});
  assert.equal(liveAdvisor.advice(Date.now(),false).tone,'warn');
  t.mock.timers.tick(5000);
  assert.equal(liveAdvisor.advice(Date.now(),false).tone,'wait');
  send(3,600);
  assert.equal(session.live.at(-1).provisional,false);
  assert.equal($('airState').textContent,'좋음');
});
