import type { z } from "zod";

/**
 * JSON error responses for API routes. All messages are safe for clients —
 * no internals, no stack traces, no database details.
 */

export function jsonError(
  status: number,
  code: string,
  message: string,
): Response {
  return Response.json({ error: { code, message } }, { status });
}

export const unauthorized = () =>
  jsonError(401, "UNAUTHORIZED", "Authentication required.");

export const notFound = () =>
  jsonError(404, "NOT_FOUND", "Resource not found.");

/** 409 for invalid state transitions (e.g. acting on a non-draft task). */
export const conflict = (message: string) =>
  jsonError(409, "INVALID_STATE", message);

export const payloadTooLarge = () =>
  jsonError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");

export const internalError = () =>
  jsonError(500, "INTERNAL_ERROR", "Something went wrong. Please try again.");

export function validationError(error: z.ZodError): Response {
  return jsonError(
    400,
    "VALIDATION_ERROR",
    error.issues[0]?.message ?? "Invalid input.",
  );
}

/** Rejects oversized bodies before parsing (zod field limits cover the rest). */
export function hasOversizedBody(
  request: Request,
  limitBytes = 65_536,
): boolean {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  return Number.isFinite(contentLength) && contentLength > limitBytes;
}
