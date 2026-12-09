import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import {
  safeEqual,
  requireInternalToken,
  isValidCronRequest,
  isReservedPaymentReference,
  extractAlertUserId,
  escapeHtml,
  checkRateLimit,
} from '../src/utils/security.util.js';
import { durationLabelForAmount, tierLabel } from '../src/commands/payment.command.js';

function mockRes() {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

describe('safeEqual', () => {
  test('matches only identical strings', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual(undefined, 'abc')).toBe(false);
    expect(safeEqual(undefined, undefined)).toBe(false);
  });
});

describe('requireInternalToken', () => {
  const original = process.env.INTERNAL_API_TOKEN;
  afterEach(() => {
    process.env.INTERNAL_API_TOKEN = original;
  });

  test('fails closed when the token is not configured', () => {
    delete process.env.INTERNAL_API_TOKEN;
    const res = mockRes();
    const next = jest.fn();
    requireInternalToken({ headers: {} } as any, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
  });

  test('rejects requests with no token', () => {
    process.env.INTERNAL_API_TOKEN = 'secret-value';
    const res = mockRes();
    const next = jest.fn();
    requireInternalToken({ headers: {} } as any, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  test('rejects a wrong token', () => {
    process.env.INTERNAL_API_TOKEN = 'secret-value';
    const res = mockRes();
    const next = jest.fn();
    requireInternalToken({ headers: { 'x-internal-token': 'dev-internal-token-123' } } as any, res, next);
    expect(next).not.toHaveBeenCalled();
  });

  test('accepts x-internal-token or a Bearer token', () => {
    process.env.INTERNAL_API_TOKEN = 'secret-value';
    const next = jest.fn();
    requireInternalToken({ headers: { 'x-internal-token': 'secret-value' } } as any, mockRes(), next);
    requireInternalToken({ headers: { authorization: 'Bearer secret-value' } } as any, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

describe('isValidCronRequest', () => {
  const original = process.env.CRON_SECRET;
  afterEach(() => {
    process.env.CRON_SECRET = original;
  });

  test('requires the configured secret', () => {
    delete process.env.CRON_SECRET;
    expect(isValidCronRequest({ headers: { authorization: 'Bearer ' } } as any)).toBe(false);
    process.env.CRON_SECRET = 'cron';
    expect(isValidCronRequest({ headers: { authorization: 'Bearer cron' } } as any)).toBe(true);
    expect(isValidCronRequest({ headers: { authorization: 'Bearer nope' } } as any)).toBe(false);
  });
});

describe('isReservedPaymentReference', () => {
  test('blocks admin override references in any form', () => {
    expect(isReservedPaymentReference('ADMIN_OVERRIDE_1_123')).toBe(true);
    expect(isReservedPaymentReference('admin override 5')).toBe(true);
    expect(isReservedPaymentReference('xx ADMIN-OVERRIDE')).toBe(true);
  });
  test('allows real receipts', () => {
    expect(isReservedPaymentReference('https://apps.cbe.com.et:100/?id=FT25123ABC')).toBe(false);
    expect(isReservedPaymentReference('v2-abcdef123')).toBe(false);
  });
});

describe('extractAlertUserId', () => {
  test('reads the id line of an alert', () => {
    const alert = '📩 New In-Bot Support Message\n\n🆔 User ID: 555\n👤 From: Abebe (@abebe)\n\n💬 Message:\nhello';
    expect(extractAlertUserId(alert)).toBe(555);
    expect(extractAlertUserId('🆔 ID: 42\nfoo')).toBe(42);
  });

  test('cannot be redirected by user-controlled name or message', () => {
    const alert =
      '📩 New In-Bot Support Message\n\n🆔 User ID: 555\n👤 From: User ID: 999 (@x)\n\n💬 Message:\nID: 777\nUser ID: 888';
    expect(extractAlertUserId(alert)).toBe(555);
    // Name placed before the id line (older alert layouts) must still not win
    expect(extractAlertUserId('👤 Name: ID: 999\n🆔 User ID: 555')).toBe(555);
  });

  test('returns null when there is no id line', () => {
    expect(extractAlertUserId('hello')).toBeNull();
  });
});

describe('escapeHtml', () => {
  test('escapes tags and ampersands', () => {
    expect(escapeHtml('<b>&</b>')).toBe('&lt;b&gt;&amp;&lt;/b&gt;');
  });
});

describe('checkRateLimit (memory fallback)', () => {
  test('allows up to the limit then blocks', async () => {
    const key = `test_${Date.now()}`;
    const results: boolean[] = [];
    for (let i = 0; i < 4; i++) results.push(await checkRateLimit(key, 3, 60));
    expect(results).toEqual([true, true, true, false]);
  });
});

describe('payment labels', () => {
  test('match the advertised prices', () => {
    expect(durationLabelForAmount(149)).toBe('1 WEEK');
    expect(durationLabelForAmount(550)).toBe('1 MONTH');
    expect(durationLabelForAmount(1299)).toBe('3 MONTHS');
    expect(durationLabelForAmount(4999)).toBe('12 MONTHS');
  });
  test('tier labels cover every plan', () => {
    expect(tierLabel('weekly')).toBe('1 WEEK VIP');
    expect(tierLabel('monthly')).toBe('1 MONTH VIP');
    expect(tierLabel('quarterly')).toBe('3 MONTHS VIP');
    expect(tierLabel('yearly')).toBe('1 YEAR VIP');
  });
});
