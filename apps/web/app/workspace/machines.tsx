import { useState, useRef } from "react";
import { Network, X } from "lucide-react";
import { Remote } from "../remote/remote";
import { input, button, light } from "../remote/styles";
import { host } from "./session";
import type { Agent } from "./activity";
type Info = {
  ownerEnabled: boolean;
  port: number | null;
  machine: string;
  token?: string;
  devices: { id: string; label: string; scope: string; expires: number }[];
  log: { device: string; at: number; event: string }[];
};
export function Machines({
  agents,
  secret,
}: {
  agents: Agent[];
  secret: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(""),
    [scope, choose] = useState("activity");
  const [info, set] = useState<Info>(),
    [error, report] = useState(""),
    [busy, wait] = useState(false);
  const live = agents.filter((a) => a.live);
  const [peers, setPeers] = useState<string[]>([]);
  async function request(data: { action: string; [key: string]: unknown }) {
    report("");
    wait(true);
    try {
      const res = await fetch("http://" + host + "/v1/devices", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + secret,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw Error();
      const result = await res.json();
      if (data.action === "discover") setPeers(result.peers);
      else set(result);
    } catch {
      report(
        "Unable to update access. Check the host service and selected session.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        className={light}
        onClick={() => {
          setMode("Connect");
          void request({ action: "discover" });
          dialog.current?.showModal();
        }}
      >
        <Network size={15} />
        Agent mesh
      </button>
      <dialog
        aria-label="Machines"
        ref={dialog}
        onClose={() => {
          // Keep mesh connections alive until the workspace locks.
          set(undefined);
          choose("activity");
          report("");
        }}
        className="h-[96dvh] max-h-none w-[98vw] max-w-none overflow-auto rounded-xl border border-solid border-white/10 bg-[#131315] p-0 text-sm text-zinc-100 backdrop:bg-black/70"
      >
        <div className="flex h-14 items-center gap-2 border-0 border-b border-solid border-white/10 px-3">
          {["Connect", "Share", "Audit"].map((tab) => (
            <button
              key={tab}
              className={
                light +
                (mode === tab ? " text-orange-300 ring-1 ring-orange-400" : "")
              }
              onClick={() => {
                setMode(tab);
                if (tab !== "Connect") void request({ action: "list" });
              }}
            >
              {tab}
            </button>
          ))}
          <button
            aria-label="Close machines"
            className="ml-auto p-2"
            onClick={() => dialog.current?.close()}
          >
            <X size={16} />
          </button>
        </div>
        {mode && (
          <div hidden={mode !== "Connect"}>
            <Remote embedded peersFound={peers} />
          </div>
        )}
        <div className="px-5">
          {error && (
            <p role="alert" className="text-amber-200">
              {error}
            </p>
          )}
          {info && mode === "Share" && (
            <>
              <h2 className="text-lg">Share this machine</h2>
              <p className="break-all font-mono text-xs text-zinc-400">
                {info.machine} ·{" "}
                {info.port
                  ? "Listening on 127.0.0.1:" + info.port
                  : "Sharing disabled"}
              </p>
              {info.port ? (
                <form
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const a = live.find((a) => a.id === f.get("terminal"));
                    void request({
                      action: "grant",
                      label: f.get("label"),
                      scope,
                      confirmOwner:
                        scope === "owner" && f.get("owner") === "yes",
                      session: a?.name,
                      terminal: a?.id,
                    });
                  }}
                >
                  <input
                    required
                    maxLength={60}
                    aria-label="Device label"
                    placeholder="Device label, e.g. My phone"
                    name="label"
                    className={input}
                  />
                  <select
                    aria-label="Permission"
                    className={input}
                    value={scope}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="activity">
                      Activity only · all live agents
                    </option>
                    <option value="screen">Read only · one agent screen</option>
                    <option value="input">
                      Interactive · one agent screen and messages
                    </option>
                    {info.ownerEnabled && (
                      <option value="owner">
                        Owner · files, shells and agents
                      </option>
                    )}
                  </select>
                  {(scope === "input" || scope === "screen") && (
                    <select
                      className={input}
                      required
                      aria-label="Shared agent"
                      name="terminal"
                    >
                      <option value="">Choose a live agent</option>
                      {live.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.app} · {a.task || a.name} · {a.id}
                        </option>
                      ))}
                    </select>
                  )}
                  {scope === "input" && (
                    <label className="text-sm text-amber-200">
                      <input type="checkbox" required /> I authorize this code
                      holder to send messages that can run commands on this
                      machine.
                    </label>
                  )}
                  {scope === "owner" && (
                    <label className="rounded-md bg-amber-500/10 p-3 text-sm leading-relaxed text-amber-200">
                      <input
                        name="owner"
                        value="yes"
                        type="checkbox"
                        required
                      />{" "}
                      I trust the holder of this code with all files, terminal
                      sessions and commands available to this OS account. Anyone
                      with a copy can use it until revoked or expired.
                    </label>
                  )}
                  {!info.ownerEnabled && (
                    <span className="text-xs text-zinc-400">
                      For full access, start this host with PIKKA_OWNER=1.
                    </span>
                  )}
                  <button disabled={busy} className={button}>
                    Create 8-hour code
                  </button>
                </form>
              ) : (
                <p className="rounded-md bg-white/5 p-4 leading-relaxed">
                  Build the web app, then start the daemon with PIKKA_SHARE_PORT
                  set to 4318. Use Tailscale Serve for private HTTPS access to
                  that port. Keep the workspace API on port 4317 private.
                </p>
              )}
              {info.token && (
                <div className="mt-4 rounded-lg bg-amber-500/10 p-4 text-amber-100">
                  Copy this private code now. Anyone with it can use the granted
                  access.
                  <code className="mt-3 block select-all break-all">
                    {info.token}
                  </code>
                </div>
              )}
              <h3 className="mt-6 text-sm">Active codes</h3>
              {!info.devices.length && (
                <p className="text-zinc-400">No devices authorized</p>
              )}
              {info.devices.map((d) => (
                <div
                  key={d.id}
                  className="my-2 flex items-center gap-3 rounded-lg bg-zinc-900 p-3"
                >
                  <div className="min-w-0 flex-1 break-all">
                    {d.label} · {d.scope}
                    <div className="text-xs text-zinc-400">
                      {d.id.slice(0, 8)} · Expires{" "}
                      {new Date(d.expires * 1000).toLocaleString()}
                    </div>
                  </div>
                  <button
                    disabled={busy}
                    className={light}
                    onClick={() => request({ action: "revoke", id: d.id })}
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </>
          )}
          {info && mode === "Audit" && (
            <>
              <h2 className="text-lg">Recent access</h2>
              {!info.log.length && <p>No activity yet.</p>}
              {info.log.map((item, i) => (
                <div
                  key={i}
                  className="flex flex-wrap gap-3 border-0 border-b border-solid border-white/10 py-3 text-xs"
                >
                  <time className="text-zinc-400">
                    {new Date(item.at * 1000).toLocaleString()}
                  </time>
                  <code className="text-orange-300">
                    {item.device.slice(0, 8)}
                  </code>
                  {item.event}
                </div>
              ))}
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
