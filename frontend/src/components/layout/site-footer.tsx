import { headers } from "next/headers";
import { AppImage } from "@/components/ui/app-image";
import { footerTheme } from "@/lib/brand-theme";
import { FOOTER_LINK_GROUPS } from "@/lib/footer-links";
import { getStore, storeHostFrom } from "@/lib/store-api";
import { FooterBrand } from "./footer-brand";
import { FooterContact } from "./footer-contact";
import { FooterLinkColumn } from "./footer-link-column";
import { FooterNewsletter } from "./footer-newsletter";

export async function SiteFooter() {
  const store = await getStore(storeHostFrom(await headers()));
  const theme = footerTheme(store?.footerColor);

  return (
    <footer className="border-t border-border-subtle bg-bg-surface">
      <div className="container">
        <FooterNewsletter />
      </div>

      {/* Black in both themes, as designed, unless the store picked a footer
          color in the Platform Console. A light one flips the text dark. */}
      <div
        className="bg-black text-white"
        style={theme ? { backgroundColor: theme.background } : undefined}
        data-footer-tone={theme?.light ? "light" : undefined}
      >
        <div className="container">
          <div className="footer-compact:hidden">
            <FooterContact store={store} />

            {/* Phone: the brand, then Quick Links and Informations side by side,
                then Help as one row of links. From lg, four columns in source
                order (brand, Quick Links, Help, Informations). */}
            <div className="grid grid-cols-2 gap-x-6 gap-y-10 py-12 sm:py-16 lg:grid-cols-[1.63fr_1fr_1.1fr_auto] lg:gap-0">
              <FooterBrand store={store} className="col-span-2 lg:col-span-1" />
              {FOOTER_LINK_GROUPS.map((group) => (
                <FooterLinkColumn
                  key={group.title}
                  group={group}
                  inlineOnPhone={group.title === "Help"}
                  className={group.title === "Help" ? "order-last col-span-2 sm:order-none sm:col-span-1" : undefined}
                />
              ))}
            </div>
          </div>

          {/* Its own row under the link columns, set off by a rule */}
          <div className="space-y-4 border-t border-white/10 pt-8 pb-8 footer-compact:border-t-0">
            <h3 className="text-body font-medium text-white">Payment Method</h3>
            {/* Spans the footer's full width at every size, height following
                the strip's ratio, so a phone sees every logo without scrolling. */}
            <AppImage
              src="/payment-methods.png"
              alt="Accepted payment methods: Visa, Mastercard, bKash, Nagad, Rocket and more"
              width={1493}
              height={54}
              sizes="100vw"
              className="h-auto w-full max-w-full"
            />
          </div>

          {/* The end padding keeps the last line clear of the corner chat
              button (56px at right-4, right-6 from sm) when the page is
              scrolled to the bottom. */}
          <div className="flex flex-col gap-2 border-t border-brand-500/40 py-5 pr-16 text-small text-white sm:flex-row sm:items-center sm:justify-between sm:pr-20">
            <p>
              {/* Site Information's Footer Text, when the seller wrote one */}
              {store?.footerText?.trim() || `© ${new Date().getFullYear()} ${store?.name || "ShoPzio"}. All rights reserved.`}
            </p>
            <p>
              Design &amp; Developed By :{" "}
              <a
                href="https://smartsoftinnovation.com"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline-offset-4 transition-colors duration-150 hover:text-brand-300 hover:underline"
              >
                Smartsoft Innovation
              </a>
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
