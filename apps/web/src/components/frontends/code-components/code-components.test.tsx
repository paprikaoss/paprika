import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CodeComponentsDialog } from "./code-components-dialog";

describe("CodeComponentsDialog", () => {
  it("scans repo components, allows editing inferred props, and inserts on canvas", async () => {
    const user = userEvent.setup();
    const onScanRepo = vi.fn(async () => ({
      root: "my-app",
      allowedRoots: ["my-app"],
      components: [
        {
          name: "Button",
          modulePath: "src/components/Button.tsx",
          framework: "react" as const,
          exportKind: "named" as const,
          props: [
            { name: "label", type: "string" as const, defaultValue: "Click" },
            { name: "disabled", type: "boolean" as const, defaultValue: false },
          ],
          previewUrl: "/api/code-components/preview?module=src%2Fcomponents%2FButton.tsx&component=Button",
        },
      ],
    }));
    const onInsert = vi.fn(async (_payload: unknown) => undefined);
    const onOpenChange = vi.fn();

    render(<CodeComponentsDialog open onOpenChange={onOpenChange} onScanRepo={onScanRepo} onInsert={onInsert} />);

    await user.click(screen.getByTestId("code-components-scan"));
    expect(onScanRepo).toHaveBeenCalledWith("");
    expect(await screen.findByTestId("code-components-list")).toHaveTextContent("<Button />");

    await user.click(screen.getByTestId("code-components-insert"));
    expect(onInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        component: "Button",
        modulePath: "src/components/Button.tsx",
        props: { label: "Click", disabled: false },
        src: "/api/code-components/preview?module=src%2Fcomponents%2FButton.tsx&component=Button",
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("inserts a Storybook / dev-server component URL with JSON props", async () => {
    const user = userEvent.setup();
    const onInsert = vi.fn(async (_payload: unknown) => undefined);

    render(<CodeComponentsDialog open onOpenChange={vi.fn()} onScanRepo={vi.fn()} onInsert={onInsert} />);

    await user.click(screen.getByRole("tab", { name: "Storybook / Dev URL" }));
    await user.type(screen.getByTestId("code-components-url-src"), "http://127.0.0.1:6006/iframe.html?id=button--primary");
    await user.type(screen.getByTestId("code-components-url-component"), "Button");
    await user.click(screen.getByTestId("code-components-url-props"));
    await user.paste('{"label":"Buy","size":2}');
    await user.click(screen.getByTestId("code-components-insert"));

    expect(onInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        src: "http://127.0.0.1:6006/iframe.html?id=button--primary",
        component: "Button",
        props: { label: "Buy", size: 2 },
      }),
    );
  });
});
