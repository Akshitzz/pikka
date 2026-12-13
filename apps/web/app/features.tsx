import { ArrowRight } from "lucide-react";
import { Phone, Timeline, Worktrees } from "./feature-demos";
import { Rise } from "./movement";

const features = [
  {
    label: "Git worktrees",
    title: "One repo. Three agents.",
    copy: "Give each agent a separate branch and working directory. Keep a login change, a search shortcut, and a theme fix out of each other’s way.",
    hint: "Pick an agent to see its changed file",
    demo: Worktrees,
  },
  {
    label: "Mobile approvals",
    title: "Unblock a task from your phone.",
    copy: "When an agent needs a decision, see the question and the proposed change together. Your other sessions can keep running.",
    hint: "Review the shortcut request",
    demo: Phone,
  },
  {
    label: "Session history",
    title: "See what happened while you were away.",
    copy: "See when a file changed, which checks ran, and what’s ready for review. Pick up a session even if you missed the whole run.",
    hint: "Select an event to inspect it",
    demo: Timeline,
  },
];

export function Features() {
  return (
    <section
      className="wrap showcases"
      id="features"
      aria-label="Feature demos"
    >
      {features.map(({ label, title, copy, hint, demo: Demo }, i) => (
        <Rise key={label} className="showcase">
          <div className="feature-copy">
            <small>
              0{i + 1} / {label}
            </small>
            <h2>{title}</h2>
            <p>{copy}</p>
            <div className="hint">
              <ArrowRight size={16} />
              {hint}
            </div>
          </div>
          <div className="example">
            <Demo />
            <small className="demo-note">DEMO</small>
          </div>
        </Rise>
      ))}
    </section>
  );
}
