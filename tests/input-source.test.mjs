import {Journal} from '../twin-journal.mjs';
import {VentilationAdvisor} from '../twin-environment.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { acceptsSensor, sensorSource } from '../twin-input-source.mjs';

test('phone/control/legacy ESP32 remain isolated on the shared topic', () => {
  for (const selected of ['phone', 'control', 'esp32']) {
    for (const source of ['phone', 'control', 'esp32']) {
      assert.equal(acceptsSensor({ source, windowAngle: 50 }, selected), selected === source);
    }
    assert.equal(acceptsSensor({ windowAngle: 50 }, selected), selected === 'esp32');
  }
  for (const data of [null, [], 4, 'x', { source: null }, { source: 'unknown' }]) {
    assert.equal(sensorSource(data), null);
    assert.equal(acceptsSensor(data, 'esp32'), false);
  }
});


function setup(){
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const elements=Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],{
    value:'',textContent:'',setAttribute(){},close(){}
  }]));
  const $=id=>elements[id], handlers={}, events={}, timers=new Map(), env=[];
  const client={connected:true,on:(e,fn)=>handlers[e]=fn,subscribe:(topic,cb)=>cb(null,[{qos:0}]),end(){}};
  let now=10000,serial=0;
  const context=vm.createContext({$,URL,Journal,log:new Journal(),demoLog:new Journal(),outdoor:{load(){},reset(){}},
    historyProject:'test',projectKey:()=> 'test',VentilationAdvisor,refreshPreview(){},recordReading(){},backgroundSamples:0,liveAdvisor:new VentilationAdvisor(),advisor:new VentilationAdvisor(),fanConfirmed(){},clientMock:client,목표각:0,창문열림:null,Date:{now:()=>now},
    document:{addEventListener:(e,fn)=>events[e]=fn},
    mqtt:{connect:()=>client},localStorage:{getItem:()=>null,setItem(){}},
    setInterval(fn){timers.set(++serial,fn);return serial;},clearInterval:id=>timers.delete(id),
    createEnvironmentPanel:()=>({accept:d=>env.push(d),refresh(){},reset(){},disconnected(){}}),
    mountFan:()=>()=>{},토픽센서:id=>'khu/pcomp/'+id+'/sensor'
  });
  vm.runInContext(html.slice(html.indexOf('const air = createEnvironmentPanel')).split('</script>')[0],context);
  $('brokerInput').value='wss://test/mqtt';
  $('credentials').onsubmit({preventDefault(){}});handlers.connect();
  return {$,env,context,events,client,handlers,timers,
    receive(d,packet={}){handlers.message('khu/pcomp/5365/sensor',JSON.stringify(d),packet);},
    advance(ms){now+=ms;},tick(ms){now+=ms;timers.get(1)();}
  };
}

test('fixed sources reject control, old board angles and other publishers',()=>{
  const p=setup();
  p.receive({source:'phone',windowAngle:42});
  for(const source of ['control','esp32',undefined]) p.receive({source,windowAngle:7});
  p.receive({source:'phone',kind:'environment',windowAngle:8});
  p.receive({source:'esp32',kind:'environment',windowAngle:9});
  assert.equal(p.context.목표각,42);
  assert.equal(p.env.length,1);
  for(const id of ['manualAngle','inputSource','sourceMode','mapMode','ledPreview'])assert.equal(p.$(id),undefined);
});
test('simulation ignores live window angles and clears demo angles on exit',()=>{
  const p=setup();p.$('simBtn').onclick();
  p.$('simAngle').value='45';p.$('simAngle').oninput();
  p.receive({source:'phone',windowAngle:70});
  assert.equal(p.context.목표각,45);
  p.handlers.close();p.advance(5000);p.timers.get(2)();p.tick(1000);
  assert.equal(p.$('windowAngle').textContent,'45.0°');
  p.$('simBtn').onclick();assert.equal(p.$('windowAngle').textContent,'—');
});
test('phone expiry uses receipt time and ignores environment, retain and invalid angles',()=>{
  const p=setup();
  assert.equal(p.$('상태').textContent,'확인 불가');
  const d={source:'phone',windowAngle:42,t:1};
  p.receive(d);
  assert.equal(p.$('상태').textContent,'열림');
  p.tick(4999);
  assert.equal(p.$('windowAngle').textContent,'42.0°');
  p.receive({source:'esp32',kind:'environment'});
  p.receive({...d,windowAngle:5},{retain:true});
  p.receive({...d,windowAngle:190}); p.receive({source:'phone'});
  p.receive({source:'control',windowAngle:20});
  p.tick(1);
  assert.equal(p.$('상태').textContent,'확인 불가');
  assert.equal(p.$('windowAngle').textContent,'—');
  assert.match(p.$('windowLabel').textContent,/5초 전/);
  assert.equal(p.context.목표각,42);
  p.receive({...d,windowAngle:10,t:900000});
  assert.equal(p.$('상태').textContent,'닫힘');
});
test('offline, close and manual disconnect require a new reading after reconnect',()=>{
  for(const event of ['close','offline','manual']){
    const p=setup();
    const d={source:'phone',windowAngle:42}; p.receive(d);
    if(event==='manual') p.$('disconnBtn').onclick();
    else p.handlers[event]();
    assert.equal(p.$('windowAngle').textContent,'—');
    p.receive(d);
    assert.equal(p.$('상태').textContent,'확인 불가');
    if(event!=='manual'){
      p.handlers.connect(); p.tick(100);
      assert.equal(p.$('상태').textContent,'확인 불가');
      p.receive(d); assert.equal(p.$('상태').textContent,'열림');
    }
  }
});
test('boundary retains only a known live state, returning from background expires it',()=>{
  const p=setup();
  const angle=windowAngle=>p.receive({source:'phone',windowAngle});
  angle(30); angle(27); assert.equal(p.$('상태').textContent,'열림');
  angle(25); angle(27); assert.equal(p.$('상태').textContent,'닫힘');
  p.advance(6000);p.events.visibilitychange();angle(27);
  assert.equal(p.$('상태').textContent,'확인 불가');
  assert.equal(p.$('windowAngle').textContent,'27.0°');
  angle(30);assert.equal(p.$('상태').textContent,'열림');
});
