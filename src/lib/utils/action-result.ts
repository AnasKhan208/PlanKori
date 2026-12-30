export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'VERIFICATION_REQUIRED'
  | 'SUBSCRIPTION_REQUIRED'
  | 'VENDOR_NOT_ACCEPTING_RFQS'
  | 'QUOTA_EXCEEDED'
  | 'DUPLICATE_BID'
  | 'DUPLICATE_RFQ'
  | 'SERVICE_LIMIT_REACHED'
  | 'INVITE_LIMIT_REACHED'
  | 'INVALID_STATE_TRANSITION'
  | 'DATE_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'PAYMENT_ERROR'
  | 'PAYMENT_ALREADY_IN_PROGRESS'
  | 'PREVIEW_CHANGED'
  | 'INTERNAL_ERROR';

export type ActionResult<T = void> =
  | { success: true; data: T }
  | {
      success: false;
      error: {
        code: ErrorCode;
        subCode?: string;
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };

export function actionSuccess<T>(data: T): ActionResult<T> {
  return { success: true, data };
}

export function actionError<T = never>(
  code: ErrorCode,
  message: string,
  fieldErrors?: Record<string, string[]>,
  subCode?: string
): ActionResult<T> {
  return {
    success: false,
    error: {
      code,
      message,
      ...(fieldErrors ? { fieldErrors } : {}),
      ...(subCode ? { subCode } : {}),
    },
  };
}
