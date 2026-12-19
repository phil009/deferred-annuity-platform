import type { ReactNode } from "react";
import { OpsNav } from "./ops-nav";

/** Navigation only. Each page checks permission itself: layouts do not re-render on navigation. */
export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <OpsNav />
      {children}
    </>
  );
}
