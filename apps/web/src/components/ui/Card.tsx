import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export default function Card({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('bg-white overflow-hidden shadow rounded-lg', className)} {...props}>
      <div className="px-4 py-5 sm:p-6">{children}</div>
    </div>
  );
}
