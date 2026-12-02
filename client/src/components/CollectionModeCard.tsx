import { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface CollectionModeCardProps {
  icon: LucideIcon;
  title: string;
  description: string;
  selected: boolean;
  onClick: () => void;
}

export function CollectionModeCard({
  icon: Icon,
  title,
  description,
  selected,
  onClick,
}: CollectionModeCardProps) {
  return (
    <div
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onClick();
      }}
      className={cn(
        "group relative p-6 rounded-2xl border-2 cursor-pointer transition-all duration-200",
        selected
          ? "border-primary bg-brand-mint/40 shadow-card ring-1 ring-primary/20"
          : "border-border bg-card hover:border-primary/35 hover:shadow-soft",
      )}
    >
      {selected && (
        <div className="absolute top-4 right-4 w-5 h-5 rounded-full border-2 border-primary bg-primary flex items-center justify-center animate-in zoom-in duration-200">
          <div className="w-2 h-2 rounded-full bg-primary-foreground" />
        </div>
      )}

      <div
        className={cn(
          "w-12 h-12 rounded-xl flex items-center justify-center mb-4 transition-colors",
          selected
            ? "bg-primary text-primary-foreground"
            : "bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary",
        )}
      >
        <Icon className="w-6 h-6" />
      </div>

      <h3
        className={cn(
          "text-lg font-bold mb-2",
          selected ? "text-primary" : "text-foreground",
        )}
      >
        {title}
      </h3>

      <p className="text-sm text-muted-foreground leading-relaxed">{description}</p>
    </div>
  );
}
