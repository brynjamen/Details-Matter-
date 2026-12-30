import { cloneSettings, createDefaultSettings, type EditSettings } from './types';

export interface SavedPhotoProject {
  id: string;
  name: string;
  savedAt: number;
  width: number;
  height: number;
  /** Compact JPEG data URL for instant welcome-screen card thumbnails */
  thumbnailDataUrl: string;
  /** Full-quality photo blob stored privately in IndexedDB on this device */
  imageBlob: Blob;
  /** Non-destructive edit settings saved alongside the photo */
  settings: EditSettings;
}

export interface SavedPhotoSummary {
  id: string;
  name: string;
  savedAt: number;
  width: number;
  height: number;
  thumbnailDataUrl: string;
}

const DB_NAME = 'details-matter-saved-projects';
const DB_VERSION = 1;
const STORE_NAME = 'projects';

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openProjectsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('Local device storage is not available in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('savedAt', 'savedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local saved photos.'));
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime = 'image/png',
  quality = 0.94
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not package photo for saving.'));
      },
      mime,
      quality
    );
  });
}

function createThumbnailDataUrl(canvas: HTMLCanvasElement, maxEdge = 360): string {
  const scale = Math.min(1, maxEdge / Math.max(1, canvas.width, canvas.height));
  const thumb = document.createElement('canvas');
  thumb.width = Math.max(16, Math.round(canvas.width * scale));
  thumb.height = Math.max(16, Math.round(canvas.height * scale));
  const ctx = thumb.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  }
  return thumb.toDataURL('image/jpeg', 0.82);
}

/**
 * Normalises a loaded settings object so older or partial drafts open cleanly
 * without missing fields.
 */
export function normalizeSavedSettings(raw: Partial<EditSettings> | undefined): EditSettings {
  const defaults = createDefaultSettings();
  if (!raw) return defaults;
  return cloneSettings({
    ...defaults,
    ...raw,
    geometry: {
      ...defaults.geometry,
      ...(raw.geometry ?? {}),
      crop: {
        ...defaults.geometry.crop,
        ...(raw.geometry?.crop ?? {}),
      },
    },
    curves: {
      ...defaults.curves,
      ...(raw.curves ?? {}),
    },
    hsl: {
      ...defaults.hsl,
      ...(raw.hsl ?? {}),
    },
  });
}

/**
 * Saves an unfinished photo project privately into IndexedDB on the user's device.
 */
export async function savePhotoProjectForLater(params: {
  id?: string;
  name: string;
  sourceCanvas: HTMLCanvasElement;
  previewCanvas?: HTMLCanvasElement | null;
  settings: EditSettings;
}): Promise<SavedPhotoSummary> {
  const db = await openProjectsDb();
  const id =
    params.id ||
    `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const imageBlob = await canvasToBlob(params.sourceCanvas, 'image/png', 0.95);
  const thumbSource = params.previewCanvas || params.sourceCanvas;
  const thumbnailDataUrl = createThumbnailDataUrl(thumbSource, 380);
  const record: SavedPhotoProject = {
    id,
    name: params.name || 'My photo',
    savedAt: Date.now(),
    width: params.sourceCanvas.width,
    height: params.sourceCanvas.height,
    thumbnailDataUrl,
    imageBlob,
    settings: cloneSettings(params.settings),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save draft.'));
  });
  db.close();

  return {
    id: record.id,
    name: record.name,
    savedAt: record.savedAt,
    width: record.width,
    height: record.height,
    thumbnailDataUrl: record.thumbnailDataUrl,
  };
}

/**
 * Lists all saved photo drafts stored locally on this device, newest first.
 */
export async function listSavedPhotoProjects(): Promise<SavedPhotoSummary[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openProjectsDb();
    const rows = await new Promise<SavedPhotoProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as SavedPhotoProject[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();

    return rows
      .sort((a, b) => b.savedAt - a.savedAt)
      .map((r) => ({
        id: r.id,
        name: r.name,
        savedAt: r.savedAt,
        width: r.width,
        height: r.height,
        thumbnailDataUrl: r.thumbnailDataUrl,
      }));
  } catch {
    return [];
  }
}

/**
 * Loads a single saved photo project (including its full image blob and settings)
 * from local IndexedDB storage.
 */
export async function loadSavedPhotoProject(
  id: string
): Promise<{ project: SavedPhotoProject; canvas: HTMLCanvasElement } | null> {
  if (!hasIndexedDb()) return null;
  const db = await openProjectsDb();
  const record = await new Promise<SavedPhotoProject | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result as SavedPhotoProject | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();

  if (!record || !record.imageBlob) return null;

  const canvas = await new Promise<HTMLCanvasElement>((resolve, reject) => {
    const url = URL.createObjectURL(record.imageBlob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || record.width;
      c.height = img.naturalHeight || record.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Could not load saved photo'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      resolve(c);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode saved photo'));
    };
    img.src = url;
  });

  return {
    project: {
      ...record,
      settings: normalizeSavedSettings(record.settings),
    },
    canvas,
  };
}

/**
 * Deletes a saved draft from local IndexedDB storage.
 */
export async function deleteSavedPhotoProject(id: string): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openProjectsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export function formatSavedDateLabel(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return 'Saved on this device';
  }
}
