import { showHost } from "./host.ts";
import { showJoiner } from "./joiner.ts";

const root = document.getElementById("app")!;
const session = /^\/s\/([A-Za-z0-9_-]{1,64})$/.exec(location.pathname);

if (session) showJoiner(root, session[1]!);
else showHost(root);
