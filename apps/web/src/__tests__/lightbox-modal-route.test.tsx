import type {
  AdminMediaDTO,
  AdminMediaDetailResponse,
  PublicMediaDTO,
  PublicMediaDetailResponse,
} from '@shizuku/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MediaLightboxProps } from '../components/MediaLightbox';
import { ApiClientError, apiClient } from '../lib/api';
import type { LightboxRouteState } from '../lib/lightbox-math';

const capturedLightboxProps: MediaLightboxProps[] = [];

vi.mock('../components/MediaLightbox', () => ({
  MediaLightbox: (props: MediaLightboxProps) => {
    capturedLightboxProps.push(props);
    return <div data-testid="mock-lightbox" data-variant={props.variant} data-src={props.media.displayUrl} />;
  },
}));

import {
  MediaLightboxModalRoute,
  resolveModalLightboxFetchKind,
  runModalLightboxFetch,
} from '../routes/MediaDetailPage';

const PUBLIC_MEDIA: PublicMediaDTO = {
  id: 'm_public_01',
  mediaType: 'image',
  mimeType: 'image/webp',
  sizeBytes: 512_000,
  width: 1920,
  height: 1080,
  durationMs: null,
  thumbUrl: 'https://media.example.test/thumbs/m_public_01.webp',
  displayUrl: 'https://media.example.test/display/m_public_01.webp',
  thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
  dominantColor: '#1D4ED8',
  title: '晴空一滴',
  sourceUrl: 'https://example.test/art/1',
  tags: ['sky'],
  createdAt: Date.UTC(2026, 11, 20, 12, 0),
};

const ADMIN_MEDIA: AdminMediaDTO = {
  ...PUBLIC_MEDIA,
  sha256: 'b'.repeat(64),
  thumbUrl: 'https://private.example.test/thumbs/m_public_01.webp?X-Amz-Signature=privthumb',
  displayUrl: 'https://private.example.test/display/m_public_01.webp?X-Amz-Signature=privdisp',
  originalUrl: 'https://private.example.test/originals/m_public_01.png?X-Amz-Signature=privorig',
  note: '仅管理员可见的私密备注',
  sourceApp: 'web',
  ingestSource: 'upload',
  ocrText: '',
  ocrStatus: 'done',
  agentSummary: '',
  extMetadata: {},
  visibility: 'public',
  publicSynced: true,
  collectionIds: [],
  updatedAt: Date.UTC(2026, 11, 20, 12, 5),
  deletedAt: null,
};

function renderModalRoute(id: string, state: LightboxRouteState): string {
  capturedLightboxProps.length = 0;
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[{ pathname: `/m/${id}`, state }]}>
      <Routes>
        <Route path="/m/:id" element={<MediaLightboxModalRoute />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  capturedLightboxProps.length = 0;
});

