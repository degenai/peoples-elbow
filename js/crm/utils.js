export function generateId() {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15);
}

export function getTimeSince(dateStr) {
  if (!dateStr) return { days: Infinity, weeks: Infinity, formatted: 'Never' };

  const then = new Date(dateStr);
  const now = new Date();
  const diffTime = Math.abs(now - then);
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);

  let formatted = '';
  if (diffDays === 0) formatted = 'Today';
  else if (diffDays === 1) formatted = 'Yesterday';
  else if (diffDays < 7) formatted = `${diffDays} days ago`;
  else if (diffWeeks === 1) formatted = '1 week ago';
  else if (diffDays < 30) formatted = `${diffWeeks} weeks ago`;
  else if (diffMonths === 1) formatted = '1 month ago';
  else formatted = `${diffMonths} months ago`;

  return { days: diffDays, weeks: diffWeeks, formatted };
}

// What to call the thing this page is open on: "phone", "tablet" or "computer".
// When the browser does not make it plain, it is just "device".
export function deviceWord(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent || '');
  if (/iPhone|iPod|Windows Phone/i.test(ua) || (/Android/i.test(ua) && /Mobile/i.test(ua))) return 'phone';
  if (nav?.userAgentData?.mobile) return 'phone';
  // An iPad asks for desktop pages by calling itself a Mac; no Mac has a touch screen.
  if (/iPad|Android/i.test(ua) || (/Macintosh/i.test(ua) && nav.maxTouchPoints > 1)) return 'tablet';
  if (/Windows NT|Macintosh|Linux|CrOS/i.test(ua)) return 'computer';
  return 'device';
}
