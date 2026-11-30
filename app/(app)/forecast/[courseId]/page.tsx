import { redirect } from "next/navigation";

/** Departures merged into the Line map; old links land there. */
export default async function ForecastPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  redirect(`/map/${courseId}`);
}
