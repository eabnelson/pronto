"use client";

import { useEffect, useRef, useState } from "react";

import { PRONTO_GET_STARTED_PROMPT } from "@/src/shared/pronto-onboarding";
import { cn } from "@/lib/utils";

import { CopyButton } from "./copy-button";

export type CopyState = "idle" | "copied";

/** Result of a clipboard attempt. "select" means the caller should offer its
 * own fallback; the start prompt does not need one because its text is on
 * screen and selectable. */
export type CopyOutcome = "copied" | "select";

/** The start prompt unfolds through two brief levels of explanation. */
export type PromptView = "start" | "more" | "details";

const TAGLINE_LINES = ["Your personal feed"] as const;

const EXPLAINER_LINES = [
  "You create a Studio",
  "Studios have Spaces",
  "Spaces contain Artifacts",
  "Artifacts can be anything",
  "Share any studio, space, or artifact",
  "With collaborators, viewers, or the public",
] as const;

const DETAILS_LINES = [
  "Cloud storage built for humans and agents",
  "Create and store apps, files, docs, images, videos, and more",
  "Choose who can view or make changes",
  "Instantly host apps you make",
  "Safely connect channels like iMessage (more soon)",
  "Learn more by asking your agent what Zo Feed can do",
] as const;

const COPIED_STATE_DURATION_MS = 1_800;

export async function copyProntoCommand(
  writeText: (text: string) => Promise<void>,
  text = PRONTO_GET_STARTED_PROMPT,
): Promise<CopyOutcome> {
  try {
    await writeText(text);
    return "copied";
  } catch {
    return "select";
  }
}

export function useAgentStartPrompt(text = PRONTO_GET_STARTED_PROMPT) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  async function copyPrompt() {
    const nextState = await copyProntoCommand((value) => navigator.clipboard.writeText(value), text);

    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    if (nextState !== "copied") return;

    setCopyState("copied");
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      setCopyState("idle");
    }, COPIED_STATE_DURATION_MS);
  }

  return { copyPrompt, copyState };
}

type AgentStartPromptProps = {
  headingLevel?: "h1" | "h2";
};

export function AgentStartPrompt({ headingLevel = "h1" }: AgentStartPromptProps) {
  const { copyPrompt, copyState } = useAgentStartPrompt();
  const [view, setView] = useState<PromptView>("start");

  return (
    <AgentStartPromptView
      copyState={copyState}
      headingLevel={headingLevel}
      onChangeView={setView}
      onCopy={copyPrompt}
      view={view}
    />
  );
}

/** Every visual state of the start prompt, with no copy state of its own. */
export function AgentStartPromptView({
  copyState,
  headingLevel = "h1",
  onChangeView,
  onCopy,
  view = "start",
}: AgentStartPromptProps & {
  copyState: CopyState;
  onChangeView?: ((view: PromptView) => void) | undefined;
  onCopy?: (() => void) | undefined;
  view?: PromptView;
}) {
  const Heading = headingLevel;
  const isStart = view === "start";
  const lines = view === "start" ? TAGLINE_LINES : view === "more" ? EXPLAINER_LINES : DETAILS_LINES;

  return (
    <section
      className="grid min-h-[calc(100svh-3rem)] w-full max-w-2xl grid-rows-[1fr_auto_.4fr_auto_.7fr]"
      data-slot="agent-start-prompt"
    >
      <Heading
        aria-label={lines.join(". ")}
        className={cn(
          "row-start-1 grid justify-items-start self-start text-left font-medium tracking-tight",
          // The explainer's longest line is far wider than the tagline's, so it
          // alone scales down to fit a narrow viewport rather than wrapping.
          isStart
            ? "text-4xl"
            : view === "details"
              ? "text-[clamp(1rem,4.6vw,1.5rem)]"
              : "text-[clamp(1.125rem,5.4vw,2.25rem)]",
          // Keep the opening's established rhythm, but let explainer spacing
          // shrink with its responsive font size on narrow screens.
          isStart ? "leading-[2.6rem]" : "leading-[1.25]",
        )}
      >
        {lines.map((line) => (
          <span aria-hidden="true" key={line}>
            {line}
          </span>
        ))}
      </Heading>
      <div className="row-start-2 grid justify-items-center text-lg leading-relaxed">
        <p className="w-fit max-w-lg text-left text-pretty [overflow-wrap:anywhere]">
          &ldquo;{PRONTO_GET_STARTED_PROMPT}&rdquo;
          <CopyButton
            copied={copyState === "copied"}
            label="Copy Zo Feed setup instructions"
            onClick={() => onCopy?.()}
          />
        </p>
        <span className="sr-only" aria-live="polite">
          {copyState === "copied" ? "Zo Feed setup instructions copied" : ""}
        </span>
      </div>
      <div className="row-start-4 flex items-end justify-between">
        {!isStart ? (
          <PromptCornerButton
            ariaLabel="Zo Feed, back to the start"
            lines={["Zo Feed"]}
            onClick={() => onChangeView?.("start")}
            side={view === "details" ? "right" : "left"}
          />
        ) : null}
        {view !== "details" ? (
          <PromptCornerButton
            ariaLabel="Tell me more"
            key={view}
            lines={["Tell me", "more"]}
            onClick={() => onChangeView?.(view === "start" ? "more" : "details")}
            side="right"
          />
        ) : null}
      </div>
    </section>
  );
}

function PromptCornerButton({
  ariaLabel,
  lines,
  onClick,
  side,
}: {
  ariaLabel: string;
  lines: readonly string[];
  onClick: () => void;
  side: "left" | "right";
}) {
  return (
    <button
      aria-label={ariaLabel}
      className={cn(
        "grid cursor-pointer rounded-sm text-4xl leading-[0.9] font-medium tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        side === "left" ? "justify-items-start text-left" : "ml-auto justify-items-end text-right",
      )}
      onClick={onClick}
      type="button"
    >
      {lines.map((line) => (
        <span aria-hidden="true" key={line}>
          {line}
        </span>
      ))}
    </button>
  );
}
