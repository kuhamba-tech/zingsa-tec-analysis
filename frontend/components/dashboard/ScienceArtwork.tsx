import { useId } from "react";
import styles from "./SpaceWeatherIntro.module.css";

const SECTOR_COLORS = {
  navigation: ["#54d8ff", "#103c65"],
  surveying: ["#c4b5fd", "#302353"],
  agriculture: ["#90ecab", "#174838"],
  construction: ["#ffc576", "#503219"],
  electricity: ["#fce48c", "#49331b"],
  telecom: ["#f5a3dc", "#482242"],
  flight: ["#a7dbff", "#18365e"],
} as const;

export type ScienceArtworkKind =
  | "flare" | "cme" | "particles" | "satellite" | "radio" | "grid" | "research" | "farm" | "mobile"
  | keyof typeof SECTOR_COLORS;

function SectorArtwork({ kind, id }: { kind: keyof typeof SECTOR_COLORS; id: string }) {
  const [accent, ground] = SECTOR_COLORS[kind];
  return (
    <svg className={styles.artwork} viewBox="0 0 140 150" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id} cx=".64" cy=".28" r=".78">
          <stop stopColor={ground} />
          <stop offset="1" stopColor="#06101e" />
        </radialGradient>
      </defs>
      <rect width="140" height="150" fill={`url(#${id})`} />
      <g fill="none" stroke={accent} opacity=".23">
        <circle cx="70" cy="72" r="51" strokeDasharray="2 5" />
        <path d="M19 72H26M114 72H121M70 21V28M70 116V123" />
        <ellipse cx="70" cy="130" rx="42" ry="7" fill={accent} fillOpacity=".2" stroke="none" />
      </g>
      <g fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        {kind === "navigation" && <>
          <rect x="31" y="29" width="59" height="97" rx="9" fill="#071a2d" />
          <path d="M37 55L60 44L84 52M37 83L57 90L84 77M51 47L57 90M73 50L66 102" opacity=".45" strokeWidth="2" />
          <path d="M46 97L60 83L60 64L76 54" stroke="#ecfbff" strokeDasharray="3 5" strokeWidth="2.5" />
          <path d="M67 56a9 9 0 1 1 18 0c0 6-9 15-9 15s-9-9-9-15Z" fill={accent} stroke="none" />
          <circle cx="76" cy="55" r="3" fill="#09213a" stroke="none" />
          <path d="M55 114H66M96 73Q112 66 114 51M100 83Q122 75 125 57" />
        </>}
        {kind === "surveying" && <>
          <path d="M46 119L64 66M70 67L88 119M67 66V112M37 119H54M81 119H98" />
          <rect x="51" y="46" width="34" height="23" rx="4" fill={ground} />
          <path d="M60 45V35H76V45M86 51L99 48V63L86 61M29 117L49 108M99 103L119 95" />
          <circle cx="66" cy="57" r="5" fill={accent} />
          <path d="M99 55H113M117 45V65M107 55H127" stroke="#f5f0ff" strokeWidth="2" />
          <circle cx="117" cy="55" r="9" strokeWidth="1.5" />
        </>}
        {kind === "agriculture" && <>
          <path d="M5 119Q44 93 69 113Q101 94 135 110M18 142L53 118M47 145L69 122M88 145L92 118M121 139L110 115" opacity=".65" />
          <path d="M38 96V62H66L81 81H106V103H37Z" fill={ground} />
          <path d="M47 67H64L74 81H47ZM94 80V70" />
          <circle cx="49" cy="103" r="16" fill="#09251e" />
          <circle cx="99" cy="103" r="10" fill="#09251e" />
          <circle cx="49" cy="103" r="5" fill={accent} stroke="none" />
          <circle cx="99" cy="103" r="3" fill={accent} stroke="none" />
          <path d="M54 49Q62 41 70 49M46 41Q62 25 78 41M40 33Q62 11 84 33" strokeWidth="2" />
        </>}
        {kind === "construction" && <>
          <path d="M17 118L35 111M113 120L127 111M110 43L116 37M27 65L34 59" opacity=".65"/>
          <rect x="25" y="102" width="73" height="17" rx="8" fill="#21170e" />
          <path d="M36 111H87" strokeDasharray="3 6" />
          <path d="M31 101V75H56L70 98ZM58 99V85H84V103" fill={ground} />
          <path d="M39 94V82H52L59 94ZM70 84L83 52L111 60L120 90L111 94L102 67L87 64L80 85" />
          <path d="M111 94L105 104Q112 112 123 104L128 94L120 90Z" fill={accent} />
          <circle cx="84" cy="59" r="3" fill={accent} />
        </>}
        {kind === "electricity" && <>
          <path d="M69 35L40 123M69 35L97 123M49 95H88M55 78H83M61 61H77M45 110L89 98M91 110L50 97M61 62L85 78M77 62L54 78" />
          <path d="M28 70H108L69 48ZM34 94H104M13 78Q24 81 31 71M107 71Q115 81 128 78" strokeWidth="2" />
          <path d="M99 27L88 48H99L95 63L114 40H104L111 27Z" fill={accent} stroke="#fff2be" strokeWidth="1" />
        </>}
        {kind === "telecom" && <>
          <path d="M23 105H116M54 105L63 86L77 105" />
          <path d="M39 55Q65 61 80 87Q53 101 35 79Q26 68 39 55Z" fill={ground} />
          <path d="M30 59Q44 82 80 87M61 71L83 49" />
          <circle cx="84" cy="48" r="4" fill={accent} />
          <path d="M83 34Q98 35 98 50M86 25Q108 27 108 48M88 16Q119 19 118 48" />
          <path d="M32 116H93M99 116H107" opacity=".55" strokeWidth="2" />
        </>}
        {kind === "flight" && <>
          <path d="M17 109Q33 98 48 113T86 111T124 103" strokeDasharray="4 6" opacity=".72" />
          <path d="M70 32Q66 26 63 33L62 56L35 72L34 82L62 72L64 88L54 96V101L70 97L86 101V96L76 88L78 72L106 82L105 72L78 56L77 33Q74 26 70 32Z" fill={accent} stroke="#eaf6ff" strokeWidth="1.5" transform="rotate(27 70 69)" />
          <circle cx="19" cy="109" r="3" fill={accent} />
          <circle cx="123" cy="103" r="4" fill="#061323" />
          <path d="M24 52H40M31 46H47M95 123H111" opacity=".55" strokeWidth="2" />
        </>}
      </g>
    </svg>
  );
}

export default function ScienceArtwork({ kind }: { kind: ScienceArtworkKind }) {
  const id = useId();
  const backgroundId = id + "-background";
  const metalId = id + "-metal";
  if (kind in SECTOR_COLORS) return <SectorArtwork kind={kind as keyof typeof SECTOR_COLORS} id={backgroundId} />;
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
