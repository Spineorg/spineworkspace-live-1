import Link from "next/link";
import { Button, PageHeader } from "@spineworkspace/design-system/primitives";

/**
 * Planning-note heading. These pages sit outside the console shell because
 * they require a platform owner. The heading is the same component the console
 * uses, so the page has one title.
 */
export function EstateNoteHeader({
  title,
  description,
  links,
}: {
  title: string;
  description: string;
  links: { href: string; label: string }[];
}) {
  return (
    <PageHeader
      title={title}
      description={description}
      actions={
        <>
          {links.map((link) => (
            <Button asChild key={link.href} variant="outline" size="sm">
              <Link href={link.href}>{link.label}</Link>
            </Button>
          ))}
        </>
      }
    />
  );
}
