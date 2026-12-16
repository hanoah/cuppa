import { showHost, showHostSession } from "./host.ts";
import { takeHostKey } from "./hostKey.ts";
import { showJoiner } from "./joiner.ts";

const root = document.getElementById("app")!;
const session = /^\/s\/([A-Za-z0-9_-]{1,64})$/.exec(location.pathname);

if (session) {
  const sessionId = session[1]!;
  const hostKey = takeHostKey(sessionId);
  if (hostKey) void showHostSession(root, sessionId, hostKey, () => showJoiner(root, sessionId));
  else showJoiner(root, sessionId);
} else showHost(root);
