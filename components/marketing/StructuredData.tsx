import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

/**
 * schema.org JSON-LD for the landing page: tells search engines the site's
 * name and that LoreBook is a free web app for studying. Shown in rich
 * results; checked with https://search.google.com/test/rich-results.
 */
const data = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      inLanguage: "en",
    },
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      applicationCategory: "EducationalApplication",
      operatingSystem: "Web",
      browserRequirements: "Requires JavaScript and a modern browser.",
      image: `${SITE_URL}/opengraph-image`,
      offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
      featureList: [
        "Study rooms with voice channels and screen share for each course",
        "Answers cited to the exact page of your own course material",
        "Flashcards, quizzes and summaries made from your sources",
        "Line map of a course's topics with an exam forecast",
        "Mock exam papers marked against a mark scheme",
      ],
      author: { "@type": "Person", name: "Joanathan", url: "https://joanathan.in" },
      isPartOf: { "@id": `${SITE_URL}/#website` },
    },
  ],
};

export function StructuredData() {
  return (
    <script
      type="application/ld+json"
      // Static, server-built JSON; "<" escaped so it can never close the tag.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
