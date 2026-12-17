export type ScreenRegistryEntry = {
  screen_id: string;
  screen_name: string;
  application: string;
  navigation_group: string;
  route: string;
  canonical_page_id: string | null;
  template_id: string;
  file: string;
  purpose: string;
};