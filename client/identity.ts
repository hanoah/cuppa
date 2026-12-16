import { parseName, parseParticipantId, type ParticipantId, type StubIdentity } from "../shared/protocol.ts";

const NAME_KEY = "cuppa.name";
const ID_KEY = "cuppa.id";

// The id lives in sessionStorage so two tabs of one browser are two people when trying Cuppa alone.
const sessionId = (): ParticipantId => {
  const stored = parseParticipantId(sessionStorage.getItem(ID_KEY));
  if (stored) return stored;
  const id = crypto.randomUUID() as ParticipantId;
  sessionStorage.setItem(ID_KEY, id);
  return id;
};

export const loadIdentity = (): StubIdentity | null => {
  const name = parseName(localStorage.getItem(NAME_KEY));
  return name ? { id: sessionId(), name } : null;
};

export const signIn = (rawName: string): StubIdentity | null => {
  const name = parseName(rawName);
  if (!name) return null;
  localStorage.setItem(NAME_KEY, name);
  return { id: sessionId(), name };
};
