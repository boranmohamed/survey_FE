import type {
  ModuleApprovalEntry,
  PlanPage,
  SurveyPlanResponse,
} from "@shared/routes";
import { getText, type UserLanguage } from "./bilingual";

export type ModuleApprovalStatus = ModuleApprovalEntry["status"];

/** Page-like rows that carry backend module membership via entity_level. */
export type ModuleScopePage = {
  id?: string;
  title?: string | { en?: string; ar?: string };
  name?: string | { en?: string; ar?: string };
  entity_level?: string;
};

/** Plan fields used for staged review (avoids requiring computed Plan totals). */
export type StagedPlanFields = {
  review_stages?: boolean;
  generation_stage?: string;
  module_approvals?: Record<string, ModuleApprovalEntry>;
  pages?: PlanPage[];
  language?: string;
};

/** Canonical census module display names (aligned with backend CENSUS_MODULES). */
const MODULE_DISPLAY_NAMES: Record<string, { en: string; ar: string }> = {
  building: { en: "Building", ar: "المبنى" },
  dwelling: { en: "Dwelling", ar: "المسكن" },
  household: { en: "Household", ar: "الأسرة" },
  person: { en: "Person", ar: "الفرد" },
  digital_society: { en: "Digital society", ar: "المجتمع الرقمي" },
};

export type StagedStructureMeta = {
  review_stages: boolean;
  generation_stage?: string;
  module_approvals?: Record<string, ModuleApprovalEntry>;
};

export function isStagedPlan(plan: StagedPlanFields | null | undefined): boolean {
  return plan?.review_stages === true;
}

export function isStagedSurveyPlanResponse(
  response: SurveyPlanResponse | null | undefined,
): boolean {
  const plan = response?.plan ?? (response as any)?.data?.plan;
  return isStagedPlan(plan);
}

export function stagedMetaStorageKey(surveyId: string | number): string {
  return `survey_${surveyId}_staged_meta`;
}

export function saveStagedMeta(surveyId: string | number, meta: StagedStructureMeta): void {
  try {
    localStorage.setItem(stagedMetaStorageKey(surveyId), JSON.stringify(meta));
  } catch {
    // ignore quota / private mode
  }
}

export function loadStagedMeta(surveyId: string | number): StagedStructureMeta | null {
  try {
    const raw = localStorage.getItem(stagedMetaStorageKey(surveyId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as StagedStructureMeta;
  } catch {
    return null;
  }
}

export function moduleApprovalForSection(
  moduleApprovals: Record<string, ModuleApprovalEntry> | undefined,
  moduleId: string | undefined,
): ModuleApprovalEntry | undefined {
  if (!moduleApprovals || !moduleId) return undefined;
  return moduleApprovals[moduleId];
}

/**
 * Backend generate/approve membership: pages whose entity_level equals module_id.
 * Do not infer membership from display titles.
 */
export function pagesForModuleId(
  pages: ModuleScopePage[] | undefined,
  moduleId: string | undefined,
): ModuleScopePage[] {
  if (!pages?.length || !moduleId) return [];
  return pages.filter((page) => page.entity_level === moduleId);
}

export function localizedModuleName(
  moduleId: string | undefined,
  lang: UserLanguage = "en",
): string {
  if (!moduleId) return "";
  const known = MODULE_DISPLAY_NAMES[moduleId];
  if (known) return getText(known, lang);
  return moduleId
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Localized titles for pages in the module, preserving plan order. */
export function includedPageTitles(
  pages: ModuleScopePage[],
  lang: UserLanguage = "en",
): string[] {
  return pages.map((page, idx) => {
    const title = getText(page.title ?? page.name, lang).trim();
    return title || `Page ${idx + 1}`;
  });
}

export function moduleGenerateLabel(
  moduleId: string | undefined,
  memberCount: number,
  lang: UserLanguage = "en",
): string {
  if (memberCount > 1) {
    const name = localizedModuleName(moduleId, lang);
    return lang === "ar" ? `إنشاء أسئلة لـ ${name}` : `Generate questions for ${name}`;
  }
  return lang === "ar" ? "إنشاء الأسئلة" : "Generate questions";
}

export function moduleApproveLabel(
  moduleId: string | undefined,
  memberCount: number,
  lang: UserLanguage = "en",
): string {
  if (memberCount > 1) {
    const name = localizedModuleName(moduleId, lang);
    return lang === "ar" ? `اعتماد ${name}` : `Approve ${name}`;
  }
  return lang === "ar" ? "اعتماد القسم" : "Approve section";
}

export function moduleStatusLabel(
  status: ModuleApprovalStatus | undefined,
  lang: UserLanguage = "en",
): string {
  if (lang === "ar") {
    switch (status) {
      case "approved":
        return "معتمد";
      case "invalidated":
        return "يحتاج مراجعة";
      case "pending":
      default:
        return "قيد الانتظار";
    }
  }
  switch (status) {
    case "approved":
      return "Approved";
    case "invalidated":
      return "Needs review";
    case "pending":
    default:
      return "Pending";
  }
}

/** Scope summary shown beside Generate / Approve before the user acts. */
export function moduleActionScope(
  pages: ModuleScopePage[] | undefined,
  moduleId: string | undefined,
  lang: UserLanguage = "en",
): {
  moduleId: string;
  moduleName: string;
  members: ModuleScopePage[];
  includedTitles: string[];
  generateLabel: string;
  approveLabel: string;
} | null {
  if (!moduleId) return null;
  const members = pagesForModuleId(pages, moduleId);
  return {
    moduleId,
    moduleName: localizedModuleName(moduleId, lang),
    members,
    includedTitles: includedPageTitles(members, lang),
    generateLabel: moduleGenerateLabel(moduleId, members.length, lang),
    approveLabel: moduleApproveLabel(moduleId, members.length, lang),
  };
}

/**
 * Map approved structure plan pages into Builder sections (no generated questions yet).
 * Preserves entity_level (module id) and page id for generate/approve.
 */
export function mapPlanPagesToStagedSections(
  pages: PlanPage[],
  _userLang: "en" | "ar" = "en",
): Array<{
  id?: string;
  title: string | { en?: string; ar?: string };
  entity_level?: string;
  questions: any[];
}> {
  // Structure-only: empty questions until module generate-questions runs.
  return pages.map((page, idx) => ({
    id: page.id,
    title: page.title ?? page.name ?? `Section ${idx + 1}`,
    entity_level: page.entity_level,
    questions: [] as any[],
  }));
}

export function stagedMetaFromPlan(plan: StagedPlanFields): StagedStructureMeta {
  return {
    review_stages: plan.review_stages === true,
    generation_stage: plan.generation_stage,
    module_approvals: plan.module_approvals,
  };
}

/** Reconcile rendered content by stable page ID, retaining ungenerated sections. */
export function mergeStagedStructure(structure: any, plan: StagedPlanFields): any {
  const sections = Array.isArray(structure?.sections) ? structure.sections : [];
  return {
    ...structure,
    ...stagedMetaFromPlan(plan),
    sections: (plan.pages ?? []).map((page, idx) => {
      const rendered = sections.find((section: any) => section.id === page.id);
      return {
        ...rendered,
        id: page.id,
        title: page.title ?? page.name ?? rendered?.title ?? `Section ${idx + 1}`,
        entity_level: page.entity_level,
        questions: rendered?.questions ?? [],
      };
    }),
  };
}
