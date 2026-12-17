/**
 * Ethiopian (Ge'ez) calendar helpers.
 *
 * Most of our learners plan their lives (salary day, school terms, holidays) by the
 * Ethiopian calendar, so dates that matter to them — like when their VIP subscription
 * ends — are shown in both calendars.
 */

export const ETHIOPIAN_MONTHS_AM = [
  'መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት',
  'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜን',
];

const ADDIS_TZ = 'Africa/Addis_Ababa';
// Julian Day Number offset of the Amete Mihret (Year of Mercy) era.
const AMETE_MIHRET_EPOCH = 1723856;

export interface EthiopianDate {
  year: number;
  month: number; // 1..13
  day: number;   // 1..30
}

function gregorianToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4)
    - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
}

function jdnToEthiopian(jdn: number): EthiopianDate {
  const r = (jdn - AMETE_MIHRET_EPOCH) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((jdn - AMETE_MIHRET_EPOCH) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
  return { year, month: Math.floor(n / 30) + 1, day: (n % 30) + 1 };
}

/** The calendar day of `date` as seen in Addis Ababa, as [year, month, day]. */
function addisYmd(date: Date): [number, number, number] {
  const [y, m, d] = date.toLocaleDateString('sv-SE', { timeZone: ADDIS_TZ }).split('-').map(Number);
  return [y, m, d];
}

/** Converts an instant to the Ethiopian calendar date it falls on in Addis Ababa. */
export function toEthiopianDate(date: Date): EthiopianDate {
  const [y, m, d] = addisYmd(date);
  return jdnToEthiopian(gregorianToJdn(y, m, d));
}

/** e.g. "ታኅሣሥ 8, 2019 ዓ.ም." */
export function formatEthiopianDate(date: Date): string {
  const { year, month, day } = toEthiopianDate(date);
  return `${ETHIOPIAN_MONTHS_AM[month - 1]} ${day}, ${year} ዓ.ም.`;
}

/** e.g. "Dec 17, 2026 (ታኅሣሥ 8, 2019 ዓ.ም.)" — both calendars, Addis Ababa time. */
export function formatDualDate(date: Date): string {
  const gregorian = date.toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: ADDIS_TZ,
  });
  return `${gregorian} (${formatEthiopianDate(date)})`;
}
