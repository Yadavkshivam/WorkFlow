import { task, wait } from "@trigger.dev/sdk/v3";
import sharp from "sharp";

export const cropImageTask = task({
  id: "crop-image",
  maxDuration: 300,
  run: async (payload: {
    imageUrl: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }) => {

    if (!payload.imageUrl.startsWith("data:image/")) {
      throw new Error("Crop Image requires a Base64 image input.");
    }

    const detectedMime = payload.imageUrl.split(";")[0].split(":")[1] || "";
    if (detectedMime === "image/heic" || detectedMime === "image/heif") {
      throw new Error("HEIC/HEIF images are not supported by the crop engine. Convert to JPEG or PNG first.");
    }

    const rawBuffer = Buffer.from(payload.imageUrl.split(",")[1] ?? "", "base64");
    const normalised = await sharp(rawBuffer).jpeg({ quality: 92 }).toBuffer();
    const image = sharp(normalised);
    const metadata = await image.metadata();
    const fullWidth = metadata.width || 1;
    const fullHeight = metadata.height || 1;

    const left = Math.min(Math.max(0, Math.floor((payload.x / 100) * fullWidth)), fullWidth - 1);
    const top = Math.min(Math.max(0, Math.floor((payload.y / 100) * fullHeight)), fullHeight - 1);
    const extW = Math.floor((payload.width / 100) * fullWidth);
    const extH = Math.floor((payload.height / 100) * fullHeight);
    const safeWidth = Math.min(Math.max(1, extW), fullWidth - left);
    const safeHeight = Math.min(Math.max(1, extH), fullHeight - top);

    const croppedBuffer = await image
      .extract({ left, top, width: safeWidth, height: safeHeight })
      .toBuffer();

    const outputImageUrl = `data:image/jpeg;base64,${croppedBuffer.toString("base64")}`;

    return {
      output: outputImageUrl,
      outputImageUrl,
      "Output Image": outputImageUrl,
      Response: outputImageUrl,
      result: outputImageUrl,
    };
  },
});
