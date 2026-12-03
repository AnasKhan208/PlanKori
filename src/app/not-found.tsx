import { CompassIcon } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';

export default async function GlobalNotFound() {
  const tSystem = await getTranslations('system');
  const tCommon = await getTranslations('common');

  return (
    <main className="flex min-h-[80vh] items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md border-border text-center shadow-sm">
        <CardHeader className="items-center space-y-3">
          <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <CompassIcon className="size-6" />
          </div>
          <CardTitle className="text-xl font-bold">
            <h1>{tSystem('notFoundTitle')}</h1>
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed">
            {tSystem('notFoundBody')}
          </CardDescription>
        </CardHeader>
        <CardFooter className="justify-center">
          <Link
            href="/"
            className={cn(
              buttonVariants({ variant: 'default' }),
              'min-h-11 px-5 text-sm font-semibold'
            )}
          >
            {tCommon('backHome')}
          </Link>
        </CardFooter>
      </Card>
    </main>
  );
}
