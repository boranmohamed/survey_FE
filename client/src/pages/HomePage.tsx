import { BaseLink } from "@/components/BaseLink";
import { AppBrandHeader } from "@/components/AppBrandHeader";
import { ArrowRight, Plus, FolderOpen, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <div className="page-shell flex-col min-h-screen">
      <header className="app-header">
        <div className="wizard-container py-4">
          <AppBrandHeader />
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center py-6 md:py-10">
        <div className="wizard-container w-full space-y-10">
          <div className="text-center space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full bg-brand-mint/50 px-4 py-1.5 text-sm font-medium text-brand-navy">
              <Sparkles className="w-4 h-4 text-primary" />
              AI-powered survey design
            </div>
            <h1 className="text-4xl md:text-5xl font-display font-bold tracking-tight text-foreground">
              Build surveys your team can trust
            </h1>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
              Plan, generate, and refine enterprise surveys with a clear step-by-step workflow.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row justify-center gap-4">
            <BaseLink href="/config">
              <Button className="btn-primary h-12 px-8 text-base group">
                <Plus className="w-5 h-5 mr-2" />
                Create new survey
                <ArrowRight className="ml-2 w-5 h-5 opacity-80 group-hover:translate-x-0.5 transition-transform" />
              </Button>
            </BaseLink>
            <Button variant="outline" className="btn-secondary h-12 px-8 text-base">
              <FolderOpen className="w-5 h-5 mr-2" />
              View dashboard
            </Button>
          </div>

          <div className="surface-panel overflow-hidden p-0">
            <div className="relative aspect-[2/1] min-h-[220px]">
              <img
                src="https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&h=600&fit=crop"
                alt="Survey analytics preview"
                className="absolute inset-0 w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-brand-navy/85 via-brand-navy/15 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-6 md:p-8">
                <p className="text-white/85 text-sm font-medium uppercase tracking-wider mb-1">
                  Enterprise analytics
                </p>
                <p className="text-white text-xl md:text-2xl font-display font-semibold">
                  From brief to publish-ready surveys
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

    </div>
  );
}
