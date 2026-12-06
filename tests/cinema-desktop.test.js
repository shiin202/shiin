const assert = require('node:assert/strict');
const { test } = require('node:test');
const { configureDisplayCapture } = require('../src/cinema-desktop');

test('cancelar a seleção de tela deixa o dono tentar novamente', async () => {
  const frame = {}, source = { id: 'window:12:0', name: 'Janela de teste' };
  let handler, choice = 0, selections = 0;
  const window = { webContents: { session: { setDisplayMediaRequestHandler: callback => { handler = callback; } } } };
  configureDisplayCapture({ window, desktopCapturer: { getSources: async () => [source] },
    dialog: { showMessageBox: async () => { selections++; return { response: choice }; } },
    isAppFrame: candidate => candidate === frame, log: assert.fail });
  const requested = { frame, userGesture: true, videoRequested: true, audioRequested: true };
  const capture = request => new Promise(resolve => handler(request, resolve));
  assert.equal(await capture({ ...requested, frame: {} }), null);
  assert.equal(selections, 0);
  assert.equal(await capture(requested), null);
  choice = 1;
  const result = await capture(requested);
  assert.equal(result.video, source);
  if (process.platform === 'win32') assert.equal(result.audio, 'loopback');
});
