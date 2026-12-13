import test from 'node:test';
import assert from 'node:assert/strict';
import {environmentView,createEnvironmentPanel} from '../twin-environment.mjs';

const now = 100000;
const sample = {source:'esp32', kind:'environment', t:now, aht_status:'ok',
  temperature:24, humidity:55, climate_age_ms:0, aqi:2, eco2:570, tvoc:105,
  ens_status:'normal', air_valid:true};

test('only fresh board samples provide a rating',()=>{
  assert.equal(environmentView(sample,now,now).label,'좋음');
  assert.equal(environmentView(sample,now+5000,now),null);
  assert.equal(environmentView({...sample,source:'phone'},now,now),null);
  for(const ens_status of ['initializing','warmup','invalid','no_data','error'])
    assert.equal(environmentView({...sample,ens_status},now,now).tone,'pending');
  assert.equal(environmentView({...sample,air_valid:false},now,now).tone,'pending');
  assert.equal(environmentView({...sample,eco2:null},now,now).eco2,'—');
  assert.equal(environmentView({...sample,aht_status:'error'},now,now).temperature,'—');
});
test('missing data clears readings and a fresh frame recovers',t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now});
  const elements={};
  const get=id=>elements[id]??={dataset:{}};
  const panel=createEnvironmentPanel(get);
  panel.accept(sample);
  assert.equal(get('temperature').textContent,'24.0');
  t.mock.timers.tick(5250);
  assert.equal(get('airState').textContent,'환기 판단 불가');
  assert.equal(get('temperature').textContent,'—');
  panel.accept({...sample,t:Date.now()});
  assert.equal(get('airState').textContent,'좋음');
  panel.disconnected();
  assert.equal(get('aqi').textContent,'—');
});

test('board clock skew, repeated frames and the separate climate age',t=>{
  t.mock.timers.enable({apis:['Date','setInterval'],now});
  const elements={};
  const get=id=>elements[id]??={dataset:{}};
  const panel=createEnvironmentPanel(get);
  const d={...sample,t:now+60000,seq:9,session_id:'a',climate_age_ms:3000};
  assert.equal(panel.accept(d),true);
  t.mock.timers.tick(2000);
  assert.equal(get('temperature').textContent,'—');
  assert.equal(get('airState').textContent,'온습도 확인 필요');
  assert.equal(get('eco2').textContent,570);
  assert.equal(panel.accept(d),false);
  assert.equal(panel.accept({...d,seq:8}),false);
  t.mock.timers.tick(3000);
  for(const key of ['temperature','humidity','aqi','eco2','tvoc']) assert.equal(get(key).textContent,'—');
  assert.match(get('airTime').textContent,/수신 중단/);
  assert.equal(get('airState').textContent,'환기 판단 불가');
  assert.equal(panel.accept({...sample,t:1,session_id:'b',seq:1}),true);
  assert.equal(get('airState').textContent,'좋음');
  panel.disconnected();panel.refresh();
  assert.equal(get('airState').textContent,'환기 판단 불가');
  assert.equal(panel.accept({...sample,t:1,session_id:'b',seq:1}),false);
});
