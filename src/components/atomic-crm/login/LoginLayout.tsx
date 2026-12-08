import type { ReactNode } from "react";
import { useConfigurationContext } from "@/components/atomic-crm/root/ConfigurationContext.tsx";

/**
 * Split layout of the login page: branding on the left, content on the right.
 * Works outside the CRM too (the configuration falls back to its defaults), so
 * the Google Sheets edition uses it for the screens shown before the CRM.
 */
export const LoginLayout = ({
  children,
  tagline,
}: {
  children: ReactNode;
  /** Shown at the bottom of the branding panel */
  tagline?: ReactNode;
}) => {
  const { darkModeLogo, title } = useConfigurationContext();
  return (
    <div className="min-h-screen flex">
      <div className="relative grid w-full lg:grid-cols-2">
        <div className="relative hidden h-full flex-col bg-muted p-10 text-white dark:border-r lg:flex">
          <div className="absolute inset-0 bg-zinc-900" />
          <div className="relative z-20 flex items-center text-lg font-medium">
            <img className="h-6 mr-2" src={darkModeLogo} alt={title} />
            {title}
          </div>
          {tagline ? (
            <p className="relative z-20 mt-auto text-sm text-zinc-400">
              {tagline}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col justify-center w-full p-4 lg:p-8">
          <div className="w-full space-y-6 lg:mx-auto lg:w-[350px]">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};
