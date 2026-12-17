'use strict';

// Progressor (Tindeq) over Web Bluetooth — connection and raw samples only, no UI.
// Source of truth for the ecosystem: physiq-force uses it, and Escaleras copies it at
// build time from the hub (physiq/force/lib/progressor.js). Keep it UI-free and
// dependency-free: a classic script that defines the global `Progressor`.
//
//   Progressor.supported()                  → bool
//   await Progressor.connect({ onSample, onBattery, onDisconnect, onDevicePicked })
//       onSample(kg)       — raw kg per sample (≥ 0, no tare applied)
//       onBattery(pct)     — reply to CMD.GET_BATTERY
//       onDisconnect()     — GATT disconnected (by us or the device)
//       onDevicePicked()   — the native picker closed with a device, before GATT connect
//     Throws the Web Bluetooth error (NotFoundError = the user cancelled the picker).
//   await Progressor.command(Progressor.CMD.X)
//   await Progressor.disconnect()           — sends SLEEP, then disconnects
//   Progressor.isConnected()                → bool

const Progressor = (() => {
  const SERVICE   = '7e4e1701-1ea6-40c9-9dcc-13d34ffead57';
  const DATA_CHAR = '7e4e1702-1ea6-40c9-9dcc-13d34ffead57';
  const CTRL_CHAR = '7e4e1703-1ea6-40c9-9dcc-13d34ffead57';

  const CMD = Object.freeze({
    TARE:         100,
    START_WEIGHT: 101,
    STOP_WEIGHT:  102,
    GET_VERSION:  107,
    SLEEP:        110,
    GET_BATTERY:  111,
  });

  const RES = Object.freeze({
    CMD_RESPONSE:    0,
    WEIGHT_MEAS:     1,
    LOW_PWR_WARNING: 4,
  });

  let _device = null, _dataChar = null, _ctrlChar = null, _cb = {};

  function _onData(e) {
    const dv   = new DataView(e.target.value.buffer);
    const type = dv.getUint8(0);
    if (type === RES.WEIGHT_MEAS) {
      const count = Math.floor((dv.byteLength - 2) / 8);
      for (let i = 0; i < count; i++) _cb.onSample?.(Math.max(0, dv.getFloat32(2 + i * 8, true)));
    } else if (type === RES.CMD_RESPONSE) {
      if (dv.byteLength >= 3 && dv.getUint8(1) === CMD.GET_BATTERY) _cb.onBattery?.(dv.getUint8(2));
    }
  }

  function _onGattDisconnected() {
    _device = null; _dataChar = null; _ctrlChar = null;
    _cb.onDisconnect?.();
  }

  async function command(cmd) {
    if (!_ctrlChar) return;
    await _ctrlChar.writeValue(new Uint8Array([cmd]));
  }

  async function connect(callbacks = {}) {
    _cb = callbacks;
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Progressor' }],
      optionalServices: [SERVICE],
    });
    _device = device;
    device.addEventListener('gattserverdisconnected', _onGattDisconnected);
    _cb.onDevicePicked?.();

    const server = await device.gatt.connect();
    const svc    = await server.getPrimaryService(SERVICE);
    _dataChar    = await svc.getCharacteristic(DATA_CHAR);
    _ctrlChar    = await svc.getCharacteristic(CTRL_CHAR);

    await _dataChar.startNotifications();
    _dataChar.addEventListener('characteristicvaluechanged', _onData);

    await command(CMD.GET_VERSION);
    await command(CMD.START_WEIGHT);
  }

  async function disconnect() {
    await command(CMD.SLEEP);
    _device?.gatt?.disconnect();
  }

  return Object.freeze({
    CMD,
    supported:   () => !!navigator.bluetooth,
    isConnected: () => !!_device?.gatt?.connected,
    connect,
    disconnect,
    command,
  });
})();
