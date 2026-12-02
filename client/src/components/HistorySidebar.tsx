import { ChevronRight, Clock, MoreVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { useSurveys } from "@/hooks/use-surveys";
import { getText } from "@/lib/bilingual";

interface HistorySidebarProps {
  isOpen: boolean;
  onToggle: () => void;
}

export function HistorySidebar({ isOpen, onToggle }: HistorySidebarProps) {
  const { data: surveys } = useSurveys();

  return (
    <div
      className={cn(
        "fixed right-0 top-0 h-full bg-sidebar border-l border-sidebar-border shadow-card transition-all duration-300 z-50 flex flex-col",
        isOpen ? "w-80" : "w-12",
      )}
    >
      <button
        onClick={onToggle}
        className="absolute -left-3 top-20 bg-card border border-border rounded-full p-1.5 shadow-soft hover:text-primary hover:border-primary/30 transition-colors"
        type="button"
        aria-label={isOpen ? "Collapse history" : "Expand history"}
      >
        <ChevronRight
          className={cn("w-4 h-4 transition-transform", isOpen ? "rotate-0" : "rotate-180")}
        />
      </button>

      <div
        className={cn(
          "p-6 border-b border-sidebar-border flex items-center justify-between",
          !isOpen && "hidden",
        )}
      >
        <h3 className="font-display font-bold text-lg text-foreground flex items-center gap-2">
          <Clock className="w-5 h-5 text-primary" />
          Survey history
        </h3>
      </div>

      <div className="flex-1 overflow-y-auto">
        {isOpen ? (
          <div className="p-4 space-y-2">
            {surveys?.map((survey) => (
              <div
                key={survey.id}
                className="group p-4 rounded-xl border border-transparent hover:border-border hover:bg-card hover:shadow-soft transition-all cursor-pointer"
              >
                <div className="flex justify-between items-start mb-2">
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-brand-mint/60 text-brand-navy">
                    V{survey.id}
                  </span>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    aria-label="More options"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
                <h4 className="font-semibold text-foreground mb-1 line-clamp-2">
                  {getText(survey.name as any, "en")}
                </h4>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock className="w-3 h-3" />
                  {survey.createdAt
                    ? format(new Date(survey.createdAt), "MMM d, h:mm a")
                    : "Unknown"}
                </div>
              </div>
            ))}

            {(!surveys || surveys.length === 0) && (
              <div className="text-center py-10 text-muted-foreground text-sm">
                No history yet
              </div>
            )}
          </div>
        ) : (
          <div className="py-6 flex flex-col items-center gap-4">
            <Clock className="w-5 h-5 text-muted-foreground" />
            <div className="w-8 h-px bg-border" />
            {surveys?.slice(0, 5).map((s) => (
              <div
                key={s.id}
                className="w-8 h-8 rounded-full bg-muted flex items-center justify-center text-xs font-medium text-muted-foreground hover:bg-primary hover:text-primary-foreground cursor-pointer transition-colors"
                title={getText(s.name as any, "en")}
              >
                {s.id}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
