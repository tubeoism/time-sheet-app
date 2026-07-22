import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export type BadgeColor = 'gray' | 'green' | 'red' | 'yellow' | 'blue';

const colorClasses: Record<BadgeColor, string> = {
  gray: 'bg-gray-100 text-gray-800',
  green: 'bg-green-100 text-green-800',
  red: 'bg-red-100 text-red-800',
  yellow: 'bg-yellow-100 text-yellow-800',
  blue: 'bg-blue-100 text-blue-800',
};

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  color?: BadgeColor;
}

export default function Badge({ color = 'gray', className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium',
        colorClasses[color],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
