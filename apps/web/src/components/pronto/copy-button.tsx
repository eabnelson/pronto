"use client";

import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { Button } from "@/components/ui/button";

type CopyButtonProps = {
  copied: boolean;
  label: string;
  onClick: () => void;
};

export function CopyButton({ copied, label, onClick }: CopyButtonProps) {
  return (
    <Button
      aria-label={label}
      className="ml-1 align-[-0.12em] touch-manipulation hover:bg-transparent active:not-aria-[haspopup]:translate-y-0"
      data-copy-state={copied ? "copied" : "idle"}
      onClick={onClick}
      size="icon"
      type="button"
      variant="ghost"
    >
      <HugeiconsIcon aria-hidden="true" icon={copied ? Tick02Icon : Copy01Icon} size={18} strokeWidth={2} />
    </Button>
  );
}
