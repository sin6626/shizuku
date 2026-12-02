import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  InvalidCursorError,
  collectionMedia,
  collections,
  createDatabase,
  media,
  mediaTags,
  rebuildMediaFts,
  searchAdminMedia,
  searchPublicMedia,
  tags,
  type DatabaseHandle,
} from '../index.js';

interface SeedMediaInput {
  readonly id: string;
  readonly sha256: string;
  readonly title?: string | null;
  readonly note?: string | null;
  readonly ocrText?: string;
  readonly agentSummary?: string;
  readonly visibility?: 'private' | 'public';
  readonly mediaType?: 'image' | 'gif';
  readonly sourceApp?: string | null;
  readonly createdAt: number;
  readonly deletedAt?: number | null;
  readonly tagNames?: readonly string[];
  readonly collectionIds?: readonly string[];
}

function seedMedia(handle: DatabaseHandle, input: SeedMediaInput): void {
  const now = input.createdAt;
  handle.sqlite.transaction(() => {
    handle.db
      .insert(media)
      .values({
        id: input.id,
        sha256: input.sha256,
        mediaType: input.mediaType ?? 'image',
        mimeType: input.mediaType === 'gif' ? 'image/gif' : 'image/webp',
        sizeBytes: 120_000,
        width: 1280,
        height: 960,
        originalKey: `originals/2026/12/${input.id}.png`,
        displayKey: `display/2026/12/${input.id}_1920.webp`,
        thumbKey: `thumbs/2026/12/${input.id}_640.webp`,
        thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
        title: input.title ?? null,
        note: input.note ?? null,
        sourceApp: input.sourceApp ?? null,
        ocrText: input.ocrText ?? '',
        ocrStatus: input.ocrText ? 'done' : 'pending',
        agentSummary: input.agentSummary ?? '',
        visibility: input.visibility ?? 'private',
        createdAt: now,
        updatedAt: now,
        deletedAt: input.deletedAt ?? null,
      })
      .run();

    for (const tagName of input.tagNames ?? []) {
      const tagId = `tag_${tagName}`;
      handle.db
        .insert(tags)
        .values({ id: tagId, name: tagName, createdAt: now })
        .onConflictDoNothing()
        .run();
      handle.db.insert(mediaTags).values({ mediaId: input.id, tagId }).run();
    }

    for (const collectionId of input.collectionIds ?? []) {
      handle.db
        .insert(collectionMedia)
        .values({ collectionId, mediaId: input.id, addedAt: now })
        .run();
    }

    rebuildMediaFts(handle.sqlite, input.id);
  })();
}

