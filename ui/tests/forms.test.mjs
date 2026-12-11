import assert from 'node:assert/strict';
import { test } from 'vitest';

import { canIdInRange, intInRange } from '../src/shared/ui/forms';

test('invalid form values are rejected before native commands are sent', () => {
  for (const value of ['', '1.5', 'NaN', '-1', '9', '0x8']) {
    assert.throws(() => intInRange(value, 'DLC', 1, 8));
  }
  assert.equal(intInRange('8', 'DLC', 1, 8), 8);
});

test('canIdInRange accepts hexadecimal and decimal CAN IDs and rejects invalid or out-of-range text', () => {
  assert.equal(canIdInRange('0x700', 'CAN ID', 0, 0x7ff), 0x700);
  assert.equal(canIdInRange('0x0320', 'CAN ID', 0, 0x7ff), 0x320);
  assert.equal(canIdInRange('1792', 'CAN ID', 0, 0x7ff), 0x700);
  assert.equal(canIdInRange('0x18DAF110', 'CAN ID', 0, 0x1fffffff), 0x18daf110);
  for (const value of ['', '-1', '0x800', '2048', '0xGG', '1.5', 'abc']) {
    assert.throws(() => canIdInRange(value, 'CAN ID', 0, 0x7ff));
  }
});
