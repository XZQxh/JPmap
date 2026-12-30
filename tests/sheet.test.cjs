const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'map-controls.js'), 'utf8');
const context = vm.createContext({});
vm.runInContext(html.slice(html.indexOf('    function sheetProgress('), html.indexOf('    function setMobileSheetState(')), context);
const snap = (...args) => ({ ...context.chooseSheetSnap(...args) });
const progress = context.sheetProgress;
const heights = [58, 472.64, 844];
test('slow drags stay stepless at any intermediate height', () => {
  for (const h of [200, 360, 540, 680]) {
    assert.deepEqual(snap(h, 0, 58, heights), { state: 'half', height: h });
  }
  assert.deepEqual(snap(412.6, 0, 844, heights), { state: 'half', height: 413 });
});
test('releasing or flicking near the bottom magnetically snaps collapsed', () => {
  assert.deepEqual(snap(58 + 96, 0, 300, heights), { state: 'collapsed', height: 58 });
  assert.deepEqual(snap(120, 0, 58, heights), { state: 'collapsed', height: 58 });
  assert.deepEqual(snap(220, -1, 320, heights), { state: 'collapsed', height: 58 });
});
test('releasing or flicking near the top magnetically snaps full-screen', () => {
  assert.deepEqual(snap(844 - 110, 0, 500, heights), { state: 'full', height: 844 });
  assert.deepEqual(snap(770, 0, 472, heights), { state: 'full', height: 844 });
  assert.deepEqual(snap(640, 1, 520, heights), { state: 'full', height: 844 });
});
test('inertial flicks inside the middle zone glide smoothly without snapping to a fixed midpoint', () => {
  const result = snap(360, .8, 280, heights);
  assert.equal(result.state, 'half');
  assert.equal(result.height, 456);
});
test('small pointer noise cannot turn a tap into a flick', () => {
  assert.deepEqual(snap(63, 3, 58, heights), { state: 'collapsed', height: 58 });
  assert.deepEqual(snap(420, 3, 415, heights), { state: 'half', height: 420 });
  assert.deepEqual(snap(840, -3, 844, heights), { state: 'full', height: 844 });
});
test('overscroll and extreme velocities stay inside the supported height range', () => {
  assert.deepEqual(snap(-200, -100, 58, heights), { state: 'collapsed', height: 58 });
  assert.deepEqual(snap(2000, 100, 472, heights), { state: 'full', height: 844 });
});
test('sheetProgress maps collapsed to 0, full-screen to 1, and clamps out-of-range values', () => {
  assert.equal(progress(58, heights), 0);
  assert.equal(progress(844, heights), 1);
  assert.ok(Math.abs(progress(451, heights) - 0.5) < 0.001);
  assert.equal(progress(0, heights), 0);
  assert.equal(progress(1200, heights), 1);
});
