'use client';

import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  Link2Icon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  UserIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  reorderEventTasks,
  setTaskStatus,
  upsertEventTask,
} from '@/features/bookings/actions';
import { TaskStatusBadge } from '@/features/bookings/components/BookingStatusBadge';
import { ProgressBar } from '@/features/bookings/components/ProgressBar';
import { TaskStatusControl } from '@/features/bookings/components/TaskStatusControl';
import type {
  BookingListItem,
  EventTaskItem,
  TaskAssigneeOption,
} from '@/features/bookings/queries';
import {
  createUpsertEventTaskSchema,
  MAX_EVENT_TASKS,
  TASK_STATUS_VALUES,
  type UpsertEventTaskInput,
} from '@/features/bookings/schemas';
import { useRouter } from '@/i18n/navigation';
import {
  calculateTaskProgress,
  type TaskProgressSummary,
} from '@/lib/constants/state-transitions';
import type { EventStatus, TaskStatus } from '@/lib/supabase/database.types';
import { toBengaliDigits } from '@/lib/utils/currency';
import {
  dhakaLocalDateTimeToIso,
  formatDhakaDateTime,
  isoToDhakaDateTimeParts,
} from '@/lib/utils/date';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';

interface ChecklistBuilderProps {
  eventId: string;
  eventStatus: EventStatus;
  initialTasks: EventTaskItem[];
  bookings: BookingListItem[];
  assignees: TaskAssigneeOption[];
  initialAllProgress: TaskProgressSummary;
  initialHostVisibleProgress: TaskProgressSummary;
}

