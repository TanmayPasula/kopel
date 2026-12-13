import { STATUS_LABEL } from "@/lib/format";
import type { RunStatus } from "@/lib/types";

export function Nabla({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M1 4h30L16 29.5zM8.6 8.2h17.2L16.9 23.4z" />
    </svg>
  );
}

export function Status({ status }: { status: RunStatus }) {
  return (
    <span className={`st ${status}`}>
      <i />
      {STATUS_LABEL[status]}
    </span>
  );
}
