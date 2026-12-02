import { describe, expect, it } from 'vitest';
import {
  canHostCancelEventInS3,
  canHostEditEventContent,
  canTransitionEventStatus,
  EVENT_STATE_TRANSITIONS,
  isActiveEventStatus,
} from '@/lib/constants/state-transitions';

describe('Event state transition map (docs/05 §1.1 & S3 D3)', () => {
  it('allows canonical draft and published transitions and blocks terminal exits', () => {
    expect(canTransitionEventStatus('draft', 'published')).toBe(true);
    expect(canTransitionEventStatus('draft', 'cancelled')).toBe(true);
    expect(canTransitionEventStatus('draft', 'awarded')).toBe(false);

    expect(canTransitionEventStatus('published', 'bidding_closed')).toBe(true);
    expect(canTransitionEventStatus('published', 'cancelled')).toBe(true);
    expect(canTransitionEventStatus('published', 'draft')).toBe(false);

    expect(EVENT_STATE_TRANSITIONS.completed).toEqual([]);
    expect(EVENT_STATE_TRANSITIONS.cancelled).toEqual([]);
    expect(EVENT_STATE_TRANSITIONS.expired).toEqual([]);
  });

  it('enforces S3 cancel and edit permissions per status', () => {
    expect(canHostCancelEventInS3('draft')).toBe(true);
    expect(canHostCancelEventInS3('published')).toBe(true);
    expect(canHostCancelEventInS3('bidding_closed')).toBe(true);
    expect(canHostCancelEventInS3('awarded')).toBe(false);
    expect(canHostCancelEventInS3('in_progress')).toBe(false);
    expect(canHostCancelEventInS3('completed')).toBe(false);

    expect(canHostEditEventContent('draft')).toBe(true);
    expect(canHostEditEventContent('published')).toBe(true);
    expect(canHostEditEventContent('bidding_closed')).toBe(false);
    expect(canHostEditEventContent('cancelled')).toBe(false);
  });

  it('identifies active KPI event statuses accurately', () => {
    expect(isActiveEventStatus('published')).toBe(true);
    expect(isActiveEventStatus('bidding_closed')).toBe(true);
    expect(isActiveEventStatus('awarded')).toBe(true);
    expect(isActiveEventStatus('in_progress')).toBe(true);
    expect(isActiveEventStatus('draft')).toBe(false);
    expect(isActiveEventStatus('cancelled')).toBe(false);
    expect(isActiveEventStatus('completed')).toBe(false);
  });
});
