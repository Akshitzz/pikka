import { ProjectChat } from "./project";
import { Owner, type TargetsSetter } from "./owner";
import type { Session } from "../workspace/session";
import { useEffect, useRef, useState } from "react";
import { Monitor, Unplug } from "lucide-react";
import { button, input, light } from "./styles";
export type Frame = {
  machine: string;
  scope: string;
  project?: string;
  providers?: string[];
  home?: string;
  platform?: string;
  offline?: boolean;
  sessions?: Session[];
  screen: string | null;
  agents: {
    app: string;
    model?: string;
    live?: boolean;
    id: string;
    task: string;
    steps?: string[];
    changed?: string[];
    checked?: string[];
    reply?: string;
    state: string;
    progress: number | null;
  }[];
};
export type Peer = { id: number; address: string; token: string };
export type Host = { peer: Peer; frame: Frame };
export const label = (peer: Peer) =>
  peer.address.replace(/^https?:\/\//, "").replace(/\..*\.ts\.net$/, "");
export function address(value: string) {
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
export function Machine({
  peer,
  remove,
  setTargets,
  onFrame,
  visible,
  focus,
  compose,
}: {
  setTargets: TargetsSetter;
  visible: boolean;
  onFrame: (id: number, data?: Frame) => void;
  focus?: { id: string };
  compose: () => void;
  peer: Peer;
  remove: () => void;
}) {
  const [data, update] = useState<Frame>();
  useEffect(() => {
    onFrame(peer.id, data);
  }, [peer.id, data, onFrame]);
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
          show(msg.notice === "Project started" ? "" : msg.notice);
          if (msg.notice === "Agent started") edit("");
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
    <section className="min-w-0 rounded-xl border border-solid border-white/10 bg-zinc-900 p-4">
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
      {data?.offline && (
        <p role="status" className="text-sm text-amber-300">
          Terminal service unavailable. Check hc on this host. Files are still
          available.
        </p>
      )}
      {data?.scope === "owner" && (
        <Owner
          visible={visible}
          peer={peer}
          sessions={data.sessions ?? []}
          agents={data.agents}
          home={data.home || ""}
          platform={data.platform}
          machine={data.machine}
          setTargets={setTargets}
          focus={focus}
          compose={compose}
        />
      )}
      {data?.scope === "project" && (
        <ProjectChat
          frame={data}
          visible={visible}
          focus={focus}
          pending={notice === "Starting…"}
          send={(req) => {
            if (ws.current?.readyState === WebSocket.OPEN) {
              if ("prompt" in req) show("Starting…");
              ws.current.send(JSON.stringify(req));
            }
          }}
        />
      )}
      {data?.scope === "agent" && (
        <div className="mt-4 grid min-w-0 gap-3">
          <div className="text-xs text-orange-200">
            Codex · {data.platform} · Agent access
          </div>
          {!focus && (
            <form
              className="grid min-w-0 gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!text.trim() || ws.current?.readyState !== WebSocket.OPEN)
                  return;
                if (new TextEncoder().encode(text).length > 4000)
                  return show("Shorten your prompt to 4,000 bytes.");
                if (
                  !window.confirm(
                    "Start a new Codex agent on " +
                      peer.address +
                      "? This counts toward your usage.",
                  )
                )
                  return;
                show("Starting…");
                ws.current.send(
                  JSON.stringify({
                    action: "ask",
                    prompt: text,
                    confirm: true,
                  }),
                );
              }}
            >
              <textarea
                className={input}
                aria-label="Codex prompt"
                rows={4}
                required
                maxLength={4000}
                value={text}
                disabled={notice === "Starting…"}
                placeholder="Ask Codex a question or describe the code you need…"
                onChange={(e) => edit(e.target.value)}
              />
              <button
                className={button}
                disabled={
                  !text.trim() ||
                  notice === "Starting…" ||
                  data.agents.filter((a) => a.live).length >= 2
                }
              >
                Start Codex
              </button>
              <div className="text-xs leading-relaxed text-stone-400">
                Each prompt starts a separate text task. No project files or
                terminal access. Up to two agents at once and eight launches per
                code. Do not send secrets.
              </div>
            </form>
          )}
          {data.agents
            .filter((a) => !focus || a.id === focus.id)
            .map((a) => (
              <div key={a.id} className="min-w-0 rounded-xl bg-black/25 p-4">
                {!focus && (
                  <div className="mb-3 whitespace-pre-wrap break-words font-semibold">
                    {a.task}
                  </div>
                )}
                <div className="mb-2 text-xs text-orange-200">
                  {a.state === "working"
                    ? "Working…"
                    : a.state === "done"
                      ? "Codex replied"
                      : "Task failed"}
                </div>
                {a.reply && (
                  <div className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-stone-200">
                    {a.reply}
                  </div>
                )}
              </div>
            ))}
        </div>
      )}
      {data &&
        data.scope !== "owner" &&
        data.scope !== "project" &&
        data.scope !== "agent" && (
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
                    a.state === "blocked"
                      ? "text-amber-300"
                      : "text-emerald-300"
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
