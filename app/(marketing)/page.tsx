import { GradientMesh } from "@/components/marketing/GradientMesh";
import { Nav } from "@/components/marketing/Nav";
import { Hero } from "@/components/marketing/Hero";
import { FeaturesBento } from "@/components/marketing/FeaturesBento";
import { HowItWorks } from "@/components/marketing/HowItWorks";
import { TransitLine } from "@/components/marketing/TransitLine";
import { AuthorNote } from "@/components/marketing/AuthorNote";
import { Footer } from "@/components/marketing/Footer";
import { LandingMotion } from "@/components/marketing/LandingMotion";
import { StructuredData } from "@/components/marketing/StructuredData";

export default function LandingPage() {
  return (
    <>
      <StructuredData />
      <GradientMesh />
      <Nav />
      <main>
        <Hero />
        <TransitLine />
        <FeaturesBento />
        <HowItWorks />
        <AuthorNote />
      </main>
      <Footer />
      <LandingMotion />
    </>
  );
}
