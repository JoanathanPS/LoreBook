import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import { FileText, MessageSquare, Share2, LayoutDashboard, Target, Settings } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { createCourse } from "@/lib/actions/courses";
import { signOut } from "@/lib/actions/auth";
import { GradientMesh } from "@/components/marketing/GradientMesh";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeading } from "@/components/ui/Marginalia";
import { LibraryUploadLead } from "@/components/library/LibraryUploadLead";
import { Volume } from "@/components/library/Volume";
import { ArtifactGenerator } from "@/components/library/ArtifactGenerator";
import { StudyArtifactsList, type ArtifactItem } from "@/components/library/StudyArtifactsList";
import { CommandPaletteTrigger } from "@/components/command/CommandPaletteTrigger";
import { SoundToggle } from "@/components/audio/SoundToggle";
import { InviteButton } from "@/components/collab/InviteButton";
import { DeleteCourseButton } from "@/components/library/DeleteCourseButton";
import { DocumentLiveProvider } from "@/components/library/DocumentLiveProvider";
import { LiveDocumentStatus } from "@/components/library/LiveDocumentStatus";
import { ContributorBadge } from "@/components/library/ContributorBadge";
import { loadCourseContributors } from "@/lib/collab/contributors";
import { averageMasteryByCourse, type CourseMasteryRow } from "@/lib/study/course-mastery";
import styles from "./page.module.css";

interface DocumentRow {
  id: string;
  title: string;
  type: string;
  status: string;
  stage: string | null;
  progress: number | null;
  processing_started_at: string | null;
  error_message: string | null;
  user_id: string;
  created_at: string | null;
  document_chunks: { count: number }[];
}

interface CourseRow {
  id: string;
  name: string;
  user_id: string;
  created_at: string | null;
  documents: DocumentRow[] | null;
  study_artifacts: ArtifactItem[] | null;
}

function time(value: string | null | undefined): number {
  return value ? new Date(value).getTime() || 0 : 0;
}

/** The volume most recently written into: newest document, else newest course. */
function mostRecentCourseId(courses: CourseRow[]): string | null {
  let best: { id: string; at: number } | null = null;
  for (const c of courses) {
    const newestDoc = Math.max(0, ...(c.documents ?? []).map((d) => time(d.created_at)));
    const at = Math.max(newestDoc, time(c.created_at));
    if (!best || at > best.at) best = { id: c.id, at };
  }
  return best?.id ?? null;
}

