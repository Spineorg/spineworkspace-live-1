import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, XCircle } from "lucide-react";
import { cn } from "../lib/utils";

const variants = {
  info: {
    icon: Info,
    cls: "border-info/40 bg-info-muted text-info-muted-foreground",
  },
  success: {
    icon: CheckCircle2,
    cls: "border-success/40 bg-success-muted text-success-muted-foreground",
  },
  warning: {
    icon: AlertTriangle,
    cls: "border-warning/40 bg-warning-muted text-warning-muted-foreground",
  },
  destructive: {
    icon: XCircle,
    cls: "border-destructive/40 bg-danger-muted text-danger-muted-foreground",
  },
  policy: {
    icon: ShieldAlert,
    cls: "border-primary/40 bg-primary/10 text-foreground",
  },
} as const;

export function Banner({
  variant = "info",
  title,
  children,
  action,
  className,
}: {
  variant?: keyof typeof variants;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const v = variants[variant];
  const Icon = v.icon;
  return (
    <div
      role="status"
      className={cn("flex items-start gap-3 rounded-lg border px-4 py-3", v.cls, className)}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-6">{title}</p>
        {children ? <div className="text-sm leading-6 opacity-90">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  description,
  children,
  actions,
  className,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-lg border border-border bg-card text-card-foreground shadow-sm",
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
          <div>
            {title ? <h3 className="text-sm font-semibold leading-6">{title}</h3> : null}
            {description ? (
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-6 py-12 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description ? (
        <p className="max-w-sm text-sm leading-6 text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function IconButton({
  label,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}
