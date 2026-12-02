import { BaseLink } from "@/components/BaseLink";

export function AppBrandHeader() {
  return (
    <BaseLink href="/" className="flex items-center gap-3 shrink-0 hover:opacity-90 transition-opacity">
      <div
        className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-soft"
        aria-hidden
      >
        <svg viewBox="0 0 24 24" className="w-6 h-6 text-primary-foreground" fill="currentColor">
          <path d="M6 5h4v14H6V5zm8 0h4v9h-4V5z" opacity="0.95" />
          <path d="M4 4h6v2H4V4zm10 0h6v2h-6V4z" opacity="0.75" />
        </svg>
      </div>
      <span className="font-display font-bold text-xl text-foreground tracking-tight">
        Al-Khwarizmi
      </span>
    </BaseLink>
  );
}
