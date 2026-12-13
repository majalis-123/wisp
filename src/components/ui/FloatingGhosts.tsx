import { useTheme } from "@/lib/theme";
import styles from "./FloatingGhosts.module.css";

type EyeVariant = "lookup" | "happy" | "normal";

type JellyGhostPalette = {
  startColor: string;
  startOpacity: number;
  endColor: string;
  endOpacity: number;
  eyeColor: string;
};

type JellyGhostSpec = {
  id: string;
  gradId: string;
  variant: EyeVariant;
  riserClass: string;
  jellyClass: string;
  svgClass: string;
  light: JellyGhostPalette;
  dark: JellyGhostPalette;
};

const JELLY_GHOSTS: JellyGhostSpec[] = [
  {
    id: "j1",
    gradId: "wispJelly1",
    variant: "lookup",
    riserClass: styles.riser1,
    jellyClass: styles.jelly1,
    svgClass: styles.size1,
    light: {
      startColor: "#ffffff",
      startOpacity: 0.92,
      endColor: "#ffffff",
      endOpacity: 0.44,
      eyeColor: "#2563eb",
    },
    dark: {
      startColor: "#c4b5fd",
      startOpacity: 0.46,
      endColor: "#8b5cf6",
      endOpacity: 0.14,
      eyeColor: "#f8fafc",
    },
  },
  {
    id: "j2",
    gradId: "wispJelly2",
    variant: "happy",
    riserClass: styles.riser2,
    jellyClass: styles.jelly2,
    svgClass: styles.size2,
    light: {
      startColor: "#ffffff",
      startOpacity: 0.82,
      endColor: "#ffffff",
      endOpacity: 0.34,
      eyeColor: "#ec4899",
    },
    dark: {
      startColor: "#bef264",
      startOpacity: 0.4,
      endColor: "#a3e635",
      endOpacity: 0.1,
      eyeColor: "#f8fafc",
    },
  },
  {
    id: "j3",
    gradId: "wispJelly3",
    variant: "normal",
    riserClass: styles.riser3,
    jellyClass: styles.jelly3,
    svgClass: styles.size3,
    light: {
      startColor: "#ffffff",
      startOpacity: 0.92,
      endColor: "#ffffff",
      endOpacity: 0.42,
      eyeColor: "#10b981",
    },
    dark: {
      startColor: "#6ee7b7",
      startOpacity: 0.42,
      endColor: "#38bdf8",
      endOpacity: 0.12,
      eyeColor: "#f8fafc",
    },
  },
];

function GhostEyes({ variant, color }: { variant: EyeVariant; color: string }) {
  if (variant === "happy") {
    return (
      <>
        <path
          d="M35 50c2.2-3.4 6.8-3.4 9 0"
          stroke={color}
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        <path
          d="M62 50c2.2-3.4 6.8-3.4 9 0"
          stroke={color}
          strokeWidth="4.2"
          strokeLinecap="round"
        />
      </>
    );
  }
  if (variant === "lookup") {
    return (
      <>
        <ellipse cx="40.5" cy="43.5" rx="4.4" ry="6" fill={color} />
        <ellipse cx="65.5" cy="43.5" rx="4.4" ry="6" fill={color} />
      </>
    );
  }
  return (
    <>
      <ellipse cx="40" cy="48.5" rx="4.5" ry="6.2" fill={color} />
      <ellipse cx="66" cy="48.5" rx="4.5" ry="6.2" fill={color} />
    </>
  );
}

export function FloatingGhosts() {
  const { resolved } = useTheme();
  const isDark = resolved === "dark";
  const strokeColor = isDark ? "rgba(255, 255, 255, 0.3)" : "rgba(255, 255, 255, 0.85)";
  const sheenColor = isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(255, 255, 255, 0.42)";

  return (
    <div className={styles.stage} aria-hidden="true">
      {JELLY_GHOSTS.map((g) => {
        const pal = isDark ? g.dark : g.light;
        const gradId = `${g.gradId}-${resolved}`;
        return (
          <div key={g.id} className={`${styles.riser} ${g.riserClass}`}>
            <div className={`${styles.jelly} ${g.jellyClass}`}>
              <svg className={g.svgClass} viewBox="0 0 108 122" fill="none">
                <defs>
                  <linearGradient
                    id={gradId}
                    x1="20"
                    y1="8"
                    x2="88"
                    y2="112"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor={pal.startColor} stopOpacity={pal.startOpacity} />
                    <stop offset="100%" stopColor={pal.endColor} stopOpacity={pal.endOpacity} />
                  </linearGradient>
                </defs>
                <path
                  d="M54 8C28.5 8 11 25.5 11 49.5c0 12.2 4.6 22.8 11.4 30.8-1.4 6.6-5.2 12.6-9.8 16.2 10.6 1.5 19.6-1.3 26.8-6.4 3.9 2.4 8.2 5.4 13.6 5.4 6.2 0 10-5.4 15.6-5.4 5.8 0 9.4 6.4 16.6 6.4 7.2 0 11.8-6.2 11.8-15.4V49.5C97 25.5 79.5 8 54 8Z"
                  fill={`url(#${gradId})`}
                  stroke={strokeColor}
                  strokeWidth="1.6"
                />
                <ellipse
                  cx="38"
                  cy="25"
                  rx="14"
                  ry="7"
                  transform="rotate(-22 38 25)"
                  fill={sheenColor}
                />
                <GhostEyes variant={g.variant} color={pal.eyeColor} />
              </svg>
              <span className={styles.bubbleLg} />
              <span className={styles.bubbleSm} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
