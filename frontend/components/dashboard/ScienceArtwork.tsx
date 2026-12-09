import { useId } from "react";
import styles from "./SpaceWeatherIntro.module.css";

const SECTOR_COLORS = {
  navigation: ["#54d8ff", "#0a2a4a"],
  surveying: ["#c4b5fd", "#24183f"],
  agriculture: ["#7dffb0", "#0f3a2a"],
  construction: ["#ffb86b", "#3a2410"],
  electricity: ["#ffe566", "#3a2a0c"],
  telecom: ["#ff9ad5", "#3a1630"],
  flight: ["#9ad7ff", "#122848"],
} as const;

export type ScienceArtworkKind =
  | "flare" | "cme" | "particles" | "satellite" | "radio" | "grid" | "research" | "farm" | "mobile"
  | keyof typeof SECTOR_COLORS;

function SectorArtwork({ kind, id }: { kind: keyof typeof SECTOR_COLORS; id: string }) {
  const [accent, ground] = SECTOR_COLORS[kind];
  const glow = `${id}-glow`;
  const sheen = `${id}-sheen`;
  return (
    <svg className={styles.artwork} viewBox="0 0 140 150" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id} cx=".58" cy=".22" r=".9">
          <stop stopColor={ground} />
          <stop offset=".55" stopColor="#07111f" />
          <stop offset="1" stopColor="#03070f" />
        </radialGradient>
        <radialGradient id={glow} cx=".5" cy=".42" r=".55">
          <stop stopColor={accent} stopOpacity=".55" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={sheen} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ffffff" stopOpacity=".18" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-soft`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect width="140" height="150" rx="14" fill={`url(#${id})`} />
      <rect width="140" height="150" rx="14" fill={`url(#${glow})`} />
      <rect width="140" height="150" rx="14" fill={`url(#${sheen})`} />

      {/* Orbital / constellation frame shared across sectors */}
      <g fill="none" stroke={accent} opacity=".28" strokeWidth="1.2">
        <circle cx="70" cy="68" r="54" strokeDasharray="1.5 6" />
        <ellipse cx="70" cy="68" rx="54" ry="18" opacity=".55" />
        <circle cx="22" cy="48" r="1.6" fill={accent} stroke="none" opacity=".9" />
        <circle cx="118" cy="42" r="1.8" fill={accent} stroke="none" opacity=".9" />
        <circle cx="108" cy="96" r="1.4" fill={accent} stroke="none" opacity=".75" />
      </g>
      <ellipse cx="70" cy="132" rx="44" ry="8" fill={accent} fillOpacity=".12" />

      <g fill="none" stroke={accent} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" filter={`url(#${id}-soft)`}>
        {kind === "navigation" && (
          <>
            {/* Phone + car + GNSS constellation beams */}
            <rect x="28" y="34" width="46" height="82" rx="8" fill="#061624" />
            <rect x="33" y="42" width="36" height="58" rx="3" fill="#0b2d49" stroke="none" />
            <path d="M38 58L46 52L58 60L50 72L62 68" stroke="#e7fbff" strokeWidth="2" opacity=".85" />
            <path d="M44 88a8 8 0 1 1 16 0c0 5-8 14-8 14s-8-9-8-14Z" fill={accent} stroke="none" />
            <circle cx="52" cy="87" r="2.4" fill="#061624" stroke="none" />
            <path d="M42 108H62" strokeWidth="2" />
            {/* Mini car silhouette */}
            <path d="M82 104H122L118 92H108L104 84H92L88 92H82Z" fill={ground} />
            <circle cx="92" cy="104" r="5" fill="#061624" />
            <circle cx="112" cy="104" r="5" fill="#061624" />
            <circle cx="92" cy="104" r="2" fill={accent} stroke="none" />
            <circle cx="112" cy="104" r="2" fill={accent} stroke="none" />
            {/* Satellite signal arcs */}
            <path d="M96 48Q110 40 118 52" strokeWidth="2" />
            <path d="M92 40Q112 28 124 46" strokeWidth="2" opacity=".7" />
            <circle cx="118" cy="30" r="4" fill={accent} stroke="#eafcff" strokeWidth="1" />
            <path d="M118 34V42M114 38H122" strokeWidth="1.8" />
          </>
        )}

        {kind === "surveying" && (
          <>
            {/* Theodolite + prism pole + laser to GNSS sky */}
            <path d="M48 122L64 70M70 70L86 122M68 70V116" />
            <path d="M40 122H58M78 122H96" />
            <rect x="54" y="48" width="30" height="22" rx="4" fill={ground} />
            <circle cx="69" cy="59" r="6" fill={accent} stroke="#f4edff" strokeWidth="1.4" />
            <path d="M61 48V38H77V48" />
            <path d="M84 56L108 48" stroke="#f4edff" strokeWidth="2" strokeDasharray="3 4" />
            {/* Prism / rover pole */}
            <path d="M108 48V118M102 118H114" />
            <path d="M108 48L102 56L114 56Z" fill={accent} stroke="none" />
            {/* Sky constellation links */}
            <circle cx="36" cy="36" r="2.5" fill={accent} stroke="none" />
            <circle cx="58" cy="24" r="2.2" fill={accent} stroke="none" />
            <circle cx="92" cy="28" r="2.8" fill={accent} stroke="none" />
            <path d="M36 36L58 24L92 28" strokeWidth="1.6" opacity=".7" />
            <path d="M24 96L44 108M100 92L120 84" opacity=".55" strokeWidth="2" />
          </>
        )}

        {kind === "agriculture" && (
          <>
            {/* Crop rows + RTK tractor + sat dome */}
            <path d="M8 118Q40 98 68 116Q100 96 134 112" opacity=".8" />
            <path d="M14 136L48 116M40 140L66 118M78 140L92 118M112 138L108 116" opacity=".55" strokeWidth="2" />
            <path d="M34 98V62H66L82 84H108V106H33Z" fill={ground} />
            <path d="M44 68H64L74 84H44Z" fill="#08281d" stroke="none" />
            <circle cx="48" cy="106" r="14" fill="#061c15" />
            <circle cx="98" cy="106" r="9" fill="#061c15" />
            <circle cx="48" cy="106" r="4.5" fill={accent} stroke="none" />
            <circle cx="98" cy="106" r="3" fill={accent} stroke="none" />
            {/* RTK dome on cab */}
            <path d="M52 62V52" strokeWidth="2.2" />
            <circle cx="52" cy="48" r="5" fill={accent} stroke="#eafff3" strokeWidth="1.2" />
            <path d="M42 40Q52 28 62 40M36 32Q52 16 68 32" strokeWidth="1.8" opacity=".85" />
            <circle cx="112" cy="34" r="5" fill={accent} stroke="#eafff3" strokeWidth="1" />
            <path d="M112 39V46M108 42H116" strokeWidth="1.6" />
          </>
        )}

        {kind === "construction" && (
          <>
            {/* Excavator + site grid + machine-control mast */}
            <path d="M18 120H108" opacity=".5" strokeDasharray="4 5" />
            <path d="M30 70V120M50 58V120M70 64V120M90 52V120" opacity=".28" strokeWidth="1.5" />
            <rect x="24" y="104" width="70" height="16" rx="7" fill="#21170e" />
            <path d="M32 104V76H58L72 100ZM60 102V86H86V106" fill={ground} />
            <path d="M40 96V82H54L60 96Z" />
            {/* Boom + bucket */}
            <path d="M72 86L90 48L118 58L126 92L116 96L108 68L94 64L86 88" />
            <path d="M118 96L112 108Q120 116 130 108L134 96L126 92Z" fill={accent} />
            {/* Machine-control prism mast */}
            <path d="M56 76V44" strokeWidth="2.2" />
            <path d="M56 44L50 52L62 52Z" fill={accent} stroke="none" />
            <path d="M48 36Q56 26 64 36" strokeWidth="1.8" />
            <circle cx="108" cy="30" r="4.5" fill={accent} stroke="#fff1d8" strokeWidth="1" />
          </>
        )}

        {kind === "electricity" && (
          <>
            {/* Transmission tower + GIC / aurora arcs */}
            <path d="M70 28L42 122M70 28L98 122" />
            <path d="M48 98H92M54 80H86M60 62H80M46 112L90 100M92 112L50 100" />
            <path d="M30 72H110L70 48Z" strokeWidth="2.2" />
            <path d="M16 78Q28 84 34 72M106 72Q114 84 126 78" strokeWidth="2" opacity=".8" />
            {/* Induced current / aurora ribbons */}
            <path d="M18 40Q40 28 58 42Q74 54 92 36Q110 22 128 38" strokeWidth="2.2" opacity=".85" />
            <path d="M22 52Q44 40 62 54Q80 66 100 48Q116 36 130 50" strokeWidth="1.6" opacity=".55" />
            <path d="M102 24L90 46H100L96 62L116 40H106L112 24Z" fill={accent} stroke="#fff6c8" strokeWidth="1.1" />
            <circle cx="34" cy="34" r="3" fill={accent} stroke="none" opacity=".9" />
            <circle cx="122" cy="56" r="2.5" fill={accent} stroke="none" opacity=".75" />
          </>
        )}

        {kind === "telecom" && (
          <>
            {/* Dish + mast + scintillating ionosphere waves */}
            <path d="M24 112H118" />
            <path d="M62 112L72 88L86 112" />
            <path d="M40 58Q70 64 86 94Q56 108 36 84Q26 72 40 58Z" fill={ground} />
            <path d="M32 62Q48 88 86 94" />
            <path d="M64 74L90 46" />
            <circle cx="92" cy="44" r="5" fill={accent} stroke="#ffe4f5" strokeWidth="1.1" />
            {/* Mast / cellular tower */}
            <path d="M108 112V58M102 70H114M100 86H116" strokeWidth="2.2" />
            <path d="M108 58L100 48M108 58L116 48" />
            {/* Scintillation / multipath ripples */}
            <path d="M24 36Q40 28 52 38M20 28Q42 16 58 30" strokeWidth="1.8" opacity=".8" />
            <path d="M88 28Q104 18 120 30M84 38Q106 26 124 40" strokeWidth="1.8" opacity=".7" />
            <circle cx="70" cy="24" r="3.5" fill={accent} stroke="none" />
            <path d="M28 120H96M104 120H116" opacity=".5" strokeWidth="2" />
          </>
        )}

        {kind === "flight" && (
          <>
            {/* Aircraft + polar HF path + GNSS integrity rings */}
            <path d="M16 116Q36 100 54 118T94 114T128 106" strokeDasharray="3 5" opacity=".75" />
            <path
              d="M70 34Q66 28 62 36L61 58L32 74L31 84L61 74L63 92L52 100V106L70 101L88 106V100L77 92L79 74L109 84L108 74L79 58L78 36Q74 28 70 34Z"
              fill={accent}
              stroke="#eaf6ff"
              strokeWidth="1.4"
              transform="rotate(22 70 72)"
            />
            {/* HF radio / polar route arcs */}
            <path d="M28 44Q48 24 70 36Q92 48 116 30" strokeWidth="2" opacity=".8" />
            <path d="M24 56Q50 34 70 48Q94 60 122 42" strokeWidth="1.6" opacity=".5" />
            <circle cx="24" cy="116" r="3.2" fill={accent} stroke="none" />
            <circle cx="126" cy="106" r="4" fill="#061323" stroke={accent} />
            {/* Integrity / RAIM rings */}
            <circle cx="108" cy="48" r="10" strokeWidth="1.5" opacity=".7" />
            <circle cx="108" cy="48" r="5" fill={accent} fillOpacity=".25" strokeWidth="1.4" />
            <path d="M34 88H48M98 128H114" opacity=".45" strokeWidth="2" />
          </>
        )}
      </g>
    </svg>
  );
}

export default function ScienceArtwork({ kind }: { kind: ScienceArtworkKind }) {
  const id = useId().replace(/:/g, "");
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
