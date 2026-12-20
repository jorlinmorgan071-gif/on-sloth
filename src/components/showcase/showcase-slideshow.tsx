/**
 * The slow, steady showcase slideshow.
 *
 * A calm, luxury-pace hero carousel for the welcome screen:
 *
 * - Embla Carousel physics for butter-smooth swipe/drag with zero jank,
 * - relaxed 8-second auto-advance with a seamless crossfade and an
 *   ultra-subtle Ken Burns drift (scale 1 → 1.04, GPU transform only),
 * - pauses automatically on hover, focus or any pointer interaction and
 *   resumes smoothly afterwards,
 * - minimal dot pills with a `layoutId`-morphing active indicator and a
 *   linear progress fill so the remaining time is always visible,
 * - keyboard arrows, click-to-jump and swipe navigation — no flashes or
 *   layout shifts (fixed aspect-ratio frame),
 * - the next slide's image is preloaded in the background,
 * - `prefers-reduced-motion` disables the drift and progress autoplay
 *   visuals, leaving clean subtle fades.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import useEmblaCarousel from "embla-carousel-react";
import Autoplay from "embla-carousel-autoplay";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "../../lib/utils";
import { EASE_PREMIUM } from "../../lib/motion";

/** One slide of the showcase. */
export interface ShowcaseSlide {
  src: string;
  title: string;
  caption: string;
  alt: string;
}

export const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    src: "/showcase/slide-1.webp",
    title: "Live typing, human rhythm",
    caption:
      "Your draft appears in Word keystroke by keystroke — bursts, pauses, and the occasional self-correction.",
    alt: "A document being typed live with a glowing violet cursor",
  },
  {
    src: "/showcase/slide-2.webp",
    title: "Spreadsheets that build themselves",
    caption:
      "Structured values, real SUM / AVERAGE / VLOOKUP formulas, bold headers, auto-fit columns.",
    alt: "A dark spreadsheet with glowing formula cells and a chart",
  },
  {
    src: "/showcase/slide-3.webp",
    title: "Freezes the instant you move",
    caption:
      "One touch of the mouse and GhostType halts mid-keystroke — checkpointed and waiting for you.",
    alt: "A pause symbol appearing over a desktop the moment a hand moves",
  },
  {
    src: "/showcase/slide-4.webp",
    title: "A HUD that stays out of the way",
    caption:
      "The full window melts into a floating glass pill with live WPM, timer and one-thumb controls.",
    alt: "A floating glass pill overlay with a glowing status orb",
  },
  {
    src: "/showcase/slide-5.webp",
    title: "Bring your own key",
    caption:
      "OpenAI, Anthropic, Gemini or a local model — your keys live in the OS keychain, never on disk.",
    alt: "A glowing key floating above a secure platform of provider nodes",
  },
];

/** Auto-advance pace: calm and luxurious. */
const AUTOPLAY_MS = 8000;

type AutoplayControls = { play: () => void; stop: () => void };

export interface ShowcaseSlideshowProps {
  slides?: ShowcaseSlide[];
  className?: string;
}

