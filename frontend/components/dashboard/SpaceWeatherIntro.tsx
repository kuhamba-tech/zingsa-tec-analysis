import Link from "next/link";
import ScienceArtwork from "./ScienceArtwork";
import AskSpaceWeatherAI from "../layout/AskSpaceWeatherAI";
import styles from "./SpaceWeatherIntro.module.css";

const impacts = [
  {
    kind: "satellite" as const,
    accentClass: styles.impactGnss,
    tag: "Navigation",
    title: "GNSS Positioning",
    detail: "Reduced GPS/GNSS accuracy, loss of signal tracking and interruptions to high-precision surveying and navigation.",
  },
  {
    kind: "radio" as const,
    accentClass: styles.impactComms,
    tag: "HF & satellite",
    title: "Communications",
    detail: "Disruptions to HF radio, satellite communications and services dependent on reliable satellite positioning.",
  },
  {
    kind: "grid" as const,
    accentClass: styles.impactGrid,
    tag: "Power systems",
    title: "Electricity Networks",
    detail: "Geomagnetically induced currents (GICs) may cause transformer saturation, abnormal heating, increased reactive power demand and voltage instability.",
  },
  {
    kind: "research" as const,
    accentClass: styles.impactScience,
    tag: "Forecasting",
    title: "Scientific Research",
    detail: "Monitoring changes in Zimbabwe's ionosphere and geomagnetic environment to improve understanding, forecasting and early-warning capabilities.",
  },
];

const arrivals = [
  { icon: "☀️", title: "Solar Flare Radiation", timing: "About 8 Minutes", text: "X-rays and extreme ultraviolet radiation travel at the speed of light, reaching Earth in approximately eight minutes. Strong flares can disturb the ionosphere, disrupt high-frequency (HF) radio communications and affect satellite navigation signals." },
  { icon: "⚡", title: "Solar Energetic Particles", timing: "Minutes to Hours", text: "High-energy particles accelerated during solar eruptions can reach near-Earth space within minutes to hours, increasing radiation exposure risks for satellites, astronauts and high-altitude aviation, particularly on polar routes." },
  { icon: "🌍", title: "Coronal Mass Ejections (CMEs)", timing: "Typically 1–3 Days", text: "Massive clouds of magnetised plasma can travel towards Earth and trigger geomagnetic storms when their magnetic fields interact strongly with Earth's magnetosphere. Depending on their intensity, these storms can induce electrical currents in power transmission networks, potentially causing transformer overheating, voltage instability, equipment damage and, in extreme cases, power outages." },
];

export default function SpaceWeatherIntro() {
  return (
    <section className={styles.panel} aria-labelledby="space-weather-intro-title">
      <div className={styles.copy}>
        <div className={styles.heading}>
          <div><h2 id="space-weather-intro-title">What is <span>Space Weather?</span></h2></div>
        </div>
        <p>
          Space weather refers to changing conditions on the Sun, in the solar wind,
          and within Earth’s magnetosphere and ionosphere. Solar flares, coronal mass
          ejections and variations in the solar wind can disturb Earth’s near-space
          environment, potentially affecting satellite navigation, radio communications,
          satellite operations and electricity transmission networks.
        </p>
        <h3 className={styles.arrivalsHeading}><span aria-hidden="true">◷</span> How solar activity reaches Earth</h3>
        <ol className={styles.arrivals}>
          {arrivals.map(({ title, timing, text }, index) => (
            <li key={title} className={styles[`arrival${index}`]}>
              <ScienceArtwork kind={index === 0 ? "flare" : index === 1 ? "particles" : "cme"} />
              <div className={styles.arrivalCopy}><strong>{title}</strong><p>{text}</p></div>
              <span className={styles.timing}><span aria-hidden="true">{index === 2 ? "▦" : "◷"}</span>{timing}</span>
            </li>
          ))}
        </ol>
      </div>

      <figure className={styles.visual}>
        <div className={styles.imageFrame}>
          <a className={styles.imageLink} href="/images/space-weather-sun-earth.webp" target="_blank" rel="noopener noreferrer" aria-label="Open the Sun-to-Earth illustration at full size in a new tab">
          <img
            src="/images/space-weather-sun-earth.webp"
            alt="Sun-to-Earth illustration identifying solar-flare radiation, solar wind, Earth's magnetosphere and the ionosphere. Sizes and distances are not to scale."
            width={1440}
            height={901}
            loading="lazy"
            decoding="async"
            className={styles.illustration}
          />
          </a>
          <div className={styles.assistantAction}>
            <AskSpaceWeatherAI embedded />
          </div>
        </div>
      </figure>
      <div className={styles.impactsSection}>
        <div className={styles.impactsHeader}>
          <h3 className={styles.impactsHeading}>Why It Matters for Zimbabwe</h3>
          <p className={styles.impactsLead}>Space weather can affect national systems that depend on satellites, radio links, the power grid and continuous ionospheric monitoring.</p>
        </div>
        <ul className={styles.impacts}>
          {impacts.map(({ kind, accentClass, tag, title, detail }) => (
            <li key={title} className={accentClass}>
              <div className={styles.impactArt}>
                <ScienceArtwork kind={kind} />
              </div>
              <div className={styles.impactCopy}>
                <span className={styles.impactTag}>{tag}</span>
                <strong>{title}</strong>
                <p>{detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.mission}>
        <div className={styles.missionIcon} aria-hidden="true">
          <svg viewBox="0 0 48 48"><path d="M24 4L40 11V25Q38 36 24 44Q10 36 8 25V11Z M16 24L22 30L33 18" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinejoin="round"/></svg>
        </div>
        <div className={styles.missionCopy}>
          <span>National monitoring mission</span>
          <p><strong>ZINGSA monitors solar activity, geomagnetic conditions and Zimbabwe&apos;s ionosphere to support scientific research, reliable navigation and the protection of critical national infrastructure.</strong></p>
        </div>
      </div>
      <div className={styles.footer}><p><em>From Solar Activity to National Infrastructure Protection.</em></p><Link href="/understanding-tec/" className={styles.link}>Explore the science <span aria-hidden="true">↗</span></Link></div>
    </section>
  );
}
