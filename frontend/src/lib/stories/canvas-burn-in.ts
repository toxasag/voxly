"use client";

// ---------------------------------------------------------------------------
// Утилита HTML5 Canvas burn-in для сторис (1080×1920, 9:16).
//
// Используется для площадок без нативных интерактивных стикеров (WhatsApp,
// Instagram): впекает аккуратную плашку с текстом, CTA-стикер и эмодзи прямо
// поверх фото (либо градиентного фона), чтобы визуал выглядел одинаково везде.
// ---------------------------------------------------------------------------

export interface StoryBurnInOptions {
  imageSource?: string | File | null;
  textOverlay?: string;
  stickerLabel?: string;
  linkHint?: string;
  emoji?: string;
  backgroundColor?: string;
  position?: "top" | "center" | "bottom";
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new Error(
          "Не удалось загрузить изображение для Canvas (возможно, запрещено CORS). Загрузите файл с диска.",
        ),
      );
    img.src = src;
  });
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderStoryWithOverlayToFile(
  options: StoryBurnInOptions,
): Promise<File> {
  const WIDTH = 1080;
  const HEIGHT = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D недоступен в браузере");
  }

  // 1. Фон: градиент или загруженное изображение с object-fit: cover
  const bg = options.backgroundColor || "#4a38f5";
  const grad = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  grad.addColorStop(0, bg);
  grad.addColorStop(1, "#1e1b4b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  if (options.imageSource) {
    const objectUrl =
      options.imageSource instanceof File
        ? URL.createObjectURL(options.imageSource)
        : options.imageSource;
    try {
      const img = await loadImage(objectUrl);
      const scale = Math.max(WIDTH / img.width, HEIGHT / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const dx = (WIDTH - drawW) / 2;
      const dy = (HEIGHT - drawH) / 2;
      ctx.drawImage(img, dx, dy, drawW, drawH);
    } finally {
      if (options.imageSource instanceof File) {
        URL.revokeObjectURL(objectUrl);
      }
    }
  }

  // 2. Затемнение снизу/сверху для читаемости текста
  const pos = options.position ?? "bottom";
  const overlayY =
    pos === "top" ? 260 : pos === "center" ? HEIGHT / 2 - 120 : HEIGHT - 520;

  const text = (options.textOverlay ?? "").trim();
  if (text) {
    ctx.font = "600 48px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
    const lines = wrapLines(ctx, text, WIDTH - 200).slice(0, 6);
    const lineHeight = 64;
    const boxH = lines.length * lineHeight + 68;
    const boxW = WIDTH - 120;
    const boxX = 60;
    const boxY = Math.min(Math.max(120, overlayY), HEIGHT - boxH - 220);

    ctx.fillStyle = "rgba(17, 17, 17, 0.72)";
    roundRect(ctx, boxX, boxY, boxW, boxH, 32);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((line, idx) => {
      ctx.fillText(line, WIDTH / 2, boxY + 54 + idx * lineHeight);
    });
  }

  // 3. Стикер-плашка CTA / ссылка-подсказка
  const sticker = [options.emoji, options.stickerLabel || options.linkHint]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (sticker) {
    ctx.font = "600 40px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
    const measuredW = Math.min(ctx.measureText(sticker).width + 96, WIDTH - 140);
    const pillH = 96;
    const pillX = (WIDTH - measuredW) / 2;
    const pillY = HEIGHT - 230;

    ctx.fillStyle = "#ffffff";
    roundRect(ctx, pillX, pillY, measuredW, pillH, 48);
    ctx.fill();

    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sticker, WIDTH / 2, pillY + pillH / 2 + 2);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9),
  );
  if (!blob) {
    throw new Error("Не удалось сформировать изображение сторис");
  }
  return new File([blob], `story-styled-${Date.now()}.jpg`, { type: "image/jpeg" });
}
