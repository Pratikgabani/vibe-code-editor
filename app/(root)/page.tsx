import { HeroSection } from "@/modules/home/hero-section";
import { CapabilitiesStrip } from "@/modules/home/capabilities-strip";
import { FeatureShowcase } from "@/modules/home/feature-showcase";
import { WorkflowSection } from "@/modules/home/workflow-section";
import { EditorShowcase } from "@/modules/home/editor-showcase";
import { FinalCta } from "@/modules/home/final-cta";

export default function Home() {
  return (
    <>
      <HeroSection />
      <CapabilitiesStrip />
      <FeatureShowcase />
      <WorkflowSection />
      <EditorShowcase />
      <FinalCta />
    </>
  );
}
