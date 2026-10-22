import { getFileTypeTokens } from "./fileTypeColors";

export function isFolder(item) {
  const data = item?.data ?? item;
  return data?.type === "folder";
}

/** Missing parentId = root (legacy docs). */
export function getParentId(item) {
  const data = item?.data ?? item;
  const parentId = data?.parentId;
  return parentId == null || parentId === "" ? null : parentId;
}

function matchesParent(item, folderId) {
  const parentId = getParentId(item);
  const current = folderId == null || folderId === "" ? null : folderId;
  return parentId === current;
}

export function filterByFolder(files, folderId) {
  return files.filter((file) => matchesParent(file, folderId));
}

export const DRIVE_SORTS = [
  { id: "newest", label: "Newest" },
  { id: "name", label: "Name" },
  { id: "size", label: "Size" },
  { id: "type", label: "Type" },
];

function compareName(a, b) {
  return (a.data?.filename || "").localeCompare(b.data?.filename || "", undefined, {
    sensitivity: "base",
    numeric: true,
  });
}

function itemSizeBytes(item, allFiles) {
  if (isFolder(item)) return getFolderSizeBytes(allFiles, item.id);
  return Number(item.data?.size) || 0;
}

function typeSortLabel(item) {
  if (isFolder(item)) return "";
  return getFileTypeTokens(
    item.data?.contentType,
    item.data?.filename,
    item.data?.type,
  ).label;
}

/**
 * `newest` keeps folders first, then newest files.
 * Name and size sort the whole list. Type keeps folders first, then groups files by their badge.
 * Folder size uses the nested total already shown in the list.
 */
export function sortDriveItems(files, sort = "newest", allFiles = files) {
  const list = [...files];

  if (sort === "name") {
    return list.sort(compareName);
  }

  if (sort === "size") {
    const sizes = new Map(list.map((item) => [item.id, itemSizeBytes(item, allFiles)]));
    return list.sort(
      (a, b) => (sizes.get(b.id) || 0) - (sizes.get(a.id) || 0) || compareName(a, b),
    );
  }

  if (sort === "type") {
    return list.sort((a, b) => {
      const aFolder = isFolder(a) ? 0 : 1;
      const bFolder = isFolder(b) ? 0 : 1;
      if (aFolder !== bFolder) return aFolder - bFolder;
      const byType = typeSortLabel(a).localeCompare(typeSortLabel(b));
      if (byType !== 0) return byType;
      return compareName(a, b);
    });
  }

  return list.sort((a, b) => {
    const aFolder = isFolder(a) ? 0 : 1;
    const bFolder = isFolder(b) ? 0 : 1;
    if (aFolder !== bFolder) return aFolder - bFolder;
    const aSec = a.data?.timestamp?.seconds ?? 0;
    const bSec = b.data?.timestamp?.seconds ?? 0;
    return bSec - aSec;
  });
}

function buildFolderMap(files) {
  const map = new Map();
  for (const file of files) {
    if (isFolder(file)) {
      map.set(file.id, file);
    }
  }
  return map;
}

export function getBreadcrumbPath(files, folderId) {
  if (!folderId) return [];

  const map = buildFolderMap(files);
  const path = [];
  let currentId = folderId;
  const seen = new Set();

  while (currentId && map.has(currentId) && !seen.has(currentId)) {
    seen.add(currentId);
    const folder = map.get(currentId);
    path.unshift({ id: folder.id, name: folder.data.filename || "Untitled" });
    currentId = getParentId(folder);
  }

  return path;
}

export function getDescendantIds(files, folderId) {
  const children = files.filter((f) => getParentId(f) === folderId);
  const ids = [];

  for (const child of children) {
    ids.push(child.id);
    if (isFolder(child)) {
      ids.push(...getDescendantIds(files, child.id));
    }
  }

  return ids;
}

function isUnderSelectedFolder(item, selectedIds, filesById) {
  let parent = getParentId(item);
  while (parent) {
    if (selectedIds.has(parent)) return true;
    parent = getParentId(filesById.get(parent));
  }
  return false;
}

