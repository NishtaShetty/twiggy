export type CommerceErrorCode =
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "RESTAURANT_CLOSED"
  | "DIFFERENT_RESTAURANT"
  | "ALLERGEN_CONFLICT"
  | "ALLERGEN_UNVERIFIABLE"
  | "DIET_CONFLICT"
  | "EMPTY_CART"
  | "PREVIEW_NOT_FOUND"
  | "PREVIEW_EXPIRED"
  | "PREVIEW_INVALIDATED"
  | "HIGH_VALUE_CONFIRMATION_REQUIRED"
  | "ORDER_CANNOT_CANCEL"
  | "CONFLICT"
  | "GROUP_LOCKED"
  | "GROUP_EXPIRED"
  | "FORBIDDEN";

export class CommerceError extends Error {
  constructor(
    public readonly code: CommerceErrorCode,
    message: string,
    public readonly status: number = 400,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}
