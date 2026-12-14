import { useLang } from '../lib/i18n';
import { cn } from '../lib/cn';

/** VI | EN switch; the choice is kept in this browser. */
export default function LangToggle({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  const item = (value: 'vi' | 'en', label: string) => (
    <button
      type="button"
      onClick={() => setLang(value)}
      aria-pressed={lang === value}
      className={cn('px-2 py-0.5 rounded', lang === value ? 'bg-blue-600 text-white' : 'text-gray-600 hover:text-gray-800')}
    >
      {label}
    </button>
  );
  return (
    <div className={cn('flex items-center gap-1 text-xs font-medium border border-gray-200 rounded-md p-0.5', className)} aria-label="Language">
      {item('vi', 'VI')}
      {item('en', 'EN')}
    </div>
  );
}
