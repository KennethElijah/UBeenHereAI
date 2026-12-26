import HeroSection from "@/components/HeroSection";
import ResearchDevicesSection from "@/components/ResearchDevicesSection";

export default function Home() {
  return (
    <main className="min-h-screen w-full bg-[#060609] overflow-x-hidden">
      <HeroSection />
      <ResearchDevicesSection />
    </main>
  );
}
