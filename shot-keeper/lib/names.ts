/** Bare file name, without its extension. A shared name grows the path until each token is unique and has no spaces. */
export function listLabels(paths: string[]): string[] {
  let labels = paths.map((path) => token(fileStem(path)));
  for (let depth = 1; depth <= 24 && hasDuplicate(labels); depth += 1) {
    const shared = counts(labels);
    const next = paths.map((path, index) =>
      (shared.get(labels[index]) ?? 0) > 1 ? (withFolders(path, depth, false) ?? labels[index]) : labels[index],
    );
    if (next.every((label, index) => label === labels[index])) break;
    labels = next;
  }
  if (hasDuplicate(labels)) {
    labels = paths.map((path, index) =>
      labels.filter((label) => label === labels[index]).length > 1
        ? (withFolders(path, 24, true) ?? token(fileName(path)))
        : labels[index],
    );
  }
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const count = (seen.get(label) ?? 0) + 1;
    seen.set(label, count);
    return count === 1 ? label : `${label}~${count}`;
  });
}

function hasDuplicate(labels: string[]): boolean {
  return new Set(labels).size !== labels.length;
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
