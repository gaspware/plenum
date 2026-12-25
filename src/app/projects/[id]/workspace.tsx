"use client";

import { msg } from "@/lib/i18n";
import { Brain, Bug, CalendarClock, FileCode, Inbox, type LucideIcon, Menu, Network, Search, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

import { T, useT } from "@/lib/i18n/client";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { onAlertClick } from "@/lib/alerts/browser";
import { ASK_AI, OPEN_CONVERSATION, PREFILL } from "@/lib/files/signals";
import { linkWindows } from "@/lib/files/window-link";
import type { Task } from "@/lib/tasks";
import { remember } from "@/lib/ui/lists";
import { useCommands } from "@/lib/ui/commands";
import { SHORTCUTS, useShortcut } from "@/lib/ui/shortcuts";
import { scoped } from "@/lib/ui/scope";
import { readStored, useStored, writeStored } from "@/lib/ui/stored";
import { rememberVibe } from "@/lib/ui/vibe";
import { cn } from "@/lib/utils";

import { Changes } from "./changes";
import { Chat } from "./chat";
import { CompareBar } from "./compare";
import { CiNotice, CiPanel, useCi } from "./ci";
import { CommandPalette } from "./command-palette";
import { EditorTabs, useTabs } from "./editor-tabs";
import { StopAll, Stopped } from "@/components/stop-all";
import { APP_PAGES } from "@/lib/ui/pages";
import { useFileActions } from "./file-actions";
import { useFiles } from "./files";
import type { Place } from "./search";
import { Sidebar } from "./sidebar";
import { Preview } from "./preview";
import { ForgeName } from "./forge";
import { GitHubTab, useGitHubAlert } from "./github-tab";
import { QuickOpen } from "./quick-open";
import { ResizeHandle } from "./resize-handle";
import { ShortcutsHelp } from "./shortcuts-help";
import { TaskBar, useTasks } from "./tasks";
import type { AgentId } from "@/lib/terminal/agents";

import { AssetsPanel } from "./assets";
import { ClaudeChat } from "./claude-chat";
import { DatabasePanel } from "./database";
import { NetworkRequests } from "./network-requests";
import { OutputsPanel } from "./outputs";
import { GuidePanel } from "./guide";
import { PluginButtons } from "./plugin-buttons";
import { TerminalPanel, type TerminalHandle } from "./terminal";

/** What a narrow screen shows, one at a time. */
const MOBILE = [msg("files"), msg("editor"), msg("preview"), msg("terminal"), msg("chat")] as const;
/** The tabs of the editor area. */
const VIEWS = [msg("editor"), msg("preview"), msg("plan"), msg("changes"), msg("database"), msg("outputs"), msg("guide"), msg("assets"), msg("github"), msg("ci")] as const;
/** The same, in vibe mode. */
const VIBE_MOBILE = [msg("chat"), msg("preview"), msg("publish")] as const;
const VIBE_VIEWS = [msg("preview"), msg("github"), msg("plan")] as const;
const MAX_RECENT = 10;

type Props = {
  projectId: string; repository: string; branch: string; initialTasks: Task[];
  /** What the repository's forge is called. */
  forge: string;
  linked?: string;
  /** A file to open at first, from a search result. */
  linkedFile?: string;
  hasModels: boolean;
  /** `provider/model`, for comparing two. */
  models: string[];
  initialVibe: boolean;
  terminalAgents: AgentId[];
  /** The project asks before new websites, and this user answers. */
  networkAsk: boolean;
  claudeChat: boolean;
  /** Claude Code's terminal takes the chat's place, and Plenum's agents are hidden. */
  terminalProject: boolean;
  /** False for an editor of a shared project: publishing and settings are the owner's. */
  owner: boolean;
  /** Whether this person runs the server, so that their emergency stop covers everyone. */
  serverOwner: boolean;
  /** An emergency stop in force, and whether this person can lift it. */
  stopped?: { mine: boolean };
  /** How many things in the inbox wait for this person. */
  waiting: number;
};

export function Workspace({ forge, projectId, repository, branch, initialTasks, linked, linkedFile, hasModels, models, initialVibe, terminalAgents, networkAsk, claudeChat, terminalProject, owner, serverOwner, stopped, waiting }: Props) {
  const tr = useT();
  const router = useRouter();
  const { tasks, reload, add } = useTasks(projectId, initialTasks);
  // Undefined: a new task, created by its first message.
  const [conversationId, setConversationId] = useState<string | undefined>(
    initialTasks.find((t) => t.id === linked)?.id ?? initialTasks[0]?.id,
  );
  const task = tasks.find((t) => t.id === conversationId);
  // Tasks in the project's first checkout show the same panels.
  const shared = task ? task.shared : tasks.length === 0;
  const scope = shared ? "" : conversationId ?? "";
  /** A new task has no checkout until its first message. */
  const ready = shared || Boolean(conversationId);
  const [mobile, setMobile] = useState<(typeof MOBILE)[number]>(terminalProject ? "terminal" : "chat");
  const [view, setView] = useState<(typeof VIEWS)[number]>("editor");
  const [vibe, setVibe] = useState(initialVibe);
  /** The header's buttons, which narrow screens fold into a menu. */
  const [menu, setMenu] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [planTarget, setPlanTarget] = useState<HTMLElement | null>(null);
  const [hasPlan, setHasPlan] = useState(false);
  const views = (vibe ? VIBE_VIEWS.filter((name) => name !== "plan" || hasPlan) : [...VIEWS])
    .filter((name) => !terminalProject || name !== "plan")
    .filter((name) => owner || name !== "github");
  /** A view that vibe mode hides gives way to the preview. */
  const shown = (views as readonly string[]).includes(view) ? view : "preview";
  const phoneTab = mobile === "chat" ? "chat" : shown === "github" ? "publish" : "preview";
  const terminalInput = useRef<TerminalHandle>(null);
  /** The chat column shows Claude Code instead of Plenum's own agents. */
  const [claude, setClaude] = useState(false);
  const files = useFiles(projectId, scope, ready);
  const { listing, error } = files;
  const tabs = useTabs(projectId, scope);
  useEffect(() => linkWindows(projectId, scope), [projectId, scope]);
  const fileActions = useFileActions({ projectId, scope, tabs, onOpen: (next) => open(next) });
  const ci = useCi(projectId);
  const githubAlert = useGitHubAlert(projectId, scope);

  const recentKey = `plenum:recent:${projectId}`;
  const recent = useStored<string[]>(recentKey, []);
  const treeWidth = useStored("plenum:size:tree", 224);
  const chatWidth = useStored("plenum:size:chat", 384);
  const terminalHeight = useStored("plenum:size:terminal", 224);
  const claudeWidth = useStored("plenum:size:claude", 560);

  function open(next: string) {
    tabs.open(next);
    writeStored(recentKey, remember(readStored<string[]>(recentKey, []), next, MAX_RECENT));
    setView("editor");
    setMobile("editor");
  }

  useEffect(() => {
    // Vibe mode has no editor. After the stored tabs are read, so that they do not replace this one.
    const timer = setTimeout(() => linkedFile && !initialVibe && open(linkedFile));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleVibe() {
    if (terminalProject) return;
    if (!vibe && tabs.anyDirty && !window.confirm(tr("Unsaved edits stay in the editor, which vibe mode hides. Continue?"))) return;
    rememberVibe(!vibe);
    setVibe(!vibe);
    // A phone tab of one layout may not exist in the other.
    setMobile("chat");
  }

  /** Switches the chat and, when the task has another checkout, every panel with it. */
  function select(id?: string) {
    if (id === conversationId) return;
    const next = tasks.find((t) => t.id === id);
    const nextShared = next ? next.shared : tasks.length === 0;
    if (!(shared && nextShared)) {
      if (tabs.anyDirty && !window.confirm(tr("Discard your unsaved changes?"))) return;
      tabs.discard();
    }
    setConversationId(id);
    setHasPlan(false);
  }

  /** Opens the editor window, or brings the open one forward without reloading it. */
  function popOut() {
    if (tabs.anyDirty && !window.confirm(tr("Unsaved changes stay in this window. Pop out anyway?"))) return;
    const url = scoped(`/projects/${projectId}/editor`, scope);
    const popup = window.open("", `plenum-editor:${projectId}:${scope}`, "popup,width=1200,height=800");
    if (!popup) return window.alert(tr("Your browser blocked the window. Allow pop-ups for Plenum."));
    if (popup.location.href === "about:blank") popup.location.href = url;
    popup.focus();
  }

  function reveal(next: string, place: Place) {
    tabs.openAt(next, place);
    writeStored(recentKey, remember(readStored<string[]>(recentKey, []), next, MAX_RECENT));
    setView("editor");
    setMobile("editor");
  }

  function started(id: string, title: string) {
    add(id, title);
    setConversationId(id);
  }

  // A task started from an issue or pull request.
  useEffect(() => {
    const show = (event: Event) => {
      const { detail } = event as CustomEvent<{ id: string; title: string }>;
      add(detail.id, detail.title);
      select(detail.id);
      setMobile("chat");
    };
    window.addEventListener(OPEN_CONVERSATION, show);
    return () => window.removeEventListener(OPEN_CONVERSATION, show);
  });

  // Text written for the agent from another tab lands in the message box, so show it.
  useEffect(() => {
    const show = () => setMobile("chat");
    window.addEventListener(PREFILL, show);
    return () => window.removeEventListener(PREFILL, show);
  }, []);

  // A click on an alert while this project is already open.
  useEffect(() => onAlertClick((id) => {
    add(id, tasks.find((t) => t.id === id)?.title ?? tr("Latest run"));
    select(id);
  }));

  useShortcut("quickOpen", () => setQuickOpen(!vibe));
  function focusTerminal() {
    if (vibe) return;
    setMobile("terminal");
    requestAnimationFrame(() => terminalInput.current?.focus());
  }
  useShortcut("terminal", focusTerminal);
  useCommands(() => [
    ...(terminalProject ? [] : [{ title: tr("Turn on vibe mode"), run: toggleVibe }]),
    { title: tr("Go to the terminal"), keys: SHORTCUTS.terminal.label, run: focusTerminal },
    { title: tr("Open the editor in its own window"), run: popOut },
    // The rest of the app, which has no header here.
    ...APP_PAGES.map(([href, label]) => ({ title: tr("Go to: {page}", { page: tr(label) }), run: () => router.push(href) })),
  ]);

  useEffect(() => {
    const show = (event: Event) => {
      if (!terminalProject) return setMobile("chat");
      setMobile("terminal");
      terminalInput.current?.type((event as CustomEvent<string>).detail);
      terminalInput.current?.focus();
    };
    const events = [ASK_AI];
    events.forEach((name) => window.addEventListener(name, show));
    return () => events.forEach((name) => window.removeEventListener(name, show));
  }, [terminalProject]);

  const showPlan = useCallback(() => {
    setView("plan");
    setMobile("editor");
  }, []);

  const showChanges = useCallback(() => {
    setView("changes");
    setMobile("editor");
  }, []);

  const panel = (shown: boolean) => cn("min-h-0 min-w-0 flex-col lg:flex", shown ? "flex" : "hidden");
  const sizes = {
    "--tree": `${treeWidth}px`,
    "--chat": `${chatWidth}px`,
    "--terminal": `${terminalHeight}px`,
    "--claude": `${claudeWidth}px`,
  } as CSSProperties;

  const terminal = ready ? (
    <TerminalPanel key={scope} projectId={projectId} scope={scope} inputRef={terminalInput} agents={terminalAgents} agentFirst={terminalProject} />
  ) : <NoCheckout />;

  return (
    <ForgeName value={forge}>
    <main className="flex h-dvh w-full flex-col overflow-hidden">
      <header className="bg-card relative flex items-center gap-x-3 border-b px-3 py-2">
        <Link className="text-muted-foreground hover:text-foreground shrink-0 text-sm" href="/" aria-label={tr("Back to projects")}>
          ←<span className="max-sm:hidden">{" "}<T k="Projects" /></span>
        </Link>
        <h1 className="min-w-0 truncate font-semibold">{repository}</h1>
        {!vibe && (
          <span className="text-muted-foreground min-w-0 truncate font-mono text-xs max-sm:hidden" title={tr("This task’s branch")}>
            {task ? task.branch : shared ? branch : <T k={"new branch"} />}
          </span>
        )}
        <span className="ml-auto" />
        {!terminalProject && <Button
          type="button" size="sm" variant={vibe ? "default" : "outline"} aria-pressed={vibe} onClick={toggleVibe}
          title={vibe ? tr("Show files, editor, terminal and diffs again") : tr("Just chat, preview and publish")}
        >
          <T k="Vibe" />
        </Button>}
        <Button
          type="button" size="sm" variant="ghost" className="lg:hidden" aria-label={tr("Menu")} aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Menu aria-hidden />
        </Button>
        {menu && <button type="button" aria-label={tr("Close menu")} className="fixed inset-0 z-30 lg:hidden" onClick={() => setMenu(false)} />}
        <div
          onKeyDown={(e) => e.key === "Escape" && setMenu(false)}
          className={cn(
            "lg:static lg:flex lg:flex-row lg:items-center lg:gap-1 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none",
            menu ? "bg-popover absolute top-full right-2 z-40 flex min-w-48 flex-col rounded-lg border p-1 shadow-lg max-lg:[&>*]:justify-start" : "hidden",
          )}
        >
          {!vibe && <CommandPalette />}
          {!vibe && <ShortcutsHelp />}
          <HeaderLink href="/inbox" icon={Inbox} count={waiting}>{waiting ? tr("Inbox ({waiting})", { waiting }) : tr("Inbox")}</HeaderLink>
          <HeaderLink href="/search" icon={Search}>{tr("Search all projects")}</HeaderLink>
          <ThemeToggle label={tr("Theme")} />
          {!vibe && !terminalProject && owner && <HeaderLink href={`/projects/${projectId}/coordinator`} icon={Network}>{tr("Coordinator")}</HeaderLink>}
          {!vibe && !terminalProject && owner && <HeaderLink href={`/projects/${projectId}/schedules`} icon={CalendarClock}>{tr("Schedules")}</HeaderLink>}
          {!vibe && !terminalProject && owner && <HeaderLink href={`/projects/${projectId}/settings#memory`} icon={Brain}>{tr("Memory")}</HeaderLink>}
          {!vibe && owner && <HeaderLink href={`/projects/${projectId}/reports`} icon={Bug}>{tr("Reports")}</HeaderLink>}
          {owner && <HeaderLink href={`/projects/${projectId}/settings`} icon={Settings}>{tr("Settings")}</HeaderLink>}
          <StopAll everyone={serverOwner} labelClass="lg:sr-only" />
        </div>
      </header>
      {stopped && <Stopped mine={stopped.mine} />}
      {!terminalProject && <TaskBar
        projectId={projectId} tasks={tasks} selected={conversationId} onSelect={select}
        onDeleted={() => {
          setConversationId(undefined);
          tabs.discard();
          void reload();
        }}
        onRenamed={() => void reload()}
      />}
      <nav aria-label={tr("Panels")} className="bg-card flex border-b lg:hidden">
        {(vibe ? VIBE_MOBILE : MOBILE).filter((name) => (owner || name !== "publish") && (!terminalProject || name !== "chat")).map((name) => (
          <button
            key={name} type="button" aria-current={(vibe ? phoneTab : mobile) === name || undefined} onClick={() => {
              setMobile(name === "publish" ? "editor" : name);
              // The preview and publishing are tabs of the editor area, with buttons of their own on narrow screens.
              if (name === "publish") setView("github");
              else if (name === "preview") setView("preview");
              else if (name === "editor" && view === "preview") setView("editor");
            }}
            className="aria-current:border-primary aria-current:text-foreground text-muted-foreground flex-auto border-b-2 border-transparent px-1 py-2 text-sm font-medium capitalize"
          >
            {name === "editor" ? tr("Work") : tr(name)}
          </button>
        ))}
      </nav>
      <div
        style={sizes}
        className={cn(
          "flex min-h-0 flex-1 flex-col lg:grid lg:grid-rows-[minmax(0,1fr)]",
          vibe
            ? "lg:grid-cols-[minmax(0,1fr)_auto_minmax(14rem,var(--chat))]"
            : terminalProject
              ? "lg:grid-cols-[minmax(8rem,var(--tree))_auto_minmax(0,1fr)_auto_minmax(20rem,var(--claude))]"
              : "lg:grid-cols-[minmax(8rem,var(--tree))_auto_minmax(0,1fr)_auto_minmax(14rem,var(--chat))]",
        )}
      >
        <section aria-label={tr("Files")} className={cn(panel(mobile === "files"), "bg-card flex-1 gap-2 p-2", vibe && "hidden!")}>
          {vibe ? null : ready ? (
            <Sidebar
              key={scope} projectId={projectId} scope={scope} tabs={tabs} files={files} actions={fileActions}
              onOpen={open} onReveal={reveal} onQuickOpen={() => setQuickOpen(true)} onSearch={() => setMobile("files")}
            />
          ) : <NoCheckout />}
        </section>
        {!vibe && (
          <ResizeHandle label={tr("File tree width")} axis="x" direction={1} size={treeWidth} min={128} max={480}
            onResize={(size) => writeStored("plenum:size:tree", size)} />
        )}
        <div className={cn(panel(mobile === "editor" || mobile === "preview" || (mobile === "terminal" && !terminalProject)), "flex-1")}>
          <section aria-label={vibe ? tr("App") : tr("Editor")} className={cn(panel(mobile === "editor" || mobile === "preview"), "@container flex-1")}>
            <div
              role="tablist" aria-label={vibe ? tr("App views") : tr("Editor views")} // On a phone, vibe mode's panel buttons already say the same.
              className={cn("gap-1 overflow-x-auto border-b px-2", vibe || mobile === "preview" ? "hidden" : "flex",
                // Beside the other panels: one row where all fit, otherwise two rows of five, never one tab alone.
                vibe ? "lg:flex" : "lg:grid lg:grid-cols-[repeat(4,auto)] lg:justify-start lg:@min-[28rem]:grid-cols-[repeat(5,auto)] lg:@min-[52rem]:flex")}
              onKeyDown={(e) => {
                const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                const next = ((views as readonly string[]).indexOf(shown) + step + views.length) % views.length;
                setView(views[next]);
                (e.currentTarget.children[next] as HTMLElement).focus();
              }}
            >
              {views.map((name) => (
                <button
                  key={name} type="button" role="tab" aria-selected={shown === name} tabIndex={shown === name ? 0 : -1} onClick={() => setView(name)}
                  className={cn(
                    "aria-selected:border-primary aria-selected:text-foreground text-muted-foreground hover:text-foreground border-b-2 border-transparent px-2.5 py-2 text-sm font-medium capitalize lg:px-1.5 lg:@min-[52rem]:px-2.5",
                    name === "preview" && "max-lg:hidden",
                  )}
                >
                  {name === "github" ? (vibe ? <T k={"Publish"} /> : forge) : name === "ci" ? <T k={"CI"} /> : name === "editor" ? tr("Editor") : tr(name)}{name === "plan" && hasPlan && " •"}{name === "github" && githubAlert && <span className="text-destructive" title={githubAlert}> •</span>}
                </button>
              ))}
            </div>
            <div className={cn("min-h-0 flex-1 flex-col gap-2 p-2", shown === "editor" ? "flex" : "hidden")}>
              <div className="flex gap-2">
                {recent.length > 0 && (
                  <select
                    aria-label={tr("Recent files")} value="" onChange={(e) => open(e.target.value)}
                    className="bg-background min-w-0 rounded-md border p-1 text-sm"
                  >
                    <option value="" disabled>{tr("Recent files")}</option>
                    {recent.filter((p) => !listing || listing.paths.includes(p)).map((p) => <option key={p}>{p}</option>)}
                  </select>
                )}
                {ready && (
                  <Button
                    type="button" variant="outline" size="sm" className="ml-auto hidden lg:inline-flex"
                    title={tr("Open the editor in its own window")} onClick={popOut}
                  >
                    <T k="Pop out" />
                  </Button>
                )}
              </div>
              {ready && tabs.paths.length > 0 ? (
                <EditorTabs key={scope} projectId={projectId} scope={scope} tabs={tabs} status={files.status} />
              ) : !ready ? <NoCheckout /> : (
                <div className="text-muted-foreground m-auto flex flex-col items-center gap-3 p-4 text-center text-sm">
                  <FileCode aria-hidden className="size-8 opacity-50" />
                  <p><T k="Pick a file from Files<0>, or press {label} to search</0>." v={{ label: SHORTCUTS.quickOpen.label }} c={[<span key="0" className="pointer-coarse:hidden" />]} /></p>
                </div>
              )}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "preview" && "hidden")}>
              {ready ? <Preview key={scope} projectId={projectId} scope={scope} active={shown === "preview"} canAsk={!terminalProject} /> : <NoCheckout />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "plan" && "hidden")}>
              <div ref={setPlanTarget} />
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "changes" && "hidden")}>
              {ready ? <Changes key={scope} projectId={projectId} scope={scope} active={shown === "changes"} reviewable={!terminalProject} /> : <NoCheckout />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "database" && "hidden")}>
              {ready ? <DatabasePanel key={scope} projectId={projectId} scope={scope} active={shown === "database"} /> : <NoCheckout />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "outputs" && "hidden")}>
              {ready ? <OutputsPanel key={scope} projectId={projectId} scope={scope} active={shown === "outputs"} /> : <NoCheckout />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "guide" && "hidden")}>
              {/* Needs no checkout: it is read from what search has indexed. */}
              {shown === "guide" && <GuidePanel projectId={projectId} owner={owner} />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "assets" && "hidden")}>
              {/* Only when open: its pictures and model viewer are heavy. */}
              {shown !== "assets" ? null : ready ? <AssetsPanel key={scope} projectId={projectId} scope={scope} active paths={listing?.paths} /> : <NoCheckout />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "github" && "hidden")}>
              {/* Also without a checkout: tasks start from issues here. */}
              {owner && <GitHubTab key={scope} projectId={projectId} scope={scope} active={shown === "github"} ready={ready} vibe={vibe} />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-auto p-2", shown !== "ci" && "hidden")}>
              <CiPanel projectId={projectId} failures={ci.failures} />
            </div>
          </section>
          {!vibe && !terminalProject && (
            <ResizeHandle label={tr("Terminal height")} axis="y" direction={-1} size={terminalHeight} min={96} max={640}
              onResize={(size) => writeStored("plenum:size:terminal", size)} />
          )}
          {/* Hidden, not removed: a shell only starts once its panel is on screen. */}
          {!terminalProject && (
            <div className={cn(panel(mobile === "terminal"), "flex-1 p-2 lg:h-(--terminal) lg:flex-none", vibe && "hidden!")}>
              {terminal}
            </div>
          )}
        </div>
        {terminalProject ? (
          <>
            <ResizeHandle label={tr("Terminal width")} axis="x" direction={-1} size={claudeWidth} min={320} max={960}
              onResize={(size) => writeStored("plenum:size:claude", size)} />
            <section aria-label={tr("Terminal agent")} className={cn(panel(mobile === "terminal"), "flex-1 p-2")}>
              {terminal}
            </section>
          </>
        ) : (<>
        <ResizeHandle label={tr("Chat width")} axis="x" direction={-1} size={chatWidth} min={224} max={720}
          onResize={(size) => writeStored("plenum:size:chat", size)} />
        <section aria-label={tr("Chat")} className={cn(panel(mobile === "chat"), "bg-card flex-1 gap-2 p-2 lg:p-3")}>
          {claudeChat && (
            <div className="flex gap-1" role="group" aria-label={tr("Who to chat with")}>
              {[false, true].map((kind) => (
                <Button key={String(kind)} type="button" size="sm" variant={claude === kind ? "secondary" : "ghost"} aria-pressed={claude === kind} onClick={() => setClaude(kind)}>
                  {kind ? <T k={"Chat with Claude Code"} /> : <T k={"Plenum"} />}
                </Button>
              ))}
            </div>
          )}
          {claude && (ready ? <ClaudeChat key={scope} projectId={projectId} scope={scope} /> : <NoCheckout />)}
          {/* Hidden, not removed: it keeps following a run. */}
          <div className={cn("flex min-h-0 flex-1 flex-col gap-2", claude && "hidden")}>
            {task && (
              <CompareBar projectId={projectId} task={task} tasks={tasks} onSelect={select} onKept={() => void reload()} />
            )}
            {!terminalProject && <PluginButtons projectId={projectId} conversationId={conversationId} />}
            <Chat
              models={models}
              owner={owner}
              key={conversationId ?? "new"} projectId={projectId} conversationId={conversationId} scope={scope}
              onStarted={started} hasModels={hasModels}
              planTarget={planTarget} onPlanChange={setHasPlan} onShowPlan={showPlan} onShowChanges={vibe ? undefined : showChanges}
              files={{ paths: listing?.paths, error, recent }} onOpenFile={vibe ? undefined : open}
            />
          </div>
        </section>
        </>)}
      </div>
      {fileActions.elements}
      {networkAsk && <NetworkRequests projectId={projectId} />}
      <CiNotice text={vibe ? "" : ci.notice} onDismiss={ci.dismiss} />
      {quickOpen && <QuickOpen paths={listing?.paths ?? []} onOpen={open} onClose={() => setQuickOpen(false)} />}
    </main>
    </ForgeName>
  );
}

/** An icon beside the other header buttons; named in the phone's menu. */
const HeaderLink = ({ href, icon: Icon, count, children }: { href: string; icon: LucideIcon; count?: number; children: string }) => (
  <Button asChild size="sm" variant="ghost" className="relative">
    <a href={href} title={children}>
      <Icon aria-hidden /><span className="lg:sr-only">{children}</span>
      {!!count && <span aria-hidden className="bg-primary absolute top-1 right-1.5 size-2 rounded-full max-lg:hidden" />}
    </a>
  </Button>
);

const NoCheckout = () => (
  <p className="text-muted-foreground text-sm"><T k="This task gets its own checkout when you send its first message." /></p>
);
