import sharp from "sharp";
import { PrismaClient } from "@prisma/client";
import { generateUnguessableSlug, hashPassword } from "../src/lib/crypto";
import { processUploadedPhoto } from "../src/lib/image";
import { getFaceProvider, getStorageProvider } from "../src/providers";

const prisma = new PrismaClient();

const DEMO_PALETTES: Array<[string, string, string]> = [
  ["#f2c6a0", "#7a3e2b", "Wedding Entrance"],
  ["#c9d9c0", "#34553f", "Family Portrait"],
  ["#f0e0a8", "#8a6a1f", "Reception Toast"],
  ["#d7c3e6", "#4a3563", "First Dance"],
  ["#a9c8de", "#27506b", "Friends Table"],
  ["#f2b5b5", "#8a2f3a", "Cake Cutting"],
];

async function generatePlaceholderJpeg(index: number): Promise<Buffer> {
  const [topColor, bottomColor, caption] = DEMO_PALETTES[index % DEMO_PALETTES.length]!;
  const cx = 300 + ((index * 67) % 240);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1200" viewBox="0 0 960 1200">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${topColor}"/>
        <stop offset="100%" stop-color="${bottomColor}"/>
      </linearGradient>
    </defs>
    <rect width="960" height="1200" fill="url(#bg)"/>
    <circle cx="${cx}" cy="440" r="95" fill="#2f221b" opacity="0.86"/>
    <path d="M ${cx - 170} 1200 Q ${cx - 170} 660 ${cx} 660 Q ${cx + 170} 660 ${cx + 170} 1200 Z" fill="#2f221b" opacity="0.86"/>
    <circle cx="${960 - cx + 40}" cy="490" r="80" fill="#1f1611" opacity="0.72"/>
    <path d="M ${960 - cx - 100} 1200 Q ${960 - cx - 100} 740 ${960 - cx + 40} 740 Q ${960 - cx + 180} 740 ${960 - cx + 180} 1200 Z" fill="#1f1611" opacity="0.72"/>
    <text x="48" y="88" font-family="sans-serif" font-size="34" font-weight="600" fill="rgba(255,255,255,0.85)">DEMO #${index + 1} · ${caption}</text>
  </svg>`;

  return sharp(Buffer.from(svg, "utf8")).jpeg({ quality: 90 }).toBuffer();
}

async function main() {
  const plan = await prisma.plan.upsert({
    where: { code: "beta_free" },
    update: {},
    create: {
      code: "beta_free",
      name: "Beta Free",
      maxEvents: 25,
      maxStorageBytes: BigInt(50) * BigInt(1024 * 1024 * 1024),
      monthlyPriceInt: 0,
      currency: "NGN",
    },
  });

  const demoEmail = "demo@lumenstudio.example";
  let photographer = await prisma.user.findUnique({
    where: { email: demoEmail },
    include: { studioProfile: true },
  });

  if (!photographer) {
    photographer = await prisma.user.create({
      data: {
        email: demoEmail,
        passwordHash: hashPassword("DemoPassword123!"),
        emailVerifiedAt: new Date(),
        planId: plan.id,
        studioProfile: {
          create: {
            displayName: "Lumen Studio",
            slug: "lumen-studio",
            bio: "Lagos wedding and event photography studio.",
            payoutBankName: "GTBank",
            payoutAccountMasked: "••••4821",
            payoutAccountName: "Lumen Studio Ltd",
            payoutVerified: true,
            publicProfileEnabled: true,
          },
        },
      },
      include: { studioProfile: true },
    });
  }

  let demoEvent = await prisma.event.findFirst({
    where: {
      ownerId: photographer.id,
      title: "Ada & Tunde's Wedding (Demo)",
    },
  });

  const faceProvider = getFaceProvider();
  const storageProvider = getStorageProvider();

  if (!demoEvent) {
    const opensAt = new Date();
    const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    demoEvent = await prisma.event.create({
      data: {
        ownerId: photographer.id,
        title: "Ada & Tunde's Wedding (Demo)",
        date: new Date("2026-12-06T10:00:00Z"),
        slug: generateUnguessableSlug(21),
        accessMode: "PUBLIC",
        faceSearchEnabled: true,
        faceTermsAcceptedAt: new Date(),
        childrenSearchable: false,
        allowGallerySelfie: false,
        galleryOpensAt: opensAt,
        galleryExpiresAt: expiresAt,
        currency: "NGN",
        pricePerPhoto: 50000, // NGN 500 in kobo
        galleryCap: 300000, // NGN 3,000 in kobo
        platformFeePct: 10,
        processingFee: 5000, // NGN 50 in kobo
        sponsoredMode: "FREE_HIGHLIGHTS",
        status: "LIVE",
      },
    });
  }

  const collectionId =
    demoEvent.faceCollectionId ?? (await faceProvider.ensureCollection(demoEvent.id));

  if (!demoEvent.faceCollectionId) {
    await prisma.event.update({
      where: { id: demoEvent.id },
      data: { faceCollectionId: collectionId },
    });
  }

  const existingCount = await prisma.photo.count({
    where: { eventId: demoEvent.id },
  });

  if (existingCount === 0) {
    for (let i = 0; i < DEMO_PALETTES.length; i++) {
      const rawJpeg = await generatePlaceholderJpeg(i);
      const processed = await processUploadedPhoto(rawJpeg, "Lumen Studio");
      const token = generateUnguessableSlug(21);
      const originalKey = `originals/${demoEvent.id}/${token}.jpg`;
      const previewKey = `previews/${demoEvent.id}/${token}.jpg`;
      const thumbKey = `thumbs/${demoEvent.id}/${token}.jpg`;

      await storageProvider.putObject({
        key: originalKey,
        body: processed.originalBuffer,
        contentType: "image/jpeg",
      });
      await storageProvider.putObject({
        key: previewKey,
        body: processed.previewBuffer,
        contentType: "image/jpeg",
      });
      await storageProvider.putObject({
        key: thumbKey,
        body: processed.thumbBuffer,
        contentType: "image/jpeg",
      });

      const photo = await prisma.photo.create({
        data: {
          eventId: demoEvent.id,
          originalKey,
          previewKey,
          thumbKey,
          originalFilename: `DEMO_${String(1001 + i).padStart(4, "0")}.jpg`,
          width: processed.width,
          height: processed.height,
          byteSize: processed.originalBuffer.byteLength,
          isHighlight: i < 2,
          isHidden: false,
          status: "READY",
          checksum: processed.checksum,
        },
      });

      const faces = await faceProvider.indexPhotoFaces({
        collectionId,
        photoId: photo.id,
        imageBuffer: processed.previewBuffer,
      });

      if (faces.length > 0) {
        await prisma.faceRecord.createMany({
          data: faces.map((f) => ({
            photoId: photo.id,
            eventId: demoEvent.id,
            providerFaceId: f.providerFaceId,
            boundingBox: f.boundingBox,
            isChildSuspected: f.isChildSuspected,
          })),
        });
      }

      await prisma.photo.update({
        where: { id: photo.id },
        data: { faceCount: faces.length, facesIndexed: true },
      });
    }

    await prisma.auditLog.create({
      data: {
        actor: "system:seed",
        action: "DEMO_EVENT_SEEDED",
        entity: "Event",
        entityId: demoEvent.id,
        metadata: { photoCount: DEMO_PALETTES.length },
      },
    });
  }

  console.log(
    JSON.stringify({
      seeded: true,
      planCode: plan.code,
      demoEventId: demoEvent.id,
      demoEventSlug: demoEvent.slug,
      photoCount: await prisma.photo.count({ where: { eventId: demoEvent.id } }),
    })
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