export function ShowcaseSlideshow({
  slides = SHOWCASE_SLIDES,
  className,
}: ShowcaseSlideshowProps) {
  const reduced = useReducedMotion();
  const [emblaRef, emblaApi] = useEmblaCarousel(
    { loop: true, duration: 32 },
    [Autoplay({ delay: AUTOPLAY_MS, stopOnInteraction: false })],
  );
  const [selected, setSelected] = useState(0);
  const [paused, setPaused] = useState(false);

  const hovering = useRef(false);
  const focused = useRef(false);

  // Track the active slide.
  useEffect(() => {
    if (!emblaApi) return;
    const onSelect = () => setSelected(emblaApi.selectedScrollSnap());
    emblaApi.on("select", onSelect);
    onSelect();
    return () => {
      emblaApi.off("select", onSelect);
    };
  }, [emblaApi]);

  // Preload the next slide's image so transitions never stall or flash.
  useEffect(() => {
    if (slides.length < 2) return;
    const next = slides[(selected + 1) % slides.length];
    const img = new Image();
    img.src = next.src;
  }, [selected, slides]);

  const autoplayControls = useCallback((): AutoplayControls | undefined => {
    // The plugin instance is exposed once Embla has mounted it.
    const plugins = emblaApi?.plugins?.() as
      | { autoplay?: AutoplayControls }
      | undefined;
    return plugins?.autoplay;
  }, [emblaApi]);

  const pause = useCallback(() => {
    autoplayControls()?.stop();
    setPaused(true);
  }, [autoplayControls]);

  const resume = useCallback(() => {
    if (!hovering.current && !focused.current) {
      autoplayControls()?.play();
      setPaused(false);
    }
  }, [autoplayControls]);

  const jumpTo = useCallback(
    (index: number) => {
      emblaApi?.scrollTo(index);
    },
    [emblaApi],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "ArrowLeft") emblaApi?.scrollPrev();
      if (event.key === "ArrowRight") emblaApi?.scrollNext();
    },
    [emblaApi],
  );

  return (
    <div
      className={cn(
        "card-glass zoom-media group relative overflow-hidden rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      role="region"
      aria-roledescription="carousel"
      aria-label="GhostType feature showcase"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerEnter={() => {
        hovering.current = true;
        pause();
      }}
      onPointerLeave={() => {
        hovering.current = false;
        resume();
      }}
      onFocus={() => {
        focused.current = true;
        pause();
      }}
      onBlur={() => {
        focused.current = false;
        resume();
      }}
    >
      {/* The viewport — a fixed aspect frame eliminates layout shift. */}
      <div
        ref={emblaRef}
        className="aspect-video w-full cursor-grab overflow-hidden active:cursor-grabbing"
      >
        <div className="flex h-full">
          {slides.map((slide, index) => {
            const active = index === selected;
            return (
              <div
                key={slide.src}
                role="group"
                className="relative min-w-0 flex-[0_0_100%]"
                aria-roledescription="slide"
                aria-label={slide.title}
                aria-hidden={!active}
              >
                {/* Dark obsidian skeleton shimmer while the image decodes. */}
                <div
                  aria-hidden
                  className="absolute inset-0 animate-breathe bg-gradient-to-br from-background via-muted to-background"
                />
                <img
                  src={slide.src}
                  alt={slide.alt}
                  width={1344}
                  height={768}
                  draggable={false}
                  className={cn(
                    "absolute inset-0 h-full w-full select-none object-cover",
                    index === 0
                      ? "opacity-100"
                      : "opacity-0 [transition:opacity_500ms]",
                    // Ken Burns drift on the live slide (skipped under
                    // reduced motion); hover/focus pauses the drift mid-flow.
                    active && !reduced && "animate-ken-burns",
                    paused && "[animation-play-state:paused]",
                  )}
                  loading={index === 0 ? "eager" : "lazy"}
                  fetchPriority={index === 0 ? "high" : "low"}
                  decoding="async"
                />
                {/* Crossfade veil: keeps transitions seamless. */}
                <div
                  aria-hidden
                  className={cn(
                    "absolute inset-0 bg-background",
                    active
                      ? "opacity-0 [transition:opacity_700ms]"
                      : "opacity-100 [transition:opacity_500ms]",
                  )}
                  style={{ transitionTimingFunction: `cubic-bezier(${EASE_PREMIUM.join(",")})` }}
                />
                {/* Legible text: bottom gradient + caption. */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/75 via-black/35 to-transparent"
                />
                <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
                  <h3 className="text-[15px] font-semibold tracking-tight text-white drop-shadow-sm">
                    {slide.title}
                  </h3>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-white/80 drop-shadow-sm">
                    {slide.caption}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Minimal dot pills with a morphing active indicator; the active pill
       * carries a linear progress fill showing how long the slide remains
       * before advancing (paused together with the autoplay timer). */}
      <div className="absolute bottom-4 right-5 z-10 flex items-center gap-1.5">
        {slides.map((slide, index) => (
          <button
            key={slide.src}
            type="button"
            aria-label={`Show ${slide.title}`}
            aria-current={index === selected}
            onClick={() => jumpTo(index)}
            className="group/pill relative h-2.5 cursor-pointer rounded-full px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {index === selected ? (
              <motion.span
                layoutId="showcase-pill"
                transition={{ type: "spring", stiffness: 380, damping: 30 }}
                className="relative block h-1.5 w-8 overflow-hidden rounded-full bg-white/40 shadow-[0_0_10px_rgba(255,255,255,0.45)]"
              >
                <span
                  key={selected}
                  className={cn(
                    "animate-progress absolute inset-0 rounded-full bg-white",
                    paused && "[animation-play-state:paused]",
                    reduced && "hidden",
                  )}
                />
              </motion.span>
            ) : (
              <span className="block h-1.5 w-1.5 rounded-full bg-white/45 transition-colors duration-300 group-hover/pill:bg-white/80" />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
