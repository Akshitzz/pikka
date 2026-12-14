import { useEffect, useRef, useState } from "react";
import { Monitor, Unplug } from "lucide-react";
export const input =
  "min-w-0 rounded-md border border-solid border-white/15 bg-zinc-950 p-3 text-sm text-zinc-100";
export const button =
  "justify-center rounded-md bg-orange-500 px-4 py-3 text-sm font-semibold text-black hover:bg-orange-400 disabled:opacity-50";
export const light =
  "rounded-md bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10";
type Frame = {
  machine: string;
  scope: string;
  screen: string | null;
  agents: {
    app: string;
    id: string;
    task: string;
    state: string;
    progress: number | null;
  }[];
};
type Peer = { id: number; address: string; token: string };
function address(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw Error();
  if (url.protocol === "https:" && url.hostname.endsWith(".ts.net"))
    return url.origin;
  if (url.protocol === "http:" && url.hostname === "127.0.0.1")
    return url.origin;
  throw Error();
}
export function Remote({ peersFound = [] }: { peersFound?: string[] }) {
  const [peers, set] = useState<Peer[]>([]);
  const [error, report] = useState("");
  const counter = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      if (field.current && location.pathname !== "/workspace/")
        field.current.value = address(location.origin);
    } catch {}
  }, []);
  return (
    <>
      <h2 className="mb-2 mt-0 text-lg">Connect a machine</h2>
      <p className="mb-4 mt-0 text-xs leading-relaxed text-zinc-400">
        Use the host’s private Tailscale HTTPS address and its device code. Only
        connect to a trusted host. Never enter your workspace key.
      </p>
      {peersFound.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          Online on your tailnet
          {peersFound.map((peer) => (
            <button
              className={light + " break-all"}
              key={peer}
              onClick={() => {
                if (field.current) field.current.value = peer;
              }}
            >
              {peer.slice(8)}
            </button>
          ))}
        </div>
      )}
      <form
        className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          try {
            const host = address(String(form.get("url")).trim());
            const token = String(form.get("code")).trim();
            if (!/^[0-9a-f]{64}$/.test(token))
              return report("Enter the 64-character device code.");
            const peer = { address: host, token, id: ++counter.current };
            set((old) => [peer, ...old]);
            report("");
            e.currentTarget.reset();
          } catch {
            report(
              "Use https://machine.tailnet.ts.net or a local 127.0.0.1 test endpoint.",
            );
          }
        }}
      >
        <input
          ref={field}
          aria-label="Machine address"
          className={input}
          required
          type="url"
          name="url"
          placeholder="https://machine.tailnet.ts.net"
        />
        <input
          aria-label="Device code"
          className={input}
          type="password"
          autoComplete="off"
          required
          name="code"
          placeholder="Device code"
        />
        <button className={button}>Connect</button>
      </form>
      {error && (
        <p role="alert" className="text-amber-300">
          {error}
        </p>
      )}
      {!peers.length && (
        <p className="mt-6 rounded-lg border border-dashed border-white/15 p-6 text-center text-sm text-zinc-400">
          No machines connected. Create a code under Machines → Share on the
          host.
        </p>
      )}
      {peers.map((p) => (
        <Machine
          key={p.id}
          peer={p}
          remove={() => set((old) => old.filter((x) => x.id !== p.id))}
        />
      ))}
    </>
  );
}
function Machine({ peer, remove }: { peer: Peer; remove: () => void }) {
  const [data, update] = useState<Frame>();
  const [notice, show] = useState("Connecting…");
  const [watch, toggle] = useState(false);
  const [text, edit] = useState("");
  const [confirm, ask] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  useEffect(() => {
    const socket = new WebSocket(
      peer.address.replace(/^http/, "ws") + "/v1/stream",
    );
    ws.current = socket;
    socket.onopen = () => socket.send(peer.token);
    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.notice) {
          show(msg.notice);
          return;
        }
        if (!Array.isArray(msg.agents) || typeof msg.machine !== "string")
          throw Error();
        update(msg);
        show((n) => (n === "Connecting…" ? "" : n));
      } catch {
        socket.close();
      }
    };
    socket.onclose = () => {
      update(undefined);
      edit("");
      show("Disconnected. Check the address, session and access code.");
    };
    return () => {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    };
  }, [peer]);
  return (
    <section className="mt-5 min-w-0 rounded-xl border border-solid border-white/10 bg-zinc-900 p-4">
      <div className="flex items-center gap-2">
        <Monitor size={16} className="shrink-0 text-orange-400" />
        <strong className="min-w-0 flex-1 truncate">
          {peer.address.split("//")[1]}
        </strong>
        <button className={light} onClick={remove}>
          <Unplug size={14} />
          Disconnect
        </button>
      </div>
      {notice && (
        <p role="status" className="text-sm text-amber-200">
          {notice}
        </p>
      )}
      {data && (
        <>
          <p className="break-all font-mono text-xs text-zinc-400">
            {data.machine} ·{" "}
            {data.scope === "activity"
              ? "Activity only"
              : data.scope === "input"
                ? "Interactive"
                : "Read only"}
          </p>
          {data.agents.length === 0 && (
            <p className="mt-6 text-zinc-400">No live agents</p>
          )}
          {data.agents.map((a) => (
            <div
              key={a.id}
              className="my-3 flex flex-wrap items-center gap-3 rounded-lg bg-zinc-950 p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs text-zinc-400">
                  {a.app} · {a.id}
                </div>
                <div className="mt-1 break-words font-semibold">
                  {a.task || "Untitled session"}
                </div>
              </div>
              <span
                className={
                  a.state === "blocked" ? "text-amber-300" : "text-emerald-300"
                }
              >
                {a.state === "blocked" ? "Needs input" : a.state}{" "}
                {a.progress != null ? a.progress + "%" : ""}
              </span>
            </div>
          ))}
          {data.scope !== "activity" && (
            <button
              className={light}
              onClick={() => {
                ws.current?.send(
                  JSON.stringify({ action: "watch", enabled: !watch }),
                );
                toggle(!watch);
                ask(false);
                edit("");
              }}
            >
              {watch ? "Hide terminal" : "Watch terminal"}
            </button>
          )}
          {watch && (
            <pre className="max-h-[45dvh] overflow-auto whitespace-pre rounded-lg bg-black p-3 font-mono text-xs text-zinc-200">
              {data.screen ?? "Waiting for terminal…"}
            </pre>
          )}
          {watch && data.screen != null && data.scope === "input" && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!confirm) {
                  ask(true);
                  return;
                }
                ws.current?.send(
                  JSON.stringify({ action: "send", text, confirm: true }),
                );
                show("Submitting…");
                ask(false);
                edit("");
              }}
            >
              <input
                required
                aria-label="Agent message"
                value={text}
                onChange={(e) => edit(e.target.value)}
                readOnly={confirm}
                className={input + " flex-1"}
                placeholder="Message an idle agent"
                maxLength={1500}
              />
              {confirm && (
                <button
                  type="button"
                  className={light}
                  onClick={() => ask(false)}
                >
                  Cancel
                </button>
              )}
              <button
                className={button}
                disabled={!text.trim() || notice === "Submitting…"}
              >
                {confirm ? "Confirm send" : "Review message"}
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
