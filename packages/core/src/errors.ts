/** Error contract (spec 12.1). `code` is stable; `message` is safe to show to users. */
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "IDENTITY_DISABLED"
  | "TENANT_UNAVAILABLE"
  | "DEPLOYMENT_UNAVAILABLE"
  | "VALIDATION_FAILED"
  | "IDEMPOTENCY_CONFLICT"
  | "QUOTE_CHANGED"
  | "ORDERING_UNAVAILABLE"
  | "VERSION_CONFLICT";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  IDENTITY_DISABLED: 403,
  TENANT_UNAVAILABLE: 503,
  DEPLOYMENT_UNAVAILABLE: 503,
  VALIDATION_FAILED: 422,
  // 409: the request conflicts with the current state (spec 12.1).
  IDEMPOTENCY_CONFLICT: 409,
  QUOTE_CHANGED: 409,
  ORDERING_UNAVAILABLE: 409,
  // Someone else changed the record since this screen loaded it (spec 11.5).
  VERSION_CONFLICT: 409,
};

export class AppError extends Error {
  readonly status: number;
  /** For VALIDATION_FAILED: a safe message per input field. */
  constructor(readonly code: ErrorCode, message: string, readonly fields?: Readonly<Record<string, string>>) {
    super(message);
    this.name = "AppError";
    this.status = STATUS[code];
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;
