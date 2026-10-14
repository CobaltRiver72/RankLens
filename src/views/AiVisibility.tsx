// ---------------------------------------------------------------------------
// AI Visibility: when someone asks an AI "best ceramic coating in Naples FL", is the client named, how high, is its site cited, who else
// is named, and how does that change over time? Prompts tracked across ChatGPT, Gemini, Google AI Overviews, AI Mode and Bing Copilot
// (and, after a cost pilot, Claude and Perplexity). docs/LOCAL-AND-AI-PLAN.md, Phase AI.
//
// OFF for every client until switched on in Settings (which shows the monthly cost first); nothing is sent to an AI platform before.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Sparkles } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { FillView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Tabs } from "@/components/ui/tabs";
import { Overview } from "@/views/ai/Overview";
import { Prompts } from "@/views/ai/Prompts";
import { Keywords } from "@/views/ai/Keywords";
import { Sources } from "@/views/ai/Sources";
import { Competitors } from "@/views/ai/Competitors";
import { AiSettingsTab } from "@/views/ai/Settings";

type Tab = "overview" | "prompts" | "keywords" | "sources" | "competitors" | "settings";
// The tab key stays "prompts" (a saved address and Market's links use it); the word on screen is "Questions" everywhere.
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "prompts", label: "Questions" },
  { id: "keywords", label: "Keywords" },
  { id: "sources", label: "Sources" },
  { id: "competitors", label: "Competitors" },
  { id: "settings", label: "Settings" },
];

export function AiVisibility() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("overview", TABS.map((t) => t.id));
  // Settings holds its edits until Save, and leaving the tab unmounts it: asked first, like leaving the page.
  const settingsDirty = React.useRef(false);
  const onSettingsDirty = React.useCallback((d: boolean) => {
    settingsDirty.current = d;
  }, []);
  const goSettings = () => setTab("settings");
  return (
    <FillView>
      <PageHeader title="AI Visibility" subtitle="Whether AI answers name the client, how high, and who else they name." />
      {!projectId || !project ? (
        <EmptyState icon={Sparkles} title="Pick a client" description="AI visibility is tracked per client, from questions you review and save." />
      ) : (
        <>
          <Tabs
            label="AI Visibility"
            tabs={TABS}
            value={tab}
            onChange={(next) => {
              if (tab === "settings" && settingsDirty.current && !window.confirm("You have unsaved AI settings. Leave without saving?")) return;
              setTab(next);
            }}
          />
          {/* A tab body is plain content: the page scrolls once. Only the open tab is drawn (Settings holds unsaved edits and is left with a question). */}
          <div className="min-w-0 space-y-4">
            {tab === "overview" && <Overview key={project.id} project={project} goSettings={goSettings} />}
            {tab === "prompts" && <Prompts key={project.id} project={project} goSettings={goSettings} />}
            {tab === "keywords" && <Keywords key={project.id} project={project} goSettings={goSettings} />}
            {tab === "sources" && <Sources key={project.id} project={project} goSettings={goSettings} />}
            {tab === "competitors" && <Competitors key={project.id} project={project} goSettings={goSettings} />}
            {tab === "settings" && <AiSettingsTab key={project.id} project={project} onDirty={onSettingsDirty} />}
          </div>
        </>
      )}
    </FillView>
  );
}
