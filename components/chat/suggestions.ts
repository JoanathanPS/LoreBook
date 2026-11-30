/** Suggested first questions for an empty chat, built from the course's own documents and concepts. */

export interface SourceDoc {
  id: string;
  title: string;
  status: string;
  type: string;
}

export interface ConceptItem {
  id: string;
  name: string;
}

export interface PromptSuggestion {
  id: string;
  category: string;
  title: string;
  prompt: string;
  iconType: "summary" | "concept" | "compare" | "quiz" | "formula";
}

/** "Introduction_to_Philosophy-WEB.pdf" → "Introduction to Philosophy WEB". */
function docName(title: string): string {
  return title.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

export function generatePromptSuggestions(
  courseName: string,
  documents: SourceDoc[],
  concepts: ConceptItem[],
  tutorMode: boolean,
  seed: number,
): PromptSuggestion[] {
  const readyDocs = documents.filter((d) => d.status === "ready" || !d.status);
  const pool: PromptSuggestion[] = [];

  if (tutorMode) {
    if (concepts.length > 0) {
      concepts.forEach((c, idx) => {
        pool.push({
          id: `tutor-c-${idx}`,
          category: "Socratic Inquiry",
          title: `Quiz me: ${c.name}`,
          prompt: `Quiz me step-by-step on ${c.name} without revealing the answer immediately.`,
          iconType: "concept",
        });
      });
    }
    if (readyDocs.length > 0) {
      readyDocs.forEach((d, idx) => {
        pool.push({
          id: `tutor-d-${idx}`,
          category: "Active Recall",
          title: `Challenge me: ${docName(d.title)}`,
          prompt: `Guide me through the hardest concept in ${d.title} by asking me diagnostic questions.`,
          iconType: "quiz",
        });
      });
    }
    pool.push({
      id: "tutor-diagnostic",
      category: "Oral Exam",
      title: "Evaluate my mastery",
      prompt: `Act as a strict but encouraging professor. Ask me 3 probing questions to evaluate my mastery of ${courseName}.`,
      iconType: "quiz",
    });
  } else {
    // 1. Document Deep Dives
    if (readyDocs.length > 0) {
      readyDocs.forEach((d, idx) => {
        pool.push({
          id: `doc-sum-${idx}`,
          category: "Document Overview",
          title: `Summarize ${docName(d.title)}`,
          prompt: `Summarize the core arguments and key takeaways from ${d.title}.`,
          iconType: "summary",
        });
        pool.push({
          id: `doc-form-${idx}`,
          category: "Formulas & Definitions",
          title: `Key terms in ${docName(d.title)}`,
          prompt: `Extract and explain the most crucial formulas, definitions, and theorems in ${d.title}.`,
          iconType: "formula",
        });
      });
    }

    // 2. Concept Deep Dives
    if (concepts.length > 0) {
      concepts.forEach((c, idx) => {
        pool.push({
          id: `conc-exp-${idx}`,
          category: "Core Concept",
          title: `Explain ${c.name}`,
          prompt: `Explain ${c.name} intuitively with a real-world analogy and step-by-step intuition.`,
          iconType: "concept",
        });
      });

      if (concepts.length >= 2) {
        for (let i = 0; i < concepts.length - 1; i += 2) {
          const c1 = concepts[i];
          const c2 = concepts[i + 1];
          pool.push({
            id: `conc-comp-${i}`,
            category: "Synthesis",
            title: `${c1.name} vs. ${c2.name}`,
            prompt: `Compare and contrast ${c1.name} and ${c2.name}. How do they relate and differ?`,
            iconType: "compare",
          });
        }
      }
    }

    // 3. Exam & Practice Questions
    if (readyDocs.length > 0 || concepts.length > 0) {
      pool.push({
        id: "practice-quiz",
        category: "Exam Prep",
        title: "Practice questions with answers",
        prompt: `Generate 3 challenging conceptual exam questions from the material with detailed step-by-step explanations.`,
        iconType: "quiz",
      });
    }

    // Fallbacks if empty
    if (pool.length === 0) {
      pool.push(
        {
          id: "fb-overview",
          category: "Orientation",
          title: `Overview of ${courseName}`,
          prompt: `Give me a structured overview of what topics are covered in ${courseName}.`,
          iconType: "summary",
        },
        {
          id: "fb-foundations",
          category: "Foundations",
          title: "Foundational concepts",
          prompt: `What are the most essential foundational principles I need to understand for ${courseName}?`,
          iconType: "concept",
        },
        {
          id: "fb-study-guide",
          category: "Study Guide",
          title: "Create a revision plan",
          prompt: `Create a prioritized study roadmap for mastering ${courseName}.`,
          iconType: "quiz",
        },
      );
    }
  }

  // Pick up to 4 items cyclically based on seed
  const count = Math.min(4, pool.length);
  const result: PromptSuggestion[] = [];
  for (let i = 0; i < count; i++) {
    const pickIdx = (seed + i) % pool.length;
    result.push(pool[pickIdx]);
  }
  return result;
}
