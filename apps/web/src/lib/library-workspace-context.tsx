import type { AdminCollectionDTO, MediaCountsResponse, TagSummary } from '@shizuku/shared';
import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';

import type { Uploads } from './use-uploads';

export interface LibraryUploadScope {
  readonly enabled: boolean;
  readonly collectionId?: string;
  readonly targetLabel: string;
  readonly onSelectBatch?: (mediaIds: string[]) => void;
}

/**
 * What the library is waiting on: `first` when the page has nothing of its own on screen yet (a drop falls in the middle
 * of the main area), `again` when what is on screen is being asked for again (the top bar's hairline takes the blue).
 */
export type LibraryWait = 'idle' | 'first' | 'again';

export interface LibraryWorkspaceContextValue {
  readonly collections: AdminCollectionDTO[];
  readonly setCollections: Dispatch<SetStateAction<AdminCollectionDTO[]>>;
  readonly tags: TagSummary[];
  readonly counts: MediaCountsResponse | null;
  readonly setCounts: Dispatch<SetStateAction<MediaCountsResponse | null>>;
  readonly metaError: string | null;
  readonly refreshMeta: () => void;
  readonly mutationVersion: number;
  readonly notifyMutation: (options?: { readonly skipCacheInvalidate?: boolean }) => void;
  readonly uploads: Uploads;
  readonly setUploadScope: (scope: LibraryUploadScope) => void;
  readonly toolbarHost: HTMLElement | null;
  readonly setHasToolbar: (hasToolbar: boolean) => void;
  readonly setWait: (wait: LibraryWait) => void;
  readonly rowHeight: number;
  readonly setRowHeight: (next: number) => void;
}

export const LibraryWorkspaceContext = createContext<LibraryWorkspaceContextValue | null>(null);

export function useLibraryWorkspace(): LibraryWorkspaceContextValue {
  const ctx = useContext(LibraryWorkspaceContext);
  if (ctx === null) {
    throw new Error('useLibraryWorkspace must be used inside LibraryLayout');
  }
  return ctx;
}
