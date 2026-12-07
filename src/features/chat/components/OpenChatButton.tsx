'use client';

import { MessageSquareIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface OpenChatButtonProps {
  conversationId: string;
  variant?: 'default' | 'outline' | 'secondary' | 'ghost';
  size?: 'default' | 'sm';
  className?: string;
  testId?: string;
}

export function OpenChatButton({
  conversationId,
  variant = 'outline',
  size = 'sm',
  className,
  testId = 'open-chat-btn',
}: OpenChatButtonProps) {
  const t = useTranslations('chat');

  return (
    <Link
      href={`/messages/${conversationId}`}
      data-testid={testId}
      className={cn(
        buttonVariants({ variant, size }),
        'min-h-11 gap-1.5 px-3 text-xs font-semibold sm:text-sm',
        className
      )}
    >
      <MessageSquareIcon className="size-4 shrink-0" />
      <span>{t('openChatCta')}</span>
    </Link>
  );
}
