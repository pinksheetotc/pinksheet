import test from 'node:test';
import assert from 'node:assert/strict';
import * as marks from '../src/marks.js';

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);

test('marks fold into 5-minute candles and keep open, high, low and close', () => {
  marks.reset();
  marks.record('WYFI', 8.5, T0);
  marks.record('WYFI', 8.9, T0 + 60_000);
  marks.record('WYFI', 8.2, T0 + 120_000);
  marks.record('WYFI', 8.4, T0 + 180_000);
  marks.record('WYFI', 8.6, T0 + 6 * 60_000);
  const c = marks.candles('WYFI', '1D', T0 + 7 * 60_000);
  assert.equal(c.length, 2);
  assert.deepEqual([c[0].open, c[0].high, c[0].low, c[0].close], [8.5, 8.9, 8.2, 8.4]);
  assert.deepEqual([c[1].open, c[1].close], [8.6, 8.6]);
  assert.equal(c[0].time, '2026-12-01 12:00 UTC');
});

test('nothing is invented: unseen markets and bad prices give an empty chart', () => {
  marks.reset();
  marks.record('NNE', 0, T0);
  marks.record('NNE', Number.NaN, T0);
  assert.deepEqual(marks.candles('NNE', '1D', T0), []);
  assert.deepEqual(marks.candles('UNKNOWN', '1Y', T0), []);
  assert.equal(marks.hasHistory('NNE'), false);
});

test('ranges only include marks inside their window, newest marks come first for the tape', () => {
  marks.reset();
  marks.record('RCAT', 2, T0 - 3 * 86_400_000);
  marks.record('RCAT', 3, T0);
  assert.equal(marks.candles('RCAT', '1D', T0).length, 1);
  assert.equal(marks.candles('RCAT', '5D', T0).length, 2);
  assert.deepEqual(marks.recent('RCAT', 5).map((r) => r.close), [3, 2]);
});

test('a clock that goes backwards does not reorder the history', () => {
  marks.reset();
  marks.record('TE', 1, T0);
  marks.record('TE', 5, T0 - 10 * 60_000);
  const c = marks.candles('TE', '1D', T0 + 1);
  assert.equal(c.length, 1);
  assert.equal(c[0].close, 1);
});

test('the tape keeps every change of the mark, newest first, and repeats an unchanged mark at most once a minute', () => {
  marks.reset();
  marks.record('POET', 4.09, T0);
  marks.record('POET', 4.09, T0 + 10_000);
  marks.record('POET', 4.1, T0 + 20_000);
  marks.record('POET', 4.1, T0 + 40_000);
  marks.record('POET', 4.1, T0 + 85_000);
  assert.deepEqual(marks.recent('POET', 10).map((r) => r.close), [4.1, 4.1, 4.09]);
  assert.deepEqual(marks.recent('POET', 10).map((r) => r.t), [T0 + 85_000, T0 + 20_000, T0]);
});
