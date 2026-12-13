import "./globals.css";

export const metadata = { title: "Pikka · Local workspace" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
