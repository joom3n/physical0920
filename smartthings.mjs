const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));

export class FanError extends Error {}
export const SPEED = 3;

export async function connectFan(token, request = fetch, pause = delay) {
  if (typeof token !== 'string' || !/^[!-~]{10,2048}$/.test(token)) throw new FanError('auth');
  async function api(path, payload) {
    const res = await request('https://api.smartthings.com/v1/devices' + path, {
      method: payload ? 'POST' : 'GET', redirect:'error', credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(6000),
      headers:{ Authorization:'Bearer ' + token, 'Content-Type':'application/json' },
      body: payload ? JSON.stringify(payload) : undefined
    });
    if (!res.ok) throw new FanError(({401:'auth',403:'scope',429:'limit'})[res.status] || 'api');
    return res.json();
  }
  const list = await api('');
  // Never pick another household device by position or accept an ID from the page.
  if (list._links?.next?.href) throw new FanError('ambiguous');
  const fans = list.items.filter(d => {
    const caps = d.components?.find(c=>c.id==='main')?.capabilities || [];
    return d.label?.trim() === '환기' && ['switch','fanSpeed'].every(id=>caps.some(c=>c.id===id));
  });
  if (fans.length !== 1) throw new FanError(fans.length?'ambiguous':'missing');
  const base = '/' + encodeURIComponent(fans[0].deviceId);
  async function status() {
    const main = (await api(base + '/status')).components?.main;
    const power = main?.switch?.switch?.value;
    const speed = main?.fanSpeed?.fanSpeed?.value;
    if (!['on','off'].includes(power)) throw new FanError('unknown');
    return {power, speed:Number.isInteger(speed) ? speed : null};
  }
  async function send(capability, command, args=[]) {
    const result = await api(base + '/commands', {
      commands:[{component:'main',capability,command,arguments:args}]
    });
    if (!result.results?.length || !result.results.every(r=>['ACCEPTED','COMPLETED'].includes(r.status)))
      throw new FanError('rejected');
  }
  async function confirm(matches) {
    for (const ms of [500,1000,1500,2000,2500]) {
      await pause(ms);
      const state = await status();
      if (matches(state)) return state;
    }
    throw new FanError('unconfirmed');
  }
  async function off() {
    await send('switch','off');
    return confirm(s=>s.power==='off');
  }
  async function on() {
    const initial = await status();
    if (initial.power==='off') {
      await send('switch','on');
      await confirm(s=>s.power==='on');
    }
    await send('fanSpeed','setFanSpeed',[SPEED]);
    return confirm(s=>s.power==='on' && s.speed===SPEED);
  }
  return {status,on,off};
}