export default async function LibraryPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: courses, error: coursesError }, { data: masteryRows }, contributors] = await Promise.all([
    supabase
      .from("courses")
      .select(
        "id, name, user_id, created_at, documents(id, title, type, status, stage, progress, processing_started_at, error_message, user_id, created_at, document_chunks(count)), study_artifacts(id, kind, title, status, created_at)",
      )
      .order("created_at", { ascending: true })
      .returns<CourseRow[]>(),
    supabase
      .from("mastery_scores")
      .select("score, concepts!inner(course_id)")
      .eq("user_id", user.id)
      .returns<CourseMasteryRow[]>(),
    loadCourseContributors(supabase),
  ]);

  if (coursesError) {
    // A courses row can genuinely exist while this query still fails (RLS
    // policy error, bad migration state, etc.) — showing the empty state
    // in that case hides a real problem, so surface it instead.
    console.error("[library] failed to load courses:", coursesError);
  }

  const courseList = courses ?? [];
  const masteryByCourse = averageMasteryByCourse(masteryRows);
  const defaultCourseId = mostRecentCourseId(courseList);

  return (
    <>
      <GradientMesh />
      <div className={styles.wrap}>
        <header className={styles.header}>
          <div className={styles.headerInner}>
            <Link href="/dashboard" className={styles.brand}>
              <Image
                src="/brand/lore-header-v2.png"
                alt="LoreBook"
                width={150}
                height={40}
                priority
                className={styles.logoImg}
              />
            </Link>
            <div className={styles.nav}>
              <CommandPaletteTrigger />
              <SoundToggle />
              <Button render={<Link href="/dashboard" />} nativeButton={false} variant="ghost" size="sm">
                <LayoutDashboard size={14} />
                Dashboard
              </Button>
              <Button render={<Link href="/settings" />} nativeButton={false} variant="ghost" size="sm">
                <Settings size={14} />
                Settings
              </Button>
              <form action={signOut}>
                <Button type="submit" variant="ghost" size="sm">
                  Sign out
                </Button>
              </form>
            </div>
          </div>
        </header>

        <DocumentLiveProvider userId={user.id}>
          <main className={styles.main}>
            <PageHeading
              eyebrow="Library"
              title="The shelf."
              lede="Each course is a volume. Drop in slides, notes or lecture recordings and LoreBook reads them, so you can ask questions and practise from your own material."
            />

            {coursesError ? (
              <div className={styles.empty} role="alert">
                Couldn&rsquo;t load your courses ({coursesError.message}). If you can see
                rows in the Supabase table editor but not here, your database is
                likely missing a migration — check that every file in
                supabase/migrations has been run, especially 0009_fix_rls_recursion.sql.
              </div>
            ) : courseList.length === 0 || !defaultCourseId ? (
              // No volumes yet: starting one is the only thing to do here.
              <section className={styles.firstVolume} aria-labelledby="first-volume-heading">
                <h2 id="first-volume-heading" className={styles.firstVolumeTitle}>
                  Start your first volume
                </h2>
                <p className={styles.firstVolumeText}>
                  Name it after the course you&rsquo;re studying. You&rsquo;ll add its material next.
                </p>
                <form action={createCourse} className={styles.createFormLead}>
                  <Input name="name" placeholder="e.g. Thermodynamics" aria-label="Course name" required />
                  <Button type="submit">Create volume</Button>
                </form>
              </section>
            ) : (
              <LibraryUploadLead
                courses={courseList.map((c) => ({ id: c.id, name: c.name }))}
                defaultCourseId={defaultCourseId}
              />
            )}

            {!coursesError && courseList.length > 0 && (
              <section className={styles.shelf} aria-labelledby="shelf-heading">
                <div className={styles.shelfHead}>
                  <h2 id="shelf-heading" className={styles.shelfTitle}>
                    Volumes
                  </h2>
                  <form action={createCourse} className={styles.createForm}>
                    <Input name="name" placeholder="New course name" aria-label="New course name" required />
                    <Button type="submit" variant="outline">
                      Add volume
                    </Button>
                  </form>
                </div>

                <ul className={styles.volumes}>
                  {courseList.map((course) => {
                    const documents = course.documents ?? [];
                    const studyArtifacts = course.study_artifacts ?? [];
                    const isOwner = course.user_id === user.id;
                    const people = contributors.get(course.id);
                    const isGroupCourse = !isOwner || (people?.size ?? 0) > 1;
                    const inProgress = documents.some((d) => d.status !== "ready" && d.status !== "error");

                    return (
                      <Volume
                        key={course.id}
                        as="li"
                        courseId={course.id}
                        name={course.name}
                        href={`/chat/${course.id}`}
                        documentCount={documents.length}
                        mastery={masteryByCourse.get(course.id) ?? null}
                        badge={!isOwner ? "Shared" : null}
                        actions={
                          <>
                            <Button
                              render={<Link href={`/chat/${course.id}`} />}
                              nativeButton={false}
                              variant="outline"
                              size="sm"
                            >
                              <MessageSquare size={14} />
                              Ask
                            </Button>
                            <Button
                              render={<Link href={`/graph/${course.id}`} />}
                              nativeButton={false}
                              variant="ghost"
                              size="sm"
                            >
                              <Share2 size={14} />
                              Map
                            </Button>
                            <Button
                              render={<Link href={`/predict/${course.id}`} />}
                              nativeButton={false}
                              variant="ghost"
                              size="sm"
                            >
                              <Target size={14} />
                              Predict
                            </Button>
                          </>
                        }
                      >
                        <details className={styles.details} open={inProgress || undefined}>
                          <summary className={styles.summary}>
                            Documents and study tools
                          </summary>

                          <div className={styles.detailsBody}>
                            {documents.length > 0 ? (
                              <div className={styles.docList}>
                                {documents.map((doc) => (
                                  <div key={doc.id} className={styles.docRow}>
                                    <FileText size={14} aria-hidden="true" />
                                    <span className={styles.docTitle}>{doc.title}</span>
                                    <span className={styles.docType}>{doc.type}</span>
                                    {(isGroupCourse || doc.user_id !== user.id) && (
                                      <ContributorBadge
                                        uploaderId={doc.user_id}
                                        currentUserId={user.id}
                                        name={people?.get(doc.user_id) ?? null}
                                      />
                                    )}
                                    <LiveDocumentStatus
                                      initial={{
                                        id: doc.id,
                                        status: doc.status,
                                        stage: doc.stage,
                                        progress: doc.progress ?? 0,
                                        error_message: doc.error_message,
                                        processing_started_at: doc.processing_started_at,
                                      }}
                                      title={doc.title}
                                      chunkCount={doc.document_chunks[0]?.count ?? 0}
                                      canManage={doc.user_id === user.id}
                                    />
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className={styles.noDocs}>
                                Nothing bound in yet. Choose this volume in &ldquo;Add material&rdquo; above and drop a file.
                              </p>
                            )}

                            <div className={styles.studySection}>
                              <h4 className={styles.studyLabel}>Study tools</h4>
                              <ArtifactGenerator courseId={course.id} courseName={course.name} />
                              <StudyArtifactsList
                                artifacts={[...studyArtifacts].sort(
                                  (a, b) => time(b.created_at) - time(a.created_at),
                                )}
                                isOwner={isOwner}
                              />
                            </div>

                            {isOwner && (
                              <div className={styles.manage}>
                                <InviteButton courseId={course.id} />
                                <DeleteCourseButton courseId={course.id} courseName={course.name} />
                              </div>
                            )}
                          </div>
                        </details>
                      </Volume>
                    );
                  })}
                </ul>
              </section>
            )}
          </main>
        </DocumentLiveProvider>
      </div>
    </>
  );
}
