import test from 'node:test';
import assert from 'node:assert/strict';
import { isYmd, localYmd, addDays, monthsSince, daysBetween, monthYear, shortDate, lastSeenText, agoText, parseLooseDate } from './dates.js';

test('isYmd accepts real calendar dates only', () => {
  assert.equal(isYmd('2026-02-28'), true);
  assert.equal(isYmd('2028-02-29'), true);
  for (const bad of ['2026-02-29', '2026-13-01', '2026-1-1', '', null, '2026-05-10T00:00:00Z']) assert.equal(isYmd(bad), false, String(bad));
});

test('localYmd reads the local calendar day, not the UTC one', () => {
  const late = new Date(2026, 11, 10, 23, 30); // 11:30 pm local on Dec 10
  assert.equal(localYmd(late), '2026-12-10');
});

test('addDays crosses months and years', () => {
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('nope', 3), '');
});

test('monthsSince counts whole calendar months and never goes negative', () => {
  assert.equal(monthsSince('2026-05-10', '2026-12-10'), 7);
  assert.equal(monthsSince('2026-05-11', '2026-12-10'), 6);
  assert.equal(monthsSince('2025-12-10', '2026-12-10'), 12);
  assert.equal(monthsSince('2026-12-20', '2026-12-10'), 0);
  assert.equal(monthsSince('', '2026-12-10'), null);
});

test('daysBetween is whole days between local dates', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-10'), 9);
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2, 'a daylight-saving weekend is still two days');
});

test('words for the list rows', () => {
  assert.equal(monthYear('2026-05-10'), 'May 2026');
  assert.equal(shortDate('2026-12-03'), 'Dec 3, 2026');
  assert.equal(lastSeenText('2026-05-10', '2026-12-10'), 'Last seen 7 months ago (May 2026)');
  assert.equal(lastSeenText('2026-11-09', '2026-12-10'), 'Last seen 1 month ago (Nov 2026)');
  assert.equal(lastSeenText('2026-12-01', '2026-12-10'), 'Last seen less than a month ago (Dec 2026)');
  assert.equal(lastSeenText('', '2026-12-10'), 'No visit on record');
  assert.equal(agoText('2026-12-10', '2026-12-10'), 'today');
  assert.equal(agoText('2026-12-09', '2026-12-10'), 'yesterday');
  assert.equal(agoText('2026-12-07', '2026-12-10'), '3 days ago');
  assert.equal(agoText('2026-11-19', '2026-12-10'), '3 weeks ago');
  assert.equal(agoText('2026-08-01', '2026-12-10'), '4 months ago');
  assert.equal(agoText('2024-01-01', '2026-12-10'), '2 years ago');
});

test('parseLooseDate reads the date shapes spreadsheet exports use', () => {
  const cases = {
    '2026-03-03': '2026-03-03',
    '2026-3-3': '2026-03-03',
    '3/3/2026': '2026-03-03',
    '12/31/2025': '2025-12-31',
    '3/3/26': '2026-03-03',
    '3/3/99': '1999-03-03',
    'Mar 3, 2026': '2026-03-03',
    'March 3 2026': '2026-03-03',
    'Sept 9, 2026': '2026-09-09',
    '3 Mar 2026': '2026-03-03',
    '2026-03-03T09:15:00': '2026-03-03',
    '2026-03-03 09:15': '2026-03-03',
    '3/3/2026 4:30 PM': '2026-03-03',
  };
  for (const [input, want] of Object.entries(cases)) assert.equal(parseLooseDate(input), want, input);
});

test('parseLooseDate moves a zoned ISO time to the local calendar day', () => {
  const iso = '2026-03-03T12:00:00Z';
  assert.equal(parseLooseDate(iso), localYmd(new Date(iso)));
  assert.equal(parseLooseDate('2026-03-03T12:00:00.000+00:00'), localYmd(new Date(iso)));
});

test('parseLooseDate refuses what is not a real date', () => {
  for (const bad of ['', '  ', 'soon', '2/30/2026', '13/1/2026', 'Smarch 3, 2026', '2026-02-30', '42', null, undefined]) {
    assert.equal(parseLooseDate(bad), '', String(bad));
  }
});
