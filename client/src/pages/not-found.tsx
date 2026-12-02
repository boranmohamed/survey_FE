import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle } from "lucide-react";
import { BaseLink } from "@/components/BaseLink";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="page-shell items-center justify-center p-6">
      <Card className="w-full max-w-md shadow-card">
        <CardContent className="pt-8 pb-8 text-center space-y-4">
          <AlertCircle className="h-10 w-10 text-brand-wine mx-auto" />
          <h1 className="text-2xl font-display font-bold text-foreground">
            Page not found
          </h1>
          <p className="text-sm text-muted-foreground">
            The page you are looking for does not exist or was moved.
          </p>
          <BaseLink href="/">
            <Button className="btn-primary mt-2">Back to home</Button>
          </BaseLink>
        </CardContent>
      </Card>
    </div>
  );
}
