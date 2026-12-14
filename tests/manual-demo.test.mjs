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
  return {$,send,handlers,liveAdvisor,get live(){return c.log.data.air.filter(r=>r.eco2!=null)},journal:c.log};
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
  send(1,610);$('simBtn').onclick();handlers.offline();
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
