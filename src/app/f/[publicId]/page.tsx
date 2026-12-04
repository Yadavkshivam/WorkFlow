import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { findActiveSource } from "@/modules/leads/sources";
import { PublicLeadForm } from "@/components/leads/PublicLeadForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Contact us", robots: { index: false, follow: false } };

// Public hosted lead form. No sign-in; the unguessable id is the access key.
export default async function PublicFormPage({ params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;
  const source = await findActiveSource(publicId, "FORM");
  if (!source) notFound();

  const business = source.workspace.name === "Personal workspace" ? "us" : source.workspace.name;

  return (
    <main className="min-h-screen bg-white flex items-start justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <h1 className="text-2xl font-semibold text-zinc-900">Get in touch with {business}</h1>
        <p className="mt-1 mb-6 text-sm text-zinc-500">Leave your details and we’ll reply shortly.</p>
        <PublicLeadForm publicId={publicId} />
      </div>
    </main>
  );
}
