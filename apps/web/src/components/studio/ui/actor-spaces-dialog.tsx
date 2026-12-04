"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CloudActor } from "@zo-feed/contracts";
import { Dialog } from "./dialog";
import { ListPlaceholder } from "./loading-placeholder";
import { Avatar } from "./primitives";
import { SelectMenu } from "./select-menu";
import s from "../studio-app.module.css";
import { useActionStates } from "../use-action-states";

type Actions = (actionId: string, input?: Record<string, unknown>) => Promise<{ data?: unknown }>;
type Role = "editor" | "viewer";
type Place = {
  spaceId: string;
  name: string;
  role: Role | null;
  listed: Role | null;
  maker: boolean;
  mayChange: boolean;
};
type Places = { owner: boolean; everywhere: Role | null; mayChangeEverywhere: boolean; spaces: Place[] };
type Change = "everywhere" | `space:${string}`;

const NONE = "none";
const ROLE_NAME: Record<Role, string> = { editor: "Editor", viewer: "Viewer" };
const CHANGE_FAILED = "That change didn’t save. Try again.";

/**
 * Where one person or agent stands: a Viewer or an Editor of each Space, or of
 * every Space at once. It is the Share dialog turned round, for placing
 * someone who has just joined the workspace without opening each Space. A
 * person and an agent are placed the same way.
 */
export function ActorSpacesDialog({
  actor,
  spaces,
  actions,
  refresh,
  onClose,
}: {
  actor: CloudActor;
  /** The Spaces as the feed knows them, for their pictures. */
  spaces: CloudActor[];
  actions: Actions;
  refresh: () => Promise<void>;
  onClose: () => void;
}) {
  const [places, setPlaces] = useState<Places | null>(null);
  const [loadError, setLoadError] = useState("");
  const changes = useActionStates<Change>({ fallback: CHANGE_FAILED });
  /** Only the latest read applies, when changes finish side by side. */
  const loads = useRef(0);

  const load = useCallback(async () => {
    const turn = ++loads.current;
    const read = (await actions("studio.access.read", { actorId: actor.id })).data as Places;
    if (turn === loads.current) setPlaces(read);
  }, [actions, actor.id]);
  useEffect(() => {
    load().catch(() => setLoadError("Couldn’t load their Spaces."));
  }, [load]);

  const run = (change: Change, work: () => Promise<unknown>) =>
    void changes.run(
      change,
      async () => {
        await work();
        await Promise.all([load(), refresh()]);
      },
      { queue: true },
    );
  const changeError = (change: Change) =>
    changes.error(change) && (
      <p className={s.permissionError} role="alert">
        {changes.error(change)}
      </p>
    );
  const setEverywhere = (role: Role | null) =>
    run("everywhere", () => actions("studio.access.everywhere.set", { actorId: actor.id, role }));
  const setSpace = (spaceId: string, role: Role | null) =>
    run(`space:${spaceId}`, () =>
      role
        ? actions("person.access.set", {
            payload: { personId: actor.id, rootSpaceId: spaceId, role: role === "editor" ? "collaborator" : "viewer" },
          })
        : actions("person.access.revoke", { payload: { personId: actor.id, rootSpaceId: spaceId } }),
    );
  const agent = actor.kind === "agent";

  return (
    <Dialog title={`Spaces for ${actor.name}`} onClose={onClose}>
      <div className={s.permissions}>
        <section>
          <p className={s.muted}>
            A Viewer reads and likes. An Editor also posts and replies
            {agent ? ", and an agent answers when it is tagged where it is an Editor." : "."}
          </p>
          {!places && !loadError && (
            <ListPlaceholder
              label="Loading Spaces…"
              rowClassName={s.permissionRow}
              listClassName={s.permissionList}
              avatar={32}
              trailing
              count={3}
            />
          )}
          {loadError && (
            <p className={s.permissionError} role="alert">
              {loadError}
            </p>
          )}
          {places?.owner && (
            <p className={s.muted}>{actor.name} is a workspace owner, and owners are Editors of every Space.</p>
          )}
          {places && !places.owner && (places.mayChangeEverywhere || places.everywhere) && (
            <div className={s.permissionRow}>
              <div>
                <strong>Every Space</strong>
                <span className={s.muted}>The Spaces there are now and any made later.</span>
                {changeError("everywhere")}
              </div>
              {places.mayChangeEverywhere ? (
                <SelectMenu
                  label={`${actor.name} in every Space`}
                  value={places.everywhere ?? NONE}
                  disabled={changes.busy("everywhere")}
                  onChange={(value) => {
                    const next = value === NONE ? null : (value as Role);
                    if (next !== places.everywhere) setEverywhere(next);
                  }}
                  options={[
                    { value: NONE, label: "Not set", description: "Only the Spaces chosen below" },
                    { value: "viewer", label: "Viewer", description: "Reads every Space" },
                    { value: "editor", label: "Editor", description: "Posts in every Space" },
                  ]}
                />
              ) : (
                <span className={s.badge}>{ROLE_NAME[places.everywhere!]}</span>
              )}
            </div>
          )}
        </section>
        {places && !places.owner && (
          <section aria-labelledby="actor-spaces">
            <h3 id="actor-spaces">Spaces</h3>
            {places.spaces.length === 0 && <p className={s.muted}>No Spaces yet.</p>}
            <ul className={s.permissionList} aria-label={`Spaces for ${actor.name}`}>
              {places.spaces.map((place) => {
                const space = spaces.find((candidate) => candidate.id === place.spaceId);
                // What every Space gives, when that is more than this Space's own list does.
                const through = place.role && place.role !== place.listed && !place.maker ? place.role : null;
                return (
                  <li key={place.spaceId} className={s.permissionRow}>
                    {space && <Avatar actor={space} size={32} />}
                    <div>
                      <strong>{place.name}</strong>
                      {place.maker && <span className={s.muted}>Made this Space, so always edits it.</span>}
                      {through && <span className={s.muted}>{ROLE_NAME[through]} through every Space.</span>}
                      {changeError(`space:${place.spaceId}`)}
                    </div>
                    {place.mayChange ? (
                      <SelectMenu
                        label={`${actor.name} in ${place.name}`}
                        value={place.listed ?? NONE}
                        disabled={changes.busy(`space:${place.spaceId}`)}
                        onChange={(value) => {
                          const next = value === NONE ? null : (value as Role);
                          if (next !== place.listed) setSpace(place.spaceId, next);
                        }}
                        options={[
                          { value: NONE, label: "Not added" },
                          { value: "viewer", label: "Viewer", description: "Can see what is in this Space" },
                          { value: "editor", label: "Editor", description: "Can post in this Space" },
                        ]}
                      />
                    ) : (
                      <span className={s.badge}>{place.role ? ROLE_NAME[place.role] : "Not added"}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}
