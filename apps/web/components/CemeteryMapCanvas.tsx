'use client';

import { useEffect, useRef } from 'react';
import { getDefaultPlotPosition } from '../app/(admin)/admin/grave-mapping/mapGeometry';
import type { PublicCemeteryMap } from '../lib/cemetery-map';

interface CemeteryMapCanvasProps {
	map: PublicCemeteryMap;
	mapWidth: number;
	mapHeight: number;
	visiblePlotIds: Set<string>;
}

export default function CemeteryMapCanvas({
	map,
	mapWidth,
	mapHeight,
	visiblePlotIds,
}: CemeteryMapCanvasProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		const context = canvas?.getContext('2d');
		if (!canvas || !context) return;

		const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
		canvas.width = Math.round(mapWidth * pixelRatio);
		canvas.height = Math.round(mapHeight * pixelRatio);
		context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

		const ground = context.createLinearGradient(0, 0, mapWidth, mapHeight);
		ground.addColorStop(0, '#b7c59c');
		ground.addColorStop(0.52, '#9bac7f');
		ground.addColorStop(1, '#87996d');
		context.fillStyle = ground;
		context.fillRect(0, 0, mapWidth, mapHeight);

		context.save();
		context.strokeStyle = 'rgba(226, 235, 202, 0.38)';
		context.lineWidth = 2;
		context.setLineDash([12, 14]);
		context.beginPath();
		context.moveTo(30, 112);
		context.lineTo(30, mapHeight - 114);
		context.moveTo(mapWidth - 30, 112);
		context.lineTo(mapWidth - 30, mapHeight - 114);
		context.moveTo(46, 96);
		context.lineTo(mapWidth - 46, 96);
		context.moveTo(46, mapHeight - 96);
		context.lineTo(mapWidth - 46, mapHeight - 96);
		context.stroke();
		context.restore();

		const hillShades: [number, number, number, number][] = [
			[164, 126, 116, 34],
			[mapWidth - 154, 168, 92, 28],
			[mapWidth - 234, mapHeight - 124, 128, 38],
		];
		for (const [x, y, radiusX, radiusY] of hillShades) {
			context.fillStyle = 'rgba(224, 230, 194, 0.13)';
			context.beginPath();
			context.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
			context.fill();
		}

		for (const section of map.sections ?? []) {
			context.save();
			context.fillStyle = 'rgba(236, 239, 215, 0.09)';
			context.strokeStyle = 'rgba(48, 78, 57, 0.58)';
			context.lineWidth = 1.5;
			context.setLineDash([10, 7]);
			context.fillRect(section.x, section.y, section.width, section.height);
			context.strokeRect(section.x, section.y, section.width, section.height);
			context.setLineDash([]);
			context.fillStyle = 'rgba(238, 239, 220, 0.92)';
			context.strokeStyle = 'rgba(48, 78, 57, 0.38)';
			context.lineWidth = 1;
			context.font = '700 12px Arial, sans-serif';
			context.textAlign = 'center';
			context.textBaseline = 'middle';
			const labelWidth = Math.min(section.width - 12, context.measureText(section.name).width + 14);
			const labelX = section.x + section.width / 2;
			const labelY = section.y;
			context.fillRect(labelX - labelWidth / 2, labelY - 9, labelWidth, 18);
			context.strokeRect(labelX - labelWidth / 2, labelY - 9, labelWidth, 18);
			context.fillStyle = '#26372a';
			context.fillText(
				section.name.length > 22 ? `${section.name.slice(0, 21)}…` : section.name,
				labelX,
				labelY,
				labelWidth - 14,
			);
			context.restore();
		}

		for (const road of map.roads) {
			context.beginPath();
			road.points.forEach((point, index) => {
				if (index === 0) context.moveTo(point.x, point.y);
				else context.lineTo(point.x, point.y);
			});
			context.lineCap = 'square';
			context.lineJoin = 'miter';

			if (road.style === 'marked') {
				context.strokeStyle = '#777b77';
				context.lineWidth = road.width;
				context.globalAlpha = road.surfaceOpacity ?? 1;
				context.stroke();
				context.globalAlpha = 1;
				context.strokeStyle = '#ddd5ad';
				context.lineWidth = Math.max(2, road.width * 0.3);
				context.lineCap = 'butt';
				context.setLineDash([17, 12]);
				context.stroke();
				context.setLineDash([]);
			} else {
				context.strokeStyle = 'rgba(92, 88, 78, 0.38)';
				context.lineWidth = road.width;
				context.globalAlpha = road.surfaceOpacity ?? 1;
				context.stroke();
				context.globalAlpha = 1;
				context.strokeStyle = '#a9a89f';
				context.lineWidth = Math.max(2, road.width * 0.56);
				context.lineCap = 'square';
				context.stroke();

				const first = road.points[0];
				const last = road.points[road.points.length - 1];
				if (first && last) {
					context.fillStyle = '#242424';
					context.font = '600 10px Arial, sans-serif';
					context.textAlign = 'center';
					context.fillText('ROAD', (first.x + last.x) / 2, (first.y + last.y) / 2 + 21);
				}
			}
		}

		for (const [index, plot] of map.plots.entries()) {
			const position = plot.position ?? getDefaultPlotPosition(index, map.id === 'lower-cemetery');
			const layerCount = Math.max(0, (plot.layerCount ?? Math.max(1, plot.people.length)) - 1);
			const centerX = position.x + position.width / 2;
			const centerY = position.y + position.height / 2;
			const rotation = (position.rotation ?? 0) * (Math.PI / 180);

			context.save();
			context.globalAlpha = visiblePlotIds.has(plot.id) ? 1 : 0.18;
			context.translate(centerX, centerY);
			context.rotate(rotation);

			for (let layer = layerCount; layer > 0; layer -= 1) {
				const offset = layer * 4;
				context.fillStyle = '#8b8e82';
				context.fillRect(
					-position.width / 2 - offset,
					-position.height / 2 - offset,
					position.width,
					position.height,
				);
				context.strokeStyle = '#41443c';
				context.lineWidth = 1;
				context.strokeRect(
					-position.width / 2 - offset,
					-position.height / 2 - offset,
					position.width,
					position.height,
				);
			}

			const plotGradient = context.createLinearGradient(0, -position.height / 2, 0, position.height / 2);
			if (plot.referenceBlue) {
				plotGradient.addColorStop(0, '#e2eff0');
				plotGradient.addColorStop(0.62, '#bfd4d5');
				plotGradient.addColorStop(1, '#8ba9ab');
			} else {
				plotGradient.addColorStop(0, '#e7e8df');
				plotGradient.addColorStop(0.62, '#cfd1c7');
				plotGradient.addColorStop(1, '#a7aa9d');
			}
			context.fillStyle = plotGradient;
			context.fillRect(-position.width / 2, -position.height / 2, position.width, position.height);
			context.strokeStyle = '#777a72';
			context.lineWidth = 1;
			context.strokeRect(-position.width / 2, -position.height / 2, position.width, position.height);
			context.restore();
		}

		return () => {
			canvas.width = 0;
			canvas.height = 0;
		};
	}, [map, mapHeight, mapWidth, visiblePlotIds]);

	return (
		<canvas
			ref={canvasRef}
			aria-hidden="true"
			style={{
				position: 'absolute',
				inset: 0,
				zIndex: 0,
				width: '100%',
				height: '100%',
				pointerEvents: 'none',
			}}
		/>
	);
}
