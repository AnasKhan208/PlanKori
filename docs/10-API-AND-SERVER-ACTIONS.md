# 10 — API Route Handlers, Server Actions & Edge Functions

> **Document Status:** Canonical Server Contract Specification  
> **Architecture:** Mutations use **Next.js Server Actions**; External Webhooks, Auth Callbacks & Daily Cron use **Next.js Route Handlers** (`/api/...`); Optional async email batching uses **Supabase Edge Functions**.

---

## 1. Standard Server Action Response Envelope & Error Codes

Every Server Action returns a deterministic discriminated union (never uncaught raw exceptions):

```ts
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
  | 'INTERNAL_ERROR';

export type ActionResult<T = void> =
  | { success: true; data: T }
  | {
      success: false;
      error: {
        code: ErrorCode;
        message: string;
        fieldErrors?: Record<string, string[]>;
        subCode?: string;
      };
    };
```

---

## 2. Server Actions Catalog (By Module)

### 2.1 Auth & Locale (`src/features/auth/actions.ts`)
| Action | Input (Zod) | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `registerUser` | `{ email, password, fullName, role: 'host'\|'company'\|'vendor', businessName? }` | `{ requiresEmailConfirm: boolean }` | Public (`anon`); rate limit `10/15m` (IP + email); rejects `'admin'`; calls `supabase.auth.signUp` with metadata; supports both `Confirm email` `ON` and `OFF`. | `VALIDATION_ERROR`, `RATE_LIMITED` |
| `loginUser` | `{ email, password, next? }` | `{ redirectTo: string }` | Public; rate limit `10/15m` (IP + email); generic error for wrong credentials; returns `VERIFICATION_REQUIRED` if email unconfirmed; reads `profiles.role` & `profiles.is_active` on server. | `VALIDATION_ERROR`, `VERIFICATION_REQUIRED`, `FORBIDDEN`, `RATE_LIMITED` |
| `logoutUser` | `void` | `void` (redirects `/login`) | Authenticated (`auth.getUser()`). | `UNAUTHENTICATED` |
| `requestPasswordReset` | `{ email }` | `{ sent: true }` | Public; rate limit `5/15m` (IP + email); always returns `{ sent: true }` (no enumeration). | `VALIDATION_ERROR`, `RATE_LIMITED` |
| `resendVerificationEmail` | `{ email }` | `{ sent: true }` | Public; rate limit `5/15m` (IP + email); calls `supabase.auth.resend({ type: 'signup' })`; never reveals whether an email exists. | `VALIDATION_ERROR`, `RATE_LIMITED` |
| `resetPassword` | `{ password, confirmPassword }` | `{ redirectTo: string }` | Authenticated recovery session (`auth.getUser()`); rate limit `5/15m`; updates password via `supabase.auth.updateUser`. | `UNAUTHENTICATED`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `updateLocalePreference` | `{ locale: 'en' \| 'bn' }` | `{ locale }` | Authenticated (updates `profiles.preferred_locale` + `NEXT_LOCALE` cookie). | `UNAUTHENTICATED`, `VALIDATION_ERROR` |

