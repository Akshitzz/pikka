import { SiClaude, SiOpencode } from "@icons-pack/react-simple-icons";
import { SquareTerminal } from "lucide-react";

export const agents = [
  {
    name: "Claude Code",
    icon: SiClaude,
    color: "#fc8b57",
    status: "Working",
    branch: "feat/auth",
    task: "Add GitHub sign-in to the login page",
    file: "src/auth/providers.ts",
    before: "providers: [email],",
    after: "providers: [email, github],",
    note: "I’ll add GitHub as an OAuth provider and update the login form.",
    last: "Running auth tests…",
  },
  {
    name: "Codex",
    icon: SquareTerminal,
    color: "#88baff",
    status: "Needs input",
    branch: "feat/search",
    task: "Add keyboard shortcuts for search",
    file: "src/search/dialog.tsx",
    before: "const shortcut = null",
    after: 'const shortcut = "Mod+K"',
    note: "I found an existing shortcut in the command menu.",
    last: "Replace the current shortcut?",
  },
  {
    name: "OpenCode",
    icon: SiOpencode,
    color: "#dedde2",
    status: "Done",
    branch: "fix/theme",
    task: "Respect the system color scheme",
    file: "src/ui/theme.ts",
    before: 'defaultTheme: "light",',
    after: 'defaultTheme: "system",',
    note: "The theme now follows the system setting on first visit.",
    last: "All 12 tests passed.",
  },
];
