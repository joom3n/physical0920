const AIR_TTL = 5000;
const MODERATE_DELAY_MS = 5 * 60 * 1000;
const CLIMATE_TTL = 5000;
const levels = ['', '매우 좋음', '좋음', '보통', '나쁨', '매우 나쁨'];
const states = { initializing:'초기 안정화 중', warmup:'예열 중', invalid:'측정값 오류',
  no_data:'측정 대기', error:'센서 오류' };
const inRange = (v,min,max) => Number.isFinite(v) && v >= min && v <= max;

// now와 received는 모두 트윈 시계다. climate_age_ms는 보드에서 측정한 경과 시간이다.
export function environmentView(d, now, received) {
  const elapsed = now - received;
  if (d?.kind !== 'environment' || d.source !== 'esp32' || !Number.isFinite(d.t)
      || !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= AIR_TTL) return null;
  const climate = d.aht_status === 'ok' && inRange(d.temperature,-50,150)
    && inRange(d.humidity,0,100) && inRange(d.climate_age_ms,0,CLIMATE_TTL)
    && d.climate_age_ms + elapsed < CLIMATE_TTL;
  const gas = ['normal','initializing','warmup'].includes(d.ens_status)
    && Number.isInteger(d.aqi) && inRange(d.aqi,1,5)
    && inRange(d.eco2,400,65535) && inRange(d.tvoc,0,65535);
  const valid = climate && gas && d.air_valid === true && d.ens_status === 'normal';
  return {
    provisional: climate && gas && d.ens_status === 'initializing',
    temperature: climate ? d.temperature.toFixed(1) : '—',
    humidity: climate ? d.humidity.toFixed(1) : '—',
    aqi: gas ? d.aqi : '—', eco2: gas ? d.eco2 : '—', tvoc: gas ? d.tvoc : '—',
    label: valid ? levels[d.aqi] : (!climate ? '온습도 확인 필요' :
      states[d.ens_status] || '측정값 확인 필요'),
    tone: valid ? (d.aqi <= 2 ? 'good' : d.aqi === 3 ? 'mid' : 'bad') : 'pending'
  };
}

// ESP32는 16비트 순번을 쓰므로 65535 다음은 0이다.
// 세션 경과 시간은 보드 내부에서만 비교한다. 화면의 유효시간은 수신 시계로 유지한다.
const SEQ_MOD = 65536;
const MIN_PUBLISH_MS = 500; // submission/main.py의 AirSensor.poll에서 보장하는 최소 간격
function isNewReading(previous, next) {
  if (next.seq !== undefined && (!Number.isInteger(next.seq) || next.seq<0 || next.seq>=SEQ_MOD)) return false;
  if (!previous || previous.session_id !== next.session_id) return true;
  if (previous.seq===undefined || next.seq===undefined) return next.t>=previous.t;
  const distance=(next.seq-previous.seq+SEQ_MOD)%SEQ_MOD;
  if (Number.isSafeInteger(next.elapsed_ms) && Number.isSafeInteger(previous.elapsed_ms)) {
    const elapsed=next.elapsed_ms-previous.elapsed_ms;
    if (elapsed<=0) return false;
    // 긴 수신 공백은 보드 경과 시간으로 판별한다. 같은 순번은 온전히 한 바퀴 돈 경우만 가능하다.
    if (distance===0 || distance>=SEQ_MOD/2) return elapsed>=(distance || SEQ_MOD)*MIN_PUBLISH_MS;
  }
  return distance>0 && distance<SEQ_MOD/2;
}

export function createEnvironmentPanel($, onSample=()=>{}, isVisible=()=>true) {
  let last, received, demo = false, stopped = false;
  function refresh() {
    const now = Date.now();
    const view = stopped ? null : environmentView(last, now, received);
    if (last && !view) stopped = true;
    // 실측과 예시가 각각 자신의 마지막 수신 시각을 관리한다. 화면은 선택된 쪽만 갱신한다.
    if (!isVisible()) return;
    for (const key of ['temperature','humidity','aqi','eco2','tvoc'])
      $(key).textContent = view?.[key] ?? '—';
    $('airState').textContent = view?.label ?? (stopped ? '환기 판단 불가' : '수신 대기');
    $('airState').dataset.tone = view?.tone ?? (stopped ? 'pending' : 'idle');
    const time = received === undefined ? '' : new Date(received).toTimeString().slice(0,8);
    $('airTime').textContent = demo ? (stopped?'예시 수신 중단':'시뮬레이션') : stopped ?
      (time ? '수신 중단 · 마지막 ' + time : '연결 끊김') : time ? '마지막 수신 ' + time : 'ESP32';
  }
  function reset() {
    last = received = undefined;
    demo = stopped = false;
    onSample(null);
    refresh();
  }
  function accept(d, simulation=false) {
    const now = Date.now();
    if (!environmentView(d, now, now)) return false;
    if (!simulation && !isNewReading(last,d)) return false;
    last = d; received = now; demo = simulation; stopped = false;
    onSample(d,now);
    refresh();
    return true;
  }
  setInterval(() => { if (last && !stopped) refresh(); }, 250);
  return {accept, reset, refresh, disconnected() {
    if (!demo) { stopped = true; onSample(null); refresh(); }
  }};
}

