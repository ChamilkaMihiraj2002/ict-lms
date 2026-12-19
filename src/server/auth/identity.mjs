export function isValidIdentity(name, email, { trimEmail = false } = {}) {
  if (typeof name !== 'string' || name.length > 100 || !name.trim()) return false;
  if (typeof email !== 'string' || email.length > 254) return false;

  const address = trimEmail ? email.trim() : email;
  if (/\s/.test(address)) return false;

  const parts = address.split('@');
  if (parts.length !== 2 || !parts[0]) return false;
  const domain = parts[1];
  // Require a dot with at least one character on each side.
  return domain.slice(1, -1).includes('.');
}
