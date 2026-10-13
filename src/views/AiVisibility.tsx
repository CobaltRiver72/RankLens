// ---------------------------------------------------------------------------
// AI Visibility: when someone asks an AI "best ceramic coating in Naples FL", is the client named, how high, is its site cited, who else
// is named, and how does that change over time? Prompts tracked across ChatGPT, Gemini, Google AI Overviews, AI Mode and Bing Copilot
// (and, after a cost pilot, Claude and Perplexity). docs/LOCAL-AND-AI-PLAN.md, Phase AI.
//
// OFF for every client until switched on in Settings (which shows the monthly cost first); nothing is sent to an AI platform before.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { useLiveQuery } from "dexie-react-hooks";
import { Sparkles } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { Overview } from "@/views/ai/Overview";
import { Prompts } from "@/views/ai/Prompts";
import { Keywords } from "@/views/ai/Keywords";
import { Sources } from "@/views/ai/Sources";
import { Competitors } from "@/views/ai/Competitors";
import { AiSettingsTab } from "@/views/ai/Settings";

type Tab = "overview" | "prompts" | "keywords" | "sources" | "competitors" | "settings";
const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "prompts", label: "Questions" },
  { key: "keywords", label: "Keywords" },
  { key: "sources", label: "Sources" },
  { key: "competitors", label: "Competitors" },
  { key: "settings", label: "Settings" },
];

export function AiVisibility() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("overview", TABS.map((t) => t.key));
  // Settings holds its edits until Save, and leaving the tab unmounts it: asked first, like leaving the page.
  const settingsDirty = React.useRef(false);
  const onSettingsDirty = React.useCallback((d: boolean) => {
    settingsDirty.current = d;
  }, []);
  return (
    <FillView>
      <PageHeader title="AI Visibility" subtitle="Is the client named when people ask an AI, how high, is its site cited, who else is named, and how that changes." />
      {!projectId || !project ? (
        <EmptyState icon={Sparkles} title="Pick a client" description="AI visibility is tracked per client, from prompts you review and save." />
      ) : (
        <Tabs.Root
          value={tab}
          onValueChange={(v) => {
            if (tab === "settings" && settingsDirty.current && !window.confirm("You have unsaved AI settings. Leave without saving?")) return;
            setTab(v as Tab);
          }} className="flex min-h-0 flex-1 flex-col gap-4">
          <Tabs.List className={tabsListClass}>
            {TABS.map((t) => (
              <Tabs.Trigger key={t.key} value={t.key} className={tabsTriggerClass}>
                {t.label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="overview" className="min-h-0 flex-1 outline-none">
            <Overview key={project.id} project={project} goSettings={() => setTab("settings")} />
          </Tabs.Content>
          <Tabs.Content value="prompts" className="min-h-0 flex-1 outline-none">
            <Prompts key={project.id} project={project} goSettings={() => setTab("settings")} />
          </Tabs.Content>
          <Tabs.Content value="keywords" className="min-h-0 flex-1 outline-none">
            <Keywords key={project.id} project={project} goSettings={() => setTab("settings")} />
          </Tabs.Content>
          <Tabs.Content value="sources" className="min-h-0 flex-1 outline-none">
            <Sources key={project.id} project={project} goSettings={() => setTab("settings")} />
          </Tabs.Content>
          <Tabs.Content value="competitors" className="min-h-0 flex-1 outline-none">
            <Competitors key={project.id} project={project} goSettings={() => setTab("settings")} />
          </Tabs.Content>
          <Tabs.Content value="settings" className="min-h-0 flex-1 outline-none">
            <AiSettingsTab key={project.id} project={project} onDirty={onSettingsDirty} />
          </Tabs.Content>
        </Tabs.Root>
      )}
    </FillView>
  );
}