// 추천은 측정값만 읽는다. 전원 명령은 기존 사용자 버튼에서만 보낸다.
export class VentilationAdvisor {
  reading = null;
  power = null;
  lastPowerAt = null;
  session = null;
  marks = [];
  goodSince = null;
  watchSince = null;

  sample(d, now) {
    const previous = this.reading;
    const view = d && environmentView(d,now,now);
    if (!view || (view.tone === 'pending' && !view.provisional)) {
      this.reading = this.goodSince = this.watchSince = null;
      return;
    }
    if (!this.current(now) || previous.session_id !== d.session_id || previous.provisional !== view.provisional) {
      this.goodSince = this.watchSince = null;
    }
    this.reading = {provisional:view.provisional, aqi:d.aqi, eco2:d.eco2, tvoc:d.tvoc, time:now, session_id:d.session_id,
      until:now+Math.min(AIR_TTL,CLIMATE_TTL-d.climate_age_ms)};
    this.watchSince = d.aqi===3 ? this.watchSince ?? now : null;
    this.goodSince = d.aqi<=2 ? this.goodSince ?? now : null;
  }

  current(now) {
    const r=this.reading;
    return r && now>=r.time && now<r.until ? r : null;
  }

  // 전원 요청이 아닌 상태 조회 결과로만 구간을 연다. 첫 조회가 켜짐이면 시작 전 값은 모른다.
  confirm(power,now,demo=false) {
    if (power!=='on' && power!=='off') {
      this.power=null;
      return;
    }
    const known=this.power!==null && (demo || now-this.lastPowerAt<30000);
    const before=known ? this.power : null;
    this.power=power;
    this.lastPowerAt=now;
    if (power===before) return;
    if (power==='on') {
      this.goodSince=this.current(now)?.aqi<=2 ? now : null;
      this.session={start:now,initial:before==='off' && !this.current(now)?.provisional?this.current(now):null,
        observed:before!=='off',end:null,final:null};
      if (before==='off') this.marks.push({time:now,start:true});
    } else if (this.session && this.session.end===null) {
      if (before==='on') {
        this.session.end=now;
        this.session.final=this.afterStart(now);
        this.marks.push({time:now,start:false});
      } else this.session=null;
    }
    this.marks=this.marks.filter(m=>now-m.time<=3600000);
  }

  afterStart(now) {
    const sample=this.current(now);
    return this.session && sample && !sample.provisional && sample.time>this.session.start ? sample : null;
  }

  advice(now,windowOpen,demo=false) {
    const r=this.current(now);
    const power=demo || now-this.lastPowerAt<30000 ? this.power : null;
    const response=(tone,title,detail)=>({tone,title,detail,power});
    if (!r) return response('wait','환기 판단을 기다리고 있어요','센서 연결과 측정 상태를 확인해 주세요.');
    const poor=r.aqi>=4;
    const sustainedModerate=r.aqi===3 && this.watchSince!==null && r.time-this.watchSince>=MODERATE_DELAY_MS;
    if (power==='on') {
      if (r.aqi<=2 && r.time-this.goodSince>=120000)
        return response('good','환기 장치를 끌까요?','최근 2분 동안 공기질이 계속 좋았어요.');
      return response(poor?'warn':'run','환기 장치가 작동 중이에요',poor?
        '아직 공기질이 좋지 않아요. 오염원도 확인해 주세요.':
        '환기 전후 비교에서 측정값 변화를 확인하세요.');
    }
    if (poor) {
      const windowText=windowOpen===null?'창문 상태는 확인할 수 없어요.':windowOpen?'창문이 열려 있어요.':'창문이 닫혀 있어요.';
      const action=power===null?'환기 장치 상태도 확인해 주세요.':windowOpen?'추가 환기를 권장해요.':'환기 장치를 켜보세요.';
      return response('warn', r.aqi===5?'지금 환기가 필요해요':'지금 환기를 권장해요',windowText+' '+action);
    }
    if (sustainedModerate) {
      return response('watch',windowOpen?'잠시 더 환기해 볼까요?':'가볍게 환기해 볼까요?',
        windowOpen?'창문이 열려 있고 5분 이상 보통이 이어졌어요.':'공기질이 5분 이상 보통으로 유지됐어요.');
    }
    if (r.aqi===3) return response('monitor','공기질이 보통이에요','공기질 변화를 지켜보고 있어요.');
    return response('good','지금 공기질이 좋아요',power===null?'환기 장치 상태는 확인할 수 없어요.':'현재 상태를 유지해 주세요.');
  }
}
