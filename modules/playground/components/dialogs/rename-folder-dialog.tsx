"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { assertSafeSegment } from "@/modules/playground/lib/path-utils";
import React from "react";

interface RenameFolderDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onRename: (folderName: string) => void;
  currentFolderName: string;
}

function RenameFolderForm({
  onClose,
  onRename,
  currentFolderName,
}: Omit<RenameFolderDialogProps, "isOpen">) {
  const [folderName, setFolderName] = React.useState(currentFolderName);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const normalized = assertSafeSegment(folderName, "Folder name");
      setError(null);
      onRename(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid folder name");
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <div className="grid gap-4 py-4">
        <div className="grid grid-cols-3 items-center gap-4">
          <Label htmlFor="rename-foldername" className="text-right">
            Folder Name
          </Label>
          <Input
            id="rename-foldername"
            value={folderName}
            onChange={(e) => {
              setFolderName(e.target.value);
              setError(null);
            }}
            className="col-span-2"
            autoFocus
          />
        </div>
        {error && (
          <p className="text-xs text-destructive text-right">{error}</p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!folderName.trim()}>
          Rename
        </Button>
      </DialogFooter>
    </form>
  );
}

function RenameFolderDialog({
  isOpen,
  onClose,
  onRename,
  currentFolderName,
}: RenameFolderDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename Folder</DialogTitle>
          <DialogDescription>
            Enter a new name for the folder.
          </DialogDescription>
        </DialogHeader>
        {isOpen && (
          <RenameFolderForm
            key={currentFolderName}
            onClose={onClose}
            onRename={onRename}
            currentFolderName={currentFolderName}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export default RenameFolderDialog;
