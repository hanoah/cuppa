const storageKey = (sessionId: string) => `cuppa.hostKey.${sessionId}`;
const FRAGMENT = /^#host=([A-Za-z0-9_-]{1,100})$/;

export const saveHostKey = (sessionId: string, key: string): void => localStorage.setItem(storageKey(sessionId), key);

export const hostLink = (sessionId: string, key: string): string => `${location.origin}/s/${sessionId}#host=${key}`;

/** Moves a key from a private host link into storage and strips it from the address bar, then returns the stored key. */
export const takeHostKey = (sessionId: string): string | null => {
  const fromLink = FRAGMENT.exec(location.hash)?.[1];
  if (fromLink) {
    saveHostKey(sessionId, fromLink);
    history.replaceState(null, "", location.pathname + location.search);
  }
  return localStorage.getItem(storageKey(sessionId));
};
