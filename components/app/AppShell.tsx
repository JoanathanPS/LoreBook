"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AudioLines,
  GraduationCap,
  Headphones,
  BarChart3,
  CalendarCheck,
  ChevronRight,
  LibraryBig,
  LogOut,
  MonitorSmartphone,
  Menu,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Search,
  Settings,
  SquarePen,
  Radio,
  Trash2,
  ScrollText,
} from "lucide-react";
import type { ShellCourse, ShellThread } from "@/lib/shell/load-shell";
import { courseColorCss, courseLineVar } from "@/lib/course-color";
import { deleteThread, renameThread } from "@/lib/actions/chat";
import { signOut } from "@/lib/actions/auth";
import { OPEN_COMMAND_PALETTE_EVENT } from "@/components/command/CommandPalette";
import { BrandMark } from "@/components/brand/Logo";
import { ThemeToggle } from "./ThemeToggle";
import { InstallMenuItem } from "@/components/devices/InstallApp";
import styles from "./AppShell.module.css";

/* ------------------------------------------------------------------ */
/* Shell context: lets the chat add or retitle a thread in the rail    */
/* the moment it exists, without waiting for a server refresh.         */
/* ------------------------------------------------------------------ */

interface ShellContextValue {
  upsertThread: (t: ShellThread) => void;
  removeThread: (id: string) => void;
}

const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell(): ShellContextValue {
  return (
    useContext(ShellContext) ?? {
      upsertThread: () => {},
      removeThread: () => {},
    }
  );
}

const COURSE_ROUTE = /^\/(chat|course|grade|map|forecast|study)\/([0-9a-f-]{36})(?:\/([0-9a-f-]{36}))?/i;
const LAST_COURSE_KEY = "lb-last-course";
const RAIL_KEY = "lb-rail";
/** Stops shown per course before "Show all". */
const STOPS_SHOWN = 6;

function parseRoute(pathname: string): { courseId: string | null; threadId: string | null } {
  const m = COURSE_ROUTE.exec(pathname);
  if (!m) return { courseId: null, threadId: null };
  return { courseId: m[2], threadId: m[1] === "chat" ? (m[3] ?? null) : null };
}

