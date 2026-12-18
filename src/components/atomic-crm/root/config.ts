/**
 * Deployment settings (Supabase instance, inbound email...), read at runtime
 * so that one build can be deployed to any environment.
 *
 * They come from window._atomicCrmConfig, set by the config.js file that
 * index.html loads before the app, rendered by scripts/renderRuntimeConfig.ts.
 */
export interface RuntimeConfig {
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  isDemo?: boolean;
  inboundEmail?: string;
  /** The URL of the MCP server, shown on the profile page when there is one */
  mcpUrl?: string;
  attachmentsBucket?: string;
  googleWorkplaceDomain?: string;
  disableEmailPasswordAuthentication?: boolean;
  /** Google Sheets edition: the default OAuth client, API key and Cloud project number */
  googleClientId?: string;
  googleApiKey?: string;
  googleProjectNumber?: string;
}

declare global {
  interface Window {
    _atomicCrmConfig?: RuntimeConfig;
  }
}

/** Fills the settings that have a default */
export const withDefaults = (runtimeConfig: RuntimeConfig): RuntimeConfig => ({
  ...runtimeConfig,
  // The Supabase backend serves its MCP server as an edge function
  mcpUrl:
    runtimeConfig.mcpUrl ??
    (runtimeConfig.supabaseUrl &&
      `${runtimeConfig.supabaseUrl}/functions/v1/mcp`),
});

export const config: RuntimeConfig = withDefaults(
  window._atomicCrmConfig ?? {},
);
