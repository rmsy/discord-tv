// Imported first by tracedEntry.tsx, as ../start is by main.tsx.
import { startMonitoring } from "..";

/**
 * Made up. Reports go to the Worker's tunnel, which forwards nothing for a
 * DSN that is not the site's own.
 */
const DSN = "https://public@sentry.invalid/1";

startMonitoring(DSN, "development");
