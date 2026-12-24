"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createPlayground } from "@/modules/dashboard/actions";
import TemplateSelectionModal from "./template-selecting-modal";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

interface AddNewButtonProps {
  label?: string;
  size?: "default" | "sm" | "lg";
  className?: string;
}

const AddNewButton = ({
  label = "New Project",
  size = "default",
  className,
}: AddNewButtonProps) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleSubmit = async (data: {
    title: string;
    description?: string;
    template: "NEXTJS" | "REACT" | "EXPRESS" | "ANGULAR" | "VUE" | "HONO";
  }) => {
    try {
      const res = await createPlayground(data);
      if (!res?.id) {
        throw new Error("Server did not return a playground ID");
      }
      toast.add({
        title: "Playground created successfully",
        type: "success",
      });
      setIsModalOpen(false);
      // Full-document navigation ensures /playground/[id] receives COOP/COEP headers for WebContainer boot.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/playground/${encodeURIComponent(res.id)}`);
    } catch (error) {
      console.error("Failed to create playground:", error);
      toast.add({
        title: "Failed to create playground",
        type: "error",
      });
    }
  };

  return (
    <>
      <Button
        type="button"
        size={size}
        onClick={() => setIsModalOpen(true)}
        className={cn(
          "gap-2 bg-primary font-medium text-primary-foreground shadow-none transition-colors hover:bg-primary/90 motion-reduce:transition-none",
          className
        )}
      >
        <Plus className="h-4 w-4" />
        <span>{label}</span>
      </Button>

      <TemplateSelectionModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleSubmit}
      />
    </>
  );
};

export default AddNewButton;