function pushFolderIntoZip(files, folderId, prefix, entries) {
  const children = files.filter((f) => getParentId(f) === folderId);
  if (children.length === 0) {
    entries.push({ path: prefix, emptyFolder: true });
    return;
  }
  for (const child of children) {
    const name = child.data?.filename || (isFolder(child) ? "Untitled" : "file");
    if (isFolder(child)) {
      pushFolderIntoZip(files, child.id, `${prefix}${name}/`, entries);
    } else if (child.data?.s3Key) {
      entries.push({ path: `${prefix}${name}`, data: child.data });
    }
  }
}

/**
 * Build zip paths for a multi-select (or single folder) download.
 * Nested picks under a selected folder are skipped to avoid duplicates.
 * @returns {{ path: string, data?: object, emptyFolder?: boolean }[]}
 */
export function collectZipEntries(selected, allFiles) {
  const items = selected || [];
  const files = allFiles || [];
  const selectedIds = new Set(items.map((s) => s.id));
  const filesById = new Map(files.map((f) => [f.id, f]));

  const roots = items.filter(
    (item) => !isUnderSelectedFolder(item, selectedIds, filesById),
  );

  const entries = [];
  for (const root of roots) {
    const name = root.data?.filename || (isFolder(root) ? "Untitled" : "file");
    if (isFolder(root)) {
      pushFolderIntoZip(files, root.id, `${name}/`, entries);
    } else if (root.data?.s3Key) {
      entries.push({ path: name, data: root.data });
    }
  }
  return entries;
}

/** Total size of all files nested under a folder (recursive). */
export function getFolderSizeBytes(files, folderId) {
  if (!folderId || !Array.isArray(files)) return 0;

  let total = 0;
  for (const file of files) {
    if (getParentId(file) !== folderId) continue;
    if (isFolder(file)) {
      total += getFolderSizeBytes(files, file.id);
    } else {
      total += Number(file.data?.size) || 0;
    }
  }
  return total;
}

/** True if `candidateId` is `folderId` or nested under it. */
function isSelfOrDescendant(files, folderId, candidateId) {
  if (!folderId || !candidateId) return folderId === candidateId;
  if (folderId === candidateId) return true;
  return getDescendantIds(files, folderId).includes(candidateId);
}

export function canMoveToFolder(files, itemIds, targetFolderId) {
  const target = targetFolderId == null ? null : targetFolderId;

  if (target) {
    const targetFolder = files.find((f) => f.id === target);
    if (!targetFolder || !isFolder(targetFolder)) {
      return { ok: false, reason: "Target folder not found" };
    }
  }

  for (const id of itemIds) {
    if (target === id) {
      return { ok: false, reason: "Cannot move a folder into itself" };
    }
    const item = files.find((f) => f.id === id);
    if (!item) continue;
    if (getParentId(item) === target) {
      return { ok: false, reason: "Already in this folder" };
    }
    if (isFolder(item) && target && isSelfOrDescendant(files, id, target)) {
      return { ok: false, reason: "Cannot move a folder into its subfolder" };
    }
  }

  return { ok: true };
}

export function buildFolderTree(files, { excludeIds = [] } = {}) {
  const excluded = new Set(excludeIds);
  for (const id of excludeIds) {
    getDescendantIds(files, id).forEach((d) => excluded.add(d));
  }

  const folders = files.filter((f) => isFolder(f) && !excluded.has(f.id));

  function childrenOf(parentId) {
    return folders
      .filter((f) => getParentId(f) === parentId)
      .sort((a, b) =>
        (a.data.filename || "").localeCompare(b.data.filename || "", undefined, {
          sensitivity: "base",
        }),
      )
      .map((folder) => ({
        id: folder.id,
        name: folder.data.filename || "Untitled",
        children: childrenOf(folder.id),
      }));
  }

  return childrenOf(null);
}

export function resolveFolderName(name) {
  const trimmed = (name || "").trim();
  if (!trimmed) return null;
  if (/[/\\]/.test(trimmed)) return null;
  return trimmed.slice(0, 120);
}
