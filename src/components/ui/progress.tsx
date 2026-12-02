import * as React from 'react';
import { cn } from 'cn';

interface ProgressProps extends React.ComponentProps<'div'> {
  value: number;
  max?: number;
  indicatorClassName?: string;
}

function Progress({
  className,
  indicatorClassName,
  value,
  max = 100,
  ...props
}: ProgressProps) {
  const safeMax = max > 0 ? max : 100;
  const clamped = Math.min(100, Math.max(0, (value / safeMax) * 100));

  return (
    <div
      data-slot="progress"
      role="progressbar"
      aria-valuenow={Math.min(Math.max(0, value), safeMax)}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      className={cn(
        'relative h-2.5 w-full overflow-hidden rounded-full bg-muted',
        className
      )}
      {...props}
    >
      <div
        data-slot="progress-indicator"
        className={cn(
          'h-full rounded-full bg-primary transition-all duration-300',
          indicatorClassName
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export { Progress };
