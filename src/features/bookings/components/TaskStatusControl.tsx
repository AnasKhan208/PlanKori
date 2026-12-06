'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { setTaskStatus } from '@/features/bookings/actions';
import { useRouter } from '@/i18n/navigation';
import {
  COMPANY_ALLOWED_TASK_STATUSES,
  VENDOR_ALLOWED_TASK_STATUSES,
} from '@/lib/constants/state-transitions';
import type { TaskStatus } from '@/lib/supabase/database.types';
import { cn } from '@/lib/utils';

interface TaskStatusControlProps {
  taskId: string;
  currentStatus: TaskStatus;
  role: 'company' | 'vendor';
  disabled?: boolean;
  onStatusUpdated?: (nextStatus: TaskStatus) => void;
}

export function TaskStatusControl({
  taskId,
  currentStatus,
  role,
  disabled = false,
  onStatusUpdated,
}: TaskStatusControlProps) {
  const router = useRouter();
  const t = useTranslations('bookings.taskStatus');
  const tErr = useTranslations('bookings.errors');
  const [isPending, setIsPending] = useState(false);

  const allowedStatuses =
    role === 'company'
      ? COMPANY_ALLOWED_TASK_STATUSES
      : VENDOR_ALLOWED_TASK_STATUSES;

  const isLockedForVendor = role === 'vendor' && currentStatus === 'cancelled';

  async function handleChange(nextStatus: TaskStatus) {
    if (nextStatus === currentStatus || disabled || isLockedForVendor) {
      return;
    }
    setIsPending(true);
    try {
      const result = await setTaskStatus({
        taskId,
        status: nextStatus,
        note: null,
      });
      if (!result.success) {
        toast.error(result.error.message || tErr('unexpectedError'));
        return;
      }
      toast.success(t('updatedToast'));
      onStatusUpdated?.(result.data.status);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <label className="sr-only" htmlFor={`task-status-${taskId}`}>
        {t('label')}
      </label>
      <select
        id={`task-status-${taskId}`}
        data-testid={`task-status-select-${taskId}`}
        value={currentStatus}
        disabled={disabled || isPending || isLockedForVendor}
        onChange={(e) => handleChange(e.target.value as TaskStatus)}
        className={cn(
          'min-h-11 rounded-lg border border-input bg-background px-3 text-xs font-semibold text-foreground transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm'
        )}
      >
        {allowedStatuses.map((st) => (
          <option key={st} value={st}>
            {t(st)}
          </option>
        ))}
      </select>
    </div>
  );
}
