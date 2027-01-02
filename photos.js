/*
 * 写真の読み込みと、メモリに持つ量の管理。CapLog と CleanLog で共通。
 *
 * 写真（1枚が数 MB）は、画面に出す時に初めてドライブから読み込む。持っておく量は次のとおり。
 *   元の写真 … 最近見たものから合計 FULL_LIMIT_BYTES まで。画面が隠れた時は、表示中のものを除いて手放す
 *   一覧の縮小版 … 1枚 20KB ほど。THUMB_LIMIT 枚まで
 * download(fileId) は、ドライブから写真の Blob を取る関数（app.js が渡す）。
 */
(function (root) {
  'use strict';

  const FULL_LIMIT_BYTES = 32 * 1024 * 1024;
  const THUMB_LIMIT = 500;
  const THUMB_SIZE = 252; // 一覧の 84px の枠 × 画素密度 3
  const MAX_DOWNLOADS = 4;

  // 横 2 × 縦 1 の画素に「右に 90 度回して見る」という印（EXIF）を付けた JPEG。向きを直せるブラウザでは 1 × 2 になる
  const ROTATED_JPEG = '/9j/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
  let orientation = null;

  /** createImageBitmap が使えて、写真の向きの印も直してくれるか（一度だけ調べる） */
  function canOrientBitmaps() {
    orientation ||= (async () => {
      try {
        const bytes = Uint8Array.from(atob(ROTATED_JPEG), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const rotated = bitmap.width === 1 && bitmap.height === 2;
        bitmap.close();
        return rotated;
      } catch {
        return false;
      }
    })();
    return orientation;
  }

  function create({ download }) {
    const full = new Map(); // fileId → { blob, url }（古く使った順）
    const thumbs = new Map(); // fileId → url（古く使った順）
    const loading = new Map(); // fileId → 取得中の Promise
    const waiting = new Map(); // 一覧で、読み込みの順番を待っている img → fileId
    let active = 0;
    let generation = 0; // ログアウトのたびに進める。前のアカウントの写真が、後から届いても使わない
    let thumbQueue = Promise.resolve();

    const inUse = (url) => [...document.images].some((img) => img.src === url);

    /** 使った順の最後に付け直して返す */
    function touch(map, key) {
      const value = map.get(key);
      if (value !== undefined) {
        map.delete(key);
        map.set(key, value);
      }
      return value;
    }

    function trimFull(limit, keepId = null) {
      let total = 0;
      for (const { blob } of full.values()) total += blob.size;
      for (const [id, { blob, url }] of [...full]) {
        if (total <= limit) return;
        if (id === keepId || inUse(url)) continue;
        URL.revokeObjectURL(url);
        full.delete(id);
        total -= blob.size;
      }
    }

    function put(fileId, blob) {
      if (full.has(fileId)) return touch(full, fileId);
      const entry = { blob, url: URL.createObjectURL(blob) };
      full.set(fileId, entry);
      trimFull(FULL_LIMIT_BYTES, fileId);
      return entry;
    }

    /** 元の写真の { blob, url }。持っていなければドライブから取る（同じ写真を同時に2回は取らない） */
    function load(fileId) {
      const cached = touch(full, fileId);
      if (cached) return Promise.resolve(cached);
      if (!loading.has(fileId)) {
        const mine = generation;
        const task = download(fileId)
          .then((blob) => {
            if (mine !== generation) throw new Error('photos-cleared');
            return put(fileId, blob);
          })
          .finally(() => {
            if (loading.get(fileId) === task) loading.delete(fileId);
          });
        loading.set(fileId, task);
      }
      return loading.get(fileId);
    }

    /** 一覧用に縮める。開けない形式ならエラー */
    async function shrink(source) {
      const url = URL.createObjectURL(source);
      const img = new Image();
      let bitmap = null;
      try {
        // ここでは大きさ（写真の向きを直した後のもの）だけが分かる。画素はまだ開かない
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error('thumbnail-failed'));
          img.src = url;
        });
        const scale = Math.min(1, THUMB_SIZE / Math.min(img.naturalWidth, img.naturalHeight));
        const width = Math.max(1, Math.round(img.naturalWidth * scale));
        const height = Math.max(1, Math.round(img.naturalHeight * scale));
        // createImageBitmap は、メインスレッドの外で開いて縮め、元の画素（12メガピクセルで 48MB）をすぐ手放す。
        // img から描くと、その画素がブラウザの中にしばらく残る。向きを直せないブラウザでは img から描く
        if (await canOrientBitmaps()) {
          bitmap = await createImageBitmap(source, { resizeWidth: width, resizeQuality: 'medium' }).catch(() => null);
          if (bitmap && Math.abs(bitmap.height - height) > 2) {
            bitmap.close();
            bitmap = null;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        // JPEG は透明を持てず黒くなるので、透ける写真（PNG など）は白の上に描く
        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);
        context.drawImage(bitmap || img, 0, 0, width, height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
        canvas.width = 0; // 画素の分のメモリをすぐ返す
        if (!blob) throw new Error('thumbnail-failed');
        return blob;
      } finally {
        bitmap?.close();
        img.removeAttribute('src');
        URL.revokeObjectURL(url);
      }
    }

    async function loadThumb(fileId) {
      const cached = touch(thumbs, fileId);
      if (cached) return cached;
      const mine = generation;
      const { blob: original } = await load(fileId);
      // 元の写真を開くのは1枚ずつ（12メガピクセルの写真は、開いている間 48MB ほど使う）
      const task = thumbQueue.then(() => shrink(original));
      thumbQueue = task.catch(() => {});
      const blob = await task;
      if (mine !== generation) throw new Error('photos-cleared');
      if (thumbs.has(fileId)) return thumbs.get(fileId);
      const thumb = URL.createObjectURL(blob);
      thumbs.set(fileId, thumb);
      for (const [id, oldUrl] of [...thumbs]) {
        if (thumbs.size <= THUMB_LIMIT) break;
        if (inUse(oldUrl)) continue;
        URL.revokeObjectURL(oldUrl);
        thumbs.delete(id);
      }
      return thumb;
    }

    function pump() {
      while (active < MAX_DOWNLOADS && waiting.size > 0) {
        const [img, fileId] = waiting.entries().next().value;
        waiting.delete(img);
        observer.unobserve(img);
        active += 1;
        loadThumb(fileId)
          .then((url) => {
            img.src = url;
          })
          .catch(() => {
            // 読めない時は、仮の画像のまま。次に一覧を描いた時にまた試す
          })
          .finally(() => {
            active -= 1;
            pump();
          });
      }
    }

    // 一覧で見えている（もうすぐ見える）写真だけを読む。順番が来る前に通り過ぎたものは読まない
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) waiting.set(target, target.dataset.photoId);
        else waiting.delete(target);
      }
      pump();
    }, { rootMargin: '300px 0px' });

    return {
      load,
      put,
      /** すでに持っている画像の URL（縮小版でもよい）。なければ null */
      peek: (fileId) => full.get(fileId)?.url || thumbs.get(fileId) || null,
      /** すでに持っている元の写真の Blob。なければ null */
      peekBlob: (fileId) => full.get(fileId)?.blob || null,
      /** 一覧の img に、見えた時に縮小版を入れる */
      showWhenVisible(img, fileId) {
        const cached = touch(thumbs, fileId);
        if (cached) {
          img.src = cached;
          return;
        }
        img.dataset.photoId = fileId;
        observer.observe(img);
      },
      /** 一覧を描き直す前に呼ぶ（前の img を見張るのをやめる） */
      stopWatching() {
        observer.disconnect();
        waiting.clear();
      },
      /** 画面が隠れた時。表示中のもの以外の、元の写真を手放す */
      release: () => trimFull(0),
      /** ログアウトした時。すべて手放す */
      clear() {
        generation += 1;
        this.stopWatching();
        loading.clear();
        for (const { url } of full.values()) URL.revokeObjectURL(url);
        for (const url of thumbs.values()) URL.revokeObjectURL(url);
        full.clear();
        thumbs.clear();
      },
    };
  }

  root.LogPhotos = { create };
})(window);
