/**
 * Answer marks for the Live quiz: each choice has a shape AND a letter AND
 * a colour, so nobody depends on colour alone.
 */

export const ANSWER_LETTERS = ["A", "B", "C", "D"] as const;
export const ANSWER_NAMES = ["triangle", "diamond", "circle", "square"] as const;

export function AnswerShape({ index, size = 28 }: { index: number; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true, fill: "currentColor" } as const;
  switch (index) {
    case 0:
      return (
        <svg {...common}>
          <path d="M12 3 22 20H2z" />
        </svg>
      );
    case 1:
      return (
        <svg {...common}>
          <path d="M12 2 22 12 12 22 2 12z" />
        </svg>
      );
    case 2:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="10" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="3" y="3" width="18" height="18" rx="2" />
        </svg>
      );
  }
}
