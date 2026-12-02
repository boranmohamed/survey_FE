import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

interface Step {
  id: string;
  label: string;
  isCompleted: boolean;
  isActive: boolean;
}

interface StepperProps {
  steps: Step[];
  language?: "ar" | "en";
  onStepClick?: (stepId: string) => void;
}

export function Stepper({ steps, onStepClick, language }: StepperProps) {
  return (
    <div className="relative w-full" lang={language} dir={language === "ar" ? "rtl" : language === "en" ? "ltr" : undefined}>
      <div className="absolute top-[1.125rem] left-8 right-8 h-px bg-border hidden md:block" aria-hidden />

      <div className="flex flex-wrap md:flex-nowrap justify-between gap-y-6 gap-x-2">
        {steps.map((step, index) => (
          <div
            key={step.id}
            className={cn(
              "flex flex-col items-center relative flex-1 min-w-[4.5rem] cursor-pointer group",
              !onStepClick && "cursor-default",
            )}
            onClick={() => onStepClick?.(step.id)}
          >
            {step.isActive && (
              <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-[calc(100%+0.5rem)] max-w-[9rem] h-11 bg-brand-mint/55 rounded-full -z-10" />
            )}

            <div
              className={cn(
                "w-9 h-9 rounded-full flex items-center justify-center border-2 transition-all duration-300 bg-card relative z-10 text-sm font-bold",
                step.isActive
                  ? "border-primary bg-primary text-primary-foreground shadow-md shadow-primary/25"
                  : step.isCompleted
                    ? "border-brand-olive bg-brand-olive/15 text-brand-olive"
                    : "border-border text-muted-foreground group-hover:border-primary/40",
              )}
            >
              {step.isCompleted ? <Check className="w-4 h-4" /> : <span>{index + 1}</span>}
            </div>

            <span
              className={cn(
                "mt-2 text-[11px] md:text-xs font-medium text-center leading-tight px-1 transition-colors",
                step.isActive ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {language !== "ar" && <span className="hidden lg:inline">Step {index + 1}: </span>}
              {step.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
