const MOBILE_GROUND_ACCENT_COLORS = [
	'#223E2B',
	'#557244',
	'#BCAD7A',
	'#30472F',
	'#8F9562',
] as const;

export function drawAerialGround(
	context: CanvasRenderingContext2D,
	mapWidth: number,
	mapHeight: number,
	_seedText?: string,
): void {
	const ground = context.createLinearGradient(0, 0, mapWidth, mapHeight);
	ground.addColorStop(0, '#829363');
	ground.addColorStop(0.5, '#99A974');
	ground.addColorStop(1, '#AAB78A');
	context.fillStyle = ground;
	context.fillRect(0, 0, mapWidth, mapHeight);

	context.save();
	for (let index = 0; index < 60; index += 1) {
		const x = (((index * 193 + 37) % 997) / 997) * mapWidth;
		const y = (((index * 317 + 83) % 991) / 991) * mapHeight;
		const radius = 4 + ((index * 29) % 24);
		const opacity = 0.08 + ((index * 13) % 13) / 100;

		context.beginPath();
		context.arc(x, y, radius, 0, Math.PI * 2);
		context.fillStyle =
			MOBILE_GROUND_ACCENT_COLORS[index % MOBILE_GROUND_ACCENT_COLORS.length]!;
		context.globalAlpha = opacity;
		context.fill();
	}
	context.restore();
}
