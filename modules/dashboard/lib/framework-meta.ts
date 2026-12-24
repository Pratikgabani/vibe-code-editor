export interface FrameworkMeta {
  label: string;
  iconSrc: string;
  invertOnDark: boolean;
}

const FRAMEWORK_META_MAP: Record<string, FrameworkMeta> = {
  REACT: {
    label: "React",
    iconSrc: "/react.svg",
    invertOnDark: false,
  },
  NEXTJS: {
    label: "Next.js",
    iconSrc: "/nextjs-icon.svg",
    invertOnDark: true,
  },
  EXPRESS: {
    label: "Express",
    iconSrc: "/expressjs-icon.svg",
    invertOnDark: true,
  },
  VUE: {
    label: "Vue.js",
    iconSrc: "/vuejs-icon.svg",
    invertOnDark: false,
  },
  HONO: {
    label: "Hono",
    iconSrc: "/hono.svg",
    invertOnDark: false,
  },
  ANGULAR: {
    label: "Angular",
    iconSrc: "/angular-2.svg",
    invertOnDark: false,
  },
};

export function getFrameworkMeta(template: string): FrameworkMeta {
  const key = template.toUpperCase();
  return (
    FRAMEWORK_META_MAP[key] ?? {
      label: template || "Project",
      iconSrc: "/file.svg",
      invertOnDark: true,
    }
  );
}
