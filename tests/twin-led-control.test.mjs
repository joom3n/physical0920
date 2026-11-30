import test from 'node:test';
import assert from 'node:assert/strict';
import { angleToRGB, createAnglePublisher } from '../twin-led-control.mjs';

function fixture() {
  let ms = 0, connected = true, nextId = 1;
  const timers = new Map(), sent = [], states = [];
  const sender = createAnglePublisher({
    publish: (payload, done) => { sent.push({ time: ms, payload: JSON.parse(payload) }); done(); },
    isConnected: () => connected,
    onState: state => states.push(state),
    now: () => ms,
    schedule: (fn, delay) => { const id = nextId++; timers.set(id, { fn, at: ms + delay }); return id; },
    unschedule: id => timers.delete(id),
  });
  return { sender, sent, states,
    connected(value) { connected = value; },
    tick(delta) {
      const end = ms + delta;
      while (true) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        ms = next[1].at; timers.delete(next[0]); next[1].fn();
      }
      ms = end;
    },
  };
}

test('0/45/90 degree mapping and clamping', () => {
  assert.deepEqual(angleToRGB(0), [0, 0, 40]);
  assert.deepEqual(angleToRGB(45), [20, 0, 20]);
  assert.deepEqual(angleToRGB(90), [40, 0, 0]);
  assert.deepEqual(angleToRGB(-10), [0, 0, 40]);
  assert.deepEqual(angleToRGB(180), [40, 0, 0]);
  assert.throws(() => angleToRGB(NaN));
});
test('drag is latest-only with minimum 200 ms send interval', () => {
  const f = fixture();
  f.sender.send(0);
  for (let angle = 1; angle <= 90; angle++) { f.tick(1); f.sender.send(angle); }
  assert.equal(f.sent.length, 1);
  f.tick(110);
  assert.deepEqual(f.sent, [{ time: 0, payload: { angle: 0 } }, { time: 200, payload: { angle: 90 } }]);
});
test('identical angle is not resent', () => {
  const f = fixture();
  f.sender.send(45); f.tick(300); f.sender.send(45); f.tick(300);
  assert.equal(f.sent.length, 1);
});
test('no offline publishing or replay after disconnect', () => {
  const f = fixture();
  f.sender.send(0); f.sender.send(90);
  f.connected(false); f.tick(200);
  assert.equal(f.sent.length, 1);
  f.sender.send(45); f.connected(true); f.tick(500);
  assert.equal(f.sent.length, 1);
  f.sender.reset(); f.sender.send(45);
  assert.equal(f.sent.length, 2);
});
test('switching mode cancels pending command and permits same angle on reconnect', () => {
  const f = fixture();
  f.sender.send(0); f.sender.send(90); f.sender.reset(); f.tick(300);
  assert.equal(f.sent.length, 1);
  f.sender.send(0);
  assert.equal(f.sent.length, 2);
});
test('invalid values ignored and finite angles clamped', () => {
  const f = fixture();
  for (const bad of [NaN, Infinity, '45', null]) f.sender.send(bad);
  assert.equal(f.sent.length, 0);
  f.sender.send(180);
  assert.equal(f.sent[0].payload.angle, 90);
});
