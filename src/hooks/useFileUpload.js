"use client";

import { useState, useCallback, useMemo, useRef } from "react";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { toast } from "react-toastify";
import { db, auth } from "../firebase";
import { uploadFileToS3 } from "../lib/awsStorage";
import { createFolder } from "../components/common/firebaseApi";
import { useMyFiles, useTrashFiles } from "@/context/FilesContext";
import {
  canAddToUserStorage,
  getStorageQuotaError,
  getTotalStorageBytes,
  getUploadLimitLabel,
  isFileWithinUploadLimit,
} from "../lib/uploadLimits";
import { resolveDisplayFilename } from "../lib/fileNames";
import { useCurrentFolder } from "@/context/CurrentFolderContext";
import { applyNewFileVersion } from "@/lib/fileVersions";
import {
  captureDroppedEntries,
  folderUploadMessage,
  orderedFolderPaths,
  readDroppedEntries,
  rootFolderName,
  treeFromFileList,
} from "../lib/folderDrop";

const FOLDER_UPLOAD_CONCURRENCY = 3;

async function runPool(items, limit, worker) {
  if (!items.length) return;
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(runners);
}

function toastResult(toastId, message, type) {
  toast.update(toastId, {
    render: message,
    type,
    isLoading: false,
    autoClose: 4000,
    closeOnClick: true,
  });
}