describe('FTS5 rebuild and dual-scope Chinese/English search engine', () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = createDatabase(':memory:');
    const baseTime = 1_764_691_200_000;

    handle.db
      .insert(collections)
      .values([
        {
          id: 'col_public',
          slug: 'cobalt-wall',
          name: 'Cobalt Wall',
          visibility: 'public',
          createdAt: baseTime,
          updatedAt: baseTime,
        },
        {
          id: 'col_private',
          slug: 'secret-vault',
          name: 'Secret Vault',
          visibility: 'private',
          createdAt: baseTime,
          updatedAt: baseTime,
        },
      ])
      .run();

    // 1. Public wall image with sensitive private note, ocr_text, and agent_summary
    seedMedia(handle, {
      id: 'm_pub_cat',
      sha256: '1'.repeat(64),
      title: '蓝白画册里的橘猫插画',
      note: '私密备注：密码暗号 绝密狗粮 狗',
      ocrText: '图内文字：周一绝不想上班 摸鱼 鱼',
      agentSummary: 'AI描述：隐秘咖啡厅 咖',
      visibility: 'public',
      sourceApp: 'com.twitter.android',
      createdAt: baseTime + 5_000,
      tagNames: ['猫', '插画', 'CobaltBlue', 'wallpaper'],
      collectionIds: ['col_public'],
    });

    // 2. Private image placed inside a public collection
    seedMedia(handle, {
      id: 'm_priv_in_pub_col',
      sha256: '2'.repeat(64),
      title: '100% Pure C++ "Quote" & foo:bar_baz',
      note: '仅管理员可见的暗格说明 密',
      ocrText: 'NOT OR AND secret_ocr_token',
      agentSummary: 'private visual note',
      visibility: 'private',
      mediaType: 'gif',
      sourceApp: 'com.tencent.mm',
      createdAt: baseTime + 4_000,
      tagNames: ['表情包', 'UI'],
      collectionIds: ['col_public'],
    });

    // 3. Strictly private unorganized image
    seedMedia(handle, {
      id: 'm_priv_only',
      sha256: '3'.repeat(64),
      title: '私人截图',
      note: '报销单据',
      ocrText: '发票抬头：内部报销 金额999',
      visibility: 'private',
      createdAt: baseTime + 3_000,
      tagNames: ['票据'],
    });

    // 4. Private image inside a private collection
    seedMedia(handle, {
      id: 'm_priv_col',
      sha256: '4'.repeat(64),
      title: '蓝白私密合集图',
      visibility: 'private',
      createdAt: baseTime + 2_000,
      tagNames: ['蓝白画册'],
      collectionIds: ['col_private'],
    });

    // 5. Soft-deleted public image (in trash)
    seedMedia(handle, {
      id: 'm_trashed_pub',
      sha256: '5'.repeat(64),
      title: '回收站橘猫图',
      note: '回收站备注',
      ocrText: '不想上班回收站',
      visibility: 'public',
      createdAt: baseTime + 1_000,
      deletedAt: baseTime + 6_000,
      tagNames: ['猫'],
      collectionIds: ['col_public'],
    });
  });

  afterEach(() => {
    handle.close();
  });

  it('rebuilds media_fts idempotently inside/outside transactions and deletes removed media rows', () => {
    rebuildMediaFts(handle.sqlite, 'm_pub_cat');
    rebuildMediaFts(handle.sqlite, 'm_pub_cat');

    const countBefore = handle.sqlite
      .prepare<[string], { readonly cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM media_fts WHERE media_id = ?',
      )
      .get('m_pub_cat');
    expect(countBefore?.cnt).toBe(1);

    handle.sqlite.prepare('DELETE FROM media WHERE id = ?').run('m_priv_only');
    rebuildMediaFts(handle.sqlite, 'm_priv_only');

    const countAfterDelete = handle.sqlite
      .prepare<[string], { readonly cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM media_fts WHERE media_id = ?',
      )
      .get('m_priv_only');
    expect(countAfterDelete?.cnt).toBe(0);
  });

  it('matches 1-char, 2-char, 3+-char Chinese, English, punctuation, and multi-term AND for admin search', () => {
    // 1-char Chinese across tag / ocr / note
    expect(searchAdminMedia(handle.sqlite, { q: '猫' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '鱼' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '密' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
      'm_priv_in_pub_col',
      'm_priv_col',
    ]);

    // 2-char Chinese across OCR and note
    expect(searchAdminMedia(handle.sqlite, { q: '摸鱼' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '报销' }).rows.map((r) => r.id)).toEqual([
      'm_priv_only',
    ]);

    // 3+ char Chinese via FTS5 trigram
    expect(searchAdminMedia(handle.sqlite, { q: '不想上班' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '内部报销' }).rows.map((r) => r.id)).toEqual([
      'm_priv_only',
    ]);

    // English case-insensitive (2-char LIKE & 3+ char FTS5)
    expect(searchAdminMedia(handle.sqlite, { q: 'ui' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: 'cobaltblue' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);

    // Punctuation, quotes, FTS keywords, and LIKE wildcards (% and _) must not throw or wildcard-match all rows
    expect(searchAdminMedia(handle.sqlite, { q: 'C++' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '100%' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '"Quote"' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: 'foo:bar_baz' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: 'NOT' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '%' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '_' }).rows.map((r) => r.id)).toEqual([
      'm_priv_in_pub_col',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '"""' }).rows).toEqual([]);

    // Multi-term AND mixing 1-char LIKE + 3+-char FTS5
    expect(searchAdminMedia(handle.sqlite, { q: '猫 不想上班' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);
    expect(searchAdminMedia(handle.sqlite, { q: '猫 内部报销' }).rows).toEqual([]);
  });

  it('isolates trash by default and supports admin filters and keyset cursor pagination', () => {
    expect(searchAdminMedia(handle.sqlite, { q: '猫' }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
    ]);
    expect(
      searchAdminMedia(handle.sqlite, { q: '猫', trash: 'only' }).rows.map((r) => r.id),
    ).toEqual(['m_trashed_pub']);
    expect(
      searchAdminMedia(handle.sqlite, { q: '不想上班回收站' }).rows,
    ).toEqual([]);
    expect(
      searchAdminMedia(handle.sqlite, { q: '不想上班回收站', trash: 'only' }).rows.map((r) => r.id),
    ).toEqual(['m_trashed_pub']);
    expect(
      searchAdminMedia(handle.sqlite, { q: '猫', trash: 'include' }).rows.map((r) => r.id),
    ).toEqual(['m_pub_cat', 'm_trashed_pub']);

    expect(
      searchAdminMedia(handle.sqlite, { unorganized: true }).rows.map((r) => r.id),
    ).toEqual(['m_priv_only']);
    expect(
      searchAdminMedia(handle.sqlite, { collection: 'cobalt-wall', mediaType: 'gif' }).rows.map(
        (r) => r.id,
      ),
    ).toEqual(['m_priv_in_pub_col']);

    // Keyset pagination traverses all 4 non-deleted rows without duplication
    const page1 = searchAdminMedia(handle.sqlite, { limit: 2 });
    expect(page1.rows.map((r) => r.id)).toEqual(['m_pub_cat', 'm_priv_in_pub_col']);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = searchAdminMedia(handle.sqlite, {
      limit: 2,
      cursor: page1.nextCursor ?? undefined,
    });
    expect(page2.rows.map((r) => r.id)).toEqual(['m_priv_only', 'm_priv_col']);
    expect(page2.nextCursor).toBeNull();

    expect(() => searchAdminMedia(handle.sqlite, { cursor: '!!!bad-cursor!!!' })).toThrow(
      InvalidCursorError,
    );
  });

  it('strictly isolates public wall search to public title/tags and returns 0 rows for private note/ocr_text/agent_summary', () => {
    // Public wall returns only non-deleted visibility='public' media
    const allPublic = searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' } });
    expect(allPublic.rows.map((r) => r.id)).toEqual(['m_pub_cat']);

    // Returned public rows must physically omit all private columns
    const firstRow = allPublic.rows[0];
    expect(firstRow).toBeDefined();
    expect('note' in firstRow!).toBe(false);
    expect('ocr_text' in firstRow!).toBe(false);
    expect('agent_summary' in firstRow!).toBe(false);
    expect('original_key' in firstRow!).toBe(false);
    expect('visibility' in firstRow!).toBe(false);
    expect('deleted_at' in firstRow!).toBe(false);

    // Public title & tags match for 1-char, 2-char, and 3+-char queries
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: '猫' }).rows.map((r) => r.id),
    ).toEqual(['m_pub_cat']);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: '插画' }).rows.map((r) => r.id),
    ).toEqual(['m_pub_cat']);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: '蓝白画册' }).rows.map(
        (r) => r.id,
      ),
    ).toEqual(['m_pub_cat']);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: 'wallpaper' }).rows.map(
        (r) => r.id,
      ),
    ).toEqual(['m_pub_cat']);

    // HARD PRIVACY ASSERTION: private note / ocr_text / agent_summary MUST return 0 rows (1, 2, and 3+ chars)
    const privateOnlyQueries = [
      '狗', // 1-char in note
      '暗号', // 2-char in note
      '密码暗号', // 4-char in note
      '绝密狗粮', // 4-char in note
      '鱼', // 1-char in ocr_text
      '摸鱼', // 2-char in ocr_text
      '不想上班', // 4-char in ocr_text
      '咖', // 1-char in agent_summary
      '咖啡', // 2-char in agent_summary
      '隐秘咖啡厅', // 5-char in agent_summary
      '蓝白画册 不想上班', // multi-term bypass attempt: public title + private ocr_text
      '蓝白画册 绝密狗粮', // multi-term bypass attempt: public title + private note
      '猫 摸鱼', // short multi-term bypass attempt: public tag + private ocr_text
      '私人截图', // private media title
      '回收站橘猫图', // soft-deleted public media title
    ];

    for (const q of privateOnlyQueries) {
      const result = searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q });
      expect(result.rows, `Public wall search must return 0 rows for private query "${q}"`).toEqual(
        [],
      );
    }
  });

  it('applies identical privacy isolation to public collection search and refuses private collections', () => {
    const colScope = { kind: 'collection', collectionId: 'col_public' } as const;

    // Public collection includes non-deleted public & private media belonging to it (excludes trashed)
    expect(searchPublicMedia(handle.sqlite, { scope: colScope }).rows.map((r) => r.id)).toEqual([
      'm_pub_cat',
      'm_priv_in_pub_col',
    ]);

    // Matches public title & tag inside public collection
    expect(
      searchPublicMedia(handle.sqlite, { scope: colScope, q: '表情包' }).rows.map((r) => r.id),
    ).toEqual(['m_priv_in_pub_col']);
    expect(
      searchPublicMedia(handle.sqlite, { scope: colScope, q: 'C++' }).rows.map((r) => r.id),
    ).toEqual(['m_priv_in_pub_col']);

    // Never matches private note / ocr_text / agent_summary of items inside the public collection
    for (const leakedQuery of [
      '密',
      '暗格说明',
      'secret_ocr_token',
      'private visual note',
      '不想上班',
      '绝密狗粮',
      'C++ secret_ocr_token',
    ]) {
      expect(
        searchPublicMedia(handle.sqlite, { scope: colScope, q: leakedQuery }).rows,
        `Public collection search must return 0 rows for private query "${leakedQuery}"`,
      ).toEqual([]);
    }

    // A private collection must return 0 rows even if queried directly by collectionId
    expect(
      searchPublicMedia(handle.sqlite, {
        scope: { kind: 'collection', collectionId: 'col_private' },
      }).rows,
    ).toEqual([]);
  });

  it('safely handles NUL and control characters without SQLite FTS errors and supports exact tag filtering', () => {
    const colScope = { kind: 'collection', collectionId: 'col_public' } as const;

    for (const controlQuery of ['abc\u0000def', '\u0000zz']) {
      expect(() => searchAdminMedia(handle.sqlite, { q: controlQuery })).not.toThrow();
      expect(() =>
        searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: controlQuery }),
      ).not.toThrow();
      expect(() =>
        searchPublicMedia(handle.sqlite, { scope: colScope, q: controlQuery }),
      ).not.toThrow();

      expect(searchAdminMedia(handle.sqlite, { q: controlQuery }).rows).toEqual([]);
      expect(
        searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: controlQuery }).rows,
      ).toEqual([]);
    }

    // Pure control-character input normalizes cleanly to an empty query without throwing
    expect(searchAdminMedia(handle.sqlite, { q: '\u0000\u0007\u001f' }).rows).toHaveLength(4);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: '\u0000\u0007\u001f' }).rows.map(
        (r) => r.id,
      ),
    ).toEqual(['m_pub_cat']);

    // Control characters act as separators so legitimate terms around them still match cleanly
    expect(
      searchAdminMedia(handle.sqlite, { q: '猫\u0000不想上班' }).rows.map((r) => r.id),
    ).toEqual(['m_pub_cat']);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, q: '猫\u0000蓝白画册' }).rows.map(
        (r) => r.id,
      ),
    ).toEqual(['m_pub_cat']);

    // Exact tag filtering across admin, public wall, and public collection
    expect(searchAdminMedia(handle.sqlite, { tag: '票据' }).rows.map((r) => r.id)).toEqual([
      'm_priv_only',
    ]);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, tag: 'wallpaper' }).rows.map(
        (r) => r.id,
      ),
    ).toEqual(['m_pub_cat']);
    expect(
      searchPublicMedia(handle.sqlite, { scope: { kind: 'wall' }, tag: '票据' }).rows,
    ).toEqual([]);
    expect(
      searchPublicMedia(handle.sqlite, { scope: colScope, tag: '表情包' }).rows.map((r) => r.id),
    ).toEqual(['m_priv_in_pub_col']);
  });
});
