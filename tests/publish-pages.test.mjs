import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

function loadPage(name) {
  const html = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const elements = new Map();
  for (const match of html.matchAll(/<(?:input|button|span|div|details)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const tag = match[0];
    elements.set(match[1], {
      value: tag.match(/\bvalue="([^"]*)"/)?.[1] ?? '',
      textContent: '', className: '', style: {}, handlers: {},
      addEventListener(type, callback) { this.handlers[type] = callback; },
    });
  }
  const connections = [], intervals = [], storage = new Map(), alerts = [];
  const context = vm.createContext({
    document: { addEventListener() {}, getElementById: id => { assert.ok(elements.has(id), id); return elements.get(id); } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    mqtt: { connect(broker, options) {
      const client = { broker, options, connected: false, handlers: {}, messages: [],
        on(event, callback) { this.handlers[event] = callback; },
        end() { this.connected = false; },
        publish(topic, payload) { this.messages.push({ topic, payload: JSON.parse(payload) }); },
      };
      connections.push(client); return client;
    } },
    setInterval(callback, delay) { intervals.push({ callback, delay }); return intervals.length; },
    clearInterval() {}, addEventListener() {}, removeEventListener() {},
    alert: message => alerts.push(message), performance: { now: () => 0 }, console,
  });
  const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).join('\n');
  vm.runInContext(script, context, { filename: name });
  return { elements, connections, intervals, storage, alerts, context,
    click: id => elements.get(id).handlers.click(),
    input: id => elements.get(id).handlers.input(),
  };
}

for (const name of ['phone-publish.html', 'twin-control.html']) {
  test(`${name}: Cloud auth, stable topic, payload and reconnect`, () => {
    const page = loadPage(name);
    const { elements, connections, storage } = page;
    assert.equal(elements.get('idInput').value, '5365');
    elements.get('mqttUser').value = 'test-user';
    elements.get('mqttPassword').value = 'test-password';
    const connectButton = name.startsWith('phone') ? 'connectBtn' : 'connBtn';
    page.click(connectButton);
    const client = connections[0];
    assert.equal(client.broker, 'wss://lc0cc95d.ala.asia-southeast1.emqxsl.com:8084/mqtt');
    assert.equal(client.options.username, 'test-user');
    assert.equal(client.options.password, 'test-password');
    assert.equal(client.options.queueQoSZero, false);
    client.connected = true; client.handlers.connect();
    // Editing ID while connected must not silently change the publishing topic.
    elements.get('idInput').value = '9999';
    if (name.startsWith('phone')) {
      vm.runInContext('sensorActive=true; closedHeading=350; onOrient({alpha:70})',page.context);
      page.intervals[0].callback();
    } else {
      page.click('openBtn');
    }
    const message = client.messages.at(-1);
    assert.equal(message.topic, 'khu/pcomp/5365/sensor');
    assert.equal(message.payload.windowAngle, 80);
    assert.equal(message.payload.source, name.startsWith('phone') ? 'phone' : 'control');
    assert.ok(Number.isFinite(message.payload.t));
    assert.equal(storage.size, 1); // Only ID; never credentials.
    page.click(connectButton);
    assert.equal(connections.length, 2);
    assert.notEqual(connections[1].options.clientId, client.options.clientId);
    const statusID = name.startsWith('phone') ? 'conn' : 'connState';
    const status = elements.get(statusID).textContent;
    client.handlers.error(new Error('old connection'));
    assert.equal(elements.get(statusID).textContent, status);
  });
  test(`${name}: invalid broker is rejected`, () => {
    const page = loadPage(name);
    page.elements.get('brokerInput').value = 'ws://insecure/mqtt';
    page.click(name.startsWith('phone') ? 'connectBtn' : 'connBtn');
    assert.equal(page.connections.length, 0);
    assert.equal(page.alerts.length, 1);
  });
}

test('control simulation is rate limited and emits a valid window angle', () => {
  const page = loadPage('twin-control.html');
  page.click('connBtn');
  const client = page.connections[0]; client.connected = true;
  page.click('simBtn');
  assert.equal(page.intervals[0].delay, 200);
  page.intervals[0].callback();
  const angle = client.messages.at(-1).payload.windowAngle;
  assert.ok(angle >= 0 && angle <= 90);
});

test('phone publisher stops repeating the last angle when orientation events stop',()=>{
  const p=loadPage('phone-publish.html');
  p.click('connectBtn');
  const client=p.connections[0];client.connected=true;
  let now=500; p.context.Date={now:()=>now};
  vm.runInContext('sensorActive=true; closedHeading=0; onOrient({alpha:42})',p.context);
  p.intervals[0].callback(); assert.equal(client.messages.length,1);
  now+=5000; p.intervals[0].callback();assert.equal(client.messages.length,1);
  vm.runInContext('onOrient({alpha:34})',p.context);
  p.intervals[0].callback(); assert.equal(client.messages.at(-1).payload.windowAngle,34);
});

test('phone stops on request and never publishes a stale angle on reconnect',()=>{
  const p=loadPage('phone-publish.html');
  p.click('connectBtn');
  const c=p.connections[0];
  let now=1000; p.context.Date={now:()=>now};
  const send=p.intervals[0].callback;
  vm.runInContext('sensorActive=true; closedHeading=359; onOrient({alpha:1})',p.context);
  send(); c.connected=true; now+=5000; send();
  assert.equal(c.messages.length,0);
  assert.equal(p.elements.get('angleV').textContent,'–');
  vm.runInContext('onOrient({alpha:1})',p.context); send();
  assert.equal(c.messages[0].payload.windowAngle,2);
  p.click('stopBtn'); send();
  assert.equal(c.messages.length,1);
  assert.equal(p.elements.has('sl'),false);
});
