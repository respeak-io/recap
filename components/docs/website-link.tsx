import { websiteLinkText } from "@/lib/docs/project";

interface WebsiteLinkProps {
  href: string;
  projectName: string;
  locale: string;
  className?: string;
}

export function WebsiteLink({ href, projectName, locale, className }: WebsiteLinkProps) {
  return (
    <a href={href} className={className}>
      {websiteLinkText(projectName, locale)}
    </a>
  );
}
