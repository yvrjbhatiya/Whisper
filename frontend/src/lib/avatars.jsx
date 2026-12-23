import { useId } from "react";

// Existing IDs remain stable so saved avatar choices continue to work.
// These portraits are separate from the room avatars in RoomIcon.jsx.
const portraits = [
  { id: "fox", skin: "#f6ad89", shade: "#e58669", hair: "#29212b", shirt: "#60558f", style: "short" },
  { id: "cat", skin: "#efa982", shade: "#d97d60", hair: "#51301f", shirt: "#ec287f", style: "long" },
  { id: "panda", skin: "#f7b18c", shade: "#e4876b", hair: "#ee5140", shirt: "#7c838d", style: "swept" },
  { id: "bear", skin: "#e7a17d", shade: "#cd795e", hair: "#8fbe42", shirt: "#878d96", style: "crop" },
  { id: "owl", skin: "#c9805e", shade: "#af604a", hair: "#30232d", shirt: "#a3b82e", style: "band" },
  { id: "robot", skin: "#bd7657", shade: "#a95642", hair: "#303139", shirt: "#087951", style: "flat" },
  { id: "astronaut", skin: "#e39776", shade: "#cb725f", hair: "#8d2635", shirt: "#bb3340", style: "spiky" },
  { id: "penguin", skin: "#f0aa86", shade: "#d67b60", hair: "#aa3727", shirt: "#7b2350", style: "waves" },
  { id: "alien", skin: "#bd765b", shade: "#9e5744", hair: "#242129", shirt: "#563729", style: "short" },
  { id: "rabbit", skin: "#edb291", shade: "#d78b6e", hair: "#b96e32", shirt: "#4969a2", style: "bob" },
  { id: "lion", skin: "#8f583f", shade: "#71402f", hair: "#24212a", shirt: "#d9943d", style: "curly" },
  { id: "ghost", skin: "#e5a284", shade: "#cb806b", hair: "#665566", shirt: "#348e91", style: "swept" },
];

