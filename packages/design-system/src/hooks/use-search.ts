"use client";

import { useState } from "react";

export interface SearchResult {
  documents?: any[];
  tasks?: any[];
  metrics?: any[];
}

export function useSearch(_query: string) {
  const [data] = useState<SearchResult>({ documents: [], tasks: [], metrics: [] });
  return { data, isLoading: false };
}
