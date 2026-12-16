"use client";

import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { trackEvent } from "@/lib/analytics";

const SECTIONS = [
  {
    items: [
      { id: "why-envsec", label: "Why envsec?" },
      { id: "installation", label: "Installation" },
      { id: "quick-start", label: "Quick Start" },
      { id: "requirements", label: "Requirements" },
    ],
    title: "Getting Started",
  },
  {
    items: [
      { id: "add", label: "add" },
      { id: "get", label: "get" },
      { id: "delete", label: "delete" },
      { id: "rename", label: "rename" },
      { id: "list", label: "list" },
      { id: "search", label: "search" },
      { id: "move", label: "move" },
      { id: "copy", label: "copy" },
      { id: "run", label: "run" },
      { id: "cmd", label: "cmd" },
      { id: "env-file", label: "env-file" },
      { id: "env", label: "env" },
      { id: "shell", label: "shell" },
      { id: "load", label: "load" },
      { id: "rescue", label: "rescue" },
      { id: "share", label: "share" },
      { id: "audit", label: "audit" },
      { id: "trap", label: "trap" },
      { id: "alerts", label: "alerts" },
      { id: "secret", label: "secret" },
      { id: "doctor", label: "doctor" },
    ],
    title: "Commands",
  },
  {
    items: [
      { id: "tui-overview", label: "Overview" },
      { id: "tui-views", label: "Views & Screens" },
      { id: "tui-keyboard", label: "Keyboard Shortcuts" },
    ],
    title: "Interactive TUI",
  },
  {
    items: [
      { id: "contexts", label: "Contexts" },
      { id: "database", label: "Custom Database Path" },
      { id: "shell-completions", label: "Shell Completions" },
    ],
    title: "Configuration",
  },
  {
    items: [
      { id: "sdk-overview", label: "Overview" },
      { id: "sdk-installation", label: "Installation" },
      { id: "sdk-functional-api", label: "Functional API" },
      { id: "sdk-client-api", label: "Client API" },
      { id: "sdk-multi-context", label: "Multi-Context" },
      { id: "sdk-options", label: "Options Reference" },
    ],
    title: "SDK",
  },
  {
    items: [
      { id: "security-model", label: "Security Model" },
      { id: "limitations", label: "Known Limitations" },
    ],
    title: "Security",
  },
] as const;

export const DocsSidebar = () => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    Commands: true,
    Configuration: true,
    "Getting Started": true,
    "Interactive TUI": true,
    SDK: true,
    Security: true,
  });

  const toggle = (title: string) => {
    setExpanded((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  return (
    <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-64 shrink-0 overflow-y-auto border-r border-white/5 py-8 pr-4 pl-6 md:block">
      <nav aria-label="Documentation navigation">
        {SECTIONS.map((section) => (
          <div className="mb-6" key={section.title}>
            <button
              className="text-muted-foreground mb-2 flex w-full items-center gap-1 text-xs font-semibold tracking-wider uppercase"
              onClick={() => toggle(section.title)}
              type="button"
            >
              <ChevronRight
                className={`h-3 w-3 transition-transform ${expanded[section.title] ? "rotate-90" : ""}`}
              />
              {section.title}
            </button>
            {expanded[section.title] && (
              <ul className="space-y-1 pl-4">
                {section.items.map((item) => (
                  <li key={item.id}>
                    <a
                      className="text-muted-foreground hover:text-foreground block rounded-md px-2 py-1 font-mono text-sm transition-colors hover:bg-white/5"
                      href={`#${item.id}`}
                      onClick={() =>
                        trackEvent("docs_nav_click", {
                          item: item.id,
                          section: section.title,
                        })
                      }
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </nav>
    </aside>
  );
};
