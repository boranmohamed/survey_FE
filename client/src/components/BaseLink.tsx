import type { ComponentPropsWithoutRef } from "react";
import { Link } from "wouter";
import { withBasePath } from "@/lib/basePath";

type BaseLinkProps = Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  href: string;
};

export function BaseLink({ href, ...props }: BaseLinkProps) {
  const hrefWithBase = withBasePath(href);
  return <Link href={hrefWithBase} {...props} />;
}
