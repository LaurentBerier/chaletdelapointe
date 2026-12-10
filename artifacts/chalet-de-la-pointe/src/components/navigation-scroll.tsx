import { useLayoutEffect, useRef } from "react";
import { usePathname } from "wouter/use-browser-location";

export function NavigationScroll() {
  const pathname = usePathname();
  const previousPathname = useRef(pathname);

  useLayoutEffect(() => {
    // Let the browser restore the reading position on Back/Forward.
    const preserveHistoryScroll = () => {
      previousPathname.current = window.location.pathname;
    };
    window.addEventListener("popstate", preserveHistoryScroll, true);
    return () => {
      window.removeEventListener("popstate", preserveHistoryScroll, true);
    };
  }, []);

  useLayoutEffect(() => {
    // Keep reloads and changes to tabs, filters or anchors at their position.
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;

    // Section links have their own destination (for example /chalet#tarifs).
    if (window.location.hash) return;

    // Reset before paint so the new page never flashes at the old position.
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);

  return null;
}
