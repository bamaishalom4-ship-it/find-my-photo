import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";
import { t } from "@/i18n";

export async function generateEventQrPng(url: string, width = 512): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: "png",
    width,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: "#1d1a17",
      light: "#ffffff",
    },
  });
}

export async function generateEventQrDataUrl(url: string, width = 280): Promise<string> {
  return QRCode.toDataURL(url, {
    width,
    margin: 2,
    errorCorrectionLevel: "M",
    color: {
      dark: "#1d1a17",
      light: "#ffffff",
    },
  });
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length <= maxChars) {
      current = (current + " " + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates an A4 print-ready PDF venue sign with a real scannable QR code,
 * clear guest instructions, optional PIN note, and the mandatory face-search privacy notice.
 */
export async function generatePrintableEventSignPdf(params: {
  appName: string;
  studioName: string;
  eventTitle: string;
  eventDateLabel: string;
  eventUrl: string;
  pin?: string | null;
  faceSearchEnabled: boolean;
}): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  // A4 portrait: 595.28 x 841.89 pt
  const page = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();

  const serifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Warm neutral background (#f6f1e9)
  page.drawRectangle({
    x: 0,
    y: 0,
    width,
    height,
    color: rgb(0.965, 0.945, 0.914),
  });

  // Top accent bar (#0e6b5c)
  page.drawRectangle({
    x: 0,
    y: height - 18,
    width,
    height: 18,
    color: rgb(0.055, 0.42, 0.361),
  });

  // Inner white card
  const cardMargin = 42;
  page.drawRectangle({
    x: cardMargin,
    y: 48,
    width: width - cardMargin * 2,
    height: height - 104,
    color: rgb(1, 0.992, 0.976),
    borderColor: rgb(0.89, 0.859, 0.812),
    borderWidth: 1.5,
  });

  const drawCentered = (
    text: string,
    y: number,
    font: typeof sans,
    size: number,
    color = rgb(0.114, 0.102, 0.09)
  ) => {
    const textWidth = font.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: (width - textWidth) / 2,
      y,
      size,
      font,
      color,
    });
  };

  drawCentered(
    `PHOTOS BY ${params.studioName.toUpperCase()}`,
    height - 96,
    sansBold,
    11,
    rgb(0.722, 0.529, 0.184)
  );

  // Event title (wrapped cleanly if long)
  const titleLines = wrapText(params.eventTitle, 28).slice(0, 2);
  let yCursor = height - 140;
  for (const line of titleLines) {
    drawCentered(line, yCursor, serifBold, 30);
    yCursor -= 38;
  }

  drawCentered(params.eventDateLabel, yCursor + 6, sans, 13, rgb(0.435, 0.404, 0.365));

  // Headline CTA
  const ctaY = yCursor - 36;
  drawCentered(
    "Scan to find your photos",
    ctaY,
    sansBold,
    18,
    rgb(0.055, 0.42, 0.361)
  );

  // Embed real QR code PNG
  const qrPngBytes = await generateEventQrPng(params.eventUrl, 640);
  const qrImage = await pdfDoc.embedPng(qrPngBytes);
  const qrSize = 250;
  const qrX = (width - qrSize) / 2;
  const qrY = ctaY - qrSize - 26;

  page.drawRectangle({
    x: qrX - 14,
    y: qrY - 14,
    width: qrSize + 28,
    height: qrSize + 28,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.055, 0.42, 0.361),
    borderWidth: 2,
  });
  page.drawImage(qrImage, {
    x: qrX,
    y: qrY,
    width: qrSize,
    height: qrSize,
  });

  // Short link & optional PIN
  let infoY = qrY - 40;
  drawCentered(params.eventUrl, infoY, sansBold, 11, rgb(0.114, 0.102, 0.09));
  infoY -= 26;

  if (params.pin) {
    drawCentered(
      `Event PIN: ${params.pin}`,
      infoY,
      sansBold,
      16,
      rgb(0.055, 0.42, 0.361)
    );
    infoY -= 28;
  }

  // 3-step instructions
  const steps = [
    "1. Scan the QR code with your phone camera",
    params.faceSearchEnabled
      ? "2. Take one quick selfie to find every photo you appear in"
      : "2. Open the event gallery to browse your photos",
    "3. Pick your favourites and download full-resolution copies",
  ];
  for (const step of steps) {
    drawCentered(step, infoY, sans, 12, rgb(0.29, 0.26, 0.23));
    infoY -= 20;
  }

  // Mandatory event-level privacy notice box
  const noticeBoxY = 78;
  const noticeBoxH = 74;
  page.drawRectangle({
    x: cardMargin + 24,
    y: noticeBoxY,
    width: width - (cardMargin + 24) * 2,
    height: noticeBoxH,
    color: rgb(0.953, 0.902, 0.784),
  });

  drawCentered(
    "PRIVACY NOTICE",
    noticeBoxY + noticeBoxH - 18,
    sansBold,
    9,
    rgb(0.365, 0.278, 0.063)
  );

  const noticeText = params.faceSearchEnabled
    ? t("privacy.signPrivacyNotice")
    : "Event photos are managed by the studio above. Watermarked previews are shown before purchase.";
  const noticeLines = wrapText(noticeText, 68);
  let ny = noticeBoxY + noticeBoxH - 35;
  for (const line of noticeLines.slice(0, 3)) {
    drawCentered(line, ny, sans, 10, rgb(0.365, 0.278, 0.063));
    ny -= 14;
  }

  drawCentered(
    `Powered by ${params.appName}`,
    58,
    sans,
    9,
    rgb(0.435, 0.404, 0.365)
  );

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}