describe('MediaLightboxModalRoute pure public semantics & admin isolation', () => {
  it('fires 0 Fetch/XHR calls in public mode when itemFromList is present, keeps public URLs, and leaves copyUrl/owner undefined', async () => {
    const publicSpy = vi.spyOn(apiClient.public, 'mediaDetail');
    const authSpy = vi.spyOn(apiClient.auth, 'me');
    const adminSpy = vi.spyOn(apiClient.library, 'mediaDetail');

    const html = renderModalRoute(PUBLIC_MEDIA.id, {
      items: [PUBLIC_MEDIA],
      total: 1,
      initialIndex: 0,
      triggerMediaId: PUBLIC_MEDIA.id,
      // Even if stray owned data were present, non-admin context must ignore it
      owned: [ADMIN_MEDIA],
    });

    expect(html).toContain('data-variant="public"');
    expect(capturedLightboxProps).toHaveLength(1);
    const props = capturedLightboxProps[0]!;
    expect(props.variant).toBe('public');
    expect(props.media.displayUrl).toBe(PUBLIC_MEDIA.displayUrl);
    expect(props.media.thumbUrl).toBe(PUBLIC_MEDIA.thumbUrl);
    expect(props.copyUrl).toBeUndefined();
    expect(props.owner).toBeUndefined();

    const kind = resolveModalLightboxFetchKind(false, true);
    expect(kind).toBe('none');

    const onPublicMedia = vi.fn();
    const onAdminMedia = vi.fn();
    const onNotFound = vi.fn();
    const onError = vi.fn();
    const cancel = runModalLightboxFetch(kind, PUBLIC_MEDIA.id, {
      onPublicMedia,
      onAdminMedia,
      onNotFound,
      onError,
    });
    await Promise.resolve();
    cancel();

    expect(publicSpy).not.toHaveBeenCalled();
    expect(authSpy).not.toHaveBeenCalled();
    expect(adminSpy).not.toHaveBeenCalled();
    expect(onPublicMedia).not.toHaveBeenCalled();
    expect(onAdminMedia).not.toHaveBeenCalled();
    expect(onNotFound).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('calls ONLY public.mediaDetail in public mode when itemFromList is absent (0 auth.me and 0 library.mediaDetail)', async () => {
    const publicRes: PublicMediaDetailResponse = {
      media: PUBLIC_MEDIA,
      collections: [],
    };
    const publicSpy = vi.spyOn(apiClient.public, 'mediaDetail').mockResolvedValue(publicRes);
    const authSpy = vi.spyOn(apiClient.auth, 'me');
    const adminSpy = vi.spyOn(apiClient.library, 'mediaDetail');

    const kind = resolveModalLightboxFetchKind(false, false);
    expect(kind).toBe('public');

    const onPublicMedia = vi.fn();
    const onAdminMedia = vi.fn();
    const onNotFound = vi.fn();
    const onError = vi.fn();

    const cancel = runModalLightboxFetch(kind, PUBLIC_MEDIA.id, {
      onPublicMedia,
      onAdminMedia,
      onNotFound,
      onError,
    });
    await vi.waitFor(() => expect(onPublicMedia).toHaveBeenCalledTimes(1));
    cancel();

    expect(publicSpy).toHaveBeenCalledTimes(1);
    expect(publicSpy).toHaveBeenCalledWith(PUBLIC_MEDIA.id, expect.any(AbortSignal));
    expect(authSpy).not.toHaveBeenCalled();
    expect(adminSpy).not.toHaveBeenCalled();
    expect(onPublicMedia).toHaveBeenCalledWith(PUBLIC_MEDIA);
    expect(onAdminMedia).not.toHaveBeenCalled();
    expect(onNotFound).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('handles 404 and abort cleanly in public fallback mode', async () => {
    vi.spyOn(apiClient.public, 'mediaDetail').mockRejectedValue(
      new ApiClientError(404, 'NOT_FOUND', 'Media not found'),
    );
    const onNotFound = vi.fn();
    const onError = vi.fn();

    runModalLightboxFetch('public', 'missing_id', {
      onPublicMedia: vi.fn(),
      onAdminMedia: vi.fn(),
      onNotFound,
      onError,
    });
    await vi.waitFor(() => expect(onNotFound).toHaveBeenCalledTimes(1));
    expect(onError).not.toHaveBeenCalled();
  });

  it('fetches library.mediaDetail and wires owner + original copyUrl in admin mode (isAdminContext: true)', async () => {
    const adminRes: AdminMediaDetailResponse = {
      media: ADMIN_MEDIA,
      collections: [],
    };
    const publicSpy = vi.spyOn(apiClient.public, 'mediaDetail');
    const authSpy = vi.spyOn(apiClient.auth, 'me');
    const adminSpy = vi.spyOn(apiClient.library, 'mediaDetail').mockResolvedValue(adminRes);

    const listedWithoutOriginal: AdminMediaDTO = { ...ADMIN_MEDIA, originalUrl: undefined };
    const html = renderModalRoute(ADMIN_MEDIA.id, {
      items: [listedWithoutOriginal],
      owned: [listedWithoutOriginal],
      total: 1,
      initialIndex: 0,
      triggerMediaId: ADMIN_MEDIA.id,
      isAdminContext: true,
    });

    expect(html).toContain('data-variant="library"');
    expect(capturedLightboxProps).toHaveLength(1);
    const props = capturedLightboxProps[0]!;
    expect(props.variant).toBe('library');
    expect(props.owner?.media).toEqual(listedWithoutOriginal);
    expect(props.copyUrl).toBeUndefined();

    const kind = resolveModalLightboxFetchKind(true, true);
    expect(kind).toBe('admin');

    const onAdminMedia = vi.fn();
    const cancel = runModalLightboxFetch(kind, ADMIN_MEDIA.id, {
      onPublicMedia: vi.fn(),
      onAdminMedia,
      onNotFound: vi.fn(),
      onError: vi.fn(),
    });
    await vi.waitFor(() => expect(onAdminMedia).toHaveBeenCalledTimes(1));
    cancel();

    expect(adminSpy).toHaveBeenCalledTimes(1);
    expect(adminSpy).toHaveBeenCalledWith(ADMIN_MEDIA.id, expect.any(AbortSignal));
    expect(publicSpy).not.toHaveBeenCalled();
    expect(authSpy).not.toHaveBeenCalled();
    expect(onAdminMedia).toHaveBeenCalledWith(ADMIN_MEDIA);
    expect(onAdminMedia.mock.calls[0]?.[0]?.originalUrl).toBe(ADMIN_MEDIA.originalUrl);
  });
});
