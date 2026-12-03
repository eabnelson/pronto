"use client";
import { useState } from "react";
import { channelProviderLabel, cloudPostViaLogo, cloudPostViaText, type CloudPost } from "@zo-feed/contracts";
import { Icon } from "../icons";
import { IdentityBadge } from "./identity-badge";
import { Dialog } from "./dialog";
import s from "../studio-app.module.css";

export function PostAttribution({ post, onActor }: { post: CloudPost; onActor?: ((id: string) => void) | undefined }) {
  const [connectionOpen, setConnectionOpen] = useState(false);
  const { agent, requester, connection } = post.attribution ?? {};
  const profile = requester ?? agent?.profile;
  const profileLabel =
    profile && (requester ? `Triggered by ${profile.name}. View profile` : `View ${profile.name}'s profile`);
  const via = cloudPostViaText(post);
  const logo = cloudPostViaLogo(post);
  const provider = connection && channelProviderLabel(connection.provider);
  const connectionIcon =
    connection?.provider === "imessage" || connection?.provider === "whatsapp" || connection?.provider === "slack"
      ? connection.provider
      : "messages";
  const profileIcon = profile && (
    <IdentityBadge value={profile.avatarUrl} name={profile.name} seed={profile.id} size={20} />
  );
  const destination = (
    <>
      <span>
        <small>Open {post.destination.kind === "space" ? "conversation" : "profile"}</small>
        <strong>{post.destination.name}</strong>
      </span>
      <Icon name="arrow" size={20} />
    </>
  );
  return (
    <>
      <div className={s.postAttribution} aria-label="Post attribution">
        {profile &&
          profileLabel &&
          (onActor ? (
            <button
              className={s.attributionLink}
              title={profileLabel}
              aria-label={profileLabel}
              onClick={() => onActor(profile.id)}
            >
              {profileIcon}
            </button>
          ) : (
            <a
              className={s.attributionLink}
              href={`/?actor=${encodeURIComponent(profile.id)}`}
              title={profileLabel}
              aria-label={profileLabel}
            >
              {profileIcon}
            </a>
          ))}
        {connection ? (
          <button
            className={s.attributionLink}
            title={connection.name.startsWith(`${provider} · `) ? connection.name : `${provider} · ${connection.name}`}
            aria-label={`View ${provider} connection`}
            onClick={() => setConnectionOpen(true)}
          >
            <Icon name={connectionIcon} size={20} />
          </button>
        ) : (
          via &&
          (logo ? (
            <span role="img" aria-label={via} data-logo={logo}>
              <Icon name={logo} size={20} />
            </span>
          ) : (
            <span>{via.slice(4)}</span>
          ))
        )}
      </div>
      {connectionOpen && connection && (
        <Dialog
          className={s.connectionDialog}
          title={`${provider} connection`}
          onClose={() => setConnectionOpen(false)}
        >
          <div className={s.sourceDetails}>
            <div className={s.sourceIdentity}>
              <Icon name={connectionIcon} size={28} />
              <div>
                <strong>{provider}</strong>
                {connection.name !== provider && <span>{connection.name}</span>}
              </div>
            </div>
            <p>This post came through {provider}.</p>
            {onActor ? (
              <button
                className={s.sourceDestination}
                aria-label={`Open ${post.destination.name}`}
                onClick={() => {
                  setConnectionOpen(false);
                  onActor(post.destination.id);
                }}
              >
                {destination}
              </button>
            ) : (
              <a
                className={s.sourceDestination}
                aria-label={`Open ${post.destination.name}`}
                href={`/?actor=${encodeURIComponent(post.destination.id)}`}
              >
                {destination}
              </a>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
