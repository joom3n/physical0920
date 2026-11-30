// Old ESP32 firmware has no source field. Only that legacy form maps to ESP32.
export function sensorSource(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (!Object.prototype.hasOwnProperty.call(data, 'source')) return 'esp32';
  return ['phone', 'control', 'esp32'].includes(data.source) ? data.source : null;
}

export function acceptsSensor(data, selectedSource) {
  return ['phone', 'control', 'esp32'].includes(selectedSource)
    && sensorSource(data) === selectedSource;
}
