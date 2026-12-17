import {environmentView} from './twin-environment.mjs?v=init1';

const HOUR=3600000;
export const metrics={
  eco2:['추정 CO₂','ppm'],tvoc:['TVOC','ppb'],temperature:['온도','°C'],humidity:['습도','%']
};
export function midnight(t,offset=0) {
  const d=new Date(t);
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()+offset).getTime();
}
const channels=['air','window','fan'];
const blank=()=>({air:[],window:[],fan:[]});
const request=r=>new Promise((resolve,reject)=>{
  r.onsuccess=()=>resolve(r.result);
  r.onerror=()=>reject(r.error);
});
async function openDatabase(){
  const req=indexedDB.open('roomair-log-v1',1);
  req.onupgradeneeded=()=>{
    const s=req.result.createObjectStore('entries',{keyPath:['project','t','kind','serial']});
    s.createIndex('time','t');
  };
  return request(req);
}

// 센서값과 확인된 상태만 보관한다. MQTT 인증과 시뮬레이션 예시는 저장하지 않는다.
export class Journal {
  data=blank();
  state='memory';
  constructor(project=null){
    this.project=project;
    this.born=Date.now();
    if(project && typeof indexedDB!=='undefined'){
      this.state='loading';
      this.ready=this.restore().catch(()=>{this.state='memory'});
    }
  }
  async restore(){
    this.db=await openDatabase();
    this.prune();
    const loaded=await this.read(Date.now()-HOUR-30000,Date.now());
    // 이전 탭의 마지막 관측으로 새 탭의 현재 상태를 결정하지 않는다.
    const born=this.born;
    for(const k of channels){
      if(loaded[k].length && loaded[k].at(-1).t<born){
        loaded[k].push({kind:k,t:born,active:null,until:born});
      }
    }
    for(const k of channels){
      const fresh=this.data[k];
      this.data[k]=loaded[k].filter(r=>!fresh.length || r.t<fresh[0].t).concat(fresh);
      for(const r of fresh)this.store(r);
    }
    if(this.state==='loading')this.state='saved';
  }
  prune(){
    this.day=midnight(Date.now());
    this.nextDay=midnight(this.day,1);
    const tx=this.db.transaction('entries','readwrite');
    const q=tx.objectStore('entries').index('time').openKeyCursor(IDBKeyRange.upperBound(midnight(this.day,-1),true));
    q.onsuccess=()=>{
      const cursor=q.result;
      if(cursor){tx.objectStore('entries').delete(cursor.primaryKey);cursor.continue()}
    };
  }
  store(row){
    try {
      if(row.t>=this.nextDay)this.prune();
      const tx=this.db.transaction('entries','readwrite');
      tx.onabort=()=>{this.state='memory'};
      tx.objectStore('entries').put({serial:0,...row,project:this.project});
    }catch{this.state='memory'}
  }
  async read(from,to){
    const rows=blank();
    const q=IDBKeyRange.bound([this.project,from],[this.project,to,[]]);
    const data=await request(this.db.transaction('entries').objectStore('entries').getAll(q));
    for(const r of data)if(channels.includes(r.kind))rows[r.kind].push(r);
    return rows;
  }
  async daily(start,end){
    await this.ready;
    if(this.state==='saved'){
      try{return await this.read(start-30000,end)}catch{this.state='memory'}
    }
    return this.data;
  }
  push(row){
    const list=this.data[row.kind];
    if(list.at(-1)?.t===row.t)row.serial=(list.at(-1).serial||0)+1;
    list.push(row);
    while(list.length && list[0].t<row.t-HOUR-30000)list.shift();
    if(this.state==='saved')this.store(row);
  }
  air(d,t=Date.now()){
    const v=d && environmentView(d,t,t);
    const valid=v && v.tone!=='pending';
    if(!v && this.data.air.at(-1)?.until==null)return;
    // 초기 안정화 값은 그래프에서만 사용하고 환기 기록의 AQI 집계에서는 제외한다.
    const plot=valid || v?.provisional;
    this.push({kind:'air',t,provisional:!!v?.provisional,
      eco2:plot?d.eco2:null,tvoc:plot?d.tvoc:null,aqi:valid?d.aqi:null,
      temperature:v && v.temperature!=='—'?d.temperature:null,
      humidity:v && v.humidity!=='—'?d.humidity:null,
      until:v ? t+Math.max(0,5000-(d.climate_age_ms||0)):t});
  }
  angle(deg,t=Date.now()){
    if(!Number.isFinite(deg)||deg<0||deg>180)return;
    const last=this.data.window.at(-1);
    const active=deg>=30?true:deg<=25?false:last && !last.project && t-last.t<5000?last.active:null;
    if(last && !last.project && active===last.active && t-last.t<950)return;
    this.push({kind:'window',t,active});
  }
  fan(power,t=Date.now()){
    const active=power==='on'?true:power==='off'?false:null;
    if(active===null && this.data.fan.at(-1)?.active==null)return;
    this.push({kind:'fan',t,active});
  }
  disconnect(t=Date.now()){
    if(this.data.window.at(-1)?.active!=null)this.push({kind:'window',t,active:null});
  }
}

