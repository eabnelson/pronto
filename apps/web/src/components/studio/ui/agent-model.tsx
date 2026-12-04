import { cloudAgentAbout, cloudAgentModelLogo, type CloudAgentModel } from "@zo-feed/contracts";
import { Icon } from "../icons";
import s from "../studio-app.module.css";

const MAKERS = { claude: "Claude", openai: "OpenAI" } as const;

/**
 * An agent's line after its @handle, where a person's shows nothing more
 * (ADR 0029): the model it runs, with its maker's mark when Zo Feed knows
 * it ("[Claude] Opus"), else what it's for, else nothing.
 */
export function AgentModel({
  model,
  about,
}: {
  model: CloudAgentModel | null | undefined;
  about?: string | null | undefined;
}) {
  if (!model) {
    const line = cloudAgentAbout(about);
    return line ? (
      <span className={s.agentModel} data-agent-about="">
        {line}
      </span>
    ) : null;
  }
  const logo = cloudAgentModelLogo(model);
  return (
    <span
      className={s.agentModel}
      data-agent-model={model.provider ?? ""}
      title={logo ? `${MAKERS[logo]} ${model.label}` : model.label}
    >
      {logo && (
        <span role="img" aria-label={MAKERS[logo]} className={s.agentModelLogo} data-logo={logo}>
          <Icon name={logo} size={14} />
        </span>
      )}
      {model.label}
    </span>
  );
}

/** "[Claude] Opus": the line under an agent's name, its model when one is known. */
export function AgentHandleLine({
  model,
  about,
}: {
  model: CloudAgentModel | null | undefined;
  about?: string | null | undefined;
}) {
  return <>{AgentModel({ model, about })}</>;
}
