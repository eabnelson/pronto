import { ProntoMark } from "./pronto-mark";

/** The shared mark follows the surrounding light or dark theme. */
export function ProntoLogo({ size = 32 }: { size?: number }) {
  return (
    <span aria-hidden="true">
      <ProntoMark size={size} />
    </span>
  );
}
