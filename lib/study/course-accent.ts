import { courseLineVar } from "@/lib/course-color";

/** A course's accent is its line color, so it matches the rail, chat and chips. */
export function courseAccent(courseId: string): string {
  return courseLineVar(courseId);
}
