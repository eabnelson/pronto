"use client";
import type { useAppContact } from "../use-app-contact";
import { SpaceTagsPicker } from "./space-tags-picker";
import { Button } from "./primitives";
import s from "../studio-app.module.css";

type State = ReturnType<typeof useAppContact>;
export function AppContactFields({
  app,
  name,
  photo,
  adding,
  onSaved,
}: {
  app: State;
  name: string;
  photo: string | null;
  adding: boolean;
  onSaved: (id: string) => void;
}) {
  return (
    <div className={s.field}>
      {!app.listing && !app.error && <p role="status">Loading posting settings…</p>}
      {adding &&
        !app.createdId &&
        app.listing?.apps
          .filter((value) => value.contactId === null && value.status !== "revoked")
          .map((value) => (
            <Button
              key={value.id}
              disabled={app.busy}
              onClick={() => {
                void app.restore(value, onSaved);
              }}
            >
              Restore {value.name}
            </Button>
          ))}
      {app.connection?.contactId === null && app.connection.status !== "revoked" && (
        <Button
          disabled={app.busy}
          onClick={() => {
            void app.restore(app.connection!, onSaved);
          }}
        >
          Restore contact
        </Button>
      )}
      {app.listing && (
        <SpaceTagsPicker
          spaces={app.listing.spaces}
          selected={app.spaces}
          onChange={app.setSpaces}
          disabled={app.busy || !!app.createdId || app.connection?.status === "revoked"}
        />
      )}
      {adding && (
        <Button
          variant="primary"
          disabled={app.busy || !name.trim() || !app.spaces.length || !app.listing}
          onClick={() => {
            void app.copy(name, photo);
          }}
        >
          {app.copied ? "Copied" : "Copy instructions"}
        </Button>
      )}
      {!adding && app.connection && (
        <details>
          <summary>Posting settings</summary>
          <p>{app.connection.status === "setup" ? "Waiting for setup" : app.connection.status}</p>
          {app.connection.status !== "revoked" && (
            <>
              <p>Replacing instructions disconnects the existing credential.</p>
              <Button
                disabled={app.busy || !app.spaces.length}
                onClick={() => {
                  void app.copy(name, photo);
                }}
              >
                {app.copied ? "Copied" : "Replace and copy instructions"}
              </Button>
              <Button
                disabled={app.busy}
                onClick={() => {
                  void app.revoke();
                }}
              >
                Revoke connection
              </Button>
            </>
          )}
        </details>
      )}
      {app.error && (
        <p role="alert">
          {app.error}{" "}
          <Button disabled={app.busy} onClick={app.retry}>
            Try again
          </Button>
        </p>
      )}
    </div>
  );
}
