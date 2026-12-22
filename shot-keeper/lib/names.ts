/** Bare file name, without its extension. A shared name keeps the folder, then the extension. */
export function listLabels(paths: string[]): string[] {
  const bare = paths.map((path) => fileStem(path));
  const bareCounts = counts(bare);
  const widened = paths.map((path, index) =>
    (bareCounts.get(bare[index]) ?? 0) > 1 ? folderStem(path) : bare[index],
  );
  const wideCounts = counts(widened);
  return paths.map((path, index) => ((wideCounts.get(widened[index]) ?? 0) > 1 ? fileName(path) : widened[index]));
}

function counts(values: string[]): Map<string, number> {
  const tally = new Map<string, number>();
  for (const value of values) tally.set(value, (tally.get(value) ?? 0) + 1);
  return tally;
}

function fileName(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function fileStem(path: string): string {
  const base = fileName(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function folderStem(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  const file = parts.pop() ?? path;
  const dot = file.lastIndexOf(".");
  const bare = dot > 0 ? file.slice(0, dot) : file;
  const folder = parts.pop();
  return folder ? `${folder}/${bare}` : bare;
}
