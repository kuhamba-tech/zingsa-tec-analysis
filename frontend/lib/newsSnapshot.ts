import type { HourlyScience } from "./hourlyScience";
import { resolvePublicArticle } from "./publicNewsArticle";

export type NewsSnapshotKind = "solar" | "geomagnetic" | "zimbabwe" | "infrastructure";

function format(value: number | null | undefined, unit = "") {
  if (value == null || !Number.isFinite(value)) return "Unavailable";
  const text = value !== 0 && (Math.abs(value) < 0.01 || Math.abs(value) >= 100_000)
    ? value.toExponential(2)
    : value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
  return unit ? `${text} ${unit}` : text;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineHeight: number) {
  let line = "";
  let cursor = y;
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      ctx.fillText(line, x, cursor);
      cursor += lineHeight;
      line = word;
    } else {
      line = next;
    }
  }
  if (line) {
    ctx.fillText(line, x, cursor);
    cursor += lineHeight;
  }
  return cursor;
}

export function newsSnapshotSpecs(data: HourlyScience) {
  const publicArticle = resolvePublicArticle(data);
  const highlights = publicArticle.highlights;
  return [
    {
      id: "solar" as const,
      title: "Solar and solar-wind conditions",
      lines: [
        publicArticle.headline,
        `Solar wind ${format(highlights?.solar_wind_speed_km_s, "km/s")}`,
        `Proton density ${format(highlights?.density_cm3, "cm⁻³")}`,
        `Earth-facing regions ${data.solar.active_regions ?? "unavailable"}`,
      ],
      image: data.solar_gallery?.[0]?.url || data.solar.aia193?.url || "",
    },
    {
      id: "geomagnetic" as const,
      title: "Earth’s magnetic response",
      lines: [
        `Bz ${format(highlights?.bz_nT, "nT")} (${highlights?.bz_direction || "direction unavailable"})`,
        `Bt ${format(highlights?.bt_nT, "nT")}`,
        `Dst ${format(highlights?.dst_nT, "nT")}`,
        `Kp ${format(highlights?.kp)}`,
      ],
      image: data.solar_gallery?.find(image => image.key === "aia193")?.url || data.solar.aia193?.url || "",
    },
    {
      id: "zimbabwe" as const,
      title: "Skies above Zimbabwe",
      lines: [
        `Mean VTEC ${format(highlights?.vtec_tecu, "TECU")}`,
        `Estimated vertical GPS L1 delay ${format(highlights?.gps_l1_delay_m, "m")}`,
        ...data.regional_tec
          .filter(region => region.mean != null)
          .map(region => `${region.region}: ${format(region.mean, "TECU")} · ${region.stations} stations`),
      ],
      image: "",
    },
    {
      id: "infrastructure" as const,
      title: "Infrastructure awareness",
      lines: [
        "Potential effects on GNSS, agriculture, power, aviation and mobile navigation are assessed from verified observations.",
        "Available observations do not establish widespread technological disruption.",
        `GOES X-ray ${data.solar.flux_level ?? "unavailable"} · ${data.solar.r_level ?? "radio scale unavailable"}`,
        publicArticle.did_you_know.title,
      ],
      image: "",
    },
  ];
}

export async function renderNewsSnapshotPng(
  data: HourlyScience,
  kind: NewsSnapshotKind,
): Promise<string> {
  const spec = newsSnapshotSpecs(data).find(item => item.id === kind);
  if (!spec) throw new Error("Unknown snapshot kind");
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, "#071221");
  gradient.addColorStop(1, "#102a44");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (spec.image) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = spec.image;
    try {
      await image.decode();
      const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      ctx.globalAlpha = 0.2;
      ctx.drawImage(
        image,
        (canvas.width - image.naturalWidth * scale) / 2,
        (canvas.height - image.naturalHeight * scale) / 2,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
      );
      ctx.globalAlpha = 1;
    } catch {
      /* Keep the branded text card when the scientific backdrop cannot be decoded. */
    }
  }

  ctx.fillStyle = "#8fe9fc";
  ctx.font = "bold 36px Georgia, 'Times New Roman', serif";
  ctx.fillText("ZINGSA SPACE WEATHER NEWS", 72, 90);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 54px Georgia, 'Times New Roman', serif";
  wrap(ctx, spec.title, 72, 170, 1700, 64);
  ctx.font = "32px Georgia, 'Times New Roman', serif";
  let y = 280;
  for (const line of spec.lines) {
    y = wrap(ctx, line, 72, y, 1700, 44) + 18;
  }
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.font = "24px Georgia, 'Times New Roman', serif";
  ctx.fillText(resolvePublicArticle(data).window_cat, 72, 1000);
  ctx.fillText("Monitoring the Sun. Understanding Earth. Protecting Zimbabwe.", 72, 1040);
  return canvas.toDataURL("image/png");
}

export function archiveFigureFreeze(data: HourlyScience) {
  return {
    period_end: data.period_end,
    solar_gallery: data.solar_gallery ?? [],
    series: data.series ?? {},
    figure_plan: data.figure_plan ?? [],
    remote_media: data.remote_media ?? null,
  };
}
