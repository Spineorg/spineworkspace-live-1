import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink } from "@trpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import superjson from "superjson";
import type { AppRouter } from "../../api/router";
import { useEffect, type ReactNode } from "react";
import { getSessionToken, subscribeSessionChanges } from "./auth";
import { workbenchPlatformUrl } from "../workbench/api-origin";

export const trpc = createTRPCReact<AppRouter>();

const queryClient = new QueryClient();
const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: `${workbenchPlatformUrl}/api/trpc`,
      transformer: superjson,
      async fetch(input, init) {
        const headers = new Headers(init?.headers);
        const token = await getSessionToken();
        if (token) headers.set("authorization", `Bearer ${token}`);
        return globalThis.fetch(input, {
          ...(init ?? {}),
          headers,
          credentials: "same-origin",
        });
      },
    }),
  ],
});

export function TRPCProvider({ children }: { children: ReactNode }) {
  useEffect(() => subscribeSessionChanges(() => {
    void queryClient.cancelQueries();
    queryClient.clear();
  }), []);
  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </trpc.Provider>
  );
}
