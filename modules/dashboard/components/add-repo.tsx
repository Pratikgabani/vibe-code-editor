import Image from "next/image";
import { Badge } from "@/components/ui/badge";

const AddRepo = () => {
  return (
    <div
      className="flex items-center gap-2.5 rounded-md border border-border bg-card px-3 py-2 text-sm text-muted-foreground"
      aria-label="Open GitHub Repository (Coming soon)"
    >
      <Image
        src="/github.svg"
        alt="GitHub"
        width={16}
        height={16}
        className="h-4 w-4 shrink-0 opacity-75 dark:invert"
      />
      <span className="truncate font-medium text-foreground/85">
        Open GitHub Repository
      </span>
      <Badge
        variant="secondary"
        className="ml-0.5 border border-border bg-muted px-1.5 py-0 text-[10px] font-medium text-muted-foreground"
      >
        Soon
      </Badge>
    </div>
  );
};

export default AddRepo;
