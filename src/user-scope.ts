/**
 * Browser storage keys per SAP user. The server sets the readable monx_coder_user cookie (the user's
 * folder name) next to the session cookie, so two users signing in one after the other in the same
 * browser do not see each other's remembered transports, drafts or Theia layout. This only separates
 * keys in the user's own browser; access to data on the server is decided by the session alone.
 */
export const USER_COOKIE = "monx_coder_user";

export function storageUser(cookie = typeof document === "undefined" ? "" : document.cookie): string {
  for (const part of cookie.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === USER_COOKIE) {
      const value = part.slice(at + 1).trim();
      return /^[A-Z0-9_-]{1,160}$/.test(value) ? value : "";
    }
  }
  return "";
}

export function scopedKey(key: string, cookie?: string): string {
  const user = storageUser(cookie);
  return user ? `${key}@${user}` : key;
}
