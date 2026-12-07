import { useRef, type ComponentProps } from 'react';

export interface FilePickButtonProps extends Omit<ComponentProps<'button'>, 'type'> {
  readonly onFiles: (files: File[]) => void;
  readonly inputTestId: string;
  readonly 'data-tone'?: 'primary';
}

/** A button that opens the system file picker for pictures. */
export function FilePickButton({ onFiles, inputTestId, onClick, ...button }: FilePickButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        {...button}
        onClick={(event) => {
          // A wrapper such as a tooltip may listen to the click too
          onClick?.(event);
          inputRef.current?.click();
        }}
      />
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept="image/jpeg,image/png,image/webp,image/gif,.heic,.heif"
        data-testid={inputTestId}
        aria-label="选择要收的图片"
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
    </>
  );
}
