import { portalIdentity } from "@/lib/portalIdentity";
import { Switch, Route, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { withoutBasePath } from "@/lib/basePath";
import NotFound from "@/pages/not-found";
import HomePage from "@/pages/HomePage";
import ConfigPage from "@/pages/ConfigPage";
import BuilderPage from "@/pages/BuilderPage";
import RulesPage from "@/pages/RulesPage";
import ViewSurveyRulesPage from "@/pages/ViewSurveyRulesPage";
import ResearchImpactPreview from "@/pages/ResearchImpactPreview";

function AppRoutes() {
  const [location] = useLocation();
  const normalizedLocation = withoutBasePath(location);

  return (
    <Switch location={normalizedLocation}>
      <Route path="/" component={HomePage} />
      <Route path="/config" component={ConfigPage} />
      <Route path="/builder/:id" component={BuilderPage} />
      <Route path="/survey/:id/rules" component={ViewSurveyRulesPage} />
      <Route path="/rules/:id" component={RulesPage} />
      <Route path="/dev/research-impact" component={ResearchImpactPreview} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  portalIdentity();
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <AppRoutes />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
