// Only accepts the Pikka text-agent scope, never an owner or project grant.
type Run = (id: string, prompt: string) => void;
type Result = (id: string, reply: string, error?: boolean) => void;
export function bridge(config: {
  url: string;
  token: string;
  ready: (run: Run) => () => void;
  result: Result;
}) {
  const { url, token, ready, result } = config;
  const parsed = new URL(url);
  if (
    parsed.protocol !== "ws:" ||
    parsed.hostname !== "127.0.0.1" ||
    parsed.pathname !== "/v1/stream"
  )
    throw Error("Local Pikka address required.");
  let closed = false;
  function connect() {
    const socket = new WebSocket(url);
    let detach: (() => void) | undefined;
    let pending: string | undefined;
    let initialized = false;
    const known = new Set<string>(),
      jobs = new Map<string, string>();
    socket.onopen = () => socket.send(token);
    socket.onmessage = (e) => {
      const data = JSON.parse(String(e.data));
      if (data.notice) {
        if (pending && data.notice !== "Agent started") {
          result(pending, data.notice, true);
          pending = undefined;
        }
        return;
      }
      if (data.scope !== "agent") {
        closed = true;
        socket.close();
        console.error("Expected an agent-only code.");
        return;
      }
      for (const a of data.agents) {
        if (initialized && !known.has(a.id) && pending) {
          jobs.set(a.id, pending);
          pending = undefined;
        }
        known.add(a.id);
        const id = jobs.get(a.id);
        if (id && !a.live) {
          result(id, a.reply, a.state !== "done");
          jobs.delete(a.id);
        }
      }
      if (!initialized) {
        initialized = true;
        detach = ready((id, prompt) => {
          if (pending || socket.readyState !== WebSocket.OPEN)
            return result(id, "Computer busy. Try again shortly.", true);
          pending = id;
          socket.send(JSON.stringify({ action: "ask", prompt, confirm: true }));
        });
      }
    };
    socket.onclose = () => {
      detach?.();
      if (!closed && initialized) setTimeout(connect, 4000);
      else if (!closed)
        console.error(
          "Agent service unavailable. Check the local code and port.",
        );
    };
  }
  connect();
}
if (import.meta.main) {
  const url = new URL(process.env.PIKKA_HUB || "");
  if (url.protocol !== "https:" || url.pathname !== "/")
    throw Error("Use the HTTPS relay URL.");
  const name = process.env.PIKKA_NAME,
    token = process.env.PIKKA_AGENT_CODE;
  if (!name || !token)
    throw Error("Set PIKKA_NAME and a local PIKKA_AGENT_CODE");
  const password = process.env.PIKKA_PASSWORD;
  if (!password) throw Error("Set PIKKA_PASSWORD for worker sign-in");
  let upstream: WebSocket;
  bridge({
    url:
      "ws://127.0.0.1:" +
      Number(process.env.PIKKA_SHARE_PORT || 4318) +
      "/v1/stream",
    token,
    ready(run) {
      let stop = false;
      async function start() {
        const result = await fetch(url.origin + "/signin", {
          method: "POST",
          redirect: "error",
          headers: {
            Origin: url.origin,
            "Content-Type": "application/json",
            "ngrok-skip-browser-warning": "1",
          },
          body: JSON.stringify({
            login: process.env.PIKKA_LOGIN || "pikka",
            password,
          }),
        }).catch(() => null);
        const cookie = result?.headers.get("set-cookie")?.split(";")[0];
        if (!result?.ok || !cookie?.startsWith("__Host-pikka=")) {
          if (!stop) setTimeout(start, 30000);
          return;
        }
        if (stop) return;
        const s = (upstream = new WebSocket(
          url.origin.replace("https:", "wss:") + "/worker",
          {
            headers: {
              Origin: url.origin,
              Cookie: cookie,
            },
          },
        ));
        s.onopen = () => s.send(JSON.stringify({ type: "hello", name }));
        s.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.type === "turn") run(m.id, m.prompt);
        };
        s.onclose = () => {
          if (!stop) setTimeout(start, 5000);
        };
      }
      start();
      return () => {
        stop = true;
        upstream?.close();
      };
    },
    result(id, reply, error) {
      if (upstream?.readyState === WebSocket.OPEN)
        upstream.send(JSON.stringify({ type: "result", id, reply, error }));
    },
  });
}
