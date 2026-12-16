import { TRASH_RETENTION_DAYS } from '@shizuku/shared';
import { Image, Inbox, Trash } from 'kubai-icons-react/line';

import { FilePickButton } from './FilePickButton';
import { NoMatchNotice, Notice } from './Notice';

/** What a library list was asked for. The notice speaks about this, never about a request still on its way. */
export interface LibraryAnswer {
  readonly view: string;
  readonly query: string;
  readonly filtered: boolean;
  /** Being on public display was the only condition. */
  readonly onlyPublic: boolean;
}

export interface AddPicturesNoticeProps {
  readonly title: string;
  readonly icon?: typeof Image;
  readonly onFiles: (files: File[]) => void;
}

export function AddPicturesNotice({ title, icon = Image, onFiles }: AddPicturesNoticeProps) {
  return (
    <Notice
      icon={icon}
      title={title}
      testId="library-empty-state"
      hint={
        <span className="sz-notice-desk">
          拖进来，或按 <kbd>⌘V</kbd> 粘贴
        </span>
      }
      action={
        <FilePickButton
          onFiles={onFiles}
          inputTestId="notice-file-input"
          data-testid="notice-action"
          data-tone="primary"
          className="sz-btn"
        >
          选择图片
        </FilePickButton>
      }
    />
  );
}

export interface LibraryNoticeProps {
  readonly answer: LibraryAnswer;
  readonly onReset: () => void;
  readonly onFiles: (files: File[]) => void;
}

export function LibraryNotice({ answer, onReset, onFiles }: LibraryNoticeProps) {
  const { view, query, filtered, onlyPublic } = answer;
  if (onlyPublic && !query && view === 'all') {
    // New pictures start private, so adding one here would not fill this view.
    return (
      <Notice
        icon="drop"
        title="还没有公开的图"
        testId="library-empty-state"
        action={
          <button type="button" onClick={onReset} data-testid="notice-action" className="sz-btn">
            去图库里挑
          </button>
        }
      />
    );
  }
  if (query || filtered) {
    return (
      <NoMatchNotice
        title={query ? `没有找到「${query}」` : '没有符合筛选的图'}
        resetLabel={query && filtered ? '清空搜索和筛选' : query ? '清空搜索' : '重置筛选'}
        onReset={onReset}
        testId="library-empty-state"
      />
    );
  }
  switch (view) {
    case 'trash':
      return (
        <Notice
          icon={Trash}
          title="回收站是空的"
          hint={`删掉的图会在这里留 ${TRASH_RETENTION_DAYS} 天`}
          testId="library-empty-state"
        />
      );
    case 'unorganized':
      return <AddPicturesNotice icon={Inbox} title="没有未整理的图" onFiles={onFiles} />;
    default:
      return <AddPicturesNotice title="图库还是空的" onFiles={onFiles} />;
  }
}
