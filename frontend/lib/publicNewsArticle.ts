import { formatHarare, PUBLIC_SITE_ORIGIN } from "./advisoryShare";
import type { HourlyScience, PublicArticle } from "./hourlyScience";

const NEWS_URL = `${PUBLIC_SITE_ORIGIN}/space-weather/?tab=news`;
const GPS_L1_HZ = 1_575_420_000;
const DID_YOU_KNOW = [
  {
    id: "flare-light",
    title: "Why solar-flare radiation reaches Earth in about eight minutes",
    body: "Light and X-rays travel at the speed of light. When a powerful flare erupts on the Sun, its radiation can reach Earth in roughly eight minutes and may disturb high-frequency radio on the sunlit side of the planet.",
  },
  {
    id: "magnetic-shield",
    title: "Why Earth has a magnetic field",
    body: "Molten iron moving in Earth’s outer core generates a magnetic field. That field forms a protective bubble — the magnetosphere — that deflects much of the electrically charged solar wind.",
  },
  {
    id: "solar-wind-speed",
    title: "Why the solar wind travels at hundreds of kilometres per second",
    body: "The Sun’s outer atmosphere is so hot that charged particles escape into space as a continuous wind. Typical speeds near Earth are a few hundred kilometres per second — extremely fast by everyday standards, yet ordinary for space weather.",
  },
  {
    id: "day-night-iono",
    title: "Why the ionosphere changes between day and night",
    body: "Sunlight knocks electrons free in the upper atmosphere during the day, raising electron content. After sunset, many of those electrons recombine, so night-time ionospheric conditions are usually quieter for navigation signals.",
  },
  {
    id: "gps-nav",
    title: "How GPS satellites help people navigate",
    body: "Navigation satellites broadcast precise timing signals. Receivers on phones, vehicles and survey equipment compare those signals to calculate position. The signals must pass through the ionosphere before they reach the ground.",
  },
  {
    id: "gic-power",
    title: "Why geomagnetic storms can affect electricity networks",
    body: "Rapid changes in Earth’s magnetic field can induce unwanted electric currents in long power lines. Strong events may place additional stress on transformers. Local measurements are needed to confirm any effect in Zimbabwe.",
  },
  {
    id: "auroras",
    title: "Why auroras occur",
    body: "When solar-wind energy enters Earth’s magnetic environment, charged particles can spiral into the upper atmosphere near the poles and excite gases that glow. The same energy transfer can also disturb satellites and communications.",
  },
  {
    id: "cors",
    title: "How Zimbabwe’s CORS stations monitor space weather",
    body: "ZINGSA’s continuously operating GNSS reference stations measure how satellite signals travel through the ionosphere. Differences in travel time reveal changes in electron content above Zimbabwe.",
  },
  {
    id: "high-tec-gps",
    title: "Why high TEC does not necessarily mean poor GPS performance",
    body: "A higher electron content increases the theoretical delay of navigation signals, but modern receivers and correction services compensate for much of that delay. Rapid changes and scintillation matter more than a high, steady value alone.",
  },
  {
    id: "eia",
    title: "What the Equatorial Ionization Anomaly is",
    body: "Near the magnetic equator, daytime fountain-like plasma motions can create bands of higher electron content north and south of the equator. Zimbabwe can sit under changing parts of this pattern as seasons and local time shift.",
  },
] as const;

function fmt(value: number | null | undefined, unit = "") {
  if (value == null || !Number.isFinite(value)) return "unavailable";
  const text = value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)
    ? value.toExponential(2)
    : value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
  return unit ? `${text} ${unit}` : text;
}

function gpsDelay(vtec: number | null | undefined) {
  if (vtec == null || !Number.isFinite(vtec)) return null;
  return 40.3e16 * vtec / (GPS_L1_HZ ** 2);
}

function pickDidYouKnow(periodEnd: string) {
  const ms = Date.parse(periodEnd);
  const hour = Number.isFinite(ms) ? Math.floor(ms / 3_600_000) : 0;
  return DID_YOU_KNOW[((hour % DID_YOU_KNOW.length) + DID_YOU_KNOW.length) % DID_YOU_KNOW.length];
}

function catHour(iso?: string | null) {
  const source = iso
    ? new Date(/Z|[+-]\d{2}:?\d{2}$/i.test(iso) ? iso : `${iso}Z`)
    : new Date();
  const when = Number.isFinite(source.getTime()) ? source : new Date();
  return Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Harare",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(when));
}

