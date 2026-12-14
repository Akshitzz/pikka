import { ArrowDown, ArrowUpRight, Plus } from "lucide-react";
import { SiGithub } from "@icons-pack/react-simple-icons";
import { Landscape, Night } from "./landscape";
import { Preview } from "./preview";
import { MotionPage, Rise } from "./movement";
import { Clone } from "./feature-demos";
import { Features } from "./features";
import "./landing.css";

const repo = "https://github.com/Akshitzz/pikka";
const questions = [
  [
    "Can I use Pikka today?",
    "You can run local shells, Claude Code and Codex in split panes, monitor agent activity, get alerts for input requests and review changes in Git worktrees. The demos on this page use sample data. Mobile approvals are still in development.",
  ],
  [
    "Which agents will it support?",
    "We’re starting with Claude Code and Codex. OpenCode is also on the roadmap.",
  ],
  [
    "Where does my code run?",
    "Pikka is designed to run agents on your own machines. The current service listens only on your computer. The phone demo is a simulation and doesn’t connect to another device.",
  ],
  [
    "How will parallel tasks stay separate?",
    "Each new Claude Code or Codex session starts on its own branch in a separate Git worktree. Review diffs, choose which version of a conflicting file to keep and merge committed changes in the workspace.",
  ],
  [
    "Is Pikka open source?",
    "Yes. The source is available on GitHub under the Apache 2.0 license.",
  ],
];

function Brand() {
  return (
    <a href="#" className="brand">
      <svg
        width="36"
        height="36"
        viewBox="0 0 16 16"
        aria-hidden="true"
        shapeRendering="crispEdges"
      >
        <path
          fill="#ff5721"
          d="M2 1h3v2h6V1h3v4h1v2h1v6h-2v2h-3v-2H5v2H2v-2H0V7h1V5h1z"
        />
        <path d="M4 7h2v3H4zm6 0h2v3h-2z" />
      </svg>
      Pikka
    </a>
  );
}

export default function Home() {
  return (
    <MotionPage>
      <header className="nav wrap">
        <Brand />
        <nav>
          <a href="#demo">Demo</a>
          <a href="#features">Features</a>
          <a href="#faq">FAQ</a>
        </nav>
        <a className="github" href={repo}>
          <SiGithub aria-hidden size={18} /> GitHub <ArrowUpRight size={15} />
        </a>
      </header>
      <main>
        <div className="stage">
          <section className="pitch">
            <Rise>
              <h1>
                One workspace for
                <br />
                your coding agents.
              </h1>
              <p>
                Run agents in parallel, see who needs you, and review
                <br className="wide" /> changes across repos and machines.
              </p>
              <div className="actions">
                <a className="primary" href="#demo">
                  Explore demo <ArrowDown size={17} />
                </a>
                <a className="secondary" href={repo}>
                  <SiGithub aria-hidden size={19} /> Star on GitHub
                </a>
              </div>
            </Rise>
          </section>
          <div className="scene">
            <Landscape />
            <Preview />
          </div>
        </div>
        <Features />
        <section className="wrap info faq" id="faq">
          <div>
            <small>FAQ</small>
            <h2>Questions?</h2>
          </div>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <Plus size={19} />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="opensource" id="source">
          <Night />
          <Rise className="wrap invitation">
            <small>OPEN SOURCE / APACHE 2.0</small>
            <h2>Build Pikka with us.</h2>
            <p>Run the early build locally or follow development on GitHub.</p>
            <Clone />
            <a href={repo + "#development"}>
              View setup instructions <ArrowUpRight size={16} />
            </a>
          </Rise>
        </section>
      </main>
      <footer className="wrap">
        <Brand />
        <a href="/workspace/">
          Local workspace <ArrowUpRight size={15} />
        </a>
        <a href={repo}>
          GitHub <ArrowUpRight size={15} />
        </a>
      </footer>
    </MotionPage>
  );
}
