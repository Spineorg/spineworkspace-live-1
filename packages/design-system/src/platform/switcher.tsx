"use client";

import { Building2, ChevronDown, Layers } from "lucide-react";
import { cn } from "../lib/utils";
import type { Environment } from "./context";

interface Option {
  id: string;
  name: string;
}

function Switch({
  label,
  icon: Icon,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  icon: typeof Building2;
  value: string;
  options: Option[];
  onChange?: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{label}</span>
      <Icon className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <select
        aria-label={label}
        value={value}
        disabled={disabled || !onChange}
        onChange={(e) => onChange?.(e.target.value)}
        className={cn(
          "h-8 appearance-none rounded-md border border-border bg-card pl-7 pr-7 text-xs font-medium text-foreground",
          "disabled:cursor-default disabled:opacity-100"
        )}
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-muted-foreground"
        aria-hidden
      />
    </label>
  );
}

/**
 * Top-bar organization + environment switcher. Values are server-resolved
 * from the session; the switcher only expresses a selection, it never
 * authorizes anything.
 */
export function OrgEnvSwitcher({
  organizations,
  organizationId,
  onOrganizationChange,
  environment,
  environments = ["development", "production"],
  onEnvironmentChange,
  className,
}: {
  organizations: Option[];
  organizationId: string;
  onOrganizationChange?: (id: string) => void;
  environment: Environment;
  environments?: Environment[];
  onEnvironmentChange?: (env: Environment) => void;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Switch
        label="Organization"
        icon={Building2}
        value={organizationId}
        options={organizations}
        onChange={onOrganizationChange}
      />
      <Switch
        label="Environment"
        icon={Layers}
        value={environment}
        options={environments.map((e) => ({ id: e, name: e }))}
        onChange={onEnvironmentChange ? (id) => onEnvironmentChange(id as Environment) : undefined}
      />
    </div>
  );
}