### 2.2 Profiles & Verification (`src/features/profiles/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `updateHostProfile` | `{ fullName, phone, division, district, avatarUrl? }` | `{ profileId }` | `role = 'host'`; BD mobile normalized to `01[3-9]\d{8}` (accepts `+880`/`880`); `avatarUrl` must belong to caller's `{userId}/` folder in `avatars`; deletes replaced storage object. | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR` |
| `updateCompanyProfile` | `{ companyName, slug, tagline?, description?, establishedYear?, teamSize?, division, district, address?, serviceAreas[], tradeLicenseNo?, tinNo?, logoUrl?, coverUrl?, portfolioImages[] }` | `{ companyId }` | `role = 'company'`; case-insensitive slug uniqueness + reserved-word block; enforces active plan `max_portfolio_images` (`company_free` = 6); validates owned URLs in `avatars`/`portfolio-media`; deletes replaced/removed storage objects. | `UNAUTHENTICATED`, `FORBIDDEN`, `QUOTA_EXCEEDED`, `VALIDATION_ERROR` |
| `updateVendorProfile` | `{ businessName, slug, primaryCategoryId, tagline?, description?, division, district, address?, serviceAreas[], nidOrTradeLicenseNo?, tinNo?, logoUrl?, coverUrl? }` | `{ vendorId }` | `role = 'vendor'`; case-insensitive slug uniqueness + reserved-word block; validates active `vendor_categories` + owned URLs in `avatars`/`portfolio-media`; deletes replaced/removed storage objects. | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR` |
| `submitVerificationDocument` | `{ docType, filePath, fileName, mimeType?, fileSizeBytes? }` | `{ documentId, status: 'pending' }` | `role IN ('company','vendor')`; parent status `unsubmitted` or `rejected`; rate limit `upload:<user_id>` (`20/hr`); verifies `filePath` is `{userId}/...` in `verification-docs` and reads **real** size (`≤ 5 MB`) & MIME type (`webp`/`jpeg`/`png`/`pdf`) from Storage metadata; records `verification_documents` row **without** changing parent status (`ADR-026`, `ADR-030`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED`, `VALIDATION_ERROR` |
| `submitVerificationForReview` | `void` | `{ status: 'pending' }` | `role IN ('company','vendor')`; invokes `submit_verification_for_review()` RPC requiring `unsubmitted`/`rejected` status and latest uploaded document of each required type (`company`: `nid_front`, `nid_back`, `trade_license`; `vendor`: `nid_front`, `nid_back`), setting status to `'pending'` and clearing `rejection_reason` (`ADR-026`). | `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR` |
| `getPrivateDocumentSignedUrl` | `{ bucket: 'verification-docs' \| 'event-attachments', filePath }` | `{ signedUrl }` | Authenticated; bucket whitelist (`verification-docs` + `event-attachments`); validates `{userId}/...` or `{hostId}/{eventId}/...` ownership or `admin`; rate-limited (`20/hr` user); creates 60s signed URL; never logs URL or path. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED` |

### 2.3 Events & Invitations (`src/features/events/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `createOrUpdateEventDraft` | `{ eventId?, categoryId, title, description, eventDate, eventEndDate?, startTime?, division, district, venueName?, addressLine?, guestCount, budgetMin, budgetMax, biddingDeadline, isInviteOnly }` | `{ eventId }` | `role = 'host'`; rate limit `30/hr`; `budgetMax >= budgetMin`; `eventDate > today (Asia/Dhaka)`; `biddingDeadline` future & `< 00:00 Asia/Dhaka` of `eventDate`; writes strictly D1 content columns (`draft` full edit; `published` limited to `title`, `description`, `venueName`, `addressLine`, `startTime`); delegates `isInviteOnly` to `set_event_invite_only` RPC (`host_basic`/`host_premium`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `publishEvent` | `{ eventId }` | `{ eventId, status: 'published' }` | `role = 'host'`; rate limit `20/hr`; invokes single atomic `publish_event(p_event_id)` RPC (`FOR UPDATE` lock, ownership, `draft` check, Dhaka dates, invite-only tier check, internal `consume_monthly_quota(v_uid, 'event')`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `QUOTA_EXCEEDED`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `addEventAttachment` | `{ eventId, filePath, fileName, mimeType?, fileSizeBytes? }` | `{ attachmentId }` | `role = 'host'`; rate limit `upload:<user_id>` (`20/hr`); owns event (`draft` or `published`); validates `{hostId}/{eventId}/...` path, real Storage metadata (`<= 5 MB`, `webp`/`jpeg`/`png`/`pdf`), and max 5 attachments/event. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `removeEventAttachment` | `{ eventId, attachmentId }` | `{ attachmentId }` | `role = 'host'`; rate limit `upload:<user_id>` (`20/hr`); owns event (`draft` or `published`) & attachment; deletes DB row and removes Storage object from `event-attachments`. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `closeEventBidding` | `{ eventId }` | `{ status: 'bidding_closed' }` | `role = 'host'`; rate limit `20/hr`; invokes `close_event_bidding(p_event_id)` RPC (`published` → `bidding_closed`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `cancelEvent` *(S3, extended S11c)* | `{ eventId, reason, expectedHash? }` | `{ status: 'cancelled' }` | `role = 'host'`; rate limit `cancel-action` (`10/hr`); reason `10..500` chars; `expectedHash` required for `awarded`/`in_progress`; invokes `cancel_event(p_event_id, p_reason, p_expected_hash)` RPC (S3 pre-award unchanged; post-award applies D2/D3 + cascade + refund/retention settlement). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION`, `PREVIEW_CHANGED`, `RATE_LIMITED` |
| `companyWithdrawFromEvent` *(S11c)* | `{ eventId, reason, expectedHash }` | `{ status: 'cancelled' }` | `role = 'company'`; rate limit `cancel-action` (`10/hr`); awarded company, `awarded`/`in_progress`, `days_before >= 1`; 100% refund, 0 retention, bid `withdrawn`, 1 strike, cascade to non-terminal vendor bookings. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION`, `PREVIEW_CHANGED`, `RATE_LIMITED` |
| `previewCancellation` *(S11c)* | `{ targetType, targetId }` | `CancellationPreviewData` | `authenticated`; rate limit `cancel-preview` (`60/hr`); read-only `STABLE` RPC `preview_cancellation` returning Dhaka `days_before`, tier, per-milestone split, cascade list, `refund_mode`, blocked reasons, and SHA-256 `preview_hash`. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `setEventInviteOnly` | `{ eventId, isInviteOnly }` | `{ eventId, isInviteOnly }` | `role = 'host'`; rate limit `20/hr`; invokes `set_event_invite_only(p_event_id, p_value)` RPC (`draft`/`published` only; `host_basic` or `host_premium` required when `true`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `inviteCompanyToEvent` *(S5)* | `{ eventId, companyId, message? }` | `{ invitationId }` | `role = 'host'`; rate limit `event-invite:<user_id>` (`30/hr`); invokes `invite_company_to_event` RPC (event `published` & deadline future, target company `verified`, cap `3`/`10`/Unlimited per `max_invites_per_event`, `redact_contact_info()` on message <= 500 chars; notifications/email deferred to S10). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION`, `VERIFICATION_REQUIRED`, `INVITE_LIMIT_REACHED`, `RATE_LIMITED` |

### 2.4 Bidding & Company Award (`src/features/bidding/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `submitBid` | `{ eventId, proposedAmount, coverLetter, packageDetails[], proposedTimeline[], validUntil }` | `{ bidId }` | `role = 'company'` & `verification_status = 'verified'`; rate limit `10/hr`; calls `submit_bid()` RPC (`published`, before deadline, non-invite-only in `S4`, D5 bounds, inserts first then calls `consume_monthly_quota(auth.uid(), 'bid')`, DB contact redaction). | `VERIFICATION_REQUIRED`, `QUOTA_EXCEEDED`, `DUPLICATE_BID`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `FORBIDDEN`, `RATE_LIMITED` |
| `updateBid` | `{ bidId, proposedAmount, coverLetter, packageDetails[], proposedTimeline[], validUntil }` | `{ bidId }` | Owning verified company; rate limit `20/hr`; calls `update_bid()` RPC (`status = 'submitted'`, parent event `published` & before deadline, DB contact redaction, no quota consumed). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VERIFICATION_REQUIRED`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `withdrawBid` | `{ bidId }` | `{ bidId, status: 'withdrawn' }` | Owning company; rate limit `20/hr`; calls `withdraw_bid()` RPC (`status IN ('submitted', 'shortlisted')`, sets `withdrawn_at`, no quota refund, withdrawal is final). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `shortlistOrRejectBid` | `{ bidId, decision: 'shortlisted' \| 'rejected' }` | `{ bidId, status }` | Host owns parent event (`published`/`bidding_closed`); shortlist from `submitted`; reject from `submitted`/`shortlisted`; rate limit `60/hr`. Chat creation deferred to S9. | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `saveBidHostNotes` | `{ bidId, hostNotes }` | `{ bidId }` | Host owns parent event; bid not `withdrawn`; max 2,000 chars; rate limit `60/hr`; notes unreadable by companies. | `FORBIDDEN`, `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `awardEventToBid` | `{ eventId, bidId }` | `{ eventId, winningBidId, awardedCompanyId, agreedTotalAmount, milestones[] }` | Host owns event (`published`/`bidding_closed`), within 7d award window, `event_date > today`, `profiles.phone` set (else `subCode: 'PHONE_REQUIRED'`); bid active & valid; company verified; rate limit `10/hr`; atomically accepts winner, rejects other active bids, sets event `awarded`, generates 3 Track 1 milestones (`30/40/30`). Chat/notifications deferred to S9; funding in S11. | `VALIDATION_ERROR` (`PHONE_REQUIRED`), `VERIFICATION_REQUIRED`, `INVALID_STATE_TRANSITION`, `FORBIDDEN`, `RATE_LIMITED` |
| `declineInvitation` | `{ eventId, reason? }` | `{ eventId, status: 'declined' }` | Active company with `pending`/`viewed` invitation and no bid; reason <= 300 redacted; rate limit `20/hr`. | `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `markInvitationViewed` *(internal)* | `eventId: string` | `{ status }` | Invoked server-side on `/company/jobs/[eventId]` load; idempotently transitions `pending` → `viewed`. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND` |

### 2.5 Vendor Services & Availability (`src/features/vendors/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `upsertVendorService` | `{ serviceId?, categoryId, title, description, pricingUnit, basePrice, minOrderQty, maxCapacity?, inclusions[], portfolioImages[], isActive }` | `{ serviceId }` | `role = 'vendor'`; non-suspended; rate limit `vendor-service:<user_id>` (`60/hr`) + `upload:<user_id>` (`20/hr` on new images); validates own `portfolio-media/{userId}/` storage object existence, real size `<= 2 MB`, MIME (`webp`/`jpeg`/`png`), and plan `max_portfolio_images` (`4`/`6`/`10`); saves content columns (`is_active` defaults `false`), deletes removed objects; if `isActive` requested/toggled, calls `set_vendor_service_active` RPC (`subCode: 'SAVED_AS_INACTIVE'` on cap error). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `SERVICE_LIMIT_REACHED`, `QUOTA_EXCEEDED`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `setVendorServiceActive` | `{ serviceId, isActive }` | `{ serviceId, isActive }` | `role = 'vendor'`; non-suspended; rate limit `vendor-service-status:<user_id>` (`60/hr`); invokes `set_vendor_service_active(p_service_id, p_active)` RPC (`FOR UPDATE` vendor lock + `max_active_services`: `2`/`10`/Unlimited). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `SERVICE_LIMIT_REACHED`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `archiveVendorService` | `{ serviceId }` | `{ serviceId }` | `role = 'vendor'`; non-suspended; rate limit `vendor-service-status:<user_id>` (`60/hr`); invokes `archive_vendor_service(p_service_id)` RPC (sets `deleted_at = now()`, `is_active = false`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `setVendorAvailability` | `{ dates: string[], status: 'available' \| 'tentative' \| 'blocked', note? }` | `{ updatedCount }` | `role = 'vendor'`; non-suspended; rate limit `vendor-availability:<user_id>` (`60/hr`); max `366` dates in `[today_dhaka, today_dhaka + 365]`, note `<= 300` chars; invokes `set_vendor_availability()` RPC (rejects any `'booked'` date atomically). | `UNAUTHENTICATED`, `FORBIDDEN`, `DATE_UNAVAILABLE`, `VALIDATION_ERROR`, `RATE_LIMITED` |

### 2.6 RFQs & Quotations (`src/features/rfq/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `sendRfq` | `{ eventId, vendorId, vendorServiceId?, categoryId, title, requirementsDescription, serviceDate, guestOrUnitCount, targetBudget?, deliveryLocation, responseDeadline }` | `{ rfqId }` | Verified company owning `awarded`/`in_progress` `eventId`; target vendor verified & active; date in `[max(today, event_date-3), event_end_date]` & not `'booked'`/`'blocked'`; deadline `24h..14d` before `00:00` Dhaka of `serviceDate`; max 30 active RFQs/event; rate limit `rfq:<user_id>` (`20/hr`); DB contact redaction; `consume_monthly_quota(userId, 'rfq')` inside `send_rfq()`. Notifications deferred to S9. | `VERIFICATION_REQUIRED`, `QUOTA_EXCEEDED`, `DATE_UNAVAILABLE`, `DUPLICATE_RFQ`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `FORBIDDEN`, `RATE_LIMITED` |
| `cancelRfq` | `{ rfqId, note? }` | `{ rfqId, status: 'cancelled' }` | Owning company; `rfq.status IN ('sent', 'quoted', 'negotiating')`; active quotation becomes `'rejected'`; note `<= 300` redacted; rate limit `rfq-manage:<user_id>` (`30/hr`); no quota refund. | `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `declineRfq` | `{ rfqId, reason? }` | `{ rfqId, status: 'declined' }` | Owning vendor (`rfq.status = 'sent'`); reason `<= 300` redacted stored in `rfqs.decline_reason`; rate limit `rfq-manage:<user_id>` (`30/hr`). | `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `submitQuotation` | `{ rfqId, quotedAmount, lineItems[], inclusions?, exclusions?, termsAndConditions?, validUntil }` | `{ quotationId }` | Verified vendor owns `'sent'` RFQ (`now <= response_deadline`, event still `awarded`/`in_progress`); exact line-item sum check; DB redaction; rate limit `quotation-submit:<user_id>` (`20/hr`); `consume_monthly_quota(userId, 'quotation')`; updates `rfqs.status = 'quoted'`. Chat deferred to S9. | `VERIFICATION_REQUIRED`, `QUOTA_EXCEEDED`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `FORBIDDEN`, `RATE_LIMITED` |
| `counterQuotation` | `{ quotationId, counterAmount, note? }` | `{ quotationId, status: 'countered_by_company' }` | Owning company; `quotation.status IN ('submitted', 'revised_by_vendor')`; `revision_number < 5`; `now <= valid_until`; redacted note `<= 1000`; appends entry to `negotiation_history`; sets `rfqs.status = 'negotiating'`; rate limit `quotation-negotiate:<user_id>` (`30/hr`). | `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `reviseQuotation` | `{ quotationId, revisedAmount, lineItems[], note?, validUntil? }` | `{ quotationId, revisionNumber }` | Owning verified vendor; `status = 'countered_by_company'`; exact line-item sum check; increments `revision_number` (up to 5); resets `valid_until` (default `+7d`, max `+30d`); zero quota consumed; rate limit `quotation-negotiate:<user_id>` (`30/hr`). | `VERIFICATION_REQUIRED`, `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `withdrawQuotation` | `{ quotationId, note? }` | `{ quotationId, status: 'withdrawn' }` | Owning vendor; `quotation.status IN ('submitted', 'countered_by_company', 'revised_by_vendor')`; sets `rfqs.status = 'declined'` & `rfqs.decline_reason = redacted note`; rate limit `rfq-manage:<user_id>` (`30/hr`). | `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `acceptQuotation` | `{ quotationId }` | `{ bookingId, bookingReference, agreedAmount, commissionRatePct }` | Verified owning company; `quotation.status IN ('submitted', 'revised_by_vendor')` & `valid_until > now`; vendor verified & date not blocked/booked or covered by `confirmed`/`in_delivery`/`delivered` booking (`pending_advance` allowed); rate limit `quotation-accept:<user_id>` (`10/hr`); atomically creates `bookings` (`pending_advance`), snapshots vendor `commission_rate_pct`, copies event address, generates 3 Track 2 milestones (30/40/30). `company_vendor` chat deferred to S9 (backfilled on accepted RFQs). | `VERIFICATION_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `DATE_UNAVAILABLE`, `RATE_LIMITED` |

### 2.7 Bookings, Execution Checklist & Event Completion (`src/features/bookings/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `startDelivery` | `{ bookingId }` | `{ bookingId, status: 'in_delivery' }` | Owning verified Vendor; `booking.status = 'confirmed'`; `today_dhaka >= service_date - 1`; rate limit `booking-action:<user_id>` (`40/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `NOT_FOUND`, `RATE_LIMITED` |
| `markDelivered` | `{ bookingId, note? }` | `{ bookingId, status: 'delivered' }` | Owning verified Vendor; `booking.status = 'in_delivery'`; redacts `note` (<= 1,000 chars) into `bookings.delivery_note`; rate limit `booking-action:<user_id>` (`40/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `confirmBookingCompleted` *(Removed in S11b D5)* | — | — | Superseded by final Track 2 `approveMilestoneRelease`; revoked from clients (`ADR-080`). | — |
| `cancelBooking` *(S8, extended S11c)* | `{ bookingId, reason, expectedHash? }` | `{ bookingId, status: 'cancelled' }` | Owning Company (`pending_advance` always, `confirmed` `days_before >= 1`, payer tier, 0 strike) or Vendor (`pending_advance` 0 strike, `confirmed`/`in_delivery` any date, 100% refund, 1 strike); `expectedHash` required for non-`pending_advance`; releases vendor dates; rate limit `cancel-action` (`10/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `PREVIEW_CHANGED`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `upsertEventTask` | `{ eventId, taskId?, title, description?, dueAt?, bookingId?, assignedToProfileId?, isVisibleToHost, status }` | `{ taskId }` | Awarded Company while event `awarded`/`in_progress`; event row lock + 100 active-task cap; DB redaction; validates linked non-cancelled booking & assignee; rate limit `task-write:<user_id>` (`60/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `NOT_FOUND`, `RATE_LIMITED` |
| `setTaskStatus` | `{ taskId, status, note? }` | `{ taskId, status }` | Awarded Company (`todo`..`cancelled`) or active linked Booking Vendor (`todo`/`in_progress`/`blocked`/`done`); locks `events -> event_tasks`; rate limit `task-write:<user_id>` (`60/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `reorderEventTasks` | `{ eventId, taskIds[] }` | `{ updatedCount }` | Awarded Company while `awarded`/`in_progress`; rejects duplicate or foreign task IDs; rate limit `task-reorder:<user_id>` (`40/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `markEventReady` | `{ eventId }` | `{ eventId, readyForCompletionAt }` | Awarded Company; `event.status = 'in_progress'`; `COALESCE(event_end_date, event_date) <= today_dhaka`; all bookings `completed`/`cancelled`; rate limit `event-complete:<user_id>` (`20/hr`). | `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `confirmEventCompleted` *(Removed in S11b D5)* | — | — | Superseded by final Track 1 `approveMilestoneRelease`; revoked from clients (`ADR-080`). | — |

### 2.8 Chat & Notifications (`src/features/chat/actions.ts`, `src/features/notifications/actions.ts`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `sendChatMessage` | `{ conversationId, body, attachmentPath?, attachmentName? }` | `{ message }` | Active participant; thread not locked; rate limit `30/min` (`msg-action:<uid>` + DB `msg:<uid>`) + `upload:<uid>` (`20/hr`) if attached; verifies Storage metadata (`<= 3 MB`, WebP/JPEG/PNG/PDF, `{convoId}/{uid}/`); DB redacts `body` & `attachmentName` if `!conversation_contacts_unlocked()`; appends collapsed unread notification. | `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `loadOlderMessagesAction` | `{ conversationId, beforeCreatedAt }` | `{ messages, hasMore, oldestCursor }` | Active participant (`is_conversation_participant()`); cursor-paginates 30 older messages before `beforeCreatedAt`. | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR` |
| `getChatAttachmentUrl` | `{ conversationId, filePath }` | `{ signedUrl }` | Participant & verified message row owning `filePath`; rate limit `upload:<uid>` (`20/hr`); returns `300s` user-scoped signed URL. | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED` |
| `markConversationRead` | `{ conversationId }` | `{ readAt }` | Participant; rate limit `mark-read:<uid>` (`120/hr`); sets `last_read_at = now()` and marks unread `chat_message` notifications read. | `UNAUTHENTICATED`, `FORBIDDEN`, `RATE_LIMITED` |
| `markNotificationsRead` | `{ notificationIds?: uuid[] }` | `{ updatedCount }` | Authenticated user (`recipient_id = auth.uid()`); rate limit `mark-read:<uid>` (`120/hr`); calls `mark_notifications_read()` RPC. | `UNAUTHENTICATED`, `VALIDATION_ERROR`, `RATE_LIMITED` |

### 2.9 Subscriptions & Admin Commission (`src/features/subscriptions/actions.ts`, S10) + Payments (`S11`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `scheduleCancelAtPeriodEndAction` | `void` | `{ cancelAtPeriodEnd: true, currentPeriodEnd }` | Active paid subscriber (`role IN ('host','company','vendor')`); rate limit `sub_cancel:<uid>` (`20/hr`); invokes `schedule_cancel_at_period_end()` RPC. | `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `resumeSubscriptionAction` | `void` | `{ cancelAtPeriodEnd: false, currentPeriodEnd }` | Active cancelling subscriber; rate limit `sub_resume:<uid>` (`20/hr`); invokes `resume_subscription()` RPC. | `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `initiateSubscriptionCheckout` *(S11a, `src/features/payments/actions.ts`)* | `{ planCode, billingCycle: 'monthly' \| 'annual', gateway: 'sslcommerz' \| 'bkash' }` | `{ checkoutUrl, paymentReference, paymentId, amount, gateway }` | Paid plan matching caller role; rate limit `pay:<uid>` (`10/15m`); calls `create_subscription_payment_session()`, creates gateway session, records `gateway_session_key` via `record_payment_session()`. | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `PAYMENT_ERROR`, `PAYMENT_ALREADY_IN_PROGRESS`, `RATE_LIMITED` |
| `getAvailableGateways` *(S11a, `src/features/payments/actions.ts`)* | `void` | `{ sslcommerz: boolean, bkash: boolean }` | Authenticated user; inspects configured env keys + `PAYMENT_GATEWAYS_ENABLED`. | `UNAUTHENTICATED` |
| `grantSubscriptionAction` | `{ userId, planCode, days, status, reason }` | `{ subscriptionId, status, currentPeriodEnd }` | `role = 'admin'`; rate limit `admin_sub_grant:<uid>` (`60/hr`); `days 1..365`, `reason 3..500`; invokes `admin_grant_subscription()` RPC (`audit_logs` entry). | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `RATE_LIMITED` |
| `revokeSubscriptionAction` | `{ userId, reason }` | `{ effectivePlanCode, revoked }` | `role = 'admin'`; rate limit `admin_sub_revoke:<uid>` (`60/hr`); `reason 3..500`; invokes `admin_revoke_subscription()` RPC (falls back to free plan, pauses excess vendor services >3 keeping oldest 3, logs `audit_logs`). | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `RATE_LIMITED` |
| `setCommissionRateAction` | `{ party: 'company' \| 'vendor', pct }` | `{ party, pct }` | `role = 'admin'`; rate limit `admin_commission:<uid>` (`60/hr`); `3.00 <= pct <= 5.00` (max 2 decimals); invokes `admin_set_commission_rate()` RPC (logs old & new in `audit_logs`). | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR`, `RATE_LIMITED` |
| `searchAdminSubscriptionsAction` | `{ query }` | `{ rows: AdminUserSubscriptionRow[] }` | `role = 'admin'`; calls `admin_search_user_subscriptions()` RPC. | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_ERROR` |
| `initiateMilestonePayment` *(S11a, `src/features/payments/actions.ts`)* | `{ milestoneId, gateway: 'sslcommerz' \| 'bkash' }` | `{ checkoutUrl, paymentReference, paymentId, amount, gateway }` | Payer only (`milestone.payer_id = auth.uid()`), milestone `pending`, sequential order (`1 -> 2 -> 3`), parent contract fundable, booking advance passes `DATE_UNAVAILABLE` check; rate limit `pay:<uid>` (`10/15m`); calls `create_payment_session()`, gateway API, and `record_payment_session()`. | `UNAUTHENTICATED`, `FORBIDDEN`, `INVALID_STATE_TRANSITION`, `DATE_UNAVAILABLE`, `VALIDATION_ERROR`, `PAYMENT_ERROR`, `PAYMENT_ALREADY_IN_PROGRESS`, `RATE_LIMITED` |
| `requestMilestoneRelease` *(S11b, `src/features/payments/actions.ts`)* | `{ milestoneId, note? }` | `{ milestoneId, status: 'release_requested', releaseRequestedAt, autoApproveAfter }` | Payee only (`milestone.payee_id = auth.uid()`), `status = 'funded'`, `note <= 500` redacted; final milestones require `bookings.status = 'delivered'` (Track 2) or `events.ready_for_completion_at IS NOT NULL` (Track 1); sets `auto_approve_after = +72h` iff requested on/after service/event date in `Asia/Dhaka`; rate limit `release-req:<uid>` (`30/hr`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |
| `approveMilestoneRelease` *(S11b, `src/features/payments/actions.ts`)* | `{ milestoneId }` | `{ milestoneId, status: 'approved_for_release' \| 'released', payoutMode, settled, payoutPaymentId, payoutReference, netPayoutAmount }` | Payer only (`milestone.payer_id = auth.uid()`), `status = 'release_requested'`; final milestone completes booking/event atomically (blocks on open bookings); settles immediately in `sandbox_auto` or awaits `admin_log_payout` in `admin_manual`; rate limit `release-app:<uid>` (`30/hr`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `RATE_LIMITED` |

### 2.10 Reviews, Disputes & Admin (`src/features/reviews`, `disputes`, `admin`)
| Action | Input | Output | Auth Guard & Validations | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `submitReview` | `{ eventId, bookingId?, rating, communicationRating, qualityRating, valueRating, comment }` | `{ reviewId }` | Participant in `'completed'` event or booking; prevents duplicates & self-reviews. | `INVALID_STATE_TRANSITION`, `FORBIDDEN` |
| `openDispute` | `{ eventId, bookingId?, milestoneId?, reasonCategory, description, evidencePaths[] }` | `{ disputeId, disputeReference }` | Event or Booking participant; freezes `milestoneId` (`status = 'disputed'`); creates `dispute_mediation` conversation. | `FORBIDDEN`, `INVALID_STATE_TRANSITION` |
| `submitDisputeResponse` | `{ disputeId, response, evidencePaths[] }` | `{ status: 'under_review' }` | `against_profile_id = auth.uid()` while `status IN ('open','awaiting_response')`. | `FORBIDDEN` |
| `adminReviewVerification` | `{ entityType: 'company' \| 'vendor', entityId, decision: 'verified' \| 'rejected', reason? }` | `{ status }` | `role = 'admin'`; calls `admin_review_verification()` `SECURITY DEFINER` RPC via normal server client (no service-role key); requires non-empty `reason` if rejecting; atomically updates entity + `verification_documents` + `audit_logs` (`ADR-027`). Provider suspension (`FR-ADM-002`) completes in `S13`; email alerts complete in `S9` (`ADR-032`). | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_STATE_TRANSITION`, `VALIDATION_ERROR` |
| `adminResolveDispute` | `{ disputeId, outcome: 'resolved_refund_payer' \| 'resolved_release_payee' \| 'resolved_split', payerRefundAmount, payeeReleaseAmount, resolutionNotes }` | `{ disputeId, status }` | `role = 'admin'`; asserts `payerRefundAmount + payeeReleaseAmount === milestone.gross_amount`; updates milestone + `audit_logs`. | `VALIDATION_ERROR`, `FORBIDDEN` |
| `adminOverrideSubscription` *(Superseded by S10 `grantSubscriptionAction` / `revokeSubscriptionAction`)* | See §2.9 | See §2.9 | Moved to `src/features/subscriptions/actions.ts` in S10. | `FORBIDDEN`, `VALIDATION_ERROR` |

---

## 3. Next.js Route Handlers (`/api/...`)

| Route & Method | Purpose | Auth / Verification Mechanism |
| :--- | :--- | :--- |
| `GET /api/auth/callback` | Exchanges Supabase Auth PKCE `code` for session cookies on email verify / password reset. | Supabase PKCE `exchangeCodeForSession(code)` |
| `POST /api/payments/sslcommerz/ipn` | Authoritative server-to-server payment confirmation webhook from SSLCommerz (cookie-independent). | Validates `store_id`, MD5 `verify_sign`, and calls SSLCommerz `validationserverAPI.php`. Uses `createAdminClient()` + `complete_payment()` / `fail_payment()` idempotency guard (`6s` timeout, zero retries). |
| `POST /api/payments/sslcommerz/callback` | Receives browser POST redirect from SSLCommerz (`status=success\|fail\|cancel`) cookie-independently, runs validation check if needed, and 303-redirects to `/payments/result?ref=...`. | `validationserverAPI.php` check on success path; `fail_payment()` on fail/cancel. |
| `GET /api/payments/bkash/callback` | Receives browser redirect from bKash (`paymentID`, `status`) cookie-independently, executes or falls back to `payment/status`, updates DB atomically, and 303-redirects to `/payments/result?ref=...`. | Server-side bKash `grant` + `execute` (with timeout/`2062` fallback to `payment/status`) + exact amount/currency/invoice match. |
| `POST /api/payments/reconcile` | Reconciles pending payment (`initiated`/`processing`) on demand from `/payments/result`. | Authenticated payer ownership (`payer_id = user.id`), `pay-reconcile:<uid>` (`6/min`), queries SSLCommerz `merchantTransIDvalidationAPI.php` or bKash `payment/status`. |
| `GET /api/payments/status` | Safe status polling endpoint for `/payments/result`. | Authenticated payer ownership (`payer_id = user.id`), `pay-status:<uid>` (`30/min`), `Cache-Control: no-store`, returns `{ status, purpose }` only. |
| `GET /api/notifications/unread-count` | Lightweight unread count endpoint for `NotificationBell` visibility-aware polling (`S9`). | Authenticated Supabase cookie session (`Cache-Control: no-store`). |
| `POST /api/internal/dispatch-emails` | Claims up to 10 pending critical email notifications (respecting `EMAIL_DAILY_CAP=60` in `Asia/Dhaka` and 3-attempt cap) and dispatches via Resend REST `fetch` or `EMAIL_DRY_RUN`. | `Authorization: Bearer ${process.env.CRON_SECRET}` (`timingSafeEqual` SHA-256). |
| `GET /api/cron/daily-maintenance` | Single consolidated Vercel Hobby daily cron (`05 18 * * *` UTC = `00:05 Asia/Dhaka`). Expires overdue events/bids/RFQs/quotations; processes subscription grace periods & free-tier fallbacks; auto-approves 72h uncontested milestone releases; prunes `rate_limit_buckets > 24h`; keeps Supabase Free DB active. | `Authorization: Bearer ${process.env.CRON_SECRET}` |

---

## 4. Supabase Edge Functions Strategy

- **MVP Approach:** All core mutations and Resend transactional emails execute cleanly inside Next.js Server Actions and `/api/cron/daily-maintenance` to keep local development (`pnpm dev`), TypeScript sharing, and Vercel debugging unified in one codebase.
- **Dedicated Supabase Edge Function (`supabase/functions/send-email-digest/index.ts`):** Reserved as an isolated Deno worker invoked asynchronously by `pg_net` / Cron when daily non-critical email volume scales, batching unread notification summaries without blocking Next.js's 10-second Hobby timeout.
