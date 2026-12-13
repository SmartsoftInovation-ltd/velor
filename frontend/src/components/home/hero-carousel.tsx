"use client";

import { useRef } from "react";
import Link from "next/link";
import type { Swiper as SwiperType } from "swiper";
import { Autoplay, Navigation, Pagination } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import { AppImage } from "@/components/ui/app-image";
import { buttonClassName } from "@/components/ui/button";
import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@/components/ui/icons";
import type { HeroSlide } from "@/lib/hero-slides";
import "swiper/css";
import "swiper/css/pagination";

export function HeroCarousel({
  slides,
  bannerLayout,
}: {
  slides: HeroSlide[];
  /** The store's banner choice; a full-bleed image needs the whole viewport's width */
  bannerLayout?: string;
}) {
  const swiperRef = useRef<SwiperType | null>(null);

  return (
    // A phone always gets the boxed card: inset, rounded, as wide as the
    // image's own ratio allows. From sm the store's banner layout decides.
    <div className="relative mx-4 mt-4 overflow-hidden rounded-2xl shadow-md sm:mx-0 sm:mt-0 sm:overflow-visible sm:rounded-none sm:shadow-none banner-boxed:sm:mx-auto banner-boxed:sm:mt-6 banner-boxed:sm:w-[min(100%-2rem,var(--container-content))] banner-boxed:sm:overflow-hidden banner-boxed:sm:rounded-2xl">
      <Swiper
        modules={[Autoplay, Navigation, Pagination]}
        autoplay={{ delay: 5000, disableOnInteraction: false, pauseOnMouseEnter: true }}
        pagination={{ clickable: true }}
        // Draggable with a mouse as well as a finger
        grabCursor
        speed={600}
        onBeforeInit={(swiper) => {
          swiperRef.current = swiper;
        }}
        loop
        className="hero-swiper w-full sm:h-[440px] lg:h-[460px]"
      >
        {slides.map((slide, index) => (
          <SwiperSlide key={slide.id}>
            {/* On a phone the slide is the seller's banner picture alone (it
                usually carries its own words), and the whole card is the link.
                The text panel stays in the page for screen readers. From sm the
                words get their own brand panel beside the image. */}
            <div className="relative flex aspect-2/1 h-full w-full flex-col bg-brand-500 sm:aspect-auto sm:flex-row">
              {/* draggable off: a native link drag would swallow the swipe */}
              <Link href={slide.ctaHref} tabIndex={-1} aria-hidden="true" draggable={false} className="absolute inset-0 z-3 sm:hidden" />
              <div className="relative z-2 flex flex-1 flex-col justify-center gap-4 max-sm:sr-only sm:gap-5 sm:px-10 sm:py-10 lg:pl-[max(2rem,calc((100vw-var(--container-content))/2+2rem))] banner-boxed:lg:pl-16">
                {slide.eyebrow && (
                  <span className="w-fit rounded-full bg-white/15 px-3 py-1 text-caption font-semibold uppercase tracking-wide text-on-brand banner-full:text-white">
                    {slide.eyebrow}
                  </span>
                )}
                <h2 className="max-w-md text-h2 font-extrabold break-words text-on-brand sm:text-display banner-full:text-white">
                  {slide.title}
                </h2>
                <p className="max-w-sm text-body text-on-brand/90 banner-full:text-white/90">
                  {slide.description}
                </p>
                {/* The seller's banner link: a page on this shop or another site */}
                <Link
                  href={slide.ctaHref}
                  className={`${buttonClassName("onBrand", "lg")} mt-2 w-fit rounded-full`}
                >
                  <span className="relative z-2">{slide.ctaLabel}</span>
                  <span className="relative z-2 flex shrink-0 [&>svg]:size-4" aria-hidden="true">
                    <ArrowRightIcon />
                  </span>
                </Link>
              </div>

              {/* Keeps the words readable once the image runs behind them */}
              <span
                aria-hidden="true"
                className="absolute inset-0 z-1 hidden bg-linear-to-r from-black/75 via-black/45 to-black/10 sm:banner-full:block"
              />

              <div className="absolute inset-0 h-full w-full sm:relative sm:inset-auto sm:w-[45%] sm:shrink-0 lg:w-[38%] banner-full:sm:absolute banner-full:sm:inset-0 banner-full:sm:w-full banner-full:lg:w-full banner-boxed:lg:w-[45%]">
                <AppImage
                  src={slide.image}
                  alt={slide.alt}
                  fill
                  sizes={bannerLayout === "full" ? "100vw" : "(min-width: 640px) 45vw, 100vw"}
                  loading={index === 0 ? "eager" : "lazy"}
                  fetchPriority={index === 0 ? "high" : undefined}
                  draggable={false}
                  className="object-cover select-none"
                />
              </div>
            </div>
          </SwiperSlide>
        ))}
      </Swiper>

      <button
        type="button"
        aria-label="Previous slide"
        onClick={() => swiperRef.current?.slidePrev()}
        className="absolute left-3 top-1/2 z-10 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[var(--brand-ink)] shadow-md backdrop-blur-sm transition-[background-color,box-shadow] duration-200 ease-[var(--ease-hover)] hover:bg-white hover:shadow-lg sm:left-5 sm:flex"
      >
        <ChevronLeftIcon className="size-5" />
      </button>
      <button
        type="button"
        aria-label="Next slide"
        onClick={() => swiperRef.current?.slideNext()}
        className="absolute right-3 top-1/2 z-10 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[var(--brand-ink)] shadow-md backdrop-blur-sm transition-[background-color,box-shadow] duration-200 ease-[var(--ease-hover)] hover:bg-white hover:shadow-lg sm:right-5 sm:flex"
      >
        <ChevronRightIcon className="size-5" />
      </button>
    </div>
  );
}
