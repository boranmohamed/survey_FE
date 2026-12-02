import { Globe, Link as LinkIcon, Shield, Sparkles, Target } from "lucide-react";

const tips = [
  {
    icon: Target,
    title: "Survey type",
    description:
      "Choose a category that matches your domain so the AI suggests relevant questions and structure.",
  },
  {
    icon: Globe,
    title: "Language",
    description:
      "Pick English, Arabic, or bilingual output. You can refine wording later in the editor.",
  },
  {
    icon: LinkIcon,
    title: "Collection method",
    description:
      "Field mode suits tablets and offline agents; web link works for email, social, or QR distribution.",
  },
  {
    icon: Shield,
    title: "Secure by design",
    description:
      "Your configuration is used only to generate this survey run. Sensitive data stays in your environment.",
  },
] as const;

export function ConfigAssistantPanel() {
  return (
    <aside className="surface-panel p-6 h-fit lg:sticky lg:top-28">
      <div className="flex items-center gap-2 mb-5">
        <div className="w-9 h-9 rounded-lg bg-brand-mint/60 flex items-center justify-center">
          <Sparkles className="w-5 h-5 text-primary" />
        </div>
        <h2 className="font-display font-bold text-lg text-foreground">AI Assistant</h2>
      </div>
      <ul className="space-y-5">
        {tips.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex gap-3">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
              <Icon className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="font-semibold text-sm text-foreground">{title}</p>
              <p className="text-sm text-muted-foreground leading-relaxed mt-0.5">
                {description}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
