import test from 'node:test';
import assert from 'node:assert/strict';
import { callerAddress, rateLimit } from '../limits.mjs';

test('each caller gets a burst and then the refill rate', () => {
  let time = 0;
  const allow = rateLimit(3, 1, () => time);
  assert.deepEqual([1, 2, 3, 4].map(() => allow('a')), [true, true, true, false]);
  assert.equal(allow('b'), true);
  time += 2000;
  assert.deepEqual([1, 2, 3].map(() => allow('a')), [true, true, false]);
});

test('the caller address is the one a trusted proxy added, never one the client sent', () => {
  const req = (forwarded, remoteAddress = '10.0.0.9') => ({ headers: forwarded ? { 'x-forwarded-for': forwarded } : {}, socket: { remoteAddress } });
  assert.equal(callerAddress(req('1.2.3.4, 203.0.113.7'), 0), '10.0.0.9');
  assert.equal(callerAddress(req('1.2.3.4, 203.0.113.7'), 1), '203.0.113.7');
  assert.equal(callerAddress(req('1.2.3.4, 203.0.113.7, 172.16.0.1'), 2), '203.0.113.7');
  assert.equal(callerAddress(req(''), 1), '10.0.0.9');
  assert.equal(callerAddress(req('203.0.113.7'), 2), '10.0.0.9');
});