function Portrait({ skin, shade, hair, shirt, style }) {
  const uid = useId().replace(/:/g, "");
  const faceGradient = `portrait-face-${uid}`;
  const shirtGradient = `portrait-shirt-${uid}`;
  const longHair = ["long", "band", "waves", "bob"].includes(style);
  return <>
    <defs><radialGradient id={faceGradient} cx="35%" cy="25%" r="80%"><stop offset="0" stopColor={skin} /><stop offset=".55" stopColor={skin} /><stop offset="1" stopColor={shade} /></radialGradient><linearGradient id={shirtGradient} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".25" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#1b142c" stopOpacity=".3" /></linearGradient></defs>
    {longHair && <path d={style === "waves" ? "M15 28 Q14 8 31 8 Q49 7 49 27 Q50 33 53 38 Q54 44 49 49 H14 Q10 44 13 38Z" : "M16 28 Q15 8 32 8 Q49 8 48 28 L49 47 Q41 51 32 48 Q22 51 15 47Z"} fill={hair} />}
    <path d="M9 64 Q10 52 22 49 L32 47 L42 49 Q54 52 55 64Z" fill={shirt} />
    <path d="M9 64 Q10 52 22 49 L32 47 L42 49 Q54 52 55 64Z" fill={`url(#${shirtGradient})`} />
    <path d="M27 42 H37 V50 Q32 55 27 50Z" fill={shade} />
    <path d="M27 45 Q32 49 37 45 V49 Q32 53 27 49Z" fill={skin} />
    {!longHair && <path d="M19 28 Q16 9 32 8 Q48 8 45 28 L44 34 H20Z" fill={hair} />}
    {style === "spiky" && <g fill="none" stroke={hair} strokeWidth="2" strokeLinecap="round"><path d="M20 18 L12 14 M22 14 L18 8 M26 12 L25 5 M38 12 L42 5 M42 15 L49 8 M45 19 L53 15" /></g>}
    {style === "curly" && <g fill={hair}><circle cx="21" cy="16" r="5" /><circle cx="27" cy="11" r="6" /><circle cx="35" cy="10" r="6" /><circle cx="42" cy="14" r="6" /><circle cx="45" cy="20" r="5" /></g>}
    <ellipse cx="20.5" cy="33" rx="3.5" ry="5" fill={shade} /><ellipse cx="43.5" cy="33" rx="3.5" ry="5" fill={shade} />
    <path d="M20 25 Q20 14 32 14 Q44 14 44 25 V34 Q44 46 32 49 Q20 46 20 34Z" fill={`url(#${faceGradient})`} />
    <path d="M21 36 Q23 45 32 47 Q41 45 43 36 Q42 46 32 49 Q22 46 21 36Z" fill={shade} opacity=".32" />
    {style === "crop" || style === "flat" ? <path d="M20 25 Q18 10 32 10 Q46 10 44 25 Q39 21 32 21 Q25 21 20 25Z" fill={hair} /> : style === "swept" ? <path d="M19 27 Q16 9 32 9 Q47 9 45 27 Q41 23 39 19 Q33 25 23 21Z" fill={hair} /> : style === "curly" ? <path d="M19 25 Q17 14 24 13 Q28 9 33 12 Q39 9 43 15 Q47 17 45 26 Q41 21 38 21 Q33 23 29 21 Q24 23 21 21Z" fill={hair} /> : <path d="M19 27 Q16 8 32 8 Q48 8 45 27 L43 24 Q42 19 39 18 Q33 23 23 20 Q22 24 19 27Z" fill={hair} />}
    {style === "band" && <path d="M19 21 Q20 10 32 10 Q44 10 45 21" fill="none" stroke="#f23a81" strokeWidth="2.5" />}
    <path d="M23 16 Q28 11 35 12" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" opacity=".2" />
    <path d="M23 28 Q26 26 29 28 M35 28 Q38 26 41 28" fill="none" stroke={hair} strokeWidth="1.3" strokeLinecap="round" />
    <ellipse cx="26.2" cy="31.5" rx="2.6" ry="1.9" fill="#fff" /><ellipse cx="37.8" cy="31.5" rx="2.6" ry="1.9" fill="#fff" />
    <circle cx="26.5" cy="31.5" r="1.2" fill="#39313a" /><circle cx="37.5" cy="31.5" r="1.2" fill="#39313a" />
    <circle cx="26" cy="31" r=".5" fill="#fff" /><circle cx="37" cy="31" r=".5" fill="#fff" />
    <circle cx="24" cy="36.2" r="2.6" fill="#f16f69" opacity=".35" /><circle cx="40" cy="36.2" r="2.6" fill="#f16f69" opacity=".35" />
    <path d="M30.5 35 Q32 37 34 35" fill="none" stroke={shade} strokeWidth="1.3" strokeLinecap="round" />
    <path d="M25.5 39 Q32 42 38.5 39 Q37 45 32 45 Q27 45 25.5 39Z" fill="#842e30" /><path d="M27 40 Q32 41.5 37 40 Q36 42.5 32 42.5 Q28 42.5 27 40Z" fill="#fff" />
    {style === "long" && <><circle cx="19" cy="37" r="1" fill="#ffda7f" /><circle cx="45" cy="37" r="1" fill="#ffda7f" /></>}
    {style === "bob" && <path d="M17 30 Q16 41 19 45 M47 30 Q48 41 45 45" fill="none" stroke={hair} strokeWidth="4" strokeLinecap="round" />}
  </>;
}

export const AVATARS = portraits.map((portrait, index) => ({
  id: portrait.id,
  label: `Portrait ${index + 1}`,
  bg: "#fbe6d7",
  art: <Portrait {...portrait} />,
}));

export const AVATAR_IDS = AVATARS.map((avatar) => avatar.id);
export const getAvatar = (id) => AVATARS.find((avatar) => avatar.id === id);
