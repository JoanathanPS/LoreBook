import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import { FileText, MessageSquare, Sparkles, Share2, LayoutDashboard, Target, Settings } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { createCourse } from "@/lib/actions/courses";
import { signOut } from "@/lib/actions/auth";
import { GradientMesh } from "@/components/marketing/GradientMesh";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UploadDropzone } from "@/components/library/UploadDropzone";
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
import { courseAccent } from "@/lib/study/course-accent";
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
  document_chunks: { count: number }[];
}

interface CourseRow {
  id: string;
  name: string;
  user_id: string;
  documents: DocumentRow[] | null;
  study_artifacts: ArtifactItem[] | null;
}

export default async function LibraryPage() {
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: courses, error: coursesError }, contributors] = await Promise.all([
    supabase
      .from("courses")
      .select(
        "id, name, user_id, documents(id, title, type, status, stage, progress, processing_started_at, error_message, user_id, document_chunks(count)), study_artifacts(id, kind, title, status, created_at)",
      )
      .order("created_at", { ascending: true })
      .returns<CourseRow[]>(),
    loadCourseContributors(supabase),
  ]);

  if (coursesError) {
    // A courses row can genuinely exist while this query still fails (RLS
    // policy error, bad migration state, etc.) — showing the empty state
    // in that case hides a real problem, so surface it instead.
    console.error("[library] failed to load courses:", coursesError);
  }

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
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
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
          <h1 className={styles.title}>The shelf.</h1>

          <form action={createCourse} className={styles.createForm}>
            <Input name="name" placeholder="New course name (e.g. Thermodynamics)" required />
            <Button type="submit">Create</Button>
          </form>

          {coursesError ? (
            <div className={styles.empty}>
              Couldn&rsquo;t load your courses ({coursesError.message}). If you can see
              rows in the Supabase table editor but not here, your database is
              likely missing a migration — check that every file in
              supabase/migrations has been run, especially 0009_fix_rls_recursion.sql.
            </div>
          ) : !courses || courses.length === 0 ? (
            <div className={styles.empty}>
              No courses yet — create one above, then upload the material you want to
              study from into it.
            </div>
          ) : (
            <div className={styles.courses}>
              {courses.map((course) => {
                const documents = course.documents ?? [];
                const studyArtifacts = course.study_artifacts ?? [];
                const isOwner = course.user_id === user.id;
                const people = contributors.get(course.id);
                const isGroupCourse = !isOwner || (people?.size ?? 0) > 1;
                return (
                <div
                  key={course.id}
                  className={styles.courseCard}
                  style={{ borderLeftColor: courseAccent(course.id) }}
                >
                  <div className={styles.courseHeader}>
                    <div className={styles.courseName}>
                      {course.name}
                      {!isOwner && <span className={styles.sharedBadge}>Shared</span>}
                    </div>
                    <div className={styles.courseActions}>
                      <Button
                        render={<Link href={`/chat/${course.id}`} />}
                        nativeButton={false}
                        variant="outline"
                        size="sm"
                      >
                        <MessageSquare size={14} />
                        Chat
                      </Button>
                      <Button
                        render={<Link href={`/graph/${course.id}`} />}
                        nativeButton={false}
                        variant="outline"
                        size="sm"
                      >
                        <Share2 size={14} />
                        Graph
                      </Button>
                      <Button
                        render={<Link href={`/predict/${course.id}`} />}
                        nativeButton={false}
                        variant="outline"
                        size="sm"
                      >
                        <Target size={14} />
                        Predict
                      </Button>
                      {isOwner && <InviteButton courseId={course.id} />}
                      {isOwner && (
                        <DeleteCourseButton courseId={course.id} courseName={course.name} />
                      )}
                    </div>
                  </div>

                  <UploadDropzone courseId={course.id} />

                  {documents.length > 0 && (
                    <div className={styles.docList}>
                      {documents.map((doc) => (
                        <div key={doc.id} className={styles.docRow}>
                          <FileText size={14} />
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
                  )}

                  <div className={styles.studySection}>
                    <div className={styles.studyLabel}>
                      <Sparkles size={13} />
                      Study tools
                    </div>
                    <ArtifactGenerator courseId={course.id} courseName={course.name} />

                    <StudyArtifactsList
                      artifacts={[...studyArtifacts].sort(
                        (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
                      )}
                      isOwner={isOwner}
                    />
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </main>
        </DocumentLiveProvider>
      </div>
    </>
  );
}
