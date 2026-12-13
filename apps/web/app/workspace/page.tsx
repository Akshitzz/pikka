"use client";

import { useEffect, useState } from "react";
import { statusSchema } from "@pikka/protocol";

const endpoint = "http://127.0.0.1:4317/v1/status";

export default function Workspace() {
  const [state, setState] = useState("Connecting");
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(2500),
          ]),
        });
        if (!response.ok) throw new Error();
        const result = statusSchema.safeParse(await response.json());
        if (!controller.signal.aborted)
          setState(result.success ? "Connected" : "Incompatible");
      } catch {
        if (!controller.signal.aborted) setState("Offline");
      }
    }
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, []);
  return (
    <main className="workspace">
      <header>
        <b>P</b> Pikka
      </header>
      <section>
        <small>WORKSPACE / 01</small>
        <h1>Local machine</h1>
        <div className="panel">
          <div className="row">
            <strong>Rust daemon</strong>
            <span role="status" data-state={state}>
              {state}
            </span>
          </div>
          <code>{endpoint}</code>
          {state === "Offline" && (
            <p>
              Start the service with <code>bun run daemon</code> from the
              project root.
            </p>
          )}
          {state === "Incompatible" && (
            <p>
              The service returned an unexpected protocol version or response.
            </p>
          )}
        </div>
      </section>
    </main>
  );
}
