/**
 * Maps Better Auth machine-readable error codes to safe, user-facing
 * messages. Sign-in failures use one generic message regardless of whether
 * the account exists, to prevent account enumeration.
 */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Invalid email or password.",
  USER_ALREADY_EXISTS: "An account with this email already exists.",
  INVALID_EMAIL: "Enter a valid email address.",
  PASSWORD_TOO_SHORT: "Password must be at least 8 characters.",
  PASSWORD_TOO_LONG: "Password must be at most 128 characters.",
  FAILED_TO_CREATE_USER: "Could not create your account. Please try again.",
  FAILED_TO_CREATE_SESSION: "Could not start your session. Please try again.",
};

export function authErrorMessage(
  code: string | null | undefined,
  fallback = "Something went wrong. Please try again.",
): string {
  if (!code) return fallback;
  return MESSAGES[code] ?? fallback;
}
