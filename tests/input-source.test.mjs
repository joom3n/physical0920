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

function setup() {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const module = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const elements = new Map();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
    elements.set(match[1], { value: '', textContent: '', style: {}, disabled: false,
      selectedOptions: [{ textContent: 'ESP32' }], handlers: {},
      addEventListener(event, callback) { this.handlers[event] = callback; } });
  }
  const $ = id => { assert.ok(elements.has(id), id); return elements.get(id); };
  $('sourceMode').value = 'sensor'; $('inputSource').value = 'esp32';
  $('brokerInput').value = 'wss://test/mqtt'; $('manualAngle').value = '45';
  const applied = [], commands = [], clients = [], timers = new Map();
  let timerID = 0;
  const context = vm.createContext({ $, acceptsSensor, console,
    토픽센서: id => `khu/pcomp/${id}/sensor`, 토픽명령: id => `khu/pcomp/${id}/cmd`,
    센서반영: data => applied.push(data), angleToRGB: () => [20, 0, 20],
    createAnglePublisher: options => ({ reset() {}, send(angle) { if (options.isConnected()) commands.push(angle); } }),
    localStorage: { getItem: () => null, setItem() {} }, alert() {},
    setInterval(callback) { timers.set(++timerID, callback); return timerID; },
    clearInterval(id) { timers.delete(id); },
    mqtt: { connect() { const client = { connected: true, handlers: {},
      on(event, callback) { this.handlers[event] = callback; },
      subscribe(topic, callback) { callback(null, [{ qos: 0 }]); }, end() {}, publish() {} };
      clients.push(client); return client; } },
  });
  vm.runInContext(module.slice(module.indexOf('let client = null, 받은수')), context);
  $('connBtn').handlers.click(); clients[0].handlers.connect();
  return { $, applied, commands, timers,
    receive(data) { clients[0].handlers.message('khu/pcomp/5365/sensor', Buffer.from(JSON.stringify(data))); },
    select(value) { $('inputSource').value = value; $('inputSource').selectedOptions = [{ textContent: value }]; $('inputSource').handlers.change(); },
    mode(value) { $('sourceMode').value = value; $('sourceMode').handlers.change(); },
  };
}

test('main receiver ignores ongoing home phone while controller is selected', () => {
  const p = setup(); p.select('control');
  p.receive({ source: 'phone', windowAngle: 80 });
  p.receive({ windowAngle: 30 });
  assert.equal(p.applied.length, 0);
  p.receive({ source: 'control', windowAngle: 45 });
  assert.equal(p.applied.at(-1).windowAngle, 45);
  assert.equal(p.$('count').textContent, 1);
  p.select('phone');
  assert.equal(p.$('count').textContent, '0');
  p.receive({ source: 'control', windowAngle: 90 });
  assert.equal(p.applied.length, 1);
  p.receive({ source: 'phone', windowAngle: 60 });
  assert.equal(p.applied.at(-1).windowAngle, 60);
  p.select('esp32'); p.receive({ windowAngle: 25 });
  assert.equal(p.applied.at(-1).windowAngle, 25);
});

test('web LED mode still publishes commands and prevents remote sensor overrides', () => {
  const p = setup(); p.select('phone'); p.mode('web');
  assert.equal(p.$('inputSource').disabled, true);
  assert.equal(p.commands.at(-1), 45);
  const count = p.applied.length;
  p.receive({ source: 'phone', windowAngle: 80 });
  assert.equal(p.applied.length, count);
  p.mode('sensor');
  assert.equal(p.$('inputSource').disabled, false);
  assert.equal(p.applied.at(-1).windowAngle, 80);
});

test('local simulation blocks remote input and source switching stops simulation', () => {
  const p = setup(); p.select('phone'); p.$('simBtn').handlers.click();
  assert.equal(p.timers.size, 1);
  p.receive({ source: 'phone', windowAngle: 80 });
  assert.equal(p.applied.length, 0);
  [...p.timers.values()][0](); assert.equal(p.applied.length, 1);
  p.select('control'); assert.equal(p.timers.size, 0);
  p.receive({ source: 'control', windowAngle: 20 });
  assert.equal(p.applied.at(-1).windowAngle, 20);
});
