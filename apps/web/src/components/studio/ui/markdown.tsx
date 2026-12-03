import { TextLinkPreviews } from "./link-preview";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import s from "./markdown.module.css";

/** Shared document preview. Raw HTML is deliberately never executed. */
export function Markdown({
  children,
  remoteContent = true,
  onOpenLink,
  variant = "document",
}: {
  children: string;
  /** Sandboxed hosts use their link bridge and do not load remote previews or images. */
  remoteContent?: boolean;
  onOpenLink?: (url: string) => void;
  variant?: "document" | "message";
}) {
  return (
    <article className={variant === "message" ? `${s.document} ${s.message}` : s.document}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children, id, title }) => (
            <a
              href={href}
              id={id}
              title={title}
              target={href?.startsWith("#") ? undefined : "_blank"}
              rel="noopener noreferrer"
              onClick={
                onOpenLink
                  ? (event) => {
                      event.preventDefault();
                      if (href) onOpenLink(href);
                    }
                  : undefined
              }
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className={s.tableScroll}>
              <table>{children}</table>
            </div>
          ),
          img: ({ src, alt, title }) =>
            remoteContent ? (
              // Markdown images can use arbitrary authorized file URLs and have no known dimensions.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={alt ?? ""} title={title} loading="lazy" referrerPolicy="no-referrer" />
            ) : (
              <span>{alt ?? "Image"}</span>
            ),
        }}
      >
        {children}
      </ReactMarkdown>
      {remoteContent && <TextLinkPreviews text={children} />}
    </article>
  );
}
