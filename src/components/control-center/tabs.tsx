"use client";

import { Tabs } from "@base-ui/react/tabs";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export type ControlCenterTab = {
  value: string;
  label: string;
  icon?: ReactNode;
  /** Small count or status shown next to the label (e.g. "3"). */
  badge?: ReactNode;
  /** Old in-page anchors (e.g. "destek") that should open this tab. */
  anchors?: string[];
  content: ReactNode;
};

/**
 * Groups the control center into tabs. Every panel stays mounted so half-filled forms survive tab switches
 * and Server Action refreshes; the open tab is mirrored in the URL hash so links like `#kullanim` keep working.
 */
export function ControlCenterTabs({ tabs }: { tabs: ControlCenterTab[] }) {
  const [value, setValue] = useState(tabs[0]?.value);

  useEffect(() => {
    const fromHash = () => {
      const hash = decodeURIComponent(window.location.hash.slice(1));
      if (!hash) return;
      const match = tabs.find((t) => t.value === hash || t.anchors?.includes(hash));
      if (match) setValue(match.value);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, [tabs]);

  const change = (next: string) => {
    setValue(next);
    window.history.replaceState(null, "", next === tabs[0]?.value ? window.location.pathname : `#${next}`);
  };

  return (
    <Tabs.Root value={value} onValueChange={(next) => change(String(next))} className="grid gap-6">
      <Tabs.List
        aria-label="Kontrol merkezi bölümleri"
        className="flex gap-1 overflow-x-auto rounded-lg border bg-muted/50 p-1"
      >
        {tabs.map((t) => (
          <Tabs.Tab
            key={t.value}
            value={t.value}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none",
              "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
              "data-active:bg-background data-active:text-foreground data-active:shadow-sm",
            )}
          >
            {t.icon}
            {t.label}
            {t.badge !== undefined && t.badge !== null && (
              <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{t.badge}</span>
            )}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {tabs.map((t) => (
        <Tabs.Panel key={t.value} value={t.value} keepMounted className="grid gap-6 outline-none">
          {t.content}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}
