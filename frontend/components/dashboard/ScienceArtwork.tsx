import { useId } from "react";
import styles from "./SpaceWeatherIntro.module.css";

export type ScienceArtworkKind = "flare" | "cme" | "particles" | "satellite" | "radio" | "grid" | "research" | "farm" | "mobile";

export default function ScienceArtwork({ kind }: { kind: ScienceArtworkKind }) {
  const id = useId();
  const backgroundId = id + "-background";
  const metalId = id + "-metal";
  if (kind === "flare" || kind === "cme") {
    return <div aria-hidden="true" className={`${styles.artwork} ${styles.solarArt} ${kind === "cme" ? styles.cmeArt : ""}`}><span /></div>;
  }
  return (
    <svg className={styles.artwork} viewBox="0 0 140 150" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={backgroundId} x2="0.7" y2="1"><stop stopColor={kind === "grid" ? "#354065" : "#103967"}/><stop offset=".65" stopColor={kind === "grid" ? "#d38b57" : "#082442"}/><stop offset="1" stopColor={kind === "grid" ? "#f9c36b" : "#020c1a"}/></linearGradient>
        <linearGradient id={metalId}><stop stopColor="#b6dfff"/><stop offset=".5" stopColor="#4b81b4"/><stop offset="1" stopColor="#c4edff"/></linearGradient>
      </defs>
      <rect width="140" height="150" rx="10" fill={`url(#${backgroundId})`}/>
      <ellipse cx="70" cy="136" rx="48" ry="5" fill="#00bbff" opacity=".16"/>
      {kind === "particles" && <g strokeLinecap="round">{Array.from({ length: 14 }, (_, i) => <path key={i} d={`M12 ${132-i%3*4} Q${45+i*2} ${90-i*2} ${70+i*5} ${12+i%4*6}`} stroke={i%3 === 0 ? "#c494ff" : "#35cfff"} strokeWidth={i%3 === 0 ? 2.5 : 1} opacity={0.45+i%4*.15}/>)}<circle cx="17" cy="126" r="9" fill="#b6f6ff"/></g>}
      {kind === "satellite" && <g transform="rotate(-33 70 72)" stroke="#94ceff" strokeWidth="1.2"><path d="M57 58H16V88H57 M83 58H124V88H83" fill="#15568e"/><path d="M29 58V88 M43 58V88 M97 58V88 M110 58V88 M16 73H124"/><rect x="56" y="56" width="28" height="36" rx="5" fill={`url(#${metalId})`}/><path d="M61 52L70 34L79 52 M70 34V21 M70 92V110" fill="none"/><path d="M54 105Q70 126 86 105" fill="#a9e4ff"/></g>}
      {kind === "radio" && <g fill="none" strokeLinecap="round"><path d="M70 36L44 134H96Z M53 102H87 M59 79H81 M52 105L86 127 M88 105L54 127 M60 81L82 102 M80 81L58 102" stroke="#99bce0" strokeWidth="2"/><circle cx="70" cy="35" r="4" fill="#64e8ff"/><path d="M55 23Q38 36 55 49 M85 23Q102 36 85 49 M46 14Q17 36 46 58 M94 14Q123 36 94 58 M37 5Q-2 36 37 67 M103 5Q142 36 103 67" stroke="#3bc7ff" strokeWidth="2"/></g>}
      {kind === "grid" && <g fill="none" stroke="#9cc5e3" strokeWidth="1.8"><path d="M70 15L46 135 M70 15L94 135 M38 53H102 M31 79H109 M56 38H84 M40 53L70 34L100 53 M49 113H91 M49 113L88 80L58 54 M91 113L52 80L82 54 M47 133L90 113 M93 133L50 113 M26 79L18 103 M114 79L122 103 M33 54L25 68 M107 54L115 68"/><path d="M0 60Q17 65 31 54 M109 54Q123 65 140 60 M0 94Q17 99 26 79 M114 79Q123 99 140 94" opacity=".7"/></g>}
      {kind === "research" && <g><rect x="11" y="28" width="118" height="87" rx="6" fill="#031221" stroke="#3ccfff"/><rect x="18" y="35" width="104" height="72" fill="#06395a"/><path d="M69 43L83 49L95 48L106 60L100 72L96 89L81 97L69 91L61 95L48 82L36 77L40 63L54 58L57 48Z" fill="#24d48b" stroke="#a8f8be"/><path d="M42 69L59 72L66 60L77 69L90 66L97 75L87 84L72 87L61 80L50 83Z" fill="#c9e344"/><path d="M58 115V126H82V115 M45 128H95" stroke="#5bbbee" strokeWidth="4"/><path d="M21 100H116 M24 96L34 88L40 91L47 83" fill="none" stroke="#14d8ff"/></g>}
      {kind === "farm" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="M0 110Q41 79 67 105Q105 73 140 95V150H0Z" fill="#12554d"/>
          <path d="M9 148L58 115M41 150L78 115M74 150L96 115M109 150L115 115" stroke="#51b98c" strokeWidth="2" opacity=".65"/>
          <path d="M40 96V60H72L83 83H108V105H37Z" fill="#64cc8a" stroke="#bbf7be" strokeWidth="2"/>
          <path d="M49 63H69L77 81H49Z" fill="#12364a"/>
          <path d="M96 82V68" fill="none" stroke="#bbf7be" strokeWidth="3"/>
          <circle cx="53" cy="105" r="17" fill="#092236" stroke="#9edcb5" strokeWidth="3"/>
          <circle cx="101" cy="105" r="11" fill="#092236" stroke="#9edcb5" strokeWidth="3"/>
          <circle cx="53" cy="105" r="5" fill="#9edcb5"/>
          <circle cx="101" cy="105" r="3" fill="#9edcb5"/>
          <path d="M50 48Q56 41 62 48M43 40Q56 27 69 40M36 32Q56 13 76 32" fill="none" stroke="#58dcff" strokeWidth="2"/>
        </g>
      )}
      {kind === "mobile" && (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect x="41" y="21" width="57" height="111" rx="10" fill="#071827" stroke="#9fd9ff" strokeWidth="2"/>
          <rect x="47" y="34" width="45" height="81" rx="3" fill="#14527a"/>
          <path d="M49 54L90 90M55 113L81 35M48 90L91 52M48 72L91 105" stroke="#6aa4c7" opacity=".7"/>
          <path d="M69 95C62 83 56 78 56 70a13 13 0 0 1 26 0c0 8-6 13-13 25Z" fill="#68e1ec" stroke="#c1f8ff"/>
          <circle cx="69" cy="70" r="4" fill="#103858"/>
          <path d="M65 124H74M103 77Q116 66 103 55M112 85Q135 66 112 47" fill="none" stroke="#66d8ff" strokeWidth="2"/>
        </g>
      )}
    </svg>
  );
}
