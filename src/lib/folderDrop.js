const IGNORED_NAMES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const MAX_DEPTH = 32;

export function isIgnoredUploadName(name) {
  return IGNORED_NAMES.has(name);
}

function readAllEntries(reader) {
  return new Promise((resolve, reject) => {
    const all = [];
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (!batch?.length) {
          resolve(all);
          return;
        }
        all.push(...batch);
        readBatch();
      }, reject);
    };
    readBatch();
  });
}

function fileFromEntry(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walkEntry(entry, prefix, acc, depth) {
  if (!entry || depth > MAX_DEPTH) return;
  if (isIgnoredUploadName(entry.name)) return;

  if (entry.isFile) {
    const file = await fileFromEntry(entry);
    acc.files.push({
      file,
      relativePath: prefix ? `${prefix}${entry.name}` : entry.name,
    });
    return;
  }

  if (!entry.isDirectory) return;

  const dirPath = prefix ? `${prefix}${entry.name}` : entry.name;
  acc.folders.push(dirPath);
  const children = await readAllEntries(entry.createReader());
  for (const child of children) {
    await walkEntry(child, `${dirPath}/`, acc, depth + 1);
  }
}

/** Snapshot drag items during the drop event. Directory reads can happen afterwards. */
export function captureDroppedEntries(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entries = [];

  for (const item of items) {
    if (item.kind !== "file") continue;
    const entry =
      typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }

  return {
    entries,
    files: Array.from(dataTransfer?.files || []),
    hasDirectory: entries.some((entry) => entry.isDirectory),
  };
}

function isNestedInDroppedDirectory(entry, directories) {
  const filePath = entry.fullPath || "";
  if (!filePath) return false;
  return directories.some((dir) => {
    const dirPath = dir.fullPath || "";
    if (!dirPath) return false;
    const prefix = dirPath.endsWith("/") ? dirPath : `${dirPath}/`;
    return filePath.startsWith(prefix);
  });
}

/** Walk dropped folders into nested paths. Empty folders are included. */
export async function readDroppedEntries(entries) {
  const list = (entries || []).filter(Boolean);
  const directories = list.filter((entry) => entry.isDirectory);
  const roots = list.filter((entry) => {
    if (entry.isDirectory) return true;
    if (!entry.isFile) return false;
    return !isNestedInDroppedDirectory(entry, directories);
  });

  const acc = { folders: [], files: [] };
  for (const entry of roots) {
    await walkEntry(entry, "", acc, 0);
  }
  return acc;
}

/** `<input webkitdirectory>` files include `webkitRelativePath`. Empty folders are omitted. */
export function treeFromFileList(fileList) {
  const folders = new Set();
  const files = [];

  for (const file of Array.from(fileList || [])) {
    if (!file || isIgnoredUploadName(file.name)) continue;
    const relativePath = String(file.webkitRelativePath || file.name || "")
      .replace(/\\/g, "/")
      .split("/")
      .filter(Boolean)
      .join("/");
    if (!relativePath) continue;

    const parts = relativePath.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      folders.add(parts.slice(0, i).join("/"));
    }
    files.push({ file, relativePath });
  }

  return { folders: [...folders], files };
}

export function orderedFolderPaths(folders) {
  return [...new Set(folders)].sort((a, b) => {
    const depth = a.split("/").length - b.split("/").length;
    if (depth !== 0) return depth;
    return a.localeCompare(b);
  });
}

/** Single top-level folder name when the drop is one tree and no loose files. */
export function rootFolderName(folders, files) {
  const roots = new Set();

  for (const path of folders || []) {
    const name = String(path).split("/")[0];
    if (name) roots.add(name);
  }

  for (const file of files || []) {
    const parts = String(file.relativePath || "").split("/").filter(Boolean);
    if (parts.length <= 1) return null;
    roots.add(parts[0]);
  }

  if (roots.size !== 1) return null;
  return [...roots][0];
}

export function folderUploadMessage({
  rootName = null,
  uploaded = 0,
  failed = 0,
  skippedLarge = 0,
  foldersCreated = 0,
  limitLabel = "5 MB",
} = {}) {
  const considered = uploaded + failed + skippedLarge;

  if (considered === 0) {
    if (foldersCreated <= 0) return "Nothing to upload";
    if (rootName) return `Created ${rootName}`;
    return foldersCreated === 1 ? "Folder created" : `${foldersCreated} folders created`;
  }

  if (failed === 0 && skippedLarge === 0) {
    const noun = uploaded === 1 ? "file" : "files";
    return rootName
      ? `Uploaded ${uploaded} ${noun} into ${rootName}`
      : `Uploaded ${uploaded} ${noun}`;
  }

  const parts = [];
  if (uploaded > 0) parts.push(`Uploaded ${uploaded} of ${considered} files`);
  else if (foldersCreated > 0) parts.push(rootName ? `Created ${rootName}` : "Folders created");
  else parts.push("Nothing uploaded");

  if (skippedLarge) {
    parts.push(
      skippedLarge === 1 ? `1 file is over ${limitLabel}` : `${skippedLarge} files are over ${limitLabel}`,
    );
  }
  if (failed) parts.push(failed === 1 ? "1 failed" : `${failed} failed`);

  return `${parts.join(". ")}.`;
}
