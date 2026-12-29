import { DEMO_NOW } from "../lib/now";
import "./style.css";

export const metadata = { title: "Retrace" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {DEMO_NOW !== null && <p className="demo">Demo: all data here is generated, and nothing can be changed.</p>}
        {children}
      </body>
    </html>
  );
}
