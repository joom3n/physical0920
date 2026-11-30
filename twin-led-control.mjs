// Pure mapping and latest-only, <=5 Hz sender for task ②.
export function angleToRGB(angle) {
  if (!Number.isFinite(angle)) throw new TypeError('Invalid angle');
  const k = Math.max(0, Math.min(1, angle / 90));
  return [Math.trunc(40 * k), 0, Math.trunc(40 * (1 - k))];
}

export function createAnglePublisher({ publish, isConnected, onState = () => {},
  now = () => performance.now(), schedule = setTimeout, unschedule = clearTimeout }) {
  let pending = null, timer = null, lastAngle = null, lastTime = -Infinity;
  function cancel() {
    if (timer !== null) unschedule(timer);
    timer = null;
    pending = null;
  }
  function flush() {
    timer = null;
    if (pending === null) return;
    const angle = pending;
    pending = null;
    if (!isConnected()) { onState('미연결: 전송하지 않음'); return; }
    if (angle === lastAngle) return;
    lastAngle = angle;
    lastTime = now();
    try {
      publish(JSON.stringify({ angle }), err => {
        if (err) { lastAngle = null; onState('발행 실패: 연결·권한 확인'); }
        else onState(`발행 요청: ${angle}° (보드 LED를 확인하세요)`);
      });
    } catch {
      lastAngle = null;
      onState('발행 실패: 연결·권한 확인');
    }
  }
  return {
    send(angle) {
      if (!Number.isFinite(angle)) return;
      if (!isConnected()) { cancel(); onState('미연결: 전송하지 않음'); return; }
      pending = Math.max(0, Math.min(90, Math.round(angle)));
      if (timer !== null) return;
      const delay = Math.max(0, 200 - (now() - lastTime));
      if (delay === 0) flush();
      else timer = schedule(flush, delay);
    },
    reset() { cancel(); lastAngle = null; lastTime = -Infinity; },
  };
}
