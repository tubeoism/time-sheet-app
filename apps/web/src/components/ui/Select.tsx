import type { SelectHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export default function Select({ label, className, id, children, ...props }: SelectProps) {
  const selectId = id ?? props.name;
  return (
    <div>
      {label && (
        <label htmlFor={selectId} className="block text-xs font-medium text-gray-500 mb-1">
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={cn(
          'block w-full text-sm border-gray-300 rounded-md shadow-sm',
          'focus:ring-blue-500 focus:border-blue-500',
          className
        )}
        {...props}
      >
        {children}
      </select>
    </div>
  );
}
