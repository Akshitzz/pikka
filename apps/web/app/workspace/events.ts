import { host } from "./session";

// Credentials travel in the first frame, never in a URL. Reconnect with
// backoff and keep the dashboard functional with older or offline daemons.
export function watchEvents(
  secret: string,
  refresh: () => void,
  live: (ok: boolean) => void,
  unauthorized: () => void,
) {
  let socket: WebSocket | undefined;
  let closed = false,
    connected = false;
  let retry = 1000;
  let watchdog: number, reconnect: number;
  function arm(ws: WebSocket, delay: number) {
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => ws.close(), delay);
  }
  function connect() {
    if (closed) return;
    const ws = new WebSocket("ws://" + host + "/v1/events");
    socket = ws;
    arm(ws, 10000);
    ws.onopen = () => {
      if (!closed) ws.send(secret);
    };
    ws.onmessage = (e) => {
      if (closed) return;
      if (e.data === "unauthorized") {
        unauthorized();
        return;
      }
      arm(ws, 40000);
      if (e.data === "ready") {
        retry = 1000;
        connected = true;
        live(true);
      }
      if (e.data === "ready" || e.data === "refresh") refresh();
    };
    ws.onclose = () => {
      if (closed) return;
      window.clearTimeout(watchdog);
      connected = false;
      live(false);
      refresh();
      reconnect = window.setTimeout(connect, retry);
      retry = Math.min(30000, retry * 2);
    };
  }
  connect();
  const fallback = window.setInterval(() => {
    if (!connected) refresh();
  }, 3000);
  // Git branch changes outside herdr-core have no terminal event.
  const reconcile = window.setInterval(() => {
    if (connected) refresh();
  }, 60000);
  window.addEventListener("focus", refresh);
  return () => {
    closed = true;
    window.clearTimeout(watchdog);
    window.clearTimeout(reconnect);
    window.clearInterval(fallback);
    window.clearInterval(reconcile);
    window.removeEventListener("focus", refresh);
    socket?.close();
  };
}
