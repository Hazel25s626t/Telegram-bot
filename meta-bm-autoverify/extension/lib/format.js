/** Postal address of a real profile, one part per line. */
export function formatAddressLines(p) {
  const place = [p.city, p.district && p.district.toLowerCase() !== (p.city || '').toLowerCase() ? p.district : ''].filter(Boolean).join(', ');
  return [p.addressLine1, p.addressLine2, place, [p.state, p.pincode].filter(Boolean).join(' ')].filter(Boolean);
}
