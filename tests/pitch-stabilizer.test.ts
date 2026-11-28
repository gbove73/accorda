import assert from 'node:assert/strict';
import test from 'node:test';
import { stabilizePitch } from '../lib/pitch-stabilizer.ts';

void test('ignora un salto isolato e segue un cambio di corda confermato', () => {
  const initial = stabilizePitch(null, 40, 0.98, 0);
  const spike = stabilizePitch(initial, 52, 0.98, 40);
  assert.equal(spike.note, 40);
  const recovered = stabilizePitch(spike, 40.02, 0.98, 80);
  assert.ok(Math.abs(recovered.note - 40) < 0.02);
  const nextString = stabilizePitch(recovered, 45, 0.98, 120);
  assert.equal(stabilizePitch(nextString, 45.03, 0.98, 160).note, 45.03);
});

void test('attenua il tremolio e segue una variazione continua entro quattro misure', () => {
  let state = stabilizePitch(null, 45, 0.97, 0);
  for (const [index, note] of [45.01, 44.99, 45.01].entries()) {
    state = stabilizePitch(state, note, 0.97, 40 * (index + 1));
  }
  assert.ok(Math.abs(state.note - 45) < 0.01);
  for (const timestamp of [160, 200, 240, 280]) {
    state = stabilizePitch(state, 45.2, 0.97, timestamp);
  }
  assert.ok(state.note > 45.16);
});
