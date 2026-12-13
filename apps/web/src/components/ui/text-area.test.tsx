import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { sectionSizeVar } from "./section-resize";
import { TextArea } from "./text-area";

describe("TextArea", () => {
  it("places the counter in a dedicated footer strip outside the textarea", () => {
    const { container } = render(<TextArea aria-label="Comment" value="Hello" onChange={() => {}} counter="5/2000" />);
    const textarea = screen.getByRole("textbox", { name: "Comment" });
    const footer = container.querySelector('[data-slot="textarea-footer"]');
    expect(footer).not.toBeNull();
    expect(footer).toHaveTextContent("5/2000");
    expect(textarea.contains(footer)).toBe(false);
  });

  it("resizes vertically via keyboard up to maxHeight and resets on Enter", () => {
    const onHeightCommit = vi.fn();
    const { container } = render(
      <TextArea
        aria-label="Comment"
        value="Hello"
        onChange={() => {}}
        counter="5/2000"
        resizable={{ minHeight: 88, defaultHeight: 96, maxHeight: 280, label: "Resize comment field", hint: "Resize", onHeightCommit }}
      />,
    );
    const body = container.querySelector<HTMLDivElement>('[data-slot="textarea-body"]');
    const handle = screen.getByRole("separator", { name: "Resize comment field" });
    expect(body).not.toBeNull();
    expect(handle).toHaveAttribute("aria-controls", body!.id);

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(onHeightCommit).toHaveBeenLastCalledWith(104);
    expect(body!.style.getPropertyValue(sectionSizeVar)).toBe("104px");

    fireEvent.keyDown(handle, { key: "End" });
    expect(onHeightCommit).toHaveBeenLastCalledWith(280);
    expect(body!.style.getPropertyValue(sectionSizeVar)).toBe("280px");

    fireEvent.keyDown(handle, { key: "Home" });
    expect(onHeightCommit).toHaveBeenLastCalledWith(88);

    fireEvent.keyDown(handle, { key: "Enter" });
    expect(onHeightCommit).toHaveBeenLastCalledWith(96);
    expect(body!.style.getPropertyValue(sectionSizeVar)).toBe("");
  });
});
