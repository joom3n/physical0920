import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectFan} from '../smartthings.mjs';
import {mountFan} from '../twin-fan.mjs';

const unit = {label:'환기',deviceId:'test-fan',components:[{id:'main',capabilities:[{id:'switch'},{id:'fanSpeed'}]}]};
async function rig({items=[unit], ignoreSpeed=false, denied=false}={}) {
  const commands=[];
  let power='off',speed=1;
  const respond=body=>Response.json(body);
  const fan=await connectFan('local-test-key',async(url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer local-test-key');
    if (denied) return new Response(null,{status:403});
    if (url.endsWith('/devices'))return respond({items});
    if (url.endsWith('/test-fan/status'))return respond({components:{main:{
      switch:{switch:{value:power}},fanSpeed:{fanSpeed:{value:speed}}}}});
    assert.ok(url.endsWith('/test-fan/commands'));
    const [c]=JSON.parse(init.body).commands;
    assert.equal(c.component,'main');
    commands.push(c);
    if(c.capability==='switch')power=c.command;
    else if(!ignoreSpeed) speed=c.arguments[0];
    return respond({results:[{status:'ACCEPTED'}]});
  },async()=>{});
  return {fan,commands};
}
test('connecting reads only, on sets speed 3, off only turns off',async()=>{
  const {fan,commands}=await rig();
  assert.deepEqual(await fan.status(),{power:'off',speed:1});
  assert.equal(commands.length,0);
  assert.deepEqual(await fan.on(),{power:'on',speed:3});
  assert.deepEqual(await fan.off(),{power:'off',speed:3});
  assert.deepEqual(commands.map(c=>[c.command,c.arguments]),[['on',[]],['setFanSpeed',[3]],['off',[]]]);
});
test('accepted but unchanged speed does not report success',async()=>{
  const {fan}=await rig({ignoreSpeed:true});
  await assert.rejects(fan.on(),/unconfirmed/);
  assert.equal((await fan.status()).speed,1);
  assert.equal((await fan.off()).power,'off');
});
test('wrong, duplicate and inaccessible devices fail closed',async()=>{
  await assert.rejects(rig({items:[{...unit,label:'조명'}]}),/missing/);
  await assert.rejects(rig({items:[unit,unit]}),/ambiguous/);
  await assert.rejects(rig({denied:true}),/scope/);
});

function panel(t,connect){
  const events={},dom={},$=id=>dom[id]??={value:'',open:false,focus(){},
    close(){this.open=false;this.onclose?.()},showModal(){this.open=true}};
  const win={isSecureContext:true,addEventListener:(key,fn)=>events[key]=fn};
  win.self=win.top=win;
  globalThis.window=win;globalThis.document=win;
  let demo=false;
  const reset=mountFan($,()=>demo,()=>{},connect);
  t.after(()=>{events.pagehide();delete globalThis.window;delete globalThis.document});
  return {$,events,mode(value){demo=value;return reset()},login(){
    $('fanSetup').onclick();
    $('fanToken').value='test-only';
    return $('fanForm').onsubmit({preventDefault(){}});
  }};
}
test('browser connection only reads, demo controls stay virtual, disconnect forgets access',async t=>{
  const {fan,commands}=await rig();
  const p=panel(t,async()=>fan),{$}=p;
  await p.login();
  assert.equal($('fanToken').value,'');
  assert.equal($('fanState').textContent,'꺼짐');
  await p.mode(true);
  await $('fanOn').onclick();
  assert.equal($('fanSetup').hidden,true);
  assert.equal(commands.length,0);
  await p.mode(false);
  assert.equal($('fanState').textContent,'꺼짐');
  await $('fanOn').onclick();await $('fanOff').onclick();
  assert.deepEqual(commands.map(c=>c.command),['on','setFanSpeed','off']);
  $('fanSetup').onclick();$('fanDisconnect').onclick();
  await $('fanOn').onclick();
  assert.equal(commands.length,3);
  assert.equal($('fanOn').disabled,true);
});
test('invalid token clears the field without enabling control',async t=>{
  const p=panel(t,async()=>{throw Error('auth')});
  await p.login();
  assert.equal(p.$('fanToken').value,'');
  assert.match(p.$('fanInfo').textContent,/토큰/);
  assert.equal(p.$('fanOn').disabled,true);
});
test('stale response cannot replace simulated state and pagehide drops the connection',async t=>{
  let count=0,finish;
  const p=panel(t,async()=>({status:()=>++count===1?{power:'off'}:new Promise(r=>finish=r)})),{$}=p;
  await p.login();
  const pending=$('fanRefresh').onclick();
  await p.mode(true);
  finish({power:'on',speed:1});
  await pending;
  assert.equal($('fanState').textContent,'꺼짐');
  p.events.pagehide();
  await p.mode(false);
  assert.equal($('fanOn').disabled,true);
  assert.equal(count,2);
});
test('expired session disables real controls and permits a new login',async t=>{
  let first=true;
  const p=panel(t,async()=>({status:()=>{if(!first)throw Error('auth');first=false;return {power:'off'}}}));
  await p.login();await p.$('fanRefresh').onclick();
  assert.equal(p.$('fanOn').disabled,true);
  assert.match(p.$('fanNote').textContent,/만료/);
  p.$('fanSetup').onclick();assert.equal(p.$('fanToken').disabled,false);
});
