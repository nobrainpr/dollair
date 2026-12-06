import { createHash, randomBytes } from 'node:crypto';

export const SESSION_MS = 30 * 86400000;
export const PRESENCE_MS = 20000;
export const MAX_BODY_BYTES = 65536;
export const ok = value => ({ ok: true, value });
export const fail = (code, params = {}, retryable = false) => ({ ok: false, error: { code, params, retryable } });
export const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
export const exact = (value, names) => plain(value) && Object.keys(value).sort().join('|') === [...names].sort().join('|');
export const validId = value => typeof value === 'string' && /^[a-zA-Z0-9._-]{8,128}$/.test(value);
export const digest = value => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('hex');
export function canonical(value) {
  let count = 0;
  const seen = new Set();
  function encode(item, depth) {
    if (++count > 100000 || depth > 48) throw new Error('JSON_LIMIT');
    if (item === null || typeof item === 'string' || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item)) return JSON.stringify(item);
    if (!item || typeof item !== 'object' || seen.has(item) || (!Array.isArray(item) && !plain(item))) throw new Error('JSON_INVALID');
    if (Object.getOwnPropertySymbols(item).length) throw new Error('JSON_INVALID');
    seen.add(item);
    const keys = Object.keys(item);
    if (keys.some(key => ['__proto__', 'constructor', 'prototype'].includes(key) || !('value' in Object.getOwnPropertyDescriptor(item, key)))) throw new Error('JSON_INVALID');
    let result;
    if (Array.isArray(item)) {
      if (keys.length !== item.length || keys.some((key, index) => key !== String(index))) throw new Error('JSON_INVALID');
      result = '[' + item.map(child => encode(child, depth + 1)).join(',') + ']';
    } else result = '{' + keys.sort().map(key => JSON.stringify(key) + ':' + encode(item[key], depth + 1)).join(',') + '}';
    seen.delete(item);
    return result;
  }
  const result = encode(value, 0);
  if (Buffer.byteLength(result) > 2 * 1024 * 1024) throw new Error('JSON_LIMIT');
  return result;
}
export function validSettings(value) {
  const keys = ['locale', 'musicBps', 'effectsBps', 'reducedMotion'];
  const pref = value?.walletPreferences;
  const validPrefs = exact(pref, ['network', 'robinhood', 'solana']) && ['robinhood', 'solana'].includes(pref.network) &&
    ['robinhood', 'solana'].every(key => pref[key] === null || typeof pref[key] === 'string' && /^[^\p{Cc}]{1,128}$/u.test(pref[key]));
  return (exact(value, keys) || validPrefs && exact(value, [...keys, 'walletPreferences'])) && ['en'].includes(value.locale) && typeof value.reducedMotion === 'boolean' &&
    ['musicBps', 'effectsBps'].every(key => Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 10000);
}
export const DEFAULT_SETTINGS = Object.freeze({ locale: 'en', musicBps: 2500, effectsBps: 3500, reducedMotion: false });