function greetingForCat(iso?: string | null) {
  const hour = catHour(iso);
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function withCatGreeting(article: PublicArticle, periodEnd?: string | null, useNow = true): PublicArticle {
  const greeting = greetingForCat(useNow ? null : periodEnd);
  const rewrite = (text: string) =>
    text.replace(/^(Good day|Good morning|Good afternoon|Good evening)\b/i, greeting);
  return {
    ...article,
    welcome: rewrite(article.welcome),
    sections: article.sections.map(section =>
      section.id !== "welcome"
        ? section
        : {
            ...section,
            paragraphs: section.paragraphs.map((paragraph, index) =>
              index === 0 ? rewrite(paragraph) : paragraph),
          }),
  };
}

/** Build a public TV-style article when the API bulletin lacks public_article (older backends/archives). */
export function resolvePublicArticle(data: HourlyScience, options?: { archived?: boolean }): PublicArticle {
  if (data.public_article) {
    return withCatGreeting(data.public_article, data.period_end, !options?.archived);
  }

  const speed = data.metrics.speed?.latest ?? null;
  const density = data.metrics.density?.latest ?? null;
  const bt = data.metrics.bt?.latest ?? null;
  const bz = data.metrics.bz?.latest ?? null;
  const dst = data.metrics.dst?.latest ?? null;
  const kp = data.metrics.kp?.latest ?? null;
  const vtec = data.metrics.vtec?.latest ?? null;
  const delay = gpsDelay(vtec);
  const bzDirection = bz == null ? "near zero" : bz < 0 ? "southward" : bz > 0 ? "northward" : "near zero";
  const welcome = (
    `${greetingForCat(options?.archived ? data.period_end : null)} and welcome to ZINGSA Space Weather News. Although the Sun is about 150 million kilometres away, `
    + "activity there can affect satellite navigation on phones and farm machinery, radio communications for aircraft "
    + "and, during strong geomagnetic storms, electricity networks."
  );
  const publicHeadline = data.headline.toLowerCase().includes("storm")
    ? "ZINGSA is monitoring heightened geomagnetic activity as solar wind interacts with Earth’s magnetic shield"
    : "Solar winds continue to reach Earth as Zimbabwe monitors changes in the upper atmosphere";

  const impacts = [
    {
      title: "Surveying and satellite navigation",
      kicker: "GNSS · Positioning",
      accent: "#4dbbff",
      icon: "survey" as const,
      body: "Changes in the ionosphere can affect the accuracy and stability of satellite navigation signals. The available measurements alone do not establish significant positioning degradation.",
    },
    {
      title: "Agriculture",
      kicker: "Precision farming",
      accent: "#00ff88",
      icon: "agriculture" as const,
      body: "Modern agricultural machinery increasingly depends on satellite navigation. ZINGSA does not recommend work hours from TEC alone.",
    },
    {
      title: "Electricity supply",
      kicker: "Power grid",
      accent: "#fde68a",
      icon: "power" as const,
      body: "During strong geomagnetic storms, changing magnetic fields can generate unwanted currents in long transmission lines. Local measurements are needed to confirm any effect in Zimbabwe.",
    },
    {
      title: "Aviation and radio communications",
      kicker: "HF · Aviation",
      accent: "#ff8c00",
      icon: "aviation" as const,
      body: `Powerful solar flares can interfere with high-frequency radio. Current GOES X-ray flux level: ${data.solar.flux_level ?? "unavailable"}; radio scale: ${data.solar.r_level ?? "unavailable"}.`,
    },
    {
      title: "Satellites, telecommunications and everyday mobile navigation",
      kicker: "Space · Mobile GNSS",
      accent: "#72dc84",
      icon: "mobile" as const,
      body: "Strong space weather can affect satellites and the signals used by phones and vehicle navigation. The available observations do not establish widespread technological disruption.",
    },
  ];

  const sections: PublicArticle["sections"] = [
    { id: "welcome", title: "Welcome", paragraphs: [welcome] },
    {
      id: "sun",
      title: "What is happening on the Sun?",
      paragraphs: [
        "We begin by looking at the side of the Sun currently facing Earth.",
        "ZINGSA monitors sunspots, dark regions where strong magnetic fields can drive eruptions. Flare radiation takes about eight minutes to reach Earth. Energetic particles can arrive in minutes to hours, and Earth-directed clouds of solar material typically take one to three days.",
        `Earth-facing active regions in the latest available summary: ${data.solar.active_regions ?? "unavailable"}.`,
        data.sections[0]?.interpretation || "NOAA solar-region and flare catalogs provide context for current solar activity.",
        ...data.summary.slice(0, 1),
      ],
    },
    {
      id: "solar_wind",
      title: "Solar winds reaching Earth",
      paragraphs: [
        "Just as winds blow across Earth, the Sun continuously sends a stream of electrically charged particles into space. This is the solar wind.",
        speed == null
          ? "A recent solar wind speed reading is unavailable."
          : `The latest reading was about ${Math.round(speed).toLocaleString("en-GB")} km/s, or ${(Math.round(speed * 0.36) * 10_000).toLocaleString("en-GB")} km/h.`,
        `Trend across the hour: ${data.metrics.speed?.trend ?? "unavailable"}. Proton density: ${fmt(density, "particles per cubic centimetre")}.`,
        "Speed alone does not decide whether a geomagnetic storm will occur. Scientists also examine the magnetic field carried by these particles.",
      ],
    },
    {
      id: "magnetic_shield",
      title: "How Earth’s magnetic shield is responding",
      paragraphs: [
        "Earth has a natural magnetic shield that helps protect our planet from the continuous flow of particles from the Sun.",
        `The total magnetic field strength is ${fmt(bt, "nT")}. Its north–south component is currently ${bzDirection}${bz != null ? ` at ${fmt(bz, "nT")}` : ""}.`,
        data.sections[2]?.interpretation || "When this field points southward for an extended period, energy from the solar wind can enter Earth’s magnetic environment more efficiently.",
      ],
    },
    {
      id: "geomagnetic",
      title: "Is Earth experiencing a geomagnetic storm?",
      paragraphs: [
        `The latest Kyoto Dst measurement is ${fmt(dst, "nT")}. More negative values indicate a stronger global disturbance.`,
        `Observed planetary Kp is ${fmt(kp)}.`,
        data.sections[3]?.interpretation || "These indices describe Earth’s magnetic environment. They do not by themselves prove disruption in Zimbabwe.",
      ],
    },
    {
      id: "zimbabwe",
      title: "What is happening in the skies above Zimbabwe?",
      paragraphs: [
        "High above Zimbabwe lies the ionosphere — an electrically charged region that navigation satellite signals must cross.",
        `The latest Zimbabwe mean vertical TEC is ${fmt(vtec, "TECU")}.`,
        delay != null
          ? `At this level, an uncorrected GPS signal travelling vertically could experience an equivalent propagation delay of about ${fmt(delay, "metres")}. Modern receivers compensate for much of this delay, so this is not a statement that every device is inaccurate by that amount.`
          : "Further measurements are required to establish the current electron content.",
        "The measured Zimbabwe TEC map and regional cards below show how that electron content varies from northern to southern Zimbabwe using the same CORS stations.",
      ],
    },
    {
      id: "impacts",
      title: "How can space weather affect our daily lives?",
      paragraphs: impacts.map(item => item.body),
      cards: impacts,
    },
    {
      id: "monitoring",
      title: "What are we monitoring next?",
      paragraphs: [
        "Over the coming hours, particular attention will be given to:",
        "Any increase in solar wind speed.",
        "Changes in the strength and direction of the solar magnetic field.",
        "Solar eruptions that could travel towards Earth.",
        "The response of Earth’s magnetic field.",
        "Changes in electron content across Zimbabwe.",
        "Evidence of impacts on navigation, communications and national infrastructure.",
      ],
    },
    {
      id: "outlook",
      title: "Overall space weather outlook",
      paragraphs: [
        ...data.summary.slice(0, 2),
        "Over Zimbabwe, ZINGSA continues monitoring the ionosphere and potential effects on satellite navigation and other systems.",
        "The available observations do not establish widespread technological disruption.",
        "Further updates will be issued as new observations become available.",
      ],
    },
  ];

  const wordCount = sections.reduce(
    (total, section) => total + section.paragraphs.reduce((sum, paragraph) => sum + paragraph.split(/\s+/).length, 0),
    0,
  );

  return {
    brand: "ZINGSA SPACE WEATHER NEWS",
    tagline: "Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.",
    headline: publicHeadline,
    kicker: "ZINGSA Space Weather News",
    welcome,
    sections,
    did_you_know: data.did_you_know ?? pickDidYouKnow(data.period_end),
    arrival_times: [
      { title: "Solar flare radiation", duration: "About 8 minutes", note: "Can affect radio communications on the sunlit side of Earth." },
      { title: "Energetic solar particles", duration: "Minutes to hours", note: "Can affect satellites and increase radiation exposure in space." },
      { title: "Coronal mass ejections", duration: "Typically 1–3 days", note: "Earth-directed eruptions can trigger geomagnetic storms." },
    ],
    highlights: {
      solar_wind_speed_km_s: speed,
      solar_wind_speed_km_h: speed == null ? null : speed * 3600,
      density_cm3: density,
      bt_nT: bt,
      bz_nT: bz,
      bz_direction: bzDirection,
      dst_nT: dst,
      kp,
      vtec_tecu: vtec,
      gps_l1_delay_m: delay,
    },
    published_cat: formatHarare(data.period_end),
    window_cat: `${formatHarare(data.period_start)} – ${formatHarare(data.period_end)}`,
    next_update_cat: formatHarare(data.next_review),
    reading_minutes: Math.max(5, Math.min(7, Math.round(wordCount / 160))),
    word_count: wordCount,
    footer: "Zimbabwe National Geospatial and Space Agency (ZINGSA)",
    live_url: NEWS_URL,
  };
}
