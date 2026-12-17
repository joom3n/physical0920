import test from 'node:test';
import assert from 'node:assert/strict';
import {VentilationAdvisor,createEnvironmentPanel} from '../twin-environment.mjs';

const frame=(aqi,extra={})=>({kind:'environment',source:'esp32',t:1,aqi,eco2:1200,tvoc:510,
  aht_status:'ok',temperature:25,humidity:44,climate_age_ms:0,ens_status:'normal',air_valid:true,...extra});
function feed(a,level,first,last){
  for(let t=first;t<=last;t+=1000)a.sample(frame(level),t);
}
test('only five uninterrupted minutes of AQI 3 yield a gentle suggestion',()=>{
  const a=new VentilationAdvisor();
  feed(a,3,0,299000);
  a.confirm('off',299000);
  assert.equal(a.advice(299999,false).tone,'monitor');
  assert.doesNotMatch(a.advice(299999,false).detail,/환기/);
  a.sample(frame(3),300000);
  assert.equal(a.advice(300000,false).tone,'watch');
  assert.match(a.advice(300000,false).title,/가볍게/);
  assert.match(a.advice(300000,true).detail,/열려/);
  assert.match(a.advice(300000,null).title,/가볍게/);
  assert.equal(a.power,'off');
  a.confirm('on',300001);
  assert.equal(a.advice(300001,false).tone,'run');
});
test('AQI 4 and 5 prompt immediately and never count toward five minutes of AQI 3',()=>{
  for(const level of [4,5]){
    const a=new VentilationAdvisor();
    feed(a,3,0,299000);a.confirm('off',299000);
    a.sample(frame(level),300000);
    assert.equal(a.advice(300000,false).tone,'warn');
    assert.match(a.advice(300000,false).detail,/켜보세요/);
    assert.match(a.advice(300000,true).detail,/열려/);
    assert.match(a.advice(300000,null).detail,/확인할 수 없어요/);
    a.confirm(null,300001);
    assert.match(a.advice(300001,false).detail,/장치 상태/);
    a.sample(frame(3),301000);
    assert.equal(a.advice(301000,false).tone,'monitor');
  }
});
test('good readings, a new session or a five-second gap restart the moderate period',()=>{
  for(const reset of ['good','session','gap']){
    const a=new VentilationAdvisor();
    feed(a,3,0,299000);
    if(reset==='good') a.sample(frame(2),300000);
    a.sample(frame(3,reset==='session'?{session_id:'next'}:{}),reset==='gap'?304000:301000);
    assert.equal(a.advice(304000,null).tone,'monitor');
  }
});
test('sensor gaps, invalid climate, warmup and disconnection reset the recommendation',()=>{
  const a=new VentilationAdvisor();
  feed(a,3,0,28000);
  assert.equal(a.advice(33000,false).tone,'wait');
  a.sample(frame(3),34000);
  assert.equal(a.advice(34000,false).tone,'monitor');
  a.sample(frame(5,{climate_age_ms:4900}),35000);
  assert.equal(a.advice(35100,false).tone,'wait');
  a.sample(frame(5,{ens_status:'warmup'}),36000);
  assert.equal(a.advice(36000,false).tone,'wait');
  a.sample(frame(1),37000);a.sample(null);
  assert.equal(a.advice(37001,false).tone,'wait');
});
test('two continuous good minutes during confirmed operation only suggest stopping',()=>{
  const a=new VentilationAdvisor();
  a.confirm('off',0);a.sample(frame(2),0);a.confirm('on',1000,true);
  feed(a,2,1000,120000);
  assert.equal(a.advice(120000,null,true).tone,'run');
  a.sample(frame(2),121000);
  assert.match(a.advice(121000,null,true).title,/끌까요/);
  assert.equal(a.power,'on');
  a.sample(frame(3),122000);a.sample(frame(1),123000);
  assert.equal(a.advice(123000,null,true).tone,'run');
});
test('only confirmed transitions mark graph and freeze before and after values',()=>{
  const a=new VentilationAdvisor();
  a.confirm('off',0);a.sample(frame(4),500);a.confirm('on',1000);
  assert.equal(a.afterStart(1100),null);
  a.sample(frame(3),2000);a.confirm('on',3000);
  a.sample(frame(2,{eco2:620,tvoc:100}),4000);
  a.confirm('off',4500);a.sample(frame(5),4600);a.confirm('off',5000);
  assert.equal(a.session.initial.aqi,4);
  assert.equal(a.session.final.aqi,2);
  assert.equal(a.session.final.eco2,620);
  assert.equal(a.session.final.tvoc,100);
  assert.deepEqual(a.marks,[{time:1000,start:true},{time:4500,start:false}]);
});
test('missing start, stale end and uncertain power do not fabricate a comparison',()=>{
  const a=new VentilationAdvisor();
  a.sample(frame(4),1);a.confirm('on',2);
  assert.equal(a.session.initial,null);
  assert.equal(a.marks.length,0);
  a.confirm('off',6000);assert.equal(a.session.final,null);
  a.confirm('on',6100);assert.equal(a.session.initial,null);
  a.confirm(null,6500);a.confirm('off',6900);
  assert.equal(a.session,null);
});
test('simulation remains comparable when each switch is over 30s apart',()=>{
  const a=new VentilationAdvisor();
  a.confirm('off',0,true);a.sample(frame(5),38000);a.confirm('on',39000,true);
  a.sample(frame(2),172000);a.confirm('off',173000,true);
  assert.equal(a.session.initial.aqi,5);assert.equal(a.session.final.aqi,2);
});
test('environment panel rejects duplicate frames before they can change advice',t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now:10000});
  const a=new VentilationAdvisor(), dom={};
  const panel=createEnvironmentPanel(id=>dom[id]??={dataset:{}},(d,now)=>a.sample(d,now));
  panel.accept(frame(1,{seq:20}));panel.accept(frame(5,{seq:19}));
  assert.equal(a.current(10000).aqi,1);
  panel.disconnected();assert.equal(a.current(10000),null);
});

test('initializing advice requires fresh, plausible data and resets on normal operation',()=>{
  const a=new VentilationAdvisor();
  const init={ens_status:'initializing',air_valid:false};
  a.sample(frame(4,init),0);
  assert.equal(a.advice(0,false).tone,'warn');
  assert.equal(a.current(0).provisional,true);
  assert.equal(a.advice(5000,false).tone,'wait');
  for(const bad of [{eco2:null},{tvoc:-1},{aqi:0},{climate_age_ms:5000},{aht_status:'error'}]){
    a.sample(frame(4,{...init,...bad}),6000);
    assert.equal(a.advice(6000,false).tone,'wait');
  }
  for(let t=7000;t<=307000;t+=1000)a.sample(frame(3,init),t);
  assert.equal(a.advice(307000,false).tone,'watch');
  a.sample(frame(3),308000);
  assert.equal(a.advice(308000,false).tone,'monitor');
});
