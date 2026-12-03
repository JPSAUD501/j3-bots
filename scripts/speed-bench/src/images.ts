// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Browser } from "playwright-core";

// Photos for the seed, drawn in the browser and encoded as JPEG there, so the
// repository carries no image and the tool needs no encoder: phone-sized
// photos, and two at 3840×2160, as a camera's originals are. Each is soft
// shapes over a gradient with grain, which JPEG compresses about as it does
// a photo. Seeded, so every fixture gets the same bytes.

export interface Photo {
  readonly name: string;
  readonly bytes: Uint8Array;
}

const SIZES: ReadonlyArray<{
  readonly name: string;
  readonly width: number;
  readonly height: number;
}> = [
  ...Array.from({ length: 8 }, (_, index) => ({
    name: `phone-${index + 1}.jpg`,
    width: 1600,
    height: 1200,
  })),
  { name: "camera-1.jpg", width: 3840, height: 2160 },
  { name: "camera-2.jpg", width: 3840, height: 2160 },
];

export const drawPhotos = async (browser: Browser): Promise<ReadonlyArray<Photo>> => {
  const page = await browser.newPage();
  try {
    const photos: Array<Photo> = [];
    for (const [index, size] of SIZES.entries()) {
      const base64 = await page.evaluate(
        ({ width, height, seed }) => {
          // mulberry32
          let state = seed;
          const random = () => {
            state = (state + 0x6d2b79f5) | 0;
            let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
            mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
            return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
          };
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          if (context === null) throw new Error("No 2D canvas.");
          const sky = context.createLinearGradient(0, 0, 0, height);
          sky.addColorStop(0, `hsl(${random() * 360} 60% 70%)`);
          sky.addColorStop(1, `hsl(${random() * 360} 40% 30%)`);
          context.fillStyle = sky;
          context.fillRect(0, 0, width, height);
          for (let shape = 0; shape < 60; shape++) {
            context.fillStyle = `hsl(${random() * 360} ${30 + random() * 50}% ${20 + random() * 60}% / 0.5)`;
            context.beginPath();
            context.ellipse(
              random() * width,
              random() * height,
              (random() * width) / 6,
              (random() * height) / 6,
              random() * Math.PI,
              0,
              Math.PI * 2,
            );
            context.fill();
          }
          const grain = context.getImageData(0, 0, width, height);
          for (let i = 0; i < grain.data.length; i += 4) {
            const noise = (random() - 0.5) * 24;
            grain.data[i] = (grain.data[i] ?? 0) + noise;
            grain.data[i + 1] = (grain.data[i + 1] ?? 0) + noise;
            grain.data[i + 2] = (grain.data[i + 2] ?? 0) + noise;
          }
          context.putImageData(grain, 0, 0);
          return canvas.toDataURL("image/jpeg", 0.82).slice("data:image/jpeg;base64,".length);
        },
        { width: size.width, height: size.height, seed: index + 1 },
      );
      photos.push({ name: size.name, bytes: Buffer.from(base64, "base64") });
    }
    return photos;
  } finally {
    await page.close();
  }
};
