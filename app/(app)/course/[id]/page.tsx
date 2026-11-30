import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarCheck, FileText, MessageSquare, Network, Swords, Target } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { loadCourseContributors } from "@/lib/collab/contributors";
import { averageMasteryByCourse, type CourseMasteryRow } from "@/lib/study/course-mastery";
import { courseLineVar } from "@/lib/course-color";
import { DocumentLiveProvider } from "@/components/library/DocumentLiveProvider";
import { LiveDocumentStatus } from "@/components/library/LiveDocumentStatus";
import { UploadDropzone } from "@/components/library/UploadDropzone";
import { ContributorBadge } from "@/components/library/ContributorBadge";
import { StudyArtifactsList, type ArtifactItem } from "@/components/library/StudyArtifactsList";
import { InviteButton } from "@/components/collab/InviteButton";
import { DeleteCourseButton } from "@/components/library/DeleteCourseButton";
import { CourseTitle } from "@/components/library/CourseTitle";
import styles from "./page.module.css";

interface DocRow {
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
  is_exam_paper: boolean | null;
  document_chunks: { count: number }[];
}

interface CourseRow {
  id: string;
  name: string;
  user_id: string;
  documents: DocRow[] | null;
  study_artifacts: ArtifactItem[] | null;
}

const TYPE_LABEL: Record<string, string> = {
  pdf: "PDF",
  pptx: "Slides",
  ppt: "Slides",
  docx: "Doc",
  image: "Image",
  audio: "Audio",
  video: "Video",
  text: "Notes",
};

const t = (v: string | null | undefined) => (v ? new Date(v).getTime() || 0 : 0);

/** A course's hub: its sources, its practice material, its people. */
export default async function CourseHubPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const [{ data: course }, { data: masteryRows }, contributors] = await Promise.all([
    supabase
      .from("courses")
      .select(
        "id, name, user_id, documents(id, title, type, status, stage, progress, processing_started_at, error_message, user_id, created_at, is_exam_paper, document_chunks(count)), study_artifacts(id, kind, title, status, created_at)",
      )
      .eq("id", id)
      .maybeSingle<CourseRow>(),
    supabase
      .from("mastery_scores")
      .select("score, concepts!inner(course_id)")
      .eq("user_id", user.id)
      .eq("concepts.course_id", id)
      .returns<CourseMasteryRow[]>(),
    loadCourseContributors(supabase),
  ]);
  if (!course) notFound();

  const isOwner = course.user_id === user.id;
  const docs = [...(course.documents ?? [])].sort((a, b) => t(b.created_at) - t(a.created_at));
  const artifacts = [...(course.study_artifacts ?? [])].sort((a, b) => t(b.created_at) - t(a.created_at));
  const people = contributors.get(course.id) ?? new Map<string, string>();
  const isGroup = !isOwner || people.size > 1;
  const mastery = averageMasteryByCourse(masteryRows).get(course.id) ?? null;
  const ready = docs.filter((d) => d.status === "ready").length;

  return (
    <div className={styles.page} style={{ "--line": courseLineVar(course.id) } as React.CSSProperties}>
      <header className={styles.head}>
        <span className={styles.lineMark} aria-hidden />
        <div className={styles.titleRow}>
          <div>
            <CourseTitle courseId={course.id} name={course.name} canEdit={isOwner} />
            <p className={styles.sub}>
              {ready} {ready === 1 ? "source" : "sources"} ready
              {mastery !== null && <> · {Math.round(mastery * 100)}% mastered</>}
              {people.size > 1 && <> · {people.size} riders</>}
            </p>
          </div>
          <Link href={`/chat/${course.id}`} className={styles.ask}>
            <MessageSquare size={17} /> Ask this course
          </Link>
        </div>
        <nav className={styles.tools} aria-label="Course tools">
          <Link href={`/map/${course.id}`} className={styles.tool}>
            <Network size={15} /> Line map
          </Link>
          <Link href={`/forecast/${course.id}`} className={styles.tool}>
            <Target size={15} /> Departures
          </Link>
          <Link href="/plan" className={styles.tool}>
            <CalendarCheck size={15} /> Timetable
          </Link>
          <Link href="/battle" className={styles.tool}>
            <Swords size={15} /> Quiz battle
          </Link>
          {isOwner && <InviteButton courseId={course.id} />}
        </nav>
      </header>

      <DocumentLiveProvider userId={user.id}>
        <section className={styles.section} aria-labelledby="sources">
          <div className={styles.sectionHead}>
            <h2 id="sources">Sources</h2>
            <span className={styles.count}>{docs.length}</span>
          </div>
          <UploadDropzone courseId={course.id} compact={docs.length > 0} />
          {docs.length > 0 ? (
            <ul className={styles.table}>
              {docs.map((doc) => (
                <li key={doc.id} className={styles.docRow}>
                  <FileText size={16} className={styles.docIcon} aria-hidden />
                  <Link href={`/document/${doc.id}`} className={styles.docTitle} title={doc.title}>
                    {doc.title}
                  </Link>
                  <span className={styles.docType}>
                    {TYPE_LABEL[doc.type] ?? doc.type}
                    {doc.is_exam_paper ? " · past paper" : ""}
                  </span>
                  {isGroup && (
                    <ContributorBadge
                      uploaderId={doc.user_id}
                      currentUserId={user.id}
                      name={people.get(doc.user_id) ?? null}
                    />
                  )}
                  <span className={styles.docStatus}>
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
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.hint}>Drop in lecture slides, notes, a recording or a past paper. Answers will cite them page by page.</p>
          )}
        </section>
      </DocumentLiveProvider>

      <section className={styles.section} aria-labelledby="practice">
        <div className={styles.sectionHead}>
          <h2 id="practice">Practice</h2>
          <span className={styles.count}>{artifacts.length}</span>
        </div>
        <p className={styles.hint}>
          Make flashcards, quizzes and summaries from any chat: press <strong>Make</strong> in the message box.{" "}
          <Link href={`/chat/${course.id}`}>Open a chat</Link>
        </p>
        {artifacts.length > 0 && <StudyArtifactsList artifacts={artifacts} isOwner={isOwner} showFilters={false} />}
      </section>

      {people.size > 1 && (
        <section className={styles.section} aria-labelledby="riders">
          <div className={styles.sectionHead}>
            <h2 id="riders">Riders</h2>
            <span className={styles.count}>{people.size}</span>
          </div>
          <ul className={styles.people}>
            {[...people.entries()].map(([uid, name]) => (
              <li key={uid}>
                <span className={styles.avatar} aria-hidden>
                  {(name || "?").slice(0, 1).toUpperCase()}
                </span>
                {uid === user.id ? "You" : name}
                {uid === course.user_id && <span className={styles.ownerTag}>owner</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {isOwner && (
        <section className={styles.danger} aria-labelledby="danger">
          <div>
            <h2 id="danger">Delete course</h2>
            <p className={styles.hint}>Removes its sources, chats and practice material for everyone in it.</p>
          </div>
          <DeleteCourseButton courseId={course.id} courseName={course.name} />
        </section>
      )}
    </div>
  );
}
