import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage } from "@/components/info/info-page";
import { ChevronDownIcon } from "@/components/ui/icons";
import { JsonLd } from "@/components/ui/json-ld";
import { FAQ } from "@/lib/faq";

export const metadata: Metadata = {
  alternates: { canonical: "/faq" },
  title: "FAQ",
  description: "Answers to common questions about ordering, payment, delivery and returns.",
};

const faqJsonLd = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.flatMap((group) =>
    group.items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  ),
};

/* Native <details>: each answer opens without JavaScript and stays reachable
   by keyboard and screen readers. */
export default function FaqPage() {
  return (
    <InfoPage title="Frequently asked questions" intro="Answers to common questions about ordering, payment, delivery and returns.">
      <JsonLd data={faqJsonLd} />

      <div className="grid gap-8 lg:grid-cols-[14rem_1fr] lg:gap-12">
        <nav aria-label="FAQ topics" className="hidden lg:block">
          <ul className="sticky top-[calc(var(--header-h)+1rem)] space-y-1">
            {FAQ.map((group) => (
              <li key={group.title}>
                <a
                  href={`#${slug(group.title)}`}
                  className="block rounded-md px-3 py-2 text-small font-medium text-text-secondary transition-colors duration-150 hover:bg-bg-hover hover:text-text-primary"
                >
                  {group.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-10">
          {FAQ.map((group) => (
            <section key={group.title} id={slug(group.title)} className="scroll-mt-[calc(var(--header-h)+1rem)]">
              <h2 className="mb-4 text-h3 font-semibold tracking-tight text-text-primary">{group.title}</h2>
              <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-bg-surface">
                {group.items.map((item) => (
                  <details key={item.question} className="group">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 text-body font-medium text-text-primary transition-colors duration-150 hover:bg-bg-hover sm:px-5 [&::-webkit-details-marker]:hidden">
                      {item.question}
                      <ChevronDownIcon className="size-5 shrink-0 text-text-tertiary transition-transform duration-200 group-open:rotate-180" />
                    </summary>
                    <p className="px-4 pb-4 text-small leading-relaxed text-text-secondary sm:px-5">{item.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          ))}

          <div className="rounded-xl border border-border-subtle bg-bg-sunken p-5 sm:p-6">
            <p className="text-body font-semibold text-text-primary">Still have a question?</p>
            <p className="mt-1 text-small text-text-secondary">
              Our team is happy to help.{" "}
              <Link href="/contact" className="font-medium text-text-brand hover:underline">
                Contact us
              </Link>
            </p>
          </div>
        </div>
      </div>
    </InfoPage>
  );
}

function slug(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}
