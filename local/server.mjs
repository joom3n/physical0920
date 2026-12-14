import {windowsStore} from './credential-store.mjs';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {connectFan, FanError} from './smartthings.mjs';

const assets = new Map(Object.entries({
  '/':'index.html','/index.html':'index.html','/setup':'local/setup.html',
  '/setup.mjs':'local/setup.mjs','/twin-ui.css':'twin-ui.css',
  ...Object.fromEntries(['twin-input-source.mjs','twin-led-control.mjs','twin-environment.mjs',
    'twin-fan.mjs','twin-journal.mjs','twin-outdoor.mjs','twin-report.mjs',
    'assets/room.spz','assets/Window_Procedural.glb','assets/outside.jpg']
    .map(file=>['/'+file,file]))
}));
const types={html:'text/html; charset=utf-8',css:'text/css',mjs:'text/javascript',jpg:'image/jpeg',glb:'model/gltf-binary'};
export function makeServer(connect=connectFan, store=null) {
  let fan, busy=false;
  return http.createServer(async (req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    const reply=(status,data)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
    if (req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))
      return reply(403,{error:'origin'});
    const file=assets.get(req.url);
    if (file && req.method==='GET') {
      if (req.url==='/setup') res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
      try {
        const body=await readFile(new URL('../'+file,import.meta.url));
        return res.writeHead(200,{'Content-Type':types[file.split('.').pop()]||'application/octet-stream'}).end(body);
      } catch {return reply(404,{});}
    }
    if (req.headers['x-twin']!=='1') return reply(403,{error:'origin'});
    const action=req.url.split('/').pop();
    if (req.url!=='/api/fan/'+action || !['connect','disconnect','status','on','off'].includes(action))
      return reply(404,{});
    if (action==='status' ? req.method!=='GET' : (req.method!=='POST'||req.headers.origin!=='http://'+host))
      return reply(405,{});
    if (busy) return reply(409,{error:'busy'});
    busy=true;
    try {
      if (action==='disconnect') {await store?.clear(); fan=undefined;return reply(200,{connected:false});}
      if (action==='connect') {
        let text='';
        for await(const part of req){text+=part;if(text.length>4096)return reply(413,{error:'auth'});}
        const {token,remember}=JSON.parse(text);
        const next=await connect(token);
        const current=await next.status();
        if (store) {
          if (remember===true) await store.save(token);
          else await store.clear();
        }
        fan=next;
        return reply(200,current);
      }
      if (!fan && store && action==='status') {
        const token=await store.load();
        if (token) fan=await connect(token);
      }
      if (!fan) return reply(401,{error:'setup'});
      return reply(200,await fan[action]());
    } catch(e) {
      const error=e instanceof FanError?e.message:'network';
      if (error==='auth' && action!=='connect') {
        fan=undefined;
        if (store) await store.clear().catch(()=>{});
      }
      return reply(502,{error});
    } finally {busy=false;}
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  makeServer(connectFan,process.platform==="win32"?windowsStore():null).listen(5365,'127.0.0.1',()=>console.log('http://127.0.0.1:5365/setup'));
