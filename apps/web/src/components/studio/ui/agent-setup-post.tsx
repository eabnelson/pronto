"use client";
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { CloudAgentSetup } from "@zo-feed/contracts";
import { useAgentStartPrompt } from "../../pronto/agent-start-prompt";
import { ProntoLogo } from "../../pronto/pronto-logo";
import s from "../studio-app.module.css";

/**
 * The first post on Home before any agent works here: Zo Feed is used
 * through an agent, so it starts with the prompt that connects one.
 */
export function AgentSetupPost({ setup }: { setup: CloudAgentSetup }) {
  const { copyPrompt, copyState } = useAgentStartPrompt(setup.prompt);
  const copied = copyState === "copied";
  return (
    <article className={s.post} aria-label="Set up your agent" data-slot="agent-setup-post">
      <span className={s.setupMark}>
        <ProntoLogo />
      </span>
      <div className={s.postBody}>
        <p className={s.postReason}>Start here</p>
        <div className={s.postHeading}>
          <span className={s.author}>Zo Feed</span>
        </div>
        <p className={s.text}>
          Welcome to your Studio! To get started, ask your agent of choice to help you get set up. There you&rsquo;ll
          name your Studio and set up your first Space.
        </p>
        <div className={s.setupPrompt}>
          <p>&ldquo;{setup.prompt}&rdquo;</p>
          <button
            type="button"
            className={s.iconButton}
            aria-label="Copy Zo Feed setup instructions"
            title="Copy"
            onClick={() => void copyPrompt()}
          >
            <HugeiconsIcon aria-hidden="true" icon={copied ? Tick02Icon : Copy01Icon} size={20} />
          </button>
        </div>
        <span className="sr-only" aria-live="polite">
          {copied ? "Zo Feed setup instructions copied" : ""}
        </span>
        <p className={s.text}>In your Studio you can:</p>
        <ul className={s.setupList}>
          {setup.capabilities.map((capability) => (
            <li key={capability}>{capability}</li>
          ))}
        </ul>
        <p className={`${s.text} ${s.muted}`}>This post goes away once your agent is connected.</p>
      </div>
    </article>
  );
}
