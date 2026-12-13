import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";

const NotifyContext = createContext<(message: string) => void>(() => {});

/** Short confirmations of what an action did. One message at a time; it clears itself after six seconds. */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const notify = useCallback((next: string) => setMessage(next), []);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 6_000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <NotifyContext.Provider value={notify}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {message && <div className="toast"><span>{message}</span><button type="button" onClick={() => setMessage(null)} aria-label="Dismiss"><X size={15} /></button></div>}
      </div>
    </NotifyContext.Provider>
  );
}

export function useNotify(): (message: string) => void {
  return useContext(NotifyContext);
}
