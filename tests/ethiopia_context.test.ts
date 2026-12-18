import { jest, describe, test, expect } from '@jest/globals';
import { toEthiopianDate, formatEthiopianDate, formatDualDate } from '../src/utils/ethiopian-calendar.util.js';
import { looksLikePaymentReference, extractPaymentReference } from '../src/utils/payment-reference.util.js';
import { getStartMenuMsg } from '../src/messages/start.message.js';
import { containsEthiopic } from '../src/commands/chat.command.js';
import { apiService } from '../src/services/api.service.js';

describe('Ethiopian calendar', () => {
  test.each([
    ['2023-09-12T09:00:00Z', { year: 2016, month: 1, day: 1 }],   // Enkutatash before a Gregorian leap year
    ['2024-09-11T09:00:00Z', { year: 2017, month: 1, day: 1 }],
    ['2026-12-17T09:00:00Z', { year: 2019, month: 4, day: 8 }],
    ['2027-01-07T09:00:00Z', { year: 2019, month: 4, day: 29 }],  // Genna (Ethiopian Christmas)
    ['2026-09-10T09:00:00Z', { year: 2018, month: 13, day: 5 }],  // last day of Pagume
  ])('%s → %o', (iso, expected) => {
    expect(toEthiopianDate(new Date(iso))).toEqual(expected);
  });

  test('uses Addis Ababa time, not server time', () => {
    // 22:30 UTC on Dec 16 is already Dec 17 in Addis (UTC+3)
    expect(toEthiopianDate(new Date('2026-12-16T22:30:00Z'))).toEqual({ year: 2019, month: 4, day: 8 });
  });

  test('formats in Amharic with both calendars', () => {
    const d = new Date('2026-12-17T09:00:00Z');
    expect(formatEthiopianDate(d)).toBe('ታኅሣሥ 8, 2019 ዓ.ም.');
    expect(formatDualDate(d)).toBe('Dec 17, 2026 (ታኅሣሥ 8, 2019 ዓ.ም.)');
  });
});

describe('payment reference detection', () => {
  const telebirrSms =
    'Dear Abebe, You have transferred ETB 550.00 to Million Mulugeta (2519****9101) on 17/12/2026 10:21:33. ' +
    'Your transaction number is DLH4QX7Z2K. The service fee is ETB 1.74. ' +
    'To download your payment information please click this link: https://transactioninfo.ethiotelecom.et/receipt/DLH4QX7Z2K. Thank you for using telebirr';
  const cbeSms =
    'Dear Customer your Account 1****2501 has been debited with ETB 550.00. ' +
    'For the receipt https://apps.cbe.com.et:100/?id=FT25351ABCDE12345678, Thank you for Banking with CBE!';

  test('pulls the receipt link out of a pasted Telebirr SMS (trailing period stripped)', () => {
    expect(looksLikePaymentReference(telebirrSms)).toBe(true);
    expect(extractPaymentReference(telebirrSms)).toBe('https://transactioninfo.ethiotelecom.et/receipt/DLH4QX7Z2K');
  });

  test('pulls the receipt link out of a pasted CBE SMS', () => {
    expect(extractPaymentReference(cbeSms)).toBe('https://apps.cbe.com.et:100/?id=FT25351ABCDE12345678');
  });

  test('Telebirr SMS without a link falls back to the transaction number', () => {
    const sms = 'You have transferred ETB 149.00. Your transaction number is dlh4qx7z2k. Thank you for using telebirr';
    expect(looksLikePaymentReference(sms)).toBe(true);
    expect(extractPaymentReference(sms)).toBe('DLH4QX7Z2K');
  });

  test('plain links and CBE tokens still work', () => {
    expect(extractPaymentReference(' https://receipts.dashenbanksc.com/receipt/ABC123 ')).toBe('https://receipts.dashenbanksc.com/receipt/ABC123');
    expect(looksLikePaymentReference('v2-abc123xyz')).toBe(true);
    expect(looksLikePaymentReference('FT25351ABCDE')).toBe(true);
  });

  test('a question that only mentions a bank is not treated as a receipt', () => {
    expect(looksLikePaymentReference('I paid with telebirr but it is not working')).toBe(false);
    expect(looksLikePaymentReference('Can I pay with Dashen bank?')).toBe(false);
    expect(looksLikePaymentReference('look at https://evil.example.com/cbe.com.et')).toBe(false);
    expect(looksLikePaymentReference('https://cbe.com.et.evil.com/x')).toBe(false);
  });
});

describe('Amharic-first messages', () => {
  test('welcome escapes HTML in user names so /start never fails to send', () => {
    const msg = getStartMenuMsg('Abebe <3 & Co');
    expect(msg).toContain('ሰላም Abebe &lt;3 &amp; Co!');
    expect(msg).not.toContain('<3');
  });

  test('detects Ge\'ez script', () => {
    expect(containsEthiopic('ሰላም እንዴት ነህ?')).toBe(true);
    expect(containsEthiopic('Akkam jirta?')).toBe(false);
  });
});

describe('daily challenge broadcast', () => {
  test('does not award streak days to users who did not open the bot', async () => {
    jest.restoreAllMocks();
    const updateSpy = jest.spyOn(apiService, 'updateStudentStreak');
    jest.spyOn(apiService, 'getStudentStreak').mockResolvedValue(4 as never);
    jest.spyOn(apiService, 'getUserByTelegramId').mockResolvedValue({ cefrLevel: 'A2' } as never);
    jest.spyOn(apiService, 'getDailyChallenge').mockResolvedValue({
      word: 'resilient', wordPartOfSpeech: 'adj', wordDefinition: 'able to recover', wordExample: 'She is resilient.',
      idiom: 'break the ice', idiomMeaning: 'start a conversation', idiomExample: 'He told a joke to break the ice.',
    } as never);

    const { buildDailyChallengeMessage } = await import('../src/commands/challenge.command.js');
    const { text } = await buildDailyChallengeMessage(424242);

    expect(updateSpy).not.toHaveBeenCalled();
    expect(text).toContain('Streak: 4 Days');
  });
});
