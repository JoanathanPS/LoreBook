import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/supabase/session-user";
import { formatClock } from "@/lib/media/links";
import { SourcePlayer } from "@/components/document/SourcePlayer";
import { MEDIA_DOC_COLUMNS, playerSourceFor, type MediaDocFields } from "@/lib/media/player-source";
import { SlideViewer } from "@/components/document/SlideViewer";
import { DocumentReader } from "@/components/document/DocumentReader";
import { PdfViewer } from "@/components/document/PdfViewer";
import styles from "./page.module.css";

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string; page?: string }>;
}) {
  const { id } = await params;
  const { t, page } = await searchParams;
  const supabase = await createClient();
  const user = await getSessionUser(supabase);
  if (!user) redirect("/login");

  const { data: doc } = await supabase
    .from("documents")
    .select(`id, title, type, storage_path, course_id, status, ${MEDIA_DOC_COLUMNS}`)
    .eq("id", id)
    .single<MediaDocFields & { id: string; title: string; type: string; course_id: string; status: string }>();

  if (!doc) notFound();

  const isMedia = doc.type === "audio" || doc.type === "video";
  const isPdf = doc.type === "pdf";
  const isImage = doc.type === "image";
  const isPptx = doc.type === "pptx";
  const isDocxOrNote = doc.type === "docx" || doc.type === "note";

  // The signed URL and the chunk preview are independent — fetch together.
  const [player, signed, { data: chunks }] = await Promise.all([
    isMedia ? playerSourceFor(supabase, doc) : Promise.resolve(null),
    doc.storage_path && !doc.media_parts
      ? supabase.storage.from("documents").createSignedUrl(doc.storage_path, 3600)
      : Promise.resolve({ data: null }),
    supabase
      .from("document_chunks")
      .select("content, page_ref, chunk_index, timestamp_ref")
      .eq("document_id", id)
      .order("chunk_index", { ascending: true })
      .limit(100),
  ]);
  const signedUrl: string | null = signed.data?.signedUrl ?? null;

  return (
    <>
      <div className={styles.wrap} data-wide={isPdf || isImage || isPptx || isDocxOrNote ? "true" : undefined}>
        <div className={styles.inner}>
          <div className={styles.headerRow}>
            <Link href="/library" className={styles.backLink}>
              ← Back to library
            </Link>
            {signedUrl && (
              <a href={signedUrl} download={doc.title} target="_blank" rel="noreferrer" className={styles.downloadLink}>
                Download original ↗
              </a>
            )}
          </div>

          <h1 className={styles.title}>
            {doc.title}
            {isPdf && page ? <span className={styles.pageBadge}>p. {page}</span> : null}
            {isPptx && page ? <span className={styles.pageBadge}>Slide {page}</span> : null}
            {isDocxOrNote && page ? <span className={styles.pageBadge}>p. {page}</span> : null}
            <span className={styles.typeBadge}>{doc.type.toUpperCase()}</span>
          </h1>

          {isMedia && player ? (
            <>
              <SourcePlayer source={player} startAt={t ? Number(t) : undefined} title={doc.title} />
              {doc.source_url && (
                <a href={doc.source_url} target="_blank" rel="noreferrer" className={styles.downloadLink}>
                  Open original ↗
                </a>
              )}
              {chunks && chunks.length > 0 && <Transcript id={doc.id} chunks={chunks} />}
            </>
          ) : isPdf && signedUrl ? (
            <PdfViewer
              url={signedUrl}
              title={doc.title}
              initialPage={page ? Number(page) || 1 : 1}
              frameClassName={styles.pdfFrame}
            />
          ) : isImage && signedUrl ? (
            <div className={styles.imageViewerWrap}>
              <img src={signedUrl} alt={doc.title} className={styles.imageViewer} />
            </div>
          ) : isPptx ? (
            <div style={{ minHeight: "680px", height: "75vh", borderRadius: "8px", overflow: "hidden", border: "1px solid rgba(160, 124, 62, 0.2)" }}>
              <SlideViewer
                chunks={chunks ?? []}
                initialSlide={page ? Number(page) : 1}
                title={doc.title}
                signedUrl={signedUrl}
              />
            </div>
          ) : isDocxOrNote || (chunks && chunks.length > 0) || signedUrl ? (
            <div style={{ minHeight: "680px", height: "75vh", borderRadius: "8px", overflow: "hidden", border: "1px solid rgba(160, 124, 62, 0.2)" }}>
              <DocumentReader
                chunks={chunks ?? []}
                initialPage={page ? Number(page) : 1}
                title={doc.title}
                signedUrl={signedUrl}
              />
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

/** Timestamped transcript under a video: each line links to its second. */
function Transcript({
  id,
  chunks,
}: {
  id: string;
  chunks: Array<{ content: string; timestamp_ref: number | null }>;
}) {
  return (
    <section className={styles.transcript} aria-label="Transcript">
      <h2>Transcript</h2>
      <ol>
        {chunks.map((c, i) => (
          <li key={i}>
            {c.timestamp_ref !== null ? (
              <Link href={`/document/${id}?t=${Math.floor(c.timestamp_ref)}`} className={styles.stamp} scroll={false}>
                {formatClock(c.timestamp_ref)}
              </Link>
            ) : null}
            <p>{c.content}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
