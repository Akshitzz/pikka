import { updateHeading, type Revision } from "./heading";
import { caption, publishSite, validHeading, type Plan } from "./next-project";

type Run = (id: string, prompt: string) => void;
type State = {
  host: string;
  repo: string;
  status: "ready" | "running" | "done" | "error";
  steps: string[];
  url?: string;
  editable?: boolean;
  sha?: string;
  heading?: string;
};
export class NextJob {
  readonly state: State;
  private base?: Revision;
  private pending?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private run?: Run;
  constructor(
    private plan: Plan,
    private sync: () => void,
    private publish = publishSite,
    private update = updateHeading,
  ) {
    this.state = {
      host: plan.host,
      repo: plan.repo,
      status: "ready",
      steps: [],
    };
  }
  resume(revision: Revision) {
    if (this.state.status === "running") throw Error("Busy");
    this.base = { sha: revision.sha, heading: revision.heading };
    Object.assign(this.state, this.base, {
      editable: true,
      url: "https://github.com/" + this.plan.repo,
      status: "done",
      steps: [],
    });
  }
  get available() {
    return !!this.run;
  }
  connect(run: Run) {
    this.run = run;
  }
  disconnect() {
    this.run = undefined;
    if (this.pending) this.answer(this.pending, "", true);
  }
  start(m: Record<string, unknown>) {
    const { heading, brief, repo, host } = m;
    if (this.base) {
      if (
        !this.run ||
        this.state.status !== "done" ||
        m.type !== "updateNext" ||
        Object.keys(m).length !== 5 ||
        host !== this.plan.host ||
        repo !== this.plan.repo ||
        m.base !== this.base.sha ||
        !validHeading(heading) ||
        heading === this.base.heading
      )
        return false;
      Object.assign(this.state, {
        status: "running",
        heading,
        steps: [],
        url: undefined,
        sha: undefined,
      });
      const id = (this.pending = crypto.randomUUID());
      this.timer = setTimeout(() => this.answer(id, "", true), 200000);
      this.step("Codex is preparing the heading change");
      this.run(
        id,
        "Edit the heading in this JSON. Replace the old heading with the exact new heading. Return only a single JSON object with one key named heading, without markdown. " +
          JSON.stringify({ old: this.base.heading, new: heading }),
      );
      return true;
    }
    if (
      !this.run ||
      this.state.status !== "ready" ||
      m.type !== "createNext" ||
      Object.keys(m).length !== 5 ||
      host !== this.plan.host ||
      repo !== this.plan.repo ||
      !validHeading(heading) ||
      typeof brief !== "string" ||
      brief.length > 500 ||
      brief.includes("\0")
    )
      return false;
    this.state.status = "running";
    this.state.heading = heading;
    const id = (this.pending = crypto.randomUUID());
    this.timer = setTimeout(() => this.answer(id, "", true), 200000);
    this.step("Codex is writing the subtitle");
    this.run(
      id,
      "Return only one plain English subtitle under 110 characters for a Next.js homepage. No quotes, code, markup, links or commands. Heading and brief: " +
        JSON.stringify({ heading, brief }),
    );
    return true;
  }
  private step(message: string) {
    this.state.steps.push(message);
    this.sync();
  }
  answer(id: string, text: string, error = false) {
    if (!this.pending || this.pending !== id) return false;
    this.pending = undefined;
    clearTimeout(this.timer);
    void this.finish(text, error);
    return true;
  }
  private async finish(text: string, error: boolean) {
    try {
      if (error) throw Error("Agent unavailable");
      if (this.base) {
        const patch = JSON.parse(text.trim());
        if (
          patch?.heading !== this.state.heading ||
          Object.keys(patch).length !== 1
        )
          throw Error("Unexpected heading change");
        const result = await this.update(
          this.plan,
          this.base,
          patch.heading,
          (step) => this.step(step),
        );
        this.base = { sha: result.sha, heading: patch.heading };
        Object.assign(this.state, result, { status: "done" });
        this.step("Private repository verified");
        return;
      }
      const result = await this.publish(
        this.plan,
        this.state.heading!,
        caption(text),
        (step) => this.step(step),
      );
      Object.assign(this.state, result, { status: "done" });
      this.step("Private repository verified");
    } catch (e) {
      this.state.status = "error";
      const reason = (e as NodeJS.ErrnoException)?.code;
      console.error(
        "Next.js job stopped at",
        this.state.steps.at(-1),
        typeof reason === "number" ? reason : "",
      );
      this.step(
        reason === "EEXIST"
          ? "The project folder already exists. Nothing was overwritten."
          : "Stopped. Check the last step on the host before starting another job.",
      );
    }
  }
}
