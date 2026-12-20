import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShowcaseSlideshow, SHOWCASE_SLIDES } from "./showcase-slideshow";
import { useSessionStore } from "../../stores/session-store";

describe("ShowcaseSlideshow", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSessionStore.getState().resetSession();
  });

  it("renders a labelled carousel region with every slide", () => {
    render(<ShowcaseSlideshow />);
    const region = screen.getByRole("region", { name: /feature showcase/i });
    expect(region).toHaveAttribute("aria-roledescription", "carousel");
  });

  it("renders one image per slide with alt text", () => {
    render(<ShowcaseSlideshow />);
    for (const slide of SHOWCASE_SLIDES) {
      expect(screen.getByAltText(slide.alt)).toBeInTheDocument();
    }
  });

  it("loads the first slide eagerly and the rest lazily", () => {
    render(<ShowcaseSlideshow />);
    const first = screen.getByAltText(SHOWCASE_SLIDES[0].alt);
    expect(first).toHaveAttribute("loading", "eager");
    const second = screen.getByAltText(SHOWCASE_SLIDES[1].alt);
    expect(second).toHaveAttribute("loading", "lazy");
    expect(second).toHaveAttribute("decoding", "async");
  });

  it("exposes a jump pill per slide, with the first marked current", () => {
    render(<ShowcaseSlideshow />);
    for (const slide of SHOWCASE_SLIDES) {
      expect(screen.getByRole("button", { name: `Show ${slide.title}` })).toBeInTheDocument();
    }
    const firstPill = screen.getByRole("button", {
      name: `Show ${SHOWCASE_SLIDES[0].title}`,
    });
    expect(firstPill).toHaveAttribute("aria-current", "true");
  });

  it("only the active slide is visible to assistive tech", () => {
    const { container } = render(<ShowcaseSlideshow />);
    const slides = container.querySelectorAll('[aria-roledescription="slide"]');
    expect(slides).toHaveLength(SHOWCASE_SLIDES.length);
    expect(slides[0]).not.toHaveAttribute("aria-hidden", "true");
    expect(slides[1]).toHaveAttribute("aria-hidden", "true");
    // Only the active slide is reachable by role (aria-hidden is honored).
    expect(screen.getAllByRole("group")).toHaveLength(1);
  });

  it("supports a custom slide set", () => {
    const custom = [
      {
        src: "/showcase/a.webp",
        title: "Alpha",
        caption: "First caption",
        alt: "alpha image",
      },
      {
        src: "/showcase/b.webp",
        title: "Beta",
        caption: "Second caption",
        alt: "beta image",
      },
    ];
    const { container } = render(<ShowcaseSlideshow slides={custom} />);
    const region = screen.getByRole("region");
    expect(within(region).getByAltText("alpha image")).toBeInTheDocument();
    expect(within(region).getByAltText("beta image")).toBeInTheDocument();
    expect(
      container.querySelectorAll('[aria-roledescription="slide"]'),
    ).toHaveLength(2);
  });
});
