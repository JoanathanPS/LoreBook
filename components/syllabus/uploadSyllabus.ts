"use client";

import { createClient } from "@/lib/supabase/client";

/** Puts a syllabus PDF in the student's own storage folder and returns its path. The server deletes it after reading. */
export async function uploadSyllabusPdf(file: File): Promise<string> {
  if (!/\.pdf$/i.test(file.name)) throw new Error("Upload the syllabus as a PDF.");
  if (file.size > 25 * 1024 * 1024) throw new Error("That PDF is over 25 MB.");
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in again.");
  const path = `${user.id}/syllabus/${crypto.randomUUID()}.pdf`;
  const { error } = await supabase.storage.from("documents").upload(path, file, { contentType: "application/pdf" });
  if (error) throw new Error(error.message);
  return path;
}