export function AppShell({
  courses,
  threads: initialThreads,
  email,
  children,
}: {
  courses: ShellCourse[];
  threads: ShellThread[];
  email: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const [threads, setThreads] = useState(initialThreads);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [lastCourse, setLastCourse] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  // Server data wins whenever the layout re-renders (router.refresh, nav).
  useEffect(() => setThreads(initialThreads), [initialThreads]);

  const { courseId: routeCourse, threadId: activeThread } = parseRoute(pathname);

  useEffect(() => {
    try {
      setLastCourse(localStorage.getItem(LAST_COURSE_KEY));
      setCollapsed(localStorage.getItem(RAIL_KEY) === "collapsed");
    } catch {
      /* storage blocked: defaults are fine */
    }
  }, []);

  useEffect(() => {
    if (!routeCourse) return;
    setLastCourse(routeCourse);
    setExpanded((prev) => (prev.has(routeCourse) ? prev : new Set(prev).add(routeCourse)));
    try {
      localStorage.setItem(LAST_COURSE_KEY, routeCourse);
    } catch {
      /* ignore */
    }
  }, [routeCourse]);

  // Close the phone drawer on navigation.
  useEffect(() => setDrawerOpen(false), [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(RAIL_KEY, c ? "open" : "collapsed");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  const knownCourse = (id: string | null) => (id && courses.some((c) => c.id === id) ? id : null);
  const activeCourse = knownCourse(routeCourse) ?? knownCourse(lastCourse) ?? courses[0]?.id ?? null;
  const newChatHref = activeCourse ? `/chat/${activeCourse}` : "/library";

  const upsertThread = useCallback((t: ShellThread) => {
    setThreads((prev) => [t, ...prev.filter((p) => p.id !== t.id)]);
  }, []);
  const removeThread = useCallback((id: string) => {
    setThreads((prev) => prev.filter((p) => p.id !== id));
  }, []);
  const ctx = useMemo(() => ({ upsertThread, removeThread }), [upsertThread, removeThread]);

  const threadsByCourse = useMemo(() => {
    const map = new Map<string, ShellThread[]>();
    for (const t of threads) {
      const list = map.get(t.courseId) ?? [];
      list.push(t);
      map.set(t.courseId, list);
    }
    return map;
  }, [threads]);

  async function handleDelete(t: ShellThread) {
    if (!window.confirm(`Delete "${t.title}"? This removes its messages too.`)) return;
    removeThread(t.id);
    const res = await deleteThread(t.id);
    if (!res.ok) {
      upsertThread(t);
      window.alert(res.error);
      return;
    }
    if (t.id === activeThread) router.push(`/chat/${t.courseId}`);
  }

  async function handleRename(t: ShellThread) {
    const next = window.prompt("Rename chat", t.title);
    if (next == null || next.trim() === t.title) return;
    upsertThread({ ...t, title: next.trim() });
    const res = await renameThread(t.id, next);
    if (!res.ok) {
      upsertThread(t);
      window.alert(res.error);
    }
  }

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  const rail = (
    <nav className={styles.rail} aria-label="LoreBook">
      <div className={styles.railTop}>
        <Link href="/dashboard" className={styles.brand} aria-label="LoreBook home">
          <BrandMark />
          <span className={styles.brandName}>LoreBook</span>
        </Link>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.desktopOnly}`}
          onClick={toggleCollapsed}
          aria-label="Hide sidebar"
        >
          <PanelLeftClose size={18} />
        </button>
      </div>

      <div className={styles.primaryActions}>
        <Link href={newChatHref} className={styles.newChat} prefetch>
          <SquarePen size={16} />
          <span>New chat</span>
        </Link>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.searchBtn}`}
          onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT))}
          aria-label="Search (Ctrl K)"
        >
          <Search size={16} />
        </button>
      </div>

      <div className={styles.scroll}>
        <p className={styles.sectionLabel}>Courses</p>
        {courses.length === 0 && (
          <Link href="/library" className={styles.emptyCourses}>
            Create your first course to start a line.
          </Link>
        )}
        <ul className={styles.lines}>
          {courses.map((course) => {
            const stops = threadsByCourse.get(course.id) ?? [];
            const open = expanded.has(course.id) || course.id === routeCourse;
            const showAll = expanded.has(`${course.id}:all`);
            const shown = showAll ? stops : stops.slice(0, STOPS_SHOWN);
            const here = course.id === routeCourse;
            return (
              <li
                key={course.id}
                className={styles.line}
                style={{ "--line": courseLineVar(course.id) } as React.CSSProperties}
                data-open={open}
                data-here={here}
              >
                <div className={styles.lineHead}>
                  <button
                    type="button"
                    className={styles.lineToggle}
                    aria-expanded={open}
                    aria-label={`${open ? "Collapse" : "Expand"} ${course.name}`}
                    onClick={() =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(course.id)) next.delete(course.id);
                        else next.add(course.id);
                        return next;
                      })
                    }
                  >
                    <ChevronRight size={14} />
                  </button>
                  <Link href={`/course/${course.id}`} className={styles.lineName} title={course.name}>
                    <span className={styles.lineSwatch} aria-hidden />
                    <span className={styles.truncate}>{course.name}</span>
                  </Link>
                  {stops.length > 0 && <span className={styles.lineCount}>{stops.length}</span>}
                </div>

                {open && (
                  <ol className={styles.stops}>
                    {shown.map((t) => (
                      <li key={t.id} className={styles.stop} data-active={t.id === activeThread}>
                        <Link href={`/chat/${t.courseId}/${t.id}`} className={styles.stopLink} title={t.title}>
                          <span className={styles.stopDot} aria-hidden />
                          <span className={styles.truncate}>{t.title}</span>
                        </Link>
                        <ThreadMenu onRename={() => handleRename(t)} onDelete={() => handleDelete(t)} />
                      </li>
                    ))}
                    {stops.length === 0 && (
                      <li className={styles.stopEmpty}>
                        <Link href={`/chat/${course.id}`}>Start the first chat</Link>
                      </li>
                    )}
                    {stops.length > STOPS_SHOWN && (
                      <li>
                        <button
                          type="button"
                          className={styles.showAll}
                          onClick={() =>
                            setExpanded((prev) => {
                              const next = new Set(prev);
                              const key = `${course.id}:all`;
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        >
                          {showAll ? "Show fewer" : `Show all ${stops.length}`}
                        </button>
                      </li>
                    )}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>

        {activeCourse && (
          <>
            <p className={styles.sectionLabel}>This course</p>
            <ul className={styles.tools}>
              
              <ToolLink href={`/voice?course=${activeCourse}`} icon={<AudioLines size={16} />} label="Talk it through" active={false} />
              <ToolLink href={`/viva?course=${activeCourse}`} icon={<GraduationCap size={16} />} label="Take a viva" active={false} />
              <ToolLink href={`/rooms/${activeCourse}`} icon={<Headphones size={16} />} label="Study room" active={isActive(`/rooms/${activeCourse}`)} />
              <ToolLink href={`/grade/${activeCourse}`} icon={<PenLine size={16} />} label="Grade an answer" active={isActive(`/grade/${activeCourse}`)} />
              <ToolLink href={`/map/${activeCourse}`} icon={<Network size={16} />} label="Line map" active={isActive(`/map/${activeCourse}`)} />
            </ul>
          </>
        )}

        <p className={styles.sectionLabel}>Workspace</p>
        <ul className={styles.tools}>
          <ToolLink href="/library" icon={<LibraryBig size={16} />} label="Library" active={isActive("/library")} />
          <ToolLink href="/plan" icon={<CalendarCheck size={16} />} label="Exam plan" active={isActive("/plan")} />
          <ToolLink href="/voice" icon={<AudioLines size={16} />} label="Voice tutor" active={isActive("/voice")} />
          <ToolLink href="/lore" icon={<ScrollText size={16} />} label="The Lore" active={isActive("/lore")} />
          <ToolLink href="/viva" icon={<GraduationCap size={16} />} label="Viva" active={isActive("/viva")} />
          <ToolLink href="/rooms" icon={<Headphones size={16} />} label="Study rooms" active={isActive("/rooms")} />
          <ToolLink href="/live" icon={<Radio size={16} />} label="Live quiz" active={isActive("/live")} />
          <ToolLink href="/dashboard" icon={<BarChart3 size={16} />} label="Progress" active={isActive("/dashboard")} />
        </ul>
      </div>

      <div className={styles.railFoot}>
        <ThemeToggle />
        <Link href="/settings" className={styles.iconBtn} aria-label="Settings" data-active={isActive("/settings")}>
          <Settings size={18} />
        </Link>
        <details className={styles.account}>
          <summary className={styles.accountBtn} title={email ?? "Account"}>
            <span className={styles.avatar} aria-hidden>
              {(email ?? "?").slice(0, 1).toUpperCase()}
            </span>
            <span className={styles.email}>{email ?? "Account"}</span>
          </summary>
          <div className={styles.accountMenu}>
            <Link href="/settings#devices" className={styles.menuItem}>
              <MonitorSmartphone size={14} /> Manage devices
            </Link>
            <InstallMenuItem className={styles.menuItem} />
            <form action={signOut}>
              <button type="submit" className={styles.menuItem}>
                <LogOut size={14} /> Sign out
              </button>
            </form>
          </div>
        </details>
      </div>
    </nav>
  );

  return (
    <ShellContext.Provider value={ctx}>
      <style>{courseColorCss(courses.map((c) => c.id))}</style>
      <div className={styles.shell} data-collapsed={collapsed} data-drawer={drawerOpen}>
        <a href="#main" className={styles.skip}>
          Skip to content
        </a>

        <header className={styles.topbar}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            aria-expanded={drawerOpen}
          >
            <Menu size={20} />
          </button>
          <Link href="/dashboard" className={styles.brand}>
            <BrandMark />
            <span className={styles.brandName}>LoreBook</span>
          </Link>
          <Link href={newChatHref} className={styles.iconBtn} aria-label="New chat">
            <SquarePen size={18} />
          </Link>
        </header>

        <div className={styles.railSlot}>{rail}</div>
        <button
          type="button"
          className={styles.scrim}
          aria-label="Close menu"
          tabIndex={drawerOpen ? 0 : -1}
          onClick={() => setDrawerOpen(false)}
        />

        {collapsed && (
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.reopen}`}
            onClick={toggleCollapsed}
            aria-label="Show sidebar"
          >
            <PanelLeftOpen size={18} />
          </button>
        )}

        <main id="main" className={styles.main}>
          {children}
        </main>
      </div>
    </ShellContext.Provider>
  );
}

function ToolLink({
  href,
  icon,
  label,
  active,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  active: boolean;
}) {
  return (
    <li>
      <Link href={href} className={styles.tool} data-active={active} aria-current={active ? "page" : undefined}>
        {icon}
        <span>{label}</span>
      </Link>
    </li>
  );
}

function ThreadMenu({ onRename, onDelete }: { onRename: () => void; onDelete: () => void }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const open = pos !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    // Any scroll or resize would leave a fixed menu floating away from its row.
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (open) return setPos(null);
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const MENU_W = 160;
    const MENU_H = 96;
    const below = r.bottom + 4 + MENU_H < window.innerHeight;
    setPos({
      top: below ? r.bottom + 4 : r.top - 4 - MENU_H,
      left: Math.min(Math.max(8, r.right - MENU_W), window.innerWidth - MENU_W - 8),
    });
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={styles.stopMore}
        aria-label="Chat options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <MoreHorizontal size={15} />
      </button>
      {pos &&
        createPortal(
          <div
            className={styles.menu}
            role="menu"
            style={{ top: pos.top, left: pos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setPos(null);
                onRename();
              }}
            >
              <PenLine size={14} /> Rename
            </button>
            <div className={styles.menuSeam} />
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              data-danger
              onClick={() => {
                setPos(null);
                onDelete();
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
