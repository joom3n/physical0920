import test from 'node:test';
import assert from 'node:assert/strict';
import {Journal, intervals,points,stats,report,csv,midnight} from '../twin-journal.mjs';
import {dust,parseDust,adaptAdvice} from '../twin-outdoor.mjs';

const air=(eco2=750,aqi=4)=>({source:'esp32',kind:'environment',aqi,eco2,tvoc:300,
  t:1,temperature:23.5,humidity:41.2,air_valid:true,ens_status:'normal',aht_status:'ok',climate_age_ms:0});

test('PM thresholds use both pollutants, never a stale or missing estimate',()=>{
  assert.equal(dust(15,30).label,'좋음');
  assert.equal(dust(35,80).high,false);
  assert.equal(dust(35.1,60).high,true);
  assert.equal(dust(7,81).high,true);
  assert.equal(dust(76,120).label,'매우 나쁨');
  assert.equal(dust(null,40),null);
  assert.equal(parseDust({time:1,pm2_5:10,pm10:10},5401000),null);
  assert.equal(parseDust({time:5,pm2_5:10,pm10:10},5050).high,false);
});
test('outdoor estimates never override indoor expiry or the five-minute wait',()=>{
  const waiting={tone:'wait'},monitor={tone:'monitor'},warn={tone:'warn'};
  assert.equal(adaptAdvice(waiting,true,dust(98,170)),waiting);
  assert.equal(adaptAdvice(monitor,false,dust(9,13)),monitor);
  assert.match(adaptAdvice(warn,false,dust(9,13)).detail,/열어/);
  assert.match(adaptAdvice(warn,false,dust(90,130)).detail,/필터/);
  assert.match(adaptAdvice(warn,true,dust(90,130)).detail,/닫고/);
  assert.match(adaptAdvice(warn,false,null).detail,/먼저 확인/);
});
test('ordinary warmup keeps climate but leaves a gap in gas readings',()=>{
  const log=new Journal();
  log.air(air(),1000);
  log.air({...air(),ens_status:'warmup',air_valid:false},2000);
  log.air(air(570),3000);
  for(const key of ['temperature','humidity'])assert.equal(points(log.data.air,key,0,3000).length,3);
  for(const key of ['eco2','tvoc']){
    const pts=points(log.data.air,key,0,3000);
    assert.equal(pts.length,2);assert.equal(pts[1][2],true);
    assert.equal(stats(pts,3000).change,null);
  }
});
test('stats compare only an uninterrupted, fresh segment and respect the range',()=>{
  const log=new Journal();
  [1000,2000,8000,9000].forEach((t,i)=>log.air(air(800-i*10),t));
  const pts=points(log.data.air,'eco2',2000,9000);
  assert.deepEqual(stats(pts,9000),{mean:780,min:770,max:790,elapsed:1000,change:-10});
  assert.equal(stats(pts,14000).change,null);
});
test('report separates overlapping periods, measurements before/after, unknowns and CSV',()=>{
  const log=new Journal();
  log.fan('off',10);log.angle(0,10);log.air(air(912),20);
  log.angle(31,1000);log.fan('on',1500);log.air(air(630,2),2100);
  log.angle(27,2300);log.angle(25,3000);log.fan('off',4200);
  const r=report(log.data,0,5000);
  assert.deepEqual(r.totals,{fan:2700,window:2000,poor:2080});
  assert.equal(r.sessions.length,2);
  assert.equal(r.sessions[0].first.eco2,912);assert.equal(r.sessions[1].last.eco2,630);
  assert.match(csv(r.sessions),/912,630/);
  assert.deepEqual(report(new Journal().data,0,100).totals,{fan:null,window:null,poor:null});
});
test('long outages are not counted as ventilation or poor air',()=>{
  const log=new Journal();
  log.angle(60,1000);log.angle(60,2000);log.angle(43,9000);log.angle(0,11000);
  log.fan('on',1000);log.fan('off',45000);log.air(air(),1000);
  const r=report(log.data,0,48000);
  assert.deepEqual(r.totals,{window:3000,fan:0,poor:5000});
  assert.equal(r.sessions[0].first,null);
  assert.equal(r.sessions.length,3);
});
test('midnight clips intervals and starts with no invented baseline',()=>{
  const start=midnight(Date.now());
  const result=intervals([{t:start-1500,active:true},{t:start+2000,active:false}],start,start+5000,5000);
  assert.equal(result[0].end-result[0].start,2000);
  assert.equal(result[0].observed,true);
});

test('initializing gas readings appear on the graph but stay out of confirmed AQI reports',()=>{
  const log=new Journal();
  log.air({...air(650),aqi:4,ens_status:'initializing',air_valid:false},1000);
  const row=log.data.air[0];
  assert.equal(row.provisional,true);
  assert.equal(row.aqi,null);
  assert.equal(points(log.data.air,'eco2',0,1000)[0][1],650);
  assert.equal(points(log.data.air,'tvoc',0,1000)[0][1],air().tvoc);
});
