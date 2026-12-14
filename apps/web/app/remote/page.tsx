"use client";
import { Remote } from "./remote";
export default function RemotePage() {
  return (
    <main className="min-h-dvh bg-[#101012] py-6 text-sm text-zinc-100">
      <div className="mx-auto max-w-4xl px-4">
        <div className="mb-6 text-xl font-semibold text-orange-400">
          Pikka{" "}
          <span className="ml-2 text-sm text-zinc-400">Remote workspace</span>
        </div>
        <Remote />
      </div>
    </main>
  );
}
