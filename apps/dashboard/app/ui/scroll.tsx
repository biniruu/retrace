import type { ReactNode } from "react";

/** Something that may be wider than the screen. It can have the focus, so that the arrow keys scroll it too. */
export const Scroll = ({ label, children }: { label: string; children: ReactNode }) =>
  <div className="scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
