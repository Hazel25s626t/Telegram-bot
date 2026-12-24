// Reads the status words Meta shows on a business card. It looks only at the card's own text.
// Words are reported as Meta shows them; nothing is inferred beyond the words.
const RULES = [
  ['Unverified', /\b(unverified|not verified)\b/i],
  ['Verified', /(?<!un|not |get |to be )\bverified\b/i],
  ['In review', /\b(in review|pending)\b/i],
  ['Restricted', /\b(restricted|limited access)\b/i],
  ['Disabled', /\bdisabled\b/i],
  ['Active', /\bactive\b/i],
  ['Admin', /\badmin\b/i],
  ['Employee', /\bemployee\b/i],
];

export const BM_STATUSES = RULES.map(([k]) => k);

/** The statuses named in a card's text, in a fixed order. */
export function classifyBm(text = '') {
  const t = String(text);
  return { statuses: RULES.filter(([, re]) => re.test(t)).map(([k]) => k) };
}
