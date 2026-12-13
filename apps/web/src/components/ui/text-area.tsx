import { FieldDescription } from "@ui-sdk/react/field";
import { createParts } from "@ui-sdk/react/primitive";
import { Textarea } from "@ui-sdk/react/textarea";
import { GripHorizontal } from "lucide-react";
import { useCallback, useId, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { bareInput, fieldBoxWrapper, type BoxDataProps } from "./field-box";
import { FormField, type FieldChromeProps } from "./form-field";
import { sectionResize, sectionSizeVar, type SectionResizePlan } from "./section-resize";
import { cn, focusRing, slot } from "@/lib/utils";

const resizeParts = createParts(sectionResize, { root: "div" });

export type TextAreaResize = {
  minHeight?: number;
  maxHeight?: number;
  defaultHeight?: number;
  label: string;
  hint?: string;
  onHeightCommit?: (height: number) => void;
};

export type TextAreaProps = Omit<ComponentProps<typeof Textarea>, "className"> &
  FieldChromeProps & {
    counter?: ReactNode;
    resizable?: TextAreaResize;
    className?: string;
    inputClassName?: ComponentProps<typeof Textarea>["className"];
    boxProps?: BoxDataProps;
  };

export function TextArea({
  label,
  description,
  error,
  invalid,
  validationMessages,
  counter,
  resizable,
  fieldClassName,
  className,
  inputClassName,
  boxProps,
  disabled,
  name,
  ...props
}: TextAreaProps) {
  const bodyId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const minHeight = resizable?.minHeight ?? 88;
  const maxHeight = resizable?.maxHeight ?? 280;
  const defaultHeight = resizable?.defaultHeight ?? 96;
  const onHeightCommit = resizable?.onHeightCommit;

  const beginResize = useCallback((): SectionResizePlan | null => {
    const viewportCap = typeof window !== "undefined" && window.innerHeight > 0 ? Math.round(window.innerHeight * 0.4) : maxHeight;
    const cap = Math.max(minHeight, Math.min(maxHeight, viewportCap));
    const measured = bodyRef.current ? Math.round(bodyRef.current.getBoundingClientRect().height) : 0;
    const value = Math.min(cap, Math.max(minHeight, measured || height || defaultHeight));
    return { value, min: minHeight, max: cap, sizes: (next) => ({ [bodyId]: next }) };
  }, [bodyId, defaultHeight, height, maxHeight, minHeight]);

  const commitResize = useCallback(
    (sizes: Record<string, number>) => {
      const next = sizes[bodyId];
      if (typeof next !== "number") return;
      setHeight(next);
      onHeightCommit?.(next);
    },
    [bodyId, onHeightCommit],
  );

  const resetResize = useCallback(() => {
    bodyRef.current?.style.removeProperty(sectionSizeVar);
    bodyRef.current?.removeAttribute("data-sized");
    setHeight(null);
    onHeightCommit?.(defaultHeight);
  }, [defaultHeight, onHeightCommit]);

  const hasFooter = Boolean(counter || resizable);
  const bodyStyle: CSSProperties | undefined = resizable
    ? ({
        height: `var(${sectionSizeVar}, ${defaultHeight}px)`,
        minHeight: `${minHeight}px`,
        maxHeight: `min(${maxHeight}px, 40dvh)`,
        ...(height !== null ? { [sectionSizeVar]: `${height}px` } : {}),
      } as CSSProperties)
    : undefined;

  return (
    <FormField label={label} description={description} error={error} invalid={invalid} validationMessages={validationMessages} disabled={disabled} name={name} className={fieldClassName}>
      <div className={cn("flex min-h-24 w-full cursor-text flex-col overflow-hidden has-[[data-disabled]]:cursor-not-allowed", fieldBoxWrapper, className)} {...boxProps}>
        {resizable ? (
          <div id={bodyId} ref={bodyRef} style={bodyStyle} data-slot="textarea-body" className="flex w-full shrink-0 flex-col">
            <Textarea
              className={slot(cn(bareInput, "h-full min-h-0 w-full resize-none overflow-y-auto px-3 py-2.5 leading-[1.45]"), inputClassName)}
              {...props}
            />
          </div>
        ) : (
          <Textarea
            className={slot(cn(bareInput, "min-h-0 w-full flex-1 resize-none px-3 py-2.5 leading-[1.45]"), inputClassName)}
            {...props}
          />
        )}
        {hasFooter ? (
          <div
            data-slot="textarea-footer"
            className="flex h-7 shrink-0 cursor-default items-center gap-2 border-t border-line bg-surface/60 px-2.5 text-xs text-muted"
          >
            {resizable ? (
              <resizeParts.Root
                controls={bodyId}
                aria-label={resizable.label}
                disabled={Boolean(disabled)}
                begin={beginResize}
                onSizesCommit={commitResize}
                onReset={resetResize}
                data-testid="textarea-resize-handle"
                className={`inline-flex h-5 cursor-ns-resize touch-none items-center gap-1 rounded px-1.5 text-xs text-muted transition-colors motion-reduce:transition-none select-none hover:bg-surface hover:text-fg data-dragging:bg-select-soft data-dragging:text-select-soft-ink data-disabled:cursor-not-allowed data-disabled:opacity-50 ${focusRing}`}
              >
                <GripHorizontal aria-hidden="true" className="size-3.5 shrink-0" />
                {resizable.hint ? <span>{resizable.hint}</span> : null}
              </resizeParts.Root>
            ) : null}
            {counter ? <FieldDescription className="ms-auto shrink-0 text-xs tabular-nums text-muted">{counter}</FieldDescription> : null}
          </div>
        ) : null}
      </div>
    </FormField>
  );
}
