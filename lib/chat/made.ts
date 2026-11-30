/** What a course has made (flashcards, quizzes, …) and what to pick up next. Client-safe types. */

export type MadeKind = "flashcard_deck" | "quiz" | "summary" | "formula_sheet" | "reel";

export interface MadeItem {
  id: string;
  kind: MadeKind;
  title: string;
  status: string; // generating | ready | error
  createdAt: string;
  mine: boolean;
}

export interface PickUp {
  id: string;
  kind: MadeKind;
  label: string;
  href: string;
}
