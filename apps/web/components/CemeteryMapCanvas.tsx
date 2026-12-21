'use client';

import { useEffect, useRef } from 'react';
import { getDefaultPlotPosition } from '../app/(admin)/admin/grave-mapping/mapGeometry';
import type { GravePlotStatus, PublicCemeteryMap } from '../lib/cemetery-map';
import { drawAerialGround } from '../lib/cemetery-ground-texture';

const PLOT_STATUS_PALETTE: Record<
	GravePlotStatus,
	{ top: string; mid: string; bottom: string; border: string; accent: string }
> = {
	available: {
		top: '#ECFDF3',
		mid: '#D1FAE5',
		bottom: '#A7F3D0',
		border: '#15803D',
		accent: '#16A34A',
	},
	occupied: {
		top: '#ECE9E2',
		mid: '#D6D1C7',
		bottom: '#B8B1A4',
		border: '#57534E',
		accent: '#64748B',
	},
	reserved: {
		top: '#EFF6FF',
		mid: '#DBEAFE',
		bottom: '#BFDBFE',
		border: '#1D4ED8',
		accent: '#2563EB',
	},
	maintenance: {
		top: '#FFFBEB',
		mid: '#FEF3C7',
		bottom: '#FDE68A',
		border: '#B45309',
		accent: '#D97706',
	},
};

interface CemeteryMapCanvasProps {
	map: PublicCemeteryMap;
	mapWidth: number;
	mapHeight: number;
	visiblePlotIds: Set<string>;
	isSectionGridVisible: boolean;
}

export default function CemeteryMapCanvas({
	map,
	mapWidth,
	mapHeight,
	visiblePlotIds,
	isSectionGridVisible,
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

		drawAerialGround(context, mapWidth, mapHeight, map.id);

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

		if (!isSectionGridVisible) {
			context.save();
			context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
			context.lineWidth = 2;
			context.lineCap = 'round';
			context.setLineDash([]);
			for (const section of map.sections ?? []) {
				context.strokeRect(section.x, section.y, section.width, section.height);
			}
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
			const centerX = position.x + position.width / 2;
			const centerY = position.y + position.height / 2;
			const rotation = (position.rotation ?? 0) * (Math.PI / 180);
			const palette = PLOT_STATUS_PALETTE[plot.status] ?? PLOT_STATUS_PALETTE.occupied;
			const halfW = position.width / 2;
			const halfH = position.height / 2;
			const accentHeight = Math.max(3, Math.min(6, position.height * 0.22));

			context.save();
			context.globalAlpha = visiblePlotIds.has(plot.id) ? 1 : 0.18;
			context.translate(centerX, centerY);
			context.rotate(rotation);

			const plotGradient = context.createLinearGradient(0, -halfH, 0, halfH);
			plotGradient.addColorStop(0, palette.top);
			plotGradient.addColorStop(0.62, palette.mid);
			plotGradient.addColorStop(1, palette.bottom);
			context.fillStyle = plotGradient;
			context.fillRect(-halfW, -halfH, position.width, position.height);

			// Crisp top status indicator bar (drawn on the same canvas with zero DOM overhead)
			context.fillStyle = palette.accent;
			context.fillRect(-halfW, -halfH, position.width, accentHeight);

			context.strokeStyle = palette.border;
			context.lineWidth = 1;
			context.strokeRect(-halfW, -halfH, position.width, position.height);
			context.restore();
		}

		return () => {
			canvas.width = 0;
			canvas.height = 0;
		};
	}, [isSectionGridVisible, map, mapHeight, mapWidth, visiblePlotIds]);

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
