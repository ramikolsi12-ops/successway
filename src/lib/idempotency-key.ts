const unavailable = "Votre navigateur ne permet pas de générer un identifiant sécurisé. Utilisez un navigateur compatible.";

/** Keep cryptographic UUIDv4 keys available when HTTP hides crypto.randomUUID. */
export function createIdempotencyKey(): string {
  const source = globalThis.crypto;
  if (typeof source?.randomUUID === "function") {
    try { return source.randomUUID(); }
    catch { /* Browser policies may block this method while secure random bytes remain available. */ }
  }
  if (typeof source?.getRandomValues !== "function") throw new Error(unavailable);
  const bytes = new Uint8Array(16);
  try { source.getRandomValues(bytes); }
  catch { throw new Error(unavailable); }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
