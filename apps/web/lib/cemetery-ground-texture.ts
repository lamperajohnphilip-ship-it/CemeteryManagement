type GroundColor = readonly [number, number, number];

const AERIAL_GROUND_STOPS: ReadonlyArray<{ position: number; color: GroundColor }> = [
	{ position: 0, color: [35, 54, 39] },
	{ position: 0.32, color: [49, 72, 47] },
	{ position: 0.48, color: [73, 91, 56] },
	{ position: 0.62, color: [108, 108, 73] },
	{ position: 0.76, color: [139, 128, 95] },
	{ position: 1, color: [155, 143, 111] },
];

function getStringSeed(seedText: string): number {
	let seed = 2166136261;
	for (let index = 0; index < seedText.length; index += 1) {
		seed = Math.imul(seed ^ seedText.charCodeAt(index), 16777619);
	}
	return seed >>> 0;
}

function hashNoise(x: number, y: number, seed: number): number {
	let value = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed) | 0;
	value = Math.imul(value ^ (value >>> 13), 1274126177);
	return ((value ^ (value >>> 16)) >>> 0) / 0xffffffff;
}

function sampleNoise(x: number, y: number, cellSize: number, seed: number): number {
	const gridX = x / cellSize;
	const gridY = y / cellSize;
	const x0 = Math.floor(gridX);
	const y0 = Math.floor(gridY);
	const xFraction = gridX - x0;
	const yFraction = gridY - y0;
	const xBlend = xFraction * xFraction * (3 - 2 * xFraction);
	const yBlend = yFraction * yFraction * (3 - 2 * yFraction);
	const topLeft = hashNoise(x0, y0, seed);
	const topRight = hashNoise(x0 + 1, y0, seed);
	const bottomLeft = hashNoise(x0, y0 + 1, seed);
	const bottomRight = hashNoise(x0 + 1, y0 + 1, seed);
	const top = topLeft + (topRight - topLeft) * xBlend;
	const bottom = bottomLeft + (bottomRight - bottomLeft) * xBlend;
	return top + (bottom - top) * yBlend;
}

function createSeededRandom(seedText: string): () => number {
	let seed = getStringSeed(seedText);
	return () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 0x100000000;
	};
}

function getAerialGroundColor(value: number): GroundColor {
	for (let index = 1; index < AERIAL_GROUND_STOPS.length; index += 1) {
		const upper = AERIAL_GROUND_STOPS[index];
		const lower = AERIAL_GROUND_STOPS[index - 1];
		if (!upper || !lower || value > upper.position) continue;

		const blend = (value - lower.position) / (upper.position - lower.position);
		return [
			lower.color[0] + (upper.color[0] - lower.color[0]) * blend,
			lower.color[1] + (upper.color[1] - lower.color[1]) * blend,
			lower.color[2] + (upper.color[2] - lower.color[2]) * blend,
		];
	}

	return AERIAL_GROUND_STOPS[AERIAL_GROUND_STOPS.length - 1]?.color ?? [35, 54, 39];
}

function createAerialGroundTexture(
	mapWidth: number,
	mapHeight: number,
	seedText: string,
): HTMLCanvasElement | null {
	const textureScale = Math.min(1, 1536 / Math.max(mapWidth, mapHeight));
	const textureWidth = Math.max(1, Math.ceil(mapWidth * textureScale));
	const textureHeight = Math.max(1, Math.ceil(mapHeight * textureScale));
	const textureCanvas = document.createElement('canvas');
	textureCanvas.width = textureWidth;
	textureCanvas.height = textureHeight;
	const textureContext = textureCanvas.getContext('2d');
	if (!textureContext) return null;

	const image = textureContext.createImageData(textureWidth, textureHeight);
	const random = createSeededRandom(seedText);
	const seed = getStringSeed(seedText);
	for (let y = 0; y < textureHeight; y += 1) {
		const mapY = (y / textureHeight) * mapHeight;
		for (let x = 0; x < textureWidth; x += 1) {
			const mapX = (x / textureWidth) * mapWidth;
			const broad = sampleNoise(mapX, mapY, 190, seed);
			const medium = sampleNoise(mapX, mapY, 68, seed + 1);
			const detail = sampleNoise(mapX, mapY, 20, seed + 2);
			const micro = sampleNoise(mapX, mapY, 10, seed + 3);
			const terrain = broad * 0.54 + medium * 0.28 + detail * 0.13 + micro * 0.05;
			const baseColor = getAerialGroundColor(terrain);
			const grain = (detail - 0.5) * 22 + (micro - 0.5) * 36 + (random() - 0.5) * 14;
			const pixelIndex = (y * textureWidth + x) * 4;
			image.data[pixelIndex] = Math.max(0, Math.min(255, baseColor[0] + grain * 0.88));
			image.data[pixelIndex + 1] = Math.max(0, Math.min(255, baseColor[1] + grain * 1.12));
			image.data[pixelIndex + 2] = Math.max(0, Math.min(255, baseColor[2] + grain * 0.76));
			image.data[pixelIndex + 3] = 255;
		}
	}
	textureContext.putImageData(image, 0, 0);
	return textureCanvas;
}

export function drawAerialGround(
	context: CanvasRenderingContext2D,
	mapWidth: number,
	mapHeight: number,
	seedText: string,
): void {
	const ground = context.createLinearGradient(0, 0, mapWidth, mapHeight);
	ground.addColorStop(0, '#aab78a');
	ground.addColorStop(0.5, '#99a974');
	ground.addColorStop(1, '#829363');
	context.fillStyle = ground;
	context.fillRect(0, 0, mapWidth, mapHeight);

	const aerialGround = createAerialGroundTexture(mapWidth, mapHeight, seedText);
	if (aerialGround) context.drawImage(aerialGround, 0, 0, mapWidth, mapHeight);
}
