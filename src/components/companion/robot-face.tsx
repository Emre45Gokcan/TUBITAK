import { COMPANION_PHASE_LABELS } from "@/lib/companion-config";
import type { CompanionPhase } from "@/lib/companion-state";
import type { PersonaAvatar } from "@/lib/persona";
import { EMOTION_LABELS, type RobotEmotion } from "@/lib/robot-config";
import { cn } from "@/lib/utils";

// Same expression colours and 480×320 grid as the Raspberry Pi faces (raspberry-pi/faces.py).
// A persona's look changes the panel and eye shape only, so expressions read the same everywhere.
const COLORS: Record<RobotEmotion, string> = { neutral: "#7ddeff", happy: "#ffd460", angry: "#ff5c4c" };
const LOOKS: Record<PersonaAvatar, { background: string; eyes: "pill" | "round"; frame?: string }> = {
  classic: { background: "#0c1018", eyes: "pill" },
  night: { background: "#101b3f", eyes: "round" },
  forest: { background: "#0e2a20", eyes: "pill" },
  plum: { background: "#2b1236", eyes: "round" },
  graphite: { background: "#262a31", eyes: "pill", frame: "#5b6270" },
};
const CHEEK = "#ff7896";

// SVG children scale/animate around their own centre.
const OWN_CENTER = "origin-center [transform-box:fill-box]";

/**
 * The robot's face: happy / neutral / angry, animated for listening, thinking and speaking.
 * `look` is the persona's avatar (panel colour and eye shape).
 */
export function RobotFace({
  emotion,
  phase,
  look = "classic",
  className,
}: {
  emotion: RobotEmotion;
  phase: CompanionPhase;
  look?: PersonaAvatar;
  className?: string;
}) {
  const shown: RobotEmotion = phase === "thinking" || phase === "listening" ? "neutral" : emotion;
  const color = COLORS[shown];
  const style = LOOKS[look];
  const label = `Robotun yüzü: ${EMOTION_LABELS[shown]}, ${COMPANION_PHASE_LABELS[phase].replace("…", "")}`;

  return (
    <svg
      viewBox="0 0 480 320"
      role="img"
      aria-label={label}
      data-emotion={shown}
      data-phase={phase}
      data-look={look}
      className={cn("h-auto w-full", className)}
    >
      <rect width="480" height="320" rx="36" fill={style.background} />
      {style.frame && (
        <rect x="14" y="14" width="452" height="292" rx="28" fill="none" stroke={style.frame} strokeWidth="4" />
      )}
      {phase === "listening" && (
        <rect
          x="8"
          y="8"
          width="464"
          height="304"
          rx="30"
          fill="none"
          stroke={color}
          strokeWidth="5"
          className="animate-robot-pulse motion-reduce:animate-none"
        />
      )}

      <g transform={phase === "thinking" ? "translate(12 -16)" : undefined}>
        <Eyes emotion={shown} color={color} shape={style.eyes} />
      </g>

      {shown === "happy" && (
        <g opacity="0.45">
          <circle cx="122" cy="200" r="20" fill={CHEEK} />
          <circle cx="358" cy="200" r="20" fill={CHEEK} />
        </g>
      )}

      {phase === "thinking" ? (
        <g fill={color}>
          {[200, 240, 280].map((cx, i) => (
            <circle
              key={cx}
              cx={cx}
              cy="250"
              r="11"
              className="animate-robot-dot motion-reduce:animate-none"
              style={{ animationDelay: `${i * 0.2}s` }}
            />
          ))}
        </g>
      ) : phase === "speaking" ? (
        <ellipse
          cx="240"
          cy={shown === "happy" ? 236 : 248}
          rx="36"
          ry="24"
          fill={color}
          className={cn(OWN_CENTER, "animate-robot-talk motion-reduce:animate-none")}
        />
      ) : (
        <Mouth emotion={shown} color={color} />
      )}
    </svg>
  );
}

function Eyes({ emotion, color, shape }: { emotion: RobotEmotion; color: string; shape: "pill" | "round" }) {
  if (emotion === "happy") {
    // Closed, smiling eyes: ∩ arcs.
    return (
      <g fill="none" stroke={color} strokeWidth="18" strokeLinecap="round">
        <path d="M134 158 Q170 104 206 158" />
        <path d="M274 158 Q310 104 346 158" />
      </g>
    );
  }
  const blink = cn(OWN_CENTER, "animate-robot-blink motion-reduce:animate-none");
  if (shape === "round") {
    return (
      <g fill={color}>
        <g className={blink}>
          <circle cx="170" cy={emotion === "angry" ? 156 : 142} r={emotion === "angry" ? 26 : 34} />
          <circle cx="310" cy={emotion === "angry" ? 156 : 142} r={emotion === "angry" ? 26 : 34} />
        </g>
        {emotion === "angry" && (
          <g stroke={color} strokeWidth="14" strokeLinecap="round">
            <path d="M126 98 L204 122" />
            <path d="M354 98 L276 122" />
          </g>
        )}
      </g>
    );
  }
  if (emotion === "angry") {
    return (
      <g fill={color}>
        <g className={blink}>
          <path d="M144 120 L196 136 L196 172 Q196 186 170 186 Q144 186 144 172 Z" />
          <path d="M336 120 L284 136 L284 172 Q284 186 310 186 Q336 186 336 172 Z" />
        </g>
        <g stroke={color} strokeWidth="14" strokeLinecap="round">
          <path d="M126 90 L204 116" />
          <path d="M354 90 L276 116" />
        </g>
      </g>
    );
  }
  return (
    <g fill={color} className={blink}>
      <rect x="144" y="96" width="52" height="92" rx="26" />
      <rect x="284" y="96" width="52" height="92" rx="26" />
    </g>
  );
}

function Mouth({ emotion, color }: { emotion: RobotEmotion; color: string }) {
  const d = {
    neutral: "M206 246 Q240 254 274 246",
    happy: "M186 222 Q240 284 294 222",
    angry: "M198 262 Q240 230 282 262",
  }[emotion];
  return <path d={d} fill="none" stroke={color} strokeWidth="13" strokeLinecap="round" />;
}
