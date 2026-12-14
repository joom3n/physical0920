import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectFan} from '../local/smartthings.mjs';
import {makeServer} from '../local/server.mjs';

test('public setup stays inactive and only local setup queries fan status',()=>{
  const html=readFileSync(new URL('../local/setup.html',import.meta.url),'utf8');
  const js=readFileSync(new URL('../local/setup.mjs',import.meta.url),'utf8');
  assert.match(html,/id="localSetup" hidden/);
  assert.match(html,/id="token" disabled/);
  for(const location of [new URL('https://example.org/project/local/setup.html'),
      new URL('https://example.org/setup'),new URL('http://127.0.0.1:5365/setup')]){
    const fields={localSetup:{hidden:true},token:{disabled:true,value:''}},calls=[];
    const document={getElementById:id=>fields[id]??={}};
    vm.runInNewContext(js,{document,location,fetch:async path=>{
      calls.push(path);
      return {ok:true,json:async()=>({power:'off'})};
    }});
    const local=location.hostname==='127.0.0.1';
    assert.equal(fields.token.disabled,!local);
    assert.equal(fields.localSetup.hidden,!local);
    assert.deepEqual(calls,local?['/api/fan/status']:[]);
  }
});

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
test('local server permits only fixed commands from this origin and never sends the token back',async t=>{
 const {fan,commands}=await rig();
 const server=makeServer(async()=>fan);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.address().port;
 const call=(action,from=origin,method='POST')=>fetch(origin+'/api/fan/'+action,{method,
   headers:{origin:from,'X-Twin':'1'},body:method==='POST'?JSON.stringify({token:'local-test-key',speed:1}):undefined});
 assert.equal((await call('status',origin,'GET')).status,401);
 assert.equal((await call('connect','https://external.invalid')).status,403);
 assert.deepEqual(await (await call('connect')).json(),{power:'off',speed:1});
 assert.equal((await call('on',origin,'GET')).status,405);
 assert.equal((await call('on','https://external.invalid')).status,403);
 assert.equal((await call('setFanSpeed')).status,404);
 assert.equal(commands.length,0);
 assert.deepEqual(await (await call('on')).json(),{power:'on',speed:3});
 assert.equal((await call('off')).status,200);
 assert.equal((await call('disconnect')).status,200);
 assert.equal((await call('on')).status,401);
 assert.equal((await fetch(origin+'/local/server.mjs')).status,403);
});