export function useFileUpload() {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [file, setFile] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileName, setFileName] = useState("");
  const [replaceFileId, setReplaceFileId] = useState(null);
  const uploadLock = useRef(false);
  const myFiles = useMyFiles();
  const trashFiles = useTrashFiles();
  const { folderId } = useCurrentFolder();

  const currentStorageBytes = getTotalStorageBytes(myFiles, trashFiles);

  const resetFileSelection = useCallback(() => {
    setSelectedFile("");
    setFile(null);
    setFileName("");
  }, []);

  const rejectIfStorageFull = useCallback(
    (newFileBytes) => {
      if (!canAddToUserStorage(currentStorageBytes, newFileBytes)) {
        toast.error(getStorageQuotaError());
        return true;
      }
      return false;
    },
    [currentStorageBytes],
  );

  const stageFile = useCallback(
    (selected) => {
      if (!selected) return false;

      if (!isFileWithinUploadLimit(selected.size)) {
        toast.error(
          `File is too large. Maximum size is ${getUploadLimitLabel()}.`,
        );
        return false;
      }

      if (rejectIfStorageFull(selected.size)) {
        return false;
      }

      setSelectedFile(selected.name);
      setFile(selected);
      setFileName(selected.name);
      return true;
    },
    [rejectIfStorageFull],
  );

  const handleFile = useCallback(
    (e) => {
      const selected = e.target.files[0];
      if (!selected) return;

      if (!stageFile(selected)) {
        e.target.value = "";
        resetFileSelection();
      }
    },
    [stageFile, resetFileSelection],
  );

  const uploadFileDirect = useCallback(
    async (uploadFile, customName) => {
      if (!uploadFile) {
        toast.error("Please choose a file first.");
        return false;
      }

      const finalName = resolveDisplayFilename(customName, uploadFile.name);
      if (!finalName) {
        toast.error("Please enter a valid file name.");
        return false;
      }

      if (!isFileWithinUploadLimit(uploadFile.size)) {
        toast.error(
          `File is too large. Maximum size is ${getUploadLimitLabel()}.`,
        );
        return false;
      }

      if (rejectIfStorageFull(uploadFile.size)) {
        return false;
      }

      if (uploadLock.current) {
        toast.error("An upload is already in progress.");
        return false;
      }

      uploadLock.current = true;
      setUploading(true);
      setProgress(0);

      try {
        const { s3Key, size, contentType } = await uploadFileToS3(
          uploadFile,
          (value) => setProgress(value),
          finalName,
        );

        if (replaceFileId) {
          const existing = myFiles.find((f) => f.id === replaceFileId);
          if (!existing) {
            throw new Error("File not found for new version");
          }
          await applyNewFileVersion(replaceFileId, existing.data, {
            s3Key,
            size,
            contentType,
            filename: finalName,
          });
          toast.success("New version uploaded");
        } else {
          await addDoc(collection(db, "myfiles"), {
            userId: auth.currentUser.uid,
            timestamp: serverTimestamp(),
            filename: finalName,
            s3Key,
            size,
            contentType,
            starred: false,
            type: "file",
            parentId: folderId || null,
            versionsBytes: 0,
          });
          toast.success("File Uploaded Successfully");
        }

        setProgress(0);
        setReplaceFileId(null);
        return true;
      } catch (error) {
        console.error("Error uploading file:", error);
        toast.error(error.message || "Error uploading file. Please try again.");
        return false;
      } finally {
        uploadLock.current = false;
        setUploading(false);
      }
    },
    [rejectIfStorageFull, folderId, replaceFileId, myFiles],
  );

  const commitFolderTree = useCallback(
    async (tree, toastId) => {
      const user = auth.currentUser;
      if (!user) {
        toastResult(toastId, "Not signed in", "error");
        return;
      }

      const folders = orderedFolderPaths(tree?.folders || []);
      const incoming = tree?.files || [];
      const accepted = [];
      let skippedLarge = 0;

      for (const item of incoming) {
        const size = item.file?.size || 0;
        if (size <= 0) continue;
        if (!isFileWithinUploadLimit(size)) {
          skippedLarge += 1;
          continue;
        }
        accepted.push(item);
      }

      const bytes = accepted.reduce((sum, item) => sum + item.file.size, 0);
      if (bytes > 0 && rejectIfStorageFull(bytes)) {
        toast.dismiss(toastId);
        return;
      }

      if (!folders.length && !accepted.length) {
        toastResult(
          toastId,
          skippedLarge
            ? folderUploadMessage({ skippedLarge, foldersCreated: 0 })
            : "Nothing to upload",
          skippedLarge ? "error" : "info",
        );
        return;
      }

      const rootName = rootFolderName(folders, incoming);
      const destination = folderId || null;
      const folderIds = new Map();
      let foldersCreated = 0;

      toast.update(toastId, {
        render: rootName ? `Uploading ${rootName}…` : "Uploading folder…",
      });

      for (const path of folders) {
        const parts = path.split("/");
        const name = parts[parts.length - 1];
        const parentPath = parts.slice(0, -1).join("/");
        if (parentPath && !folderIds.has(parentPath)) continue;

        const parent = parentPath ? folderIds.get(parentPath) : destination;
        const id = await createFolder(name, parent, { silent: true });
        if (!id) continue;
        folderIds.set(path, id);
        foldersCreated += 1;
      }

      let uploaded = 0;
      let failed = 0;

      const reportProgress = () => {
        const done = uploaded + failed;
        toast.update(toastId, {
          render: rootName
            ? `Uploading ${rootName}… ${done}/${accepted.length}`
            : `Uploading folder… ${done}/${accepted.length}`,
        });
      };

      await runPool(accepted, FOLDER_UPLOAD_CONCURRENCY, async (item) => {
        const parts = item.relativePath.split("/");
        const rawName = parts.pop();
        const parentPath = parts.join("/");
        if (parentPath && !folderIds.has(parentPath)) {
          failed += 1;
          reportProgress();
          return;
        }

        const finalName = resolveDisplayFilename(rawName, item.file.name || rawName);
        if (!finalName) {
          failed += 1;
          reportProgress();
          return;
        }

        const parent = parentPath ? folderIds.get(parentPath) : destination;

        try {
          const { s3Key, size, contentType } = await uploadFileToS3(
            item.file,
            () => {},
            finalName,
          );
          await addDoc(collection(db, "myfiles"), {
            userId: user.uid,
            timestamp: serverTimestamp(),
            filename: finalName,
            s3Key,
            size,
            contentType,
            starred: false,
            type: "file",
            parentId: parent || null,
            versionsBytes: 0,
          });
          uploaded += 1;
        } catch (error) {
          console.error("Folder upload failed:", item.relativePath, error);
          failed += 1;
        }

        reportProgress();
      });

      if (folders.length > 0 && foldersCreated === 0 && uploaded === 0 && failed === 0) {
        toastResult(toastId, "Could not create that folder.", "error");
        return;
      }

      const message = folderUploadMessage({
        rootName,
        uploaded,
        failed,
        skippedLarge,
        foldersCreated,
        limitLabel: getUploadLimitLabel(),
      });
      const type =
        failed === 0 && skippedLarge === 0
          ? "success"
          : uploaded > 0 || foldersCreated > 0
            ? "warning"
            : "error";
      toastResult(toastId, message, type);
    },
    [folderId, rejectIfStorageFull],
  );

  const beginFolderUpload = useCallback(
    async (treePromise) => {
      if (uploadLock.current) {
        toast.error("An upload is already in progress.");
        return;
      }

      uploadLock.current = true;
      setUploading(true);
      setOpen(false);
      setReplaceFileId(null);
      const toastId = toast.loading("Reading folder…");

      try {
        const tree = await treePromise;
        await commitFolderTree(tree, toastId);
      } catch (error) {
        console.error("Error reading folder:", error);
        toastResult(toastId, "Could not read that folder.", "error");
      } finally {
        uploadLock.current = false;
        setUploading(false);
        setProgress(0);
      }
    },
    [commitFolderTree],
  );

  const uploadFolderFileList = useCallback(
    (fileList) => {
      beginFolderUpload(Promise.resolve(treeFromFileList(fileList)));
    },
    [beginFolderUpload],
  );

  const handleExternalDrop = useCallback(
    (dataTransfer) => {
      const captured = captureDroppedEntries(dataTransfer);
      if (captured.hasDirectory) {
        beginFolderUpload(readDroppedEntries(captured.entries));
        return "folder";
      }

      const file = captured.files?.[0];
      if (!file) return null;
      return stageFile(file) ? "file" : null;
    },
    [beginFolderUpload, stageFile],
  );

  const handleUpload = useCallback(
    async (e) => {
      e.preventDefault();

      if (!file) {
        toast.error("Please choose a file first.");
        return;
      }

      const finalName = resolveDisplayFilename(fileName, file.name);
      if (!finalName) {
        toast.error("Please enter a valid file name.");
        return;
      }

      const success = await uploadFileDirect(file, finalName);
      if (success) {
        resetFileSelection();
        setOpen(false);
      }
    },
    [file, fileName, uploadFileDirect, resetFileSelection],
  );

  const openReplaceUpload = useCallback((fileId) => {
    setReplaceFileId(fileId || null);
    resetFileSelection();
    setOpen(true);
  }, [resetFileSelection]);

  const setOpenSafe = useCallback((value) => {
    setOpen(value);
    if (!value) setReplaceFileId(null);
  }, []);

  return useMemo(
    () => ({
      open,
      setOpen: setOpenSafe,
      uploading,
      progress,
      selectedFile,
      fileName,
      setFileName,
      handleFile,
      stageFile,
      handleUpload,
      uploadFileDirect,
      uploadFolderFileList,
      handleExternalDrop,
      replaceFileId,
      setReplaceFileId,
      openReplaceUpload,
    }),
    [
      open,
      setOpenSafe,
      uploading,
      progress,
      selectedFile,
      fileName,
      handleFile,
      stageFile,
      handleUpload,
      uploadFileDirect,
      uploadFolderFileList,
      handleExternalDrop,
      replaceFileId,
      openReplaceUpload,
    ],
  );
}
