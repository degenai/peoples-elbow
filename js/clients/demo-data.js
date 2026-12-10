// ============================================
// Client Follow-Ups: DEMO DATA
//
// Fictional, and loudly so: every "client" here is a well-known fictional
// character, every phone is a 555-01xx number, every email ends @example.com.
// This is the only place in the clients list where a person's name appears.
// It shows a first-time visitor how the list works, and it is never saved,
// exported or uploaded (see store.js). The notes are logistics and jokes only:
// health details never go in this tool.
//
// Dates are relative to the moment the page loads, so the demo always reads
// current: lastSeen is a local calendar date, attempts are ISO times.
// ============================================

import { addDays, localYmd } from './dates.js';

export function demoEnvelope(now = new Date()) {
  const today = localYmd(now);
  const seen = (daysAgo) => addDays(today, -daysAgo);
  const at = (daysAgo) => new Date(now.getTime() - daysAgo * 86400000).toISOString();
  const created = at(400);
  const client = (n, name, email, fields) => ({
    id: `demo-${n}`,
    name,
    phone: `(770) 555-01${n}`,
    email: `${email}@example.com`,
    lastSeen: '',
    where: '',
    notes: '',
    doNotContact: false,
    attempts: [],
    createdAt: created,
    updatedAt: created,
    ...fields,
  });

  return {
    kind: 'clients',
    schemaVersion: 1,
    clients: [
      client('01', 'Bruce Wayne', 'bruce.wayne', {
        lastSeen: seen(240), where: 'Gym pop-up',
        notes: 'Only free after dark. Will arrive in a cape unless asked not to. Tips in very large bills.',
        attempts: [{ id: 'demo-01-a1', date: at(3), outcome: 'voicemail', note: 'Butler answered, took a message.', followUp: '' }],
      }),
      client('02', 'Leslie Knope', 'leslie.knope', {
        lastSeen: seen(150), where: 'Farmers market',
        notes: 'Brought a binder of questions and a thank-you card. Wants to book her whole office.',
        attempts: [{ id: 'demo-02-a1', date: at(2), outcome: 'booked', note: 'Booked for next Saturday. Bringing waffles.', followUp: '' }],
      }),
      client('03', 'Ron Swanson', 'ron.swanson', {
        lastSeen: seen(430), where: 'Brewery night', doNotContact: true,
        notes: 'Asked not to be called. Respect it. He will come back when he decides to.',
      }),
      client('04', 'Ellen Ripley', 'ellen.ripley', {
        lastSeen: seen(190), where: 'Gym pop-up',
        notes: 'Works long shifts. Calm under pressure, hates surprises. Call after 6.',
        attempts: [{ id: 'demo-04-a1', date: at(9), outcome: 'call-back', note: 'Busy with a cargo run. Said call back next week.', followUp: seen(2) }],
      }),
      client('05', 'Samwise Gamgee', 'samwise.gamgee', {
        where: 'Farmers market',
        notes: 'Signed up at the table, has not come in yet. Gardener, brings tomatoes.',
      }),
      client('06', 'Hank Hill', 'hank.hill', {
        lastSeen: seen(400), where: 'Card shop',
        notes: 'Asked if the chair runs on propane. It does not. Still a fan.',
        attempts: [{ id: 'demo-06-a1', date: at(20), outcome: 'emailed', note: 'Sent the new hours.', followUp: '' }],
      }),
      client('07', 'Marge Simpson', 'marge.simpson', {
        lastSeen: seen(120), where: 'Gym pop-up',
        notes: 'Weekday mornings only. Hair takes the headrest out of play; use the side cushion.',
      }),
      client('08', 'Shrek', 'shrek', {
        lastSeen: seen(330), where: 'Brewery night',
        notes: 'Lives out past the swamp, phone signal is bad. Very polite once you get past the roar.',
        attempts: [{ id: 'demo-08-a1', date: at(30), outcome: 'no-answer', note: '', followUp: '' }],
      }),
      client('09', 'Vegeta', 'vegeta', {
        lastSeen: seen(280), where: 'Card shop',
        notes: 'Insists he does not need a massage. Has come in four times.',
        attempts: [{ id: 'demo-09-a1', date: at(10), outcome: 'not-now', note: 'Says he is training. Try again in the spring.', followUp: '' }],
      }),
      client('10', 'Dana Scully', 'dana.scully', {
        lastSeen: seen(60), where: 'Gym pop-up',
        notes: 'Skeptical of everything, asks good questions. Prefers email.',
      }),
    ],
    activityLog: [],
  };
}
