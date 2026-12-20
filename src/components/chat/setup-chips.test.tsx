import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SetupChips } from "./setup-chips";
import { useSessionStore } from "../../stores/session-store";

describe("SetupChips", () => {
  const onStart = vi.fn();

  beforeEach(() => {
    onStart.mockClear();
    useSessionStore.getState().resetSession();
  });

  it("renders all chip groups", () => {
    render(<SetupChips onStart={onStart} />);
    expect(screen.getByText("Session setup")).toBeInTheDocument();
    expect(screen.getByText("Microsoft Word")).toBeInTheDocument();
    expect(screen.getByText("Microsoft Excel")).toBeInTheDocument();
    expect(screen.getByText("15 minutes")).toBeInTheDocument();
    expect(screen.getByText("Until finished")).toBeInTheDocument();
    expect(screen.getByText("Stop when complete")).toBeInTheDocument();
    expect(screen.getByText("Endless refine")).toBeInTheDocument();
    expect(screen.getByText("Casual")).toBeInTheDocument();
    expect(screen.getByText("Cinematic")).toBeInTheDocument();
  });

  it("start is disabled without content, enabled once content exists", () => {
    render(<SetupChips onStart={onStart} />);
    const start = screen.getByRole("button", { name: /start typing session/i });
    expect(start).toBeDisabled();

    act(() => {
      useSessionStore
        .getState()
        .setContent({ title: "Sloths", sourceText: "Sloths are quiet engineers of the forest." });
    });
    expect(screen.getByRole("button", { name: /start typing session/i })).toBeEnabled();
  });

  it("chips update the session config", () => {
    render(<SetupChips onStart={onStart} />);
    fireEvent.click(screen.getByText("Microsoft Excel"));
    fireEvent.click(screen.getByText("3 hours"));
    fireEvent.click(screen.getByText("Endless refine"));
    fireEvent.click(screen.getByText("Punchy"));
    fireEvent.click(screen.getByText("Instant finish"));

    const { config } = useSessionStore.getState();
    expect(config.targetApp).toBe("excel");
    expect(config.durationSecs).toBe(3 * 3600);
    expect(config.loopMode).toBe("endless_refine");
    expect(config.voiceStyle).toBe("punchy");
    expect(config.speedGear).toBe("instant_finish");
  });

  it("fires onStart when the shimmer button is pressed", () => {
    useSessionStore
      .getState()
      .setContent({ title: "Sloths", sourceText: "Some source content to type." });
    render(<SetupChips onStart={onStart} />);
    fireEvent.click(screen.getByRole("button", { name: /start typing session/i }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("style clone requires a writing sample before starting", () => {
    useSessionStore
      .getState()
      .setContent({ title: "t", sourceText: "Some source content to type." });
    render(<SetupChips onStart={onStart} />);

    fireEvent.click(screen.getByText("Style clone"));
    const start = screen.getByRole("button", { name: /start typing session/i });
    expect(start).toBeDisabled();
    expect(
      screen.getByPlaceholderText(/paste a writing sample/i),
    ).toBeInTheDocument();

    // Saved voice profiles would appear here as a select; none are loaded in
    // the test environment, so type the sample directly.
    fireEvent.change(screen.getByPlaceholderText(/paste a writing sample/i), {
      target: {
        value:
          "I write with short warm sentences. I lean on contractions. The rhythm stays human and easy.",
      },
    });
    expect(start).toBeEnabled();
  });
});
