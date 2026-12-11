/**
 * Navigation configuration barrel.
 *
 * All concrete data is generated from the canonical workbench spreadsheets by
 * `tools/scripts/spreadsheet-importer`. Do not add hand-maintained navigation
 * constants here; update the spreadsheet and regenerate instead.
 */
export {
  COMMON_NAVIGATION,
  ECOSYSTEM_NAVIGATION,
  PLATFORM_NAVIGATION,
  WORKBENCH_NAVIGATION_GROUPS,
  WORK_NAVIGATION_BY_ROLE,
  resolveCommonNavigation,
  resolveEcosystemNavigation,
  resolvePlatformNavigation,
  resolveWorkbenchNavigationGroups,
  resolveWorkNavigationForRole,
} from "./generated/navigation";
