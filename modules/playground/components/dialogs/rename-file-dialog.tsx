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
import { validateFileNameParts } from "@/modules/playground/lib/path-utils";
import React from "react";

interface RenameFileDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onRename: (filename: string, extension: string) => void;
  currentFilename: string;
  currentExtension: string;
}

function RenameFileForm({
  onClose,
  onRename,
  currentFilename,
  currentExtension,
}: Omit<RenameFileDialogProps, "isOpen">) {
  const [filename, setFilename] = React.useState(currentFilename);
  const [extension, setExtension] = React.useState(currentExtension);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const normalized = validateFileNameParts(filename, extension);
      setError(null);
      onRename(normalized.filename, normalized.fileExtension);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid file name");
    }
  };

  const canSubmit = Boolean(filename.trim() || extension.trim().replace(/^\.+/, ""));

  return (
    <form onSubmit={handleSubmit}>
      <div className="grid gap-4 py-4">
        <div className="grid grid-cols-3 items-center gap-4">
          <Label htmlFor="rename-filename" className="text-right">
            Filename
          </Label>
          <Input
            id="rename-filename"
            value={filename}
            onChange={(e) => {
              setFilename(e.target.value);
              setError(null);
            }}
            className="col-span-2"
            autoFocus
          />
        </div>
        <div className="grid grid-cols-3 items-center gap-4">
          <Label htmlFor="rename-extension" className="text-right">
            Extension
          </Label>
          <Input
            id="rename-extension"
            value={extension}
            onChange={(e) => {
              setExtension(e.target.value);
              setError(null);
            }}
            className="col-span-2"
            placeholder="(optional)"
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
        <Button type="submit" disabled={!canSubmit}>
          Rename
        </Button>
      </DialogFooter>
    </form>
  );
}

function RenameFileDialog({
  isOpen,
  onClose,
  onRename,
  currentFilename,
  currentExtension,
}: RenameFileDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename File</DialogTitle>
          <DialogDescription>Enter a new name and optional extension for the file.</DialogDescription>
        </DialogHeader>
        {isOpen && (
          <RenameFileForm
            key={`${currentFilename}:${currentExtension}`}
            onClose={onClose}
            onRename={onRename}
            currentFilename={currentFilename}
            currentExtension={currentExtension}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export default RenameFileDialog;
