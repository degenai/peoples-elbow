import test from 'node:test';
import assert from 'node:assert/strict';
import { deviceWord } from './utils.js';

const is = (word, userAgent, more = {}) => assert.equal(deviceWord({ userAgent, ...more }), word);
test('names the device it is open on', () => {
  is('phone', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36');
  is('phone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148');
  is('tablet', 'Mozilla/5.0 (Linux; Android 15; SM-X710) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36');
  is('tablet', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', { maxTouchPoints: 5 });
  is('computer', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36');
  is('computer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0', { maxTouchPoints: 10 });
  is('computer', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', { maxTouchPoints: 0 });
});
test('says device when it cannot tell', () => { is('device', ''); assert.equal(deviceWord(null), 'device'); });
