import { pgTable, text, serial, integer, boolean, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export * from "./models/chat";

// === TABLE DEFINITIONS ===
export const surveys = pgTable("surveys", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  language: text("language", { enum: ["English", "Arabic", "Bilingual"] }).notNull().default("English"),
  collectionMode: text("collection_mode", { enum: ["field", "web"] }).notNull().default("web"),
  status: text("status", { enum: ["draft", "active", "completed"] }).notNull().default("draft"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Store the generated structure as JSON
  // Title and text fields can be strings (backward compatible) or bilingual objects {"en": "...", "ar": "..."}
  structure: jsonb("structure").$type<{
    sections: {
      title: string | { en?: string; ar?: string };
      questions: {
        text: string | { en?: string; ar?: string };
        type: string;
        options?: Array<string | { en?: string; ar?: string }>;
        // Metadata fields from planner API
        spec_id?: string;
        required?: boolean;
        validation?: any;
        skip_logic?: any;
        scale?: any;
      }[];
    }[];
  }>(),
});

// === BASE SCHEMAS ===
export const insertSurveySchema = createInsertSchema(surveys).omit({ 
  id: true, 
  createdAt: true, 
  updatedAt: true,
  structure: true // Structure is usually generated or updated separately
});

// === EXPLICIT API CONTRACT TYPES ===
export type Survey = typeof surveys.$inferSelect;
export type InsertSurvey = z.infer<typeof insertSurveySchema>;

export type CreateSurveyRequest = InsertSurvey;
export type UpdateSurveyRequest = Partial<InsertSurvey> & {
  structure?: Survey['structure'];
};

export const generationMemoryDecisionSchema = z.object({
  prompt_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  confirmed_suggestions: z.array(z.object({
    kind: z.enum(["preference", "constraint"]),
    category: z.enum([
      "tone", "question_length", "rating_scale", "demographics_placement",
      "open_ended_density", "question_type_mix", "max_pages",
      "forbidden_question_types", "required_demographics", "must_include_questions",
    ]),
    value: z.union([
      z.string(),
      z.number(),
      z.array(z.string()),
      z.array(z.object({
        intent: z.string().trim().min(1).max(240),
        answer_format: z.literal("yes_no"),
        response_required: z.boolean(),
      })).min(1).max(3),
    ]),
    scope_type: z.enum(["global", "scoped"]),
    scope_label: z.string().max(80).nullable(),
  })).max(6),
});

// AI Generation types
export const generateSurveySchema = z.object({
  srv_id: z.number().int().positive().optional(),
  user_id: z.number().int().positive().optional(),
  prompt: z.string().min(10),
  numQuestions: z.number().min(1).max(20).default(5),
  numPages: z.number().min(1).max(5).default(1),
  language: z.enum(["English", "Arabic", "Bilingual"]).default("English"),
  title: z.string().optional(), // Survey title/name for external backend
  type: z.string().optional(), // Survey type for external backend
  model: z.enum(["gpt-5.4-mini", "gpt-5-mini", "gpt-5.1-codex-mini", "gpt-5.3-codex", "qwen3:32b", "gpt-oss:20b"]).optional(), // LLM model selection
  selected_memory_ids: z.array(z.string().uuid()).max(6).optional(),
  memory_preflight: z.boolean().optional(),
  memory_decision: generationMemoryDecisionSchema.optional(),
  generation_request_id: z.string().uuid().optional(),
});

export type GenerateSurveyRequest = z.infer<typeof generateSurveySchema>;

// Bilingual text type - can be string (backward compatible) or bilingual object
export type BilingualText = string | { en: string; ar: string };

export type GeneratedQuestion = {
  text: BilingualText;
  type: "rating" | "text" | "choice";
  options?: BilingualText[];
};

export type GeneratedSection = {
  title: BilingualText;
  questions: GeneratedQuestion[];
};

export type GeneratedSurveyResponse = {
  sections: GeneratedSection[];
  suggestedName?: BilingualText;
};