// 유효시간이 지난 구간은 누적하지 않는다. 재수신한 시점은 새 관측 구간이다.
export function intervals(rows,from,to,ttl){
  const spans=[];
  let current=null,prev=null;
  for(const r of rows){
    if(r.t>to)break;
    if(prev && r.t-prev.t>=ttl)current=null;
    if(r.active===true){
      if(!current){
        current={start:r.t,end:r.t,observed:!prev||prev.active!==false||r.t-prev.t>=ttl};
        spans.push(current);
      }
      current.end=r.t;
    } else if(current){
      if(r.active===false)current.end=r.t;
      current.closed=r.active===false;
      current=null;
    }
    prev=r;
  }
  if(current && to-prev.t<ttl){current.end=to;current.running=true}
  return spans.filter(s=>s.end>=from && s.start<to)
    .map(s=>({...s,start:Math.max(s.start,from),observed:s.observed||s.start<from}));
}
export function points(rows,key,from,now){
  const result=[];
  let prev;
  for(const r of rows){
    if(r.t<from||r.t>now)continue;
    if(!Number.isFinite(r[key])){prev=null;continue}
    const gap=!prev || r.t-prev.t>=5000 || prev.until<=r.t;
    result.push([r.t,r[key],gap]);
    prev=r;
  }
  return result;
}
export function stats(samples,now){
  if(!samples.length)return null;
  let min=Infinity,max=-Infinity,sum=0,lastBreak=0;
  samples.forEach(([,v,gap],i)=>{
    min=Math.min(min,v);max=Math.max(max,v);sum+=v;
    if(gap)lastBreak=i;
  });
  const [t,v]=samples.at(-1);
  const first=samples[lastBreak];
  const change=now-t<5000 && t-first[0]>=1000 ? +(v-first[1]).toFixed(1) : null;
  return {min,max,mean:+(sum/samples.length).toFixed(1),change,elapsed:t-first[0]};
}
export function report(data,start,end,previousDay=false){
  const sessions=[];
  const totals={};
  for(const [kind,ttl] of [['window',5000],['fan',30000]]){
    const events=data[kind],spans=intervals(events,start,end,ttl);
    const known=events.some(e=>typeof e.active==='boolean' && e.t>=start && e.t<=end);
    totals[kind]=known||spans.length?spans.reduce((a,s)=>a+s.end-s.start,0):null;
    for(const s of spans){
      if(previousDay && s.running){s.running=false;s.boundary=true}
      sessions.push({...s,kind});
    }
  }
  const rows=data.air.filter(r=>r.t<=end && (r.t>=start || r.until>start));
  let poor=0,hasGas=false;
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(r.aqi!=null)hasGas=true;
    if(r.aqi>=4)poor+=Math.max(0,Math.min(r.until,rows[i+1]?.t??end,end)-Math.max(start,r.t));
  }
  totals.poor=hasGas?poor:null;
  // 각 구간 바로 전의 유효한 샘플만 사용한다.
  const at=t=>{
    let lo=0,hi=rows.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].t<=t)lo=mid+1;else hi=mid}
    const r=rows[lo-1];
    return r?.until>t && r.aqi!==null?r:null;
  };
  for(const s of sessions){
    s.first=s.observed?null:at(s.start);
    s.last=s.running||s.closed?at(s.end):null;
    if(s.last && s.last.t<=s.start)s.last=null;
  }
  return {totals,sessions:sessions.sort((a,b)=>b.start-a.start)};
}

export function csv(sessions){
  const lines=[['구분','시작(관측)','종료(관측)','상태','관측 초','시작 eCO2(ppm)','종료 eCO2(ppm)','시작 TVOC(ppb)','종료 TVOC(ppb)']];
  for(const s of sessions)lines.push([s.kind==='fan'?'환기 장치':'창문',new Date(s.start).toLocaleString('sv-SE'),
    new Date(s.end).toLocaleString('sv-SE'),s.running?'진행 중':s.boundary?'자정 기준':s.closed?'종료':'관측 중단',
    Math.floor((s.end-s.start)/1000),s.first?.eco2,s.last?.eco2,s.first?.tvoc,s.last?.tvoc]);
  return '\uFEFF'+lines.map(r=>r.join(',')).join('\r\n');
}
