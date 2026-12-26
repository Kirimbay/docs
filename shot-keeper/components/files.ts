const PHOTO_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
  "image/bmp",
  "image/x-ms-bmp",
]);

const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "avif", "gif", "bmp"];

export const PHOTO_ACCEPT = [
  ...PHOTO_TYPES,
  ...PHOTO_EXTENSIONS.map((extension) => `.${extension}`),
].join(",");

export function isPhoto(file: File): boolean {
  if (PHOTO_TYPES.has(file.type.toLowerCase())) return true;
  const name = file.name.toLowerCase();
  return PHOTO_EXTENSIONS.some((extension) => name.endsWith(`.${extension}`));
}

const droppedPaths = new WeakMap<File, string>();

/** Folder path from a picker, or from a dropped directory. Chrome leaves webkitRelativePath empty on a drop. */
export function photoPath(file: File): string {
  return droppedPaths.get(file) || file.webkitRelativePath || file.name;
}

export function sortPhotos(files: File[]): File[] {
  return [...files].sort((a, b) => photoPath(a).localeCompare(photoPath(b), "ru", { numeric: true }));
}

export async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items]
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry?.() ?? null)
    .filter((entry): entry is FileSystemEntry => Boolean(entry));
  if (entries.length === 0) return [...data.files];
  const files: File[] = [];
  for (const entry of entries) await walkEntry(entry, files);
  return files;
}

async function walkEntry(entry: FileSystemEntry, files: File[]): Promise<void> {
  if (entry.isFile) {
    files.push(
      await new Promise<File>((resolve, reject) => {
        (entry as FileSystemFileEntry).file((file) => {
          const path = entry.fullPath.replace(/^\/+/, "");
          if (path) droppedPaths.set(file, path);
          resolve(file);
        }, reject);
      }),
    );
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) break;
    children.push(...batch);
  }
  for (const child of children) await walkEntry(child, files);
}
