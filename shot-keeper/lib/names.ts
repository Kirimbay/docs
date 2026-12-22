/** Bare file name, without its extension. A shared name grows the path until each token is unique and has no spaces. */
export function listLabels(paths: string[]): string[] {
  const labels = paths.map((path) => token(fileStem(path)));
  const depth = paths.map(() => 0);
  const extended = paths.map(() => false);

  for (let guard = 0; guard < 80; guard += 1) {
    const shared = counts(labels);
    if (![...shared.values()].some((count) => count > 1)) break;
    let changed = false;
    for (let index = 0; index < labels.length; index += 1) {
      if ((shared.get(labels[index]) ?? 0) < 2) continue;
      const next = grow(paths[index], depth[index], extended[index], labels[index]);
      if (!next) continue;
      labels[index] = next.label;
      depth[index] = next.depth;
      extended[index] = next.extended;
      changed = true;
    }
    if (!changed) break;
  }

  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count === 1 ? label : `${label}~${count}`;
  });
}

function grow(
  path: string,
  depth: number,
  extended: boolean,
  current: string,
): { label: string; depth: number; extended: boolean } | null {
  const wider = withFolders(path, depth + 1, extended);
  if (wider && wider !== current) return { label: wider, depth: depth + 1, extended };
  if (extended) return null;
  const withExt = withFolders(path, Math.max(depth, 1), true) ?? token(fileName(path));
  if (withExt === current) return null;
  return { label: withExt, depth, extended: true };
}

function counts(values: string[]): Map<string, number> {
  const tally = new Map<string, number>();
  for (const value of values) tally.set(value, (tally.get(value) ?? 0) + 1);
  return tally;
}

function withFolders(path: string, depth: number, keepExtension: boolean): string | null {
  const parts = path.split(/[/\\]/).filter(Boolean);
  const file = parts.pop();
  if (!file || parts.length === 0) return null;
  const name = keepExtension ? file : stripExtension(file);
  const folders = parts.slice(-depth).map(token);
  return `${folders.join("/")}/${token(name)}`;
}

function fileName(path: string): string {
  const parts = path.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function fileStem(path: string): string {
  return stripExtension(fileName(path));
}

function stripExtension(base: string): string {
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function token(value: string): string {
  return value.replace(/\s+/g, "_");
}
