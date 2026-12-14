import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VerifyLegendBar, VerifyReportPanel, type VerifyReportSession } from "./index";

const sampleSession: VerifyReportSession = {
  maxRounds: 3,
  status: "needs_human",
  latestRound: 3,
  decision: null,
  rounds: [
    {
      round: 1,
      ok: false,
      minSimilarity: 0.95,
      passed: 1,
      total: 2,
      cheating: 0,
      regressions: 0,
      contrastFailures: 0,
      averageSimilarity: 0.91,
      globalFailures: [],
      screens: [
        {
          id: "login|light",
          screen: "login",
          mode: "light",
          frameId: "login-l",
          ok: true,
          similarity: 0.984,
          diffUrl: "/api/verify/blob/1",
          captureUrl: null,
          metrics: { diffPixels: 120, antiAliased: 18, masked: 0, sizeMismatch: 0 },
          contrastFailures: [],
          failures: [],
        },
        {
          id: "login|dark",
          screen: "login",
          mode: "dark",
          frameId: "login-d",
          ok: false,
          similarity: 0.836,
          diffUrl: "/api/verify/blob/2",
          captureUrl: null,
          metrics: { diffPixels: 3120, antiAliased: 40, masked: 64, sizeMismatch: 0 },
          contrastFailures: [],
          failures: [{ kind: "score", code: "similarity_below_bar", message: "below 95%" }],
        },
      ],
    },
    {
      round: 3,
      ok: false,
      minSimilarity: 0.95,
      passed: 1,
      total: 2,
      cheating: 0,
      regressions: 1,
      contrastFailures: 1,
      averageSimilarity: 0.951,
      globalFailures: [],
      screens: [
        {
          id: "login|light",
          screen: "login",
          mode: "light",
          frameId: "login-l",
          ok: true,
          similarity: 0.984,
          diffUrl: "/api/verify/blob/3",
          captureUrl: null,
          metrics: { diffPixels: 120, antiAliased: 18, masked: 0, sizeMismatch: 0 },
          contrastFailures: [],
          failures: [],
        },
        {
          id: "login|dark",
          screen: "login",
          mode: "dark",
          frameId: "login-d",
          ok: false,
          similarity: 0.918,
          diffUrl: "/api/verify/blob/4",
          captureUrl: "/api/verify/blob/5",
          metrics: { diffPixels: 3120, antiAliased: 40, masked: 64, sizeMismatch: 0 },
          contrastFailures: [{ label: "Footer", ratio: 3.8, minRatio: 4.5, pass: false }],
          failures: [
            { kind: "score", code: "similarity_below_bar", message: "below 95%" },
            { kind: "regression", code: "regression", message: "regressed" },
          ],
        },
      ],
    },
  ],
};

describe("VerifyReportPanel", () => {
  it("switches rounds, clicks screens, and records a human decision with note", () => {
    const onSelectRound = vi.fn();
    const onLayerChange = vi.fn();
    const onOpacityChange = vi.fn();
    const onSelectScreen = vi.fn();
    const onDecide = vi.fn();
    const onClose = vi.fn();

    render(
      <VerifyReportPanel
        session={sampleSession}
        selectedRound={3}
        onSelectRound={onSelectRound}
        layer="diff"
        onLayerChange={onLayerChange}
        opacity={0.8}
        onOpacityChange={onOpacityChange}
        activeFrameId="login-d"
        onSelectScreen={onSelectScreen}
        onDecide={onDecide}
        onClose={onClose}
      />,
    );

    expect(screen.getByText(/91\.8%/)).toBeInTheDocument();
    expect(screen.getByText(/3\.8:1/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /R1/ }));
    expect(onSelectRound).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByText(/login · Light|login · Claro/));
    expect(onSelectScreen).toHaveBeenCalledWith(expect.objectContaining({ frameId: "login-l" }));

    const noteInput = screen.getByRole("textbox");
    fireEvent.change(noteInput, { target: { value: "Approved with minor margin shift" } });
    fireEvent.click(screen.getByRole("button", { name: /Approve anyway|Aprovar mesmo assim/ }));
    expect(onDecide).toHaveBeenCalledWith("approved", "Approved with minor margin shift");
  });

  it("renders legend bar and updates opacity", () => {
    const onOpacityChange = vi.fn();
    render(<VerifyLegendBar opacity={0.8} onOpacityChange={onOpacityChange} />);
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "50" } });
    expect(onOpacityChange).toHaveBeenCalledWith(0.5);
  });
});
