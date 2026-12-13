import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./globals.css";

export const metadata = {
  title: "Pikka — One workspace for your coding agents",
  description:
    "Explore Pikka, an open-source workspace for running coding agents in parallel and reviewing their changes.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
