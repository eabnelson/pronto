export type MenuSnapshot = {
  section: string | null;
  width: number;
  height: number;
  top: number;
  left: number;
  content: HTMLElement;
};

/** Animate the surface independently so its text never stretches with it. */
export function animateMenu(
  panel: HTMLElement,
  content: HTMLElement,
  previous: MenuSnapshot | null,
  section: string | null,
) {
  const rect = panel.getBoundingClientRect();
  const snapshot: MenuSnapshot = {
    section,
    width: rect.width,
    height: rect.height,
    top: rect.top,
    left: rect.left,
    content: content.cloneNode(true) as HTMLElement,
  };
  snapshot.content.style.padding = getComputedStyle(content).padding;
  const animations: Animation[] = [];
  let outgoing: HTMLElement | undefined;
  if (typeof panel.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    if (!previous) {
      animations.push(
        panel.animate(
          [
            { opacity: 0, transform: "scale(.98)" },
            { opacity: 1, transform: "scale(1)" },
          ],
          { duration: 150, easing: "ease-in-out" },
        ),
      );
    } else if (previous.section !== section) {
      const options = { duration: 200, easing: "cubic-bezier(.08,.52,.52,1)" };
      const direction = section ? 1 : -1;
      content.style.width = `${rect.width - 2}px`;
      panel.style.overflow = "hidden";
      outgoing = previous.content;
      outgoing.setAttribute("aria-hidden", "true");
      outgoing.inert = true;
      Object.assign(outgoing.style, {
        position: "absolute",
        top: "0",
        left: "0",
        width: `${previous.width - 2}px`,
        pointerEvents: "none",
      });
      // The copy is visual only; no duplicate IDs or keyboard targets.
      outgoing.removeAttribute("id");
      outgoing.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
      panel.append(outgoing);
      animations.push(
        panel.animate(
          [
            {
              width: `${previous.width}px`,
              height: `${previous.height}px`,
              top: `${previous.top}px`,
              left: `${previous.left}px`,
            },
            {
              width: `${rect.width}px`,
              height: `${rect.height}px`,
              top: `${rect.top}px`,
              left: `${rect.left}px`,
            },
          ],
          options,
        ),
        content.animate(
          [
            { transform: `translateX(${direction * 100}%)`, opacity: 0 },
            { transform: "translateX(0)", opacity: 1 },
          ],
          options,
        ),
        outgoing.animate(
          [
            { transform: "translateX(0)", opacity: 1 },
            { transform: `translateX(${-direction * 100}%)`, opacity: 0 },
          ],
          { ...options, fill: "forwards" },
        ),
      );
      animations.at(-1)!.onfinish = () => outgoing?.remove();
      animations[0]!.onfinish = () => {
        content.style.width = "";
        panel.style.overflow = "";
      };
    }
  }
  return {
    snapshot,
    cleanup: () => {
      animations.forEach((animation) => animation.cancel());
      outgoing?.remove();
      content.style.width = "";
      panel.style.overflow = "";
    },
  };
}