export function ChecklistBuilder({
  eventId,
  eventStatus,
  initialTasks,
  bookings,
  assignees,
}: ChecklistBuilderProps) {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('bookings.checklist');
  const tStatus = useTranslations('bookings.taskStatus');
  const tVal = useTranslations('bookings.validation');

  const [prevInitialTasks, setPrevInitialTasks] = useState(initialTasks);
  const [tasks, setTasks] = useState<EventTaskItem[]>(initialTasks);
  if (prevInitialTasks !== initialTasks) {
    setPrevInitialTasks(initialTasks);
    setTasks(initialTasks);
  }
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<EventTaskItem | null>(null);
  const [dueDateStr, setDueDateStr] = useState('');
  const [dueTimeStr, setDueTimeStr] = useState('18:00');
  const [showCancelled, setShowCancelled] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const canEdit = eventStatus === 'awarded' || eventStatus === 'in_progress';
  const fmt = (n: number) =>
    locale === 'bn' ? toBengaliDigits(String(n)) : String(n);

  const activeTasks = useMemo(
    () =>
      [...tasks]
        .filter((item) => item.status !== 'cancelled')
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [tasks]
  );

  const cancelledTasks = useMemo(
    () =>
      [...tasks]
        .filter((item) => item.status === 'cancelled')
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [tasks]
  );

  const allProgress = useMemo(
    () => calculateTaskProgress(tasks, { hostVisibleOnly: false }),
    [tasks]
  );
  const hostVisibleProgress = useMemo(
    () => calculateTaskProgress(tasks, { hostVisibleOnly: true }),
    [tasks]
  );

  const nonCancelledBookings = useMemo(
    () => bookings.filter((b) => b.status !== 'cancelled'),
    [bookings]
  );

  const schema = createUpsertEventTaskSchema({
    bookingRequired: tVal('bookingRequired'),
    eventRequired: tVal('eventRequired'),
    taskRequired: tVal('taskRequired'),
    titleMin: tVal('titleMin'),
    titleMax: tVal('titleMax'),
    descriptionMax: tVal('descriptionMax'),
    dueAtInvalid: tVal('dueAtInvalid'),
    taskStatusInvalid: tVal('taskStatusInvalid'),
    taskNoteMax: tVal('taskNoteMax'),
    taskIdsRequired: tVal('taskIdsRequired'),
    deliveryNoteMax: tVal('deliveryNoteMax'),
    cancellationReasonMin: tVal('cancellationReasonMin'),
    cancellationReasonMax: tVal('cancellationReasonMax'),
  });

  const form = useForm<UpsertEventTaskInput>({
    resolver: zodResolver(schema),
    defaultValues: {
      eventId,
      taskId: null,
      title: '',
      description: '',
      dueAt: null,
      bookingId: null,
      assignedToProfileId: null,
      isVisibleToHost: true,
      status: 'todo',
    },
  });

  const watchedBookingId = useWatch({
    control: form.control,
    name: 'bookingId',
  });
  const watchedVisibleToHost = useWatch({
    control: form.control,
    name: 'isVisibleToHost',
  });
  const watchedAssignedTo = useWatch({
    control: form.control,
    name: 'assignedToProfileId',
  });
  const watchedStatus = useWatch({
    control: form.control,
    name: 'status',
  });

  const filteredAssignees = useMemo(() => {
    return assignees.filter(
      (a) => a.role === 'company' || (watchedBookingId && a.bookingId === watchedBookingId)
    );
  }, [assignees, watchedBookingId]);

  function openCreateDialog() {
    setEditingTask(null);
    setFormError(null);
    setDueDateStr('');
    setDueTimeStr('18:00');
    form.reset({
      eventId,
      taskId: null,
      title: '',
      description: '',
      dueAt: null,
      bookingId: null,
      assignedToProfileId: null,
      isVisibleToHost: true,
      status: 'todo',
    });
    setDialogOpen(true);
  }

  function openEditDialog(task: EventTaskItem) {
    setEditingTask(task);
    setFormError(null);
    if (task.dueAt) {
      const parts = isoToDhakaDateTimeParts(task.dueAt);
      setDueDateStr(parts?.date ?? '');
      setDueTimeStr(parts?.time ?? '18:00');
    } else {
      setDueDateStr('');
      setDueTimeStr('18:00');
    }
    form.reset({
      eventId,
      taskId: task.id,
      title: task.title,
      description: task.description ?? '',
      dueAt: task.dueAt,
      bookingId: task.bookingId,
      assignedToProfileId: task.assignedToProfileId,
      isVisibleToHost: task.isVisibleToHost,
      status: task.status,
    });
    setDialogOpen(true);
  }

  async function handleSaveTask(values: UpsertEventTaskInput) {
    setFormError(null);
    const computedDueAt = dueDateStr
      ? dhakaLocalDateTimeToIso(dueDateStr, dueTimeStr || '18:00')
      : null;

    if (dueDateStr && !computedDueAt) {
      setFormError(tVal('dueAtInvalid'));
      return;
    }

    setIsPending(true);
    try {
      const payload: UpsertEventTaskInput = {
        ...values,
        dueAt: computedDueAt,
        bookingId: values.bookingId || null,
        assignedToProfileId: values.assignedToProfileId || null,
      };
      const result = await upsertEventTask(payload);
      if (!result.success) {
        setFormError(result.error.message);
        toast.error(result.error.message);
        return;
      }

      toast.success(editingTask ? t('updatedToast') : t('createdToast'));
      setDialogOpen(false);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  async function handleMove(taskId: string, direction: -1 | 1) {
    const idx = activeTasks.findIndex((item) => item.id === taskId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= activeTasks.length) {
      return;
    }

    const reordered = [...activeTasks];
    const [moved] = reordered.splice(idx, 1);
    if (!moved) return;
    reordered.splice(targetIdx, 0, moved);

    const orderedIds = [
      ...reordered.map((item) => item.id),
      ...cancelledTasks.map((item) => item.id),
    ];

    const previousTasks = tasks;
    const orderMap = new Map(orderedIds.map((id, pos) => [id, pos]));
    setTasks((prev) =>
      prev.map((item) => ({
        ...item,
        displayOrder: orderMap.get(item.id) ?? item.displayOrder,
      }))
    );

    const result = await reorderEventTasks({
      eventId,
      taskIds: orderedIds,
    });

    if (!result.success) {
      setTasks(previousTasks);
      toast.error(result.error.message);
      return;
    }

    toast.success(t('reorderedToast'));
    router.refresh();
  }

  async function handleSoftCancel(taskId: string) {
    setIsPending(true);
    try {
      const result = await setTaskStatus({
        taskId,
        status: 'cancelled',
        note: null,
      });
      if (!result.success) {
        toast.error(result.error.message);
        return;
      }
      setTasks((prev) =>
        prev.map((item) =>
          item.id === taskId ? { ...item, status: 'cancelled' } : item
        )
      );
      toast.success(t('cancelledToast'));
      router.refresh();
    } finally {
      setIsPending(false);
    }
  }

  function handleLocalStatusUpdate(taskId: string, nextStatus: TaskStatus) {
    setTasks((prev) =>
      prev.map((item) =>
        item.id === taskId ? { ...item, status: nextStatus } : item
      )
    );
  }

  return (
    <div data-testid="checklist-builder" className="space-y-6">
      {/* Dual Progress Summary */}
      <Card className="border-border bg-card shadow-xs">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-bold sm:text-lg">
              {t('title')}
            </CardTitle>
            <CardDescription>
              {t('subtitle', {
                active: fmt(activeTasks.length),
                limit: fmt(MAX_EVENT_TASKS),
              })}
            </CardDescription>
          </div>

          {canEdit && (
            <Button
              type="button"
              disabled={isPending || activeTasks.length >= MAX_EVENT_TASKS}
              onClick={openCreateDialog}
              data-testid="add-task-btn"
              className="min-h-11 w-full gap-1.5 px-4 font-semibold sm:w-auto"
            >
              <PlusIcon className="size-4" />
              <span>{t('addTaskButton')}</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-muted/30 p-3.5">
            <ProgressBar
              doneCount={allProgress.doneCount}
              totalCount={allProgress.totalCount}
              percentage={allProgress.percentage}
              label={t('allTasksProgressLabel')}
              testId="company-all-tasks-progress"
            />
          </div>
          <div className="rounded-xl border border-border bg-muted/30 p-3.5">
            <ProgressBar
              doneCount={hostVisibleProgress.doneCount}
              totalCount={hostVisibleProgress.totalCount}
              percentage={hostVisibleProgress.percentage}
              label={t('hostVisibleProgressLabel')}
              testId="company-host-visible-progress"
            />
          </div>
        </CardContent>
      </Card>

      {/* Active Tasks List */}
      {activeTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-foreground">
              {t('emptyTitle')}
            </h3>
            <p className="max-w-md text-xs text-muted-foreground sm:text-sm">
              {t('emptyBody')}
            </p>
          </div>
          {canEdit && (
            <Button
              type="button"
              onClick={openCreateDialog}
              className="min-h-11 gap-1.5 px-5 font-semibold"
            >
              <PlusIcon className="size-4" />
              <span>{t('addTaskButton')}</span>
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {activeTasks.map((task, idx) => (
            <Card
              key={task.id}
              data-testid={`task-row-${task.id}`}
              className="border-border bg-card shadow-xs"
            >
              <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <TaskStatusBadge status={task.status} />
                    <Badge
                      variant={task.isVisibleToHost ? 'outline' : 'secondary'}
                      className="gap-1 text-[11px]"
                    >
                      {task.isVisibleToHost ? (
                        <EyeIcon className="size-3 text-primary" />
                      ) : (
                        <EyeOffIcon className="size-3" />
                      )}
                      <span>
                        {task.isVisibleToHost
                          ? t('visibleToHostBadge')
                          : t('internalOnlyBadge')}
                      </span>
                    </Badge>
                    {task.bookingReference && (
                      <Badge variant="outline" className="gap-1 font-mono text-[11px]">
                        <Link2Icon className="size-3 text-primary" />
                        <span>
                          {task.bookingReference}
                          {task.bookingVendorName
                            ? ` · ${task.bookingVendorName}`
                            : ''}
                        </span>
                      </Badge>
                    )}
                  </div>

                  <p className="text-sm font-bold text-foreground sm:text-base">
                    {task.title}
                  </p>

                  {task.description && (
                    <p className="whitespace-pre-line text-xs text-muted-foreground sm:text-sm">
                      {task.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {task.dueAt && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <CalendarClockIcon className="size-3.5 text-primary" />
                        <span>{formatDhakaDateTime(task.dueAt, locale)}</span>
                      </span>
                    )}
                    {task.assignedToLabel && (
                      <span className="inline-flex items-center gap-1">
                        <UserIcon className="size-3.5 text-primary" />
                        <span>{task.assignedToLabel}</span>
                      </span>
                    )}
                  </div>
                </div>

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    <TaskStatusControl
                      taskId={task.id}
                      currentStatus={task.status}
                      role="company"
                      disabled={isPending}
                      onStatusUpdated={(next) =>
                        handleLocalStatusUpdate(task.id, next)
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t('moveUpAria')}
                      disabled={isPending || idx === 0}
                      onClick={() => handleMove(task.id, -1)}
                      data-testid={`task-move-up-${task.id}`}
                      className="size-11"
                    >
                      <ArrowUpIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t('moveDownAria')}
                      disabled={isPending || idx === activeTasks.length - 1}
                      onClick={() => handleMove(task.id, 1)}
                      data-testid={`task-move-down-${task.id}`}
                      className="size-11"
                    >
                      <ArrowDownIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t('editTaskAria')}
                      disabled={isPending}
                      onClick={() => openEditDialog(task)}
                      data-testid={`task-edit-${task.id}`}
                      className="size-11"
                    >
                      <PencilIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('cancelTaskAria')}
                      disabled={isPending}
                      onClick={() => handleSoftCancel(task.id)}
                      data-testid={`task-cancel-${task.id}`}
                      className="size-11 text-destructive hover:bg-destructive/10"
                    >
                      <Trash2Icon className="size-4" />
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Collapsed Cancelled Tasks */}
      {cancelledTasks.length > 0 && (
        <div className="rounded-xl border border-border bg-muted/20 p-3.5">
          <button
            type="button"
            onClick={() => setShowCancelled((prev) => !prev)}
            data-testid="toggle-cancelled-tasks"
            className="flex min-h-11 w-full items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground sm:text-sm"
          >
            <span>
              {t('cancelledTasksToggle', { count: fmt(cancelledTasks.length) })}
            </span>
            <ChevronDownIcon
              className={`size-4 transition-transform ${showCancelled ? 'rotate-180' : ''}`}
            />
          </button>

          {showCancelled && (
            <div className="mt-3 space-y-2 border-t border-border pt-3">
              {cancelledTasks.map((task) => (
                <div
                  key={task.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-xs text-muted-foreground"
                >
                  <span className="line-through">{task.title}</span>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isPending || activeTasks.length >= MAX_EVENT_TASKS}
                      onClick={() => openEditDialog(task)}
                      className="min-h-11 text-xs"
                    >
                      {t('restoreOrEditButton')}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Task Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingTask ? t('editDialogTitle') : t('createDialogTitle')}
            </DialogTitle>
            <DialogDescription>{t('dialogDesc')}</DialogDescription>
          </DialogHeader>

          {formError && (
            <Alert variant="destructive" data-testid="task-form-error">
              <AlertTriangleIcon className="size-4" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <form
            onSubmit={form.handleSubmit(handleSaveTask)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="task-title-input">{t('form.titleLabel')}</Label>
              <Input
                id="task-title-input"
                data-testid="task-title-input"
                placeholder={t('form.titlePlaceholder')}
                {...form.register('title')}
              />
              {form.formState.errors.title && (
                <p className="text-xs font-medium text-destructive">
                  {form.formState.errors.title.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-desc-input">
                {t('form.descriptionLabel')}
              </Label>
              <Textarea
                id="task-desc-input"
                rows={3}
                data-testid="task-description-input"
                placeholder={t('form.descriptionPlaceholder')}
                {...form.register('description')}
              />
              {form.formState.errors.description && (
                <p className="text-xs font-medium text-destructive">
                  {form.formState.errors.description.message}
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="task-due-date">{t('form.dueDateLabel')}</Label>
                <Input
                  id="task-due-date"
                  type="date"
                  data-testid="task-due-date-input"
                  value={dueDateStr}
                  onChange={(e) => setDueDateStr(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-due-time">{t('form.dueTimeLabel')}</Label>
                <Input
                  id="task-due-time"
                  type="time"
                  data-testid="task-due-time-input"
                  disabled={!dueDateStr}
                  value={dueTimeStr}
                  onChange={(e) => setDueTimeStr(e.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="task-booking-select">
                  {t('form.bookingLabel')}
                </Label>
                <select
                  id="task-booking-select"
                  data-testid="task-booking-select"
                  value={watchedBookingId ?? ''}
                  onChange={(e) => {
                    const nextBookingId = e.target.value || null;
                    form.setValue('bookingId', nextBookingId);
                    if (!nextBookingId) {
                      const currentAssignee = form.getValues(
                        'assignedToProfileId'
                      );
                      const isCompanyAssignee = assignees.some(
                        (a) =>
                          a.role === 'company' &&
                          a.profileId === currentAssignee
                      );
                      if (!isCompanyAssignee) {
                        form.setValue('assignedToProfileId', null);
                      }
                    }
                  }}
                  className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <option value="">{t('form.noBookingOption')}</option>
                  {nonCancelledBookings.map((bk) => (
                    <option key={bk.id} value={bk.id}>
                      {bk.bookingReference} · {bk.vendor?.businessName ?? bk.rfqTitle}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="task-assignee-select">
                  {t('form.assigneeLabel')}
                </Label>
                <select
                  id="task-assignee-select"
                  data-testid="task-assignee-select"
                  value={watchedAssignedTo ?? ''}
                  onChange={(e) =>
                    form.setValue(
                      'assignedToProfileId',
                      e.target.value || null
                    )
                  }
                  className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <option value="">{t('form.unassignedOption')}</option>
                  {filteredAssignees.map((a) => (
                    <option key={a.profileId} value={a.profileId}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-status-form-select">
                {t('form.statusLabel')}
              </Label>
              <select
                id="task-status-form-select"
                data-testid="task-form-status-select"
                value={watchedStatus}
                onChange={(e) =>
                  form.setValue('status', e.target.value as TaskStatus)
                }
                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {TASK_STATUS_VALUES.map((st) => (
                  <option key={st} value={st}>
                    {tStatus(st)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
              <div className="space-y-0.5">
                <Label
                  htmlFor="task-visible-host-switch"
                  className="text-sm font-semibold text-foreground"
                >
                  {t('form.visibleToHostLabel')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {watchedVisibleToHost
                    ? t('form.visibleToHostHintOn')
                    : t('form.visibleToHostHintOff')}
                </p>
              </div>
              <Switch
                id="task-visible-host-switch"
                data-testid="task-visible-to-host-switch"
                checked={watchedVisibleToHost ?? true}
                onCheckedChange={(checked) =>
                  form.setValue('isVisibleToHost', checked)
                }
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={isPending}
                onClick={() => setDialogOpen(false)}
                className="min-h-11"
              >
                {t('form.cancelButton')}
              </Button>
              <Button
                type="submit"
                disabled={isPending}
                data-testid="save-task-btn"
                className="min-h-11 font-semibold"
              >
                {isPending ? t('form.savingButton') : t('form.saveButton')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
