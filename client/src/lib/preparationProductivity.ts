import type { z } from "zod";
import type { preparationWorkloadSchema } from "@shared/routes";

type PreparationWorkload = z.infer<typeof preparationWorkloadSchema>;

export function surveyComplexity(workload: PreparationWorkload) {
  if (workload.planned_fields >= 40 || workload.entity_levels >= 3 || workload.planned_rules >= 5 ||
      workload.option_entries >= 80 || workload.requirements >= 12 || workload.indicators >= 8 ||
      workload.review_findings >= 5) return "high";
  if (workload.planned_fields >= 12 || workload.sections >= 4 || workload.entity_levels >= 2 ||
      workload.planned_rules > 0 || workload.option_entries >= 24 || workload.requirements >= 4 ||
      workload.indicators >= 3 || workload.review_findings > 0 || workload.attachment_used) return "moderate";
  return "low";
}

type Minutes = { low: number; high: number };
export function preparationSavings(traditional?: Minutes, assisted?: Minutes) {
  if (!traditional || !assisted) return;
  return { low: traditional.low - assisted.high, high: traditional.high - assisted.low };
}
