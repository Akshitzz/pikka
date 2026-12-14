export function sharedPaths(
  tasks: { title: string; files: { path: string }[] }[],
): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const task of tasks) {
    for (const path of new Set(task.files.map((f) => f.path))) {
      const owners = groups.get(path) ?? [];
      owners.push(task.title);
      groups.set(path, owners);
    }
  }
  return [...groups.entries()]
    .filter(([, owners]) => owners.length > 1)
    .sort(([a], [b]) => a.localeCompare(b));
}
