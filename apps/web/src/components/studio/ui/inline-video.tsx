"use client";
import { useEffect, useRef, type VideoHTMLAttributes } from "react";

/** A feed player pauses when its page or tile leaves view; returning never starts audio. */
export function InlineVideo(props: VideoHTMLAttributes<HTMLVideoElement>) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver((entries) => {
            if (!entries.some((entry) => entry.isIntersecting) && document.fullscreenElement !== video) video.pause();
          });
    observer?.observe(video);
    const background = () => {
      if (document.hidden) video.pause();
    };
    document.addEventListener("visibilitychange", background);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", background);
      video.pause();
    };
  }, []);
  return <video {...props} ref={ref} controls playsInline />;
}
