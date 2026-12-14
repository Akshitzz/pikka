import { useEffect, useState } from "react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { Activity, BellOff } from "lucide-react";
import { host } from "./session";

export type LockedWatch = { token: string; alerts: boolean };
type Summary = {
  live: number;
  working: number;
  waiting: number;
  done: number;
  requests: number;
};

// This component has no workspace key and cannot request session details.
export function LockedMonitor({
  watch,
  stop,
}: {
  watch: LockedWatch;
  stop: () => void;
}) {
  const [data, show] = useState<Summary | null>(null);
  const [muted, mute] = useState(false);
  const [expired, expire] = useState(false);
  const notify = watch.alerts && !muted;
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | undefined;
    let retry: number, timeout: number;
    let last: number | undefined;
    let alert: Notification | undefined;
    function connect() {
      const socket = new WebSocket("ws://" + host + "/v1/events");
      ws = socket;
      function arm() {
        window.clearTimeout(timeout);
        timeout = window.setTimeout(() => socket.close(), 45000);
      }
      arm();
      socket.onopen = () => {
        if (!disposed) socket.send(watch.token);
      };
      socket.onmessage = (e) => {
        if (disposed) return;
        arm();
        if (e.data === "unauthorized") {
          expire(true);
          disposed = true;
          socket.close();
          show(null);
          alert?.close();
          return;
        }
        let summary: Summary | null;
        try {
          summary = JSON.parse(e.data);
        } catch {
          socket.close();
          return;
        }
        show(summary);
        if (!summary) return;
        if (!summary.waiting) alert?.close();
        if (
          notify &&
          summary.waiting &&
          last !== undefined &&
          summary.requests > last
        ) {
          if (isTauri())
            void invoke("native_alert", { test: false }).catch(() =>
              mute(true),
            );
          else
            try {
              alert?.close();
              alert = new Notification("Pikka · Input needed", {
                body: "Unlock the workspace to respond.",
                tag: "pikka-locked",
              });
              alert.onclick = () => {
                window.focus();
                alert?.close();
              };
              alert.onerror = () => mute(true);
            } catch {
              mute(true);
            }
        }
        last = summary.requests;
      };
      socket.onclose = () => {
        if (disposed) return;
        show(null);
        retry = window.setTimeout(connect, 2000);
      };
    }
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      window.clearTimeout(timeout);
      ws?.close();
      alert?.close();
    };
  }, [watch.token, notify]);
  return (
    <section
      aria-label="Locked agent monitor"
      className="mt-5 rounded-lg border border-solid border-white/10 bg-white/[.03] p-3 text-xs"
    >
      <div className="flex items-center gap-2">
        <Activity size={15} className="text-orange-400" />
        <strong className="mr-auto">Background monitoring</strong>
        <button className="text-zinc-400 hover:text-white" onClick={stop}>
          Disconnect
        </button>
      </div>
      <div role="status" className="mt-3 flex flex-wrap gap-3 text-zinc-300">
        {data ? (
          <>
            <span>{data.live} live</span>
            <span className="text-sky-300">{data.working} working</span>
            <span className={data.waiting ? "text-amber-300" : ""}>
              {data.waiting} need input
            </span>
            <span className="text-emerald-300">{data.done} done</span>
          </>
        ) : expired ? (
          "Unlock again to restore monitoring."
        ) : (
          "Reconnecting…"
        )}
      </div>
      {notify && !expired && (
        <button
          className="mt-3 text-zinc-400 hover:text-white"
          onClick={() => mute(true)}
        >
          <BellOff size={13} /> Mute locked alerts
        </button>
      )}
    </section>
  );
}
