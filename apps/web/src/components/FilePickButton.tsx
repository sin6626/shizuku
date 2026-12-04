import { useRef, type ComponentProps } from 'react';

export interface FilePickButtonProps extends Omit<ComponentProps<'button'>, 'onClick' | 'type'> {
  readonly onFiles: (files: File[]) => void;
  readonly inputTestId: string;
  readonly 'data-tone'?: 'primary';
}

/** A button that opens the system file picker for pictures. */
export function FilePickButton({ onFiles, inputTestId, ...button }: FilePickButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" {...button} onClick={() => inputRef.current?.click()} />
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
