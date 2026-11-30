'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CemeteryRoad, GravePlot as CemeteryDataPlot, GravePlotStatus } from '../lib/cemetery-map';

export interface CemeteryPlot {
  id: string;
  row: number;
  column: number;
  occupied: boolean;
  label?: string;
  status?: GravePlotStatus;
}

interface CemeteryThreeMapProps {
  rows?: number;
  columns?: number;
  height?: number | string;
  editable?: boolean;
  isEditing?: boolean;
  isAddingPlot?: boolean;
  isAddingRoad?: boolean;
  isResizingPlot?: boolean;
  selectedPlotId?: string | null;
  canUndo?: boolean;
  canRedo?: boolean;
  cemeteryPlots?: CemeteryDataPlot[];
  roads?: CemeteryRoad[];
  mapWidth?: number;
  mapHeight?: number;
  onPlotSelect?: (plot: CemeteryPlot) => void;
  onPlotPositionChange?: (plot: CemeteryPlot, x: number, z: number) => void;
  onToggleEditing?: () => void;
  onSaveChanges?: () => void;
  onDiscardChanges?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onDeleteSelected?: () => void;
  onToggleAddingPlot?: () => void;
  onToggleAddingRoad?: () => void;
  onGroundClick?: (x: number, z: number) => void;
  onPlotResize?: (plot: CemeteryPlot, width: number, depth: number) => void;
  onPlotThicknessChange?: (plot: CemeteryPlot, thickness: number) => void;
  onAddGraveRelative?: (plot: CemeteryPlot, direction: 'top' | 'bottom') => void;
  onRotatePlot?: (plot: CemeteryPlot, degrees: number) => void;
  onRenamePlot?: (plot: CemeteryPlot) => void;
  onReorderPlot?: (plot: CemeteryPlot, direction: 'front' | 'back') => void;
  onAddRoad?: (startX: number, startZ: number, endX: number, endZ: number) => void;
  onDeleteRoad?: (roadId: string) => void;
  onRoadWidthChange?: (roadId: string, width: number) => void;
  onReorderRoad?: (roadId: string, direction: 'front' | 'back') => void;
  selectedRoadId?: string | null;
  onRoadSelect?: (roadId: string | null) => void;
  onSelectTool?: () => void;
  onToggleResizingPlot?: () => void;
}

export default function CemeteryThreeMap({
  rows = 5,
  columns = 8,
  height = 600,
  editable = false,
  isEditing = editable,
  isAddingPlot = false,
  isAddingRoad = false,
  isResizingPlot = false,
  selectedPlotId,
  canUndo = false,
  canRedo = false,
  cemeteryPlots,
  roads = [],
  mapWidth = 914,
  mapHeight = 844,
  onPlotSelect,
  onPlotPositionChange,
  onToggleEditing,
  onSaveChanges,
  onDiscardChanges,
  onUndo,
  onRedo,
  onDeleteSelected,
  onToggleAddingPlot,
  onToggleAddingRoad,
  onGroundClick,
  onPlotResize,
  onPlotThicknessChange,
  onAddGraveRelative,
  onRotatePlot,
  onRenamePlot,
  onReorderPlot,
  onAddRoad,
  onDeleteRoad,
  onRoadWidthChange,
  onReorderRoad,
  selectedRoadId,
  onRoadSelect,
  onSelectTool,
  onToggleResizingPlot,
}: CemeteryThreeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const savedCameraPositionRef = useRef<THREE.Vector3 | null>(null);
  const savedControlsTargetRef = useRef<THREE.Vector3 | null>(null);
  const [selectedPlot, setSelectedPlot] = useState<CemeteryPlot | null>(null);
  const [boundaryWarning, setBoundaryWarning] = useState('');
  const onPlotSelectRef = useRef(onPlotSelect);
  const onPlotPositionChangeRef = useRef(onPlotPositionChange);
  const onGroundClickRef = useRef(onGroundClick);
  const onPlotResizeRef = useRef(onPlotResize);
  const onPlotThicknessChangeRef = useRef(onPlotThicknessChange);
  const onAddRoadRef = useRef(onAddRoad);
  const onRoadSelectRef = useRef(onRoadSelect);
  const isEditingRef = useRef(isEditing);
  const isAddingPlotRef = useRef(isAddingPlot);
  const isAddingRoadRef = useRef(isAddingRoad);
  const isResizingPlotRef = useRef(isResizingPlot);
  const selectedPlotIdRef = useRef(selectedPlotId);
  onPlotSelectRef.current = onPlotSelect;
  onPlotPositionChangeRef.current = onPlotPositionChange;
  onGroundClickRef.current = onGroundClick;
  onPlotResizeRef.current = onPlotResize;
  onPlotThicknessChangeRef.current = onPlotThicknessChange;
  onAddRoadRef.current = onAddRoad;
  onRoadSelectRef.current = onRoadSelect;
  isEditingRef.current = isEditing;
  isAddingPlotRef.current = isAddingPlot;
  isAddingRoadRef.current = isAddingRoad;
  isResizingPlotRef.current = isResizingPlot;
  selectedPlotIdRef.current = selectedPlotId;

  useEffect(() => {
    if (!selectedPlotId || !cemeteryPlots) {
      if (!selectedPlotId) setSelectedPlot(null);
      return;
    }
    const selected = cemeteryPlots.find(plot => plot.id === selectedPlotId);
    if (!selected) return;
    setSelectedPlot({
      id: selected.id,
      row: 0,
      column: 0,
      occupied: selected.people.length > 0,
      label: selected.label,
      status: selected.status,
    });
  }, [selectedPlotId, cemeteryPlots]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#a7b89a');

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(16, 15, 18);
    if (savedCameraPositionRef.current) {
      camera.position.copy(savedCameraPositionRef.current);
    }
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    controls.minDistance = 1.5;
    controls.maxDistance = 100;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.target.set(0, 0, 0);
    if (savedControlsTargetRef.current) {
      controls.target.copy(savedControlsTargetRef.current);
    }
    controlsRef.current = controls;

    const axes = new THREE.AxesHelper(3);
    axes.position.set(-19, 0.02, -16);
    scene.add(axes);

    scene.add(new THREE.HemisphereLight('#fffaf0', '#71805f', 3.1));

    const sunlight = new THREE.DirectionalLight('#fff7df', 4.1);
    sunlight.position.set(-10, 18, 10);
    sunlight.castShadow = true;
    sunlight.shadow.mapSize.set(2048, 2048);
    scene.add(sunlight);

    const grassCanvas = document.createElement('canvas');
    grassCanvas.width = 128;
    grassCanvas.height = 128;
    const grassContext = grassCanvas.getContext('2d');
    if (grassContext) {
      grassContext.fillStyle = '#668152';
      grassContext.fillRect(0, 0, grassCanvas.width, grassCanvas.height);
      for (let index = 0; index < 1200; index += 1) {
        const x = (index * 47) % grassCanvas.width;
        const y = (index * 83) % grassCanvas.height;
        const green = index % 3 === 0 ? '#7f966b' : index % 3 === 1 ? '#587349' : '#718a5e';
        grassContext.fillStyle = green;
        grassContext.fillRect(x, y, index % 5 === 0 ? 2 : 1, index % 7 === 0 ? 2 : 1);
      }
    }
    const grassTexture = new THREE.CanvasTexture(grassCanvas);
    grassTexture.colorSpace = THREE.SRGBColorSpace;
    grassTexture.wrapS = THREE.RepeatWrapping;
    grassTexture.wrapT = THREE.RepeatWrapping;
    grassTexture.repeat.set(12, 12);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(50, 46),
      new THREE.MeshStandardMaterial({ map: grassTexture, color: '#ffffff', roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const plotMeshes: THREE.Mesh[] = [];
    const plotData = new Map<THREE.Mesh, CemeteryPlot>();
    const markerData = new Map<THREE.Mesh, THREE.Mesh>();
    const selectionOutlineData = new Map<THREE.Mesh, THREE.BoxHelper>();
    const roadMeshes: THREE.Mesh[] = [];
    const roadData = new Map<THREE.Mesh, CemeteryRoad>();

    const hasGraveCollision = (mesh: THREE.Mesh): boolean => {
      mesh.updateWorldMatrix(true, true);
      const candidateBox = new THREE.Box3().setFromObject(mesh);
      const outsideMap =
        candidateBox.min.x < -20.05 ||
        candidateBox.max.x > 20.05 ||
        candidateBox.min.z < -18.05 ||
        candidateBox.max.z > 18.05;
      if (outsideMap) return true;

      return plotMeshes.some(otherMesh => {
        if (otherMesh === mesh) return false;
        otherMesh.updateWorldMatrix(true, true);
        const otherBox = new THREE.Box3().setFromObject(otherMesh);
        const overlapX = candidateBox.min.x < otherBox.max.x && candidateBox.max.x > otherBox.min.x;
        const overlapZ = candidateBox.min.z < otherBox.max.z && candidateBox.max.z > otherBox.min.z;
        const overlapY = candidateBox.min.y < otherBox.max.y && candidateBox.max.y > otherBox.min.y;
        return overlapX && overlapY && overlapZ;
      });
    };

    const worldRoadScaleX = 40 / mapWidth;
    const worldRoadScaleZ = 36 / mapHeight;
    const roadMaterial = new THREE.MeshStandardMaterial({ color: '#777a70', roughness: 0.9 });
    roads.forEach(cemeteryRoad => {
      for (let index = 0; index < cemeteryRoad.points.length - 1; index += 1) {
        const start = cemeteryRoad.points[index];
        const end = cemeteryRoad.points[index + 1];
        if (!start || !end) continue;
        const startX = (start.x / mapWidth - 0.5) * 40;
        const startZ = (start.y / mapHeight - 0.5) * 36;
        const endX = (end.x / mapWidth - 0.5) * 40;
        const endZ = (end.y / mapHeight - 0.5) * 36;
        const dx = endX - startX;
        const dz = endZ - startZ;
        const length = Math.sqrt(dx * dx + dz * dz);
        const roadWidth = cemeteryRoad.width * Math.min(worldRoadScaleX, worldRoadScaleZ);
        const roadSegment = new THREE.Mesh(
          new THREE.BoxGeometry(roadWidth, 0.08, length),
          roadMaterial,
        );
        roadSegment.position.set((startX + endX) / 2, 0.04, (startZ + endZ) / 2);
        roadSegment.rotation.y = Math.atan2(dx, dz);
        roadSegment.receiveShadow = true;
        scene.add(roadSegment);
        roadMeshes.push(roadSegment);
        roadData.set(roadSegment, cemeteryRoad);
      }
    });

    const statusColors: Record<GravePlotStatus, string> = {
      available: '#9b9f8d',
      occupied: '#8b6f4d',
      reserved: '#c0a45a',
      maintenance: '#77778f',
    };

    const createMeshForPlot = (
      dataPlot: CemeteryDataPlot,
      index: number,
      x: number,
      z: number,
      width: number,
      depth: number,
    ) => {
      const occupied = dataPlot.status === 'occupied';
      const thickness = THREE.MathUtils.clamp(dataPlot.position?.thickness ?? 0.18, 0.1, 10);
      const elevation = THREE.MathUtils.clamp(dataPlot.position?.elevation ?? 0, 0, 100);
      const plotMesh = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(width, 0.35), thickness, Math.max(depth, 0.35)),
        new THREE.MeshStandardMaterial({
          color: statusColors[dataPlot.status] ?? '#9b9f8d',
          roughness: 0.8,
        }),
      );
      plotMesh.position.set(x, elevation + thickness / 2, z);
      if (dataPlot.position?.rotation) {
        plotMesh.rotation.y = THREE.MathUtils.degToRad(dataPlot.position.rotation);
      }
      plotMesh.castShadow = true;
      plotMesh.receiveShadow = true;
      scene.add(plotMesh);
      plotMeshes.push(plotMesh);

      if (dataPlot.id === selectedPlotIdRef.current) {
        const outline = new THREE.BoxHelper(plotMesh, '#f2cf55');
        (outline.material as THREE.LineBasicMaterial).depthTest = false;
        outline.renderOrder = 20;
        scene.add(outline);
        selectionOutlineData.set(plotMesh, outline);
      }

      const row = Math.floor(index / Math.max(columns, 1));
      const column = index % Math.max(columns, 1);
      const plot: CemeteryPlot = {
        id: dataPlot.id,
        row,
        column,
        occupied,
        label: dataPlot.label,
        status: dataPlot.status,
      };
      plotData.set(plotMesh, plot);

      if (occupied || dataPlot.status === 'reserved' || dataPlot.status === 'maintenance') {
        const marker = new THREE.Mesh(
          new THREE.BoxGeometry(Math.min(width * 0.55, 1.15), 0.9, 0.22),
          new THREE.MeshStandardMaterial({ color: occupied ? '#d2c9ae' : '#d1c17d', roughness: 0.65 }),
        );
        marker.position.set(x, elevation + thickness + 0.45, z - Math.max(depth * 0.32, 0.75));
        marker.castShadow = true;
        scene.add(marker);
        markerData.set(plotMesh, marker);
      }
    };

    if (cemeteryPlots?.length) {
      cemeteryPlots.forEach((dataPlot, index) => {
        const position = dataPlot.position;
        if (!position) return;
        const centerX = position.x + position.width / 2;
        const centerY = position.y + position.height / 2;
        const x = (centerX / mapWidth - 0.5) * 40;
        const z = (centerY / mapHeight - 0.5) * 36;
        const width = position.width / mapWidth * 40;
        const depth = position.height / mapHeight * 36;
        createMeshForPlot(dataPlot, index, x, z, width, depth);
      });
    } else {
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const index = row * columns + column;
          const occupied = index % 3 !== 1;
          const x = (column - (columns - 1) / 2) * 3.5;
          const z = row < Math.ceil(rows / 2)
            ? -4.5 - row * 3.6
            : 4.5 + (row - Math.ceil(rows / 2)) * 3.6;
          const syntheticPlot = {
            id: `${String.fromCharCode(65 + row)}-${String(column + 1).padStart(2, '0')}`,
            label: `${String.fromCharCode(65 + row)}-${String(column + 1).padStart(2, '0')}`,
            name: '',
            restingCount: null,
            status: occupied ? 'occupied' : 'available',
            people: [],
          } satisfies CemeteryDataPlot;
          createMeshForPlot(syntheticPlot, index, x, z, 2.35, 2.35);
        }
      }
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let draggedPlotMesh: THREE.Mesh | null = null;
    let roadPlacementStart: { x: number; z: number } | null = null;
    let resizeStartX = 0;
    let resizeStartZ = 0;
    let initialScaleX = 1;
    let initialScaleZ = 1;

    const updatePointer = (event: PointerEvent) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    };

    const selectPlot = (event: PointerEvent) => {
      updatePointer(event);
      const intersection = raycaster.intersectObjects(plotMeshes, false)[0];
      if (!intersection) {
        const roadIntersection = raycaster.intersectObjects(roadMeshes, false)[0];
        if (roadIntersection) {
          const road = roadData.get(roadIntersection.object as THREE.Mesh);
          onRoadSelectRef.current?.(road?.id ?? null);
        } else {
          onRoadSelectRef.current?.(null);
        }
        return;
      }

      const plot = plotData.get(intersection.object as THREE.Mesh);
      if (!plot) return;

      setSelectedPlot(plot);
      onPlotSelectRef.current?.(plot);
    };

    const startDrag = (event: PointerEvent) => {
      selectPlot(event);
      if (!editable) return;
      updatePointer(event);

      if (isAddingRoadRef.current) {
        const point = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
        if (!point) return;
        if (!roadPlacementStart) {
          roadPlacementStart = { x: point.x, z: point.z };
        } else {
          const start = roadPlacementStart;
          const startX = ((start.x / 40 + 0.5) * mapWidth);
          const startY = ((start.z / 36 + 0.5) * mapHeight);
          const endX = ((point.x / 40 + 0.5) * mapWidth);
          const endY = ((point.z / 36 + 0.5) * mapHeight);
          onAddRoadRef.current?.(startX, startY, endX, endY);
          roadPlacementStart = null;
        }
        return;
      }

      const intersection = raycaster.intersectObjects(plotMeshes, false)[0];
      if (!intersection) {
        if (isAddingPlotRef.current) {
          const point = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
          if (point) onGroundClickRef.current?.(point.x, point.z);
        }
        return;
      }

      draggedPlotMesh = intersection.object as THREE.Mesh;
      if (isResizingPlotRef.current) {
        updatePointer(event);
        const point = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
        if (point) {
          resizeStartX = point.x;
          resizeStartZ = point.z;
          initialScaleX = draggedPlotMesh.scale.x;
          initialScaleZ = draggedPlotMesh.scale.z;
        }
      }
      controls.enabled = false;
      renderer.domElement.setPointerCapture(event.pointerId);
      setSelectedPlot(plotData.get(draggedPlotMesh) ?? null);
    };

    const moveDrag = (event: PointerEvent) => {
      if (!draggedPlotMesh) return;
      updatePointer(event);
      const point = raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
      if (!point) return;

      if (isResizingPlotRef.current) {
        const scaleX = THREE.MathUtils.clamp(initialScaleX + (point.x - resizeStartX) / 2.35, 0.35, 4);
        const scaleZ = THREE.MathUtils.clamp(initialScaleZ + (point.z - resizeStartZ) / 2.35, 0.35, 4);
        draggedPlotMesh.scale.set(scaleX, 1, scaleZ);
        if (hasGraveCollision(draggedPlotMesh)) {
          draggedPlotMesh.scale.set(initialScaleX, 1, initialScaleZ);
          setBoundaryWarning('Resize blocked: grave boundaries may not overlap or leave the map');
        } else {
          setBoundaryWarning('');
        }
        const marker = markerData.get(draggedPlotMesh);
        if (marker) marker.scale.set(draggedPlotMesh.scale.x, 1, draggedPlotMesh.scale.z);
        selectionOutlineData.get(draggedPlotMesh)?.update();
        return;
      }

      const snappedX = cemeteryPlots?.length ? point.x : Math.round(point.x / 3.5) * 3.5;
      const snappedZ = cemeteryPlots?.length ? point.z : Math.round(point.z / 3.6) * 3.6;
      const xLimit = cemeteryPlots?.length ? 20 : (columns * 3.5) / 2;
      const zLimit = cemeteryPlots?.length ? 18 : (rows * 3.6) / 2;
      const x = THREE.MathUtils.clamp(snappedX, -xLimit, xLimit);
      const z = THREE.MathUtils.clamp(snappedZ, -zLimit, zLimit);

      const previousX = draggedPlotMesh.position.x;
      const previousZ = draggedPlotMesh.position.z;
      draggedPlotMesh.position.x = x;
      draggedPlotMesh.position.z = z;
      if (hasGraveCollision(draggedPlotMesh)) {
        draggedPlotMesh.position.x = previousX;
        draggedPlotMesh.position.z = previousZ;
        setBoundaryWarning('Move blocked: grave boundaries must not overlap');
      } else {
        setBoundaryWarning('');
      }
      const marker = markerData.get(draggedPlotMesh);
      if (marker) {
        marker.position.x = draggedPlotMesh.position.x;
        marker.position.z = draggedPlotMesh.position.z - 0.75;
      }
      selectionOutlineData.get(draggedPlotMesh)?.update();
    };

    const endDrag = (event: PointerEvent) => {
      if (!draggedPlotMesh) return;

      const plot = plotData.get(draggedPlotMesh);
      if (plot) {
        if (isResizingPlotRef.current) {
          const geometry = draggedPlotMesh.geometry as THREE.BoxGeometry;
          const parameters = geometry.parameters;
          const worldWidth = parameters.width * draggedPlotMesh.scale.x;
          const worldDepth = parameters.depth * draggedPlotMesh.scale.z;
          onPlotResizeRef.current?.(
            plot,
            worldWidth / 40 * mapWidth,
            worldDepth / 36 * mapHeight,
          );
        } else {
          onPlotPositionChangeRef.current?.(plot, draggedPlotMesh.position.x, draggedPlotMesh.position.z);
        }
      }
      draggedPlotMesh = null;
      controls.enabled = true;
      if (renderer.domElement.hasPointerCapture(event.pointerId)) {
        renderer.domElement.releasePointerCapture(event.pointerId);
      }
    };

    const resize = () => {
      const width = container.clientWidth;
      const mapHeight = container.clientHeight;
      renderer.setSize(width, mapHeight, false);
      camera.aspect = width / Math.max(mapHeight, 1);
      camera.updateProjectionMatrix();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    renderer.domElement.addEventListener('pointerdown', startDrag);
    renderer.domElement.addEventListener('pointermove', moveDrag);
    renderer.domElement.addEventListener('pointerup', endDrag);
    resize();

    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      savedCameraPositionRef.current = camera.position.clone();
      savedControlsTargetRef.current = controls.target.clone();
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', startDrag);
      renderer.domElement.removeEventListener('pointermove', moveDrag);
      renderer.domElement.removeEventListener('pointerup', endDrag);
      controls.dispose();
      renderer.dispose();
      grassTexture.dispose();

      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        if (Array.isArray(object.material)) {
          object.material.forEach((material) => material.dispose());
        } else {
          object.material.dispose();
        }
      });

      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, [rows, columns, editable, cemeteryPlots, roads, mapWidth, mapHeight]);

  const toolbarButtonStyle: CSSProperties = {
    minHeight: 34,
    padding: '0 10px',
    border: '1px solid rgba(201, 168, 76, 0.4)',
    borderRadius: 4,
    background: '#1b1e17',
    color: '#eee7d4',
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: 12,
  };
  const selectedRoad = roads.find(road => road.id === selectedRoadId);

  const resetView = () => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    camera.position.set(16, 15, 18);
    controls.target.set(0, 0, 0);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
  };

  const zoomView = (factor: number) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const direction = camera.position.clone().sub(controls.target);
    const nextDistance = THREE.MathUtils.clamp(direction.length() * factor, 1.5, 100);
    camera.position.copy(controls.target.clone().add(direction.normalize().multiplyScalar(nextDistance)));
    controls.update();
  };

  const toolButton = (label: string, icon: string, active: boolean, onClick?: () => void, disabled = false) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 44,
        height: 44,
        border: active ? '1px solid #C59B5F' : '1px solid transparent',
        borderRadius: 4,
        background: active ? '#4d472b' : 'transparent',
        color: active ? '#fff2b0' : '#d8d1bc',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.38 : 1,
      }}
    >
      <span style={{ fontSize: 17, lineHeight: 1 }}>{icon}</span>
      <span style={{ fontSize: 8, lineHeight: 1 }}>{label}</span>
    </button>
  );

  return (
    <div style={{ position: 'relative', width: '100%', height }}>
      <div
        ref={containerRef}
        style={{
          width: '100%',
          height: '100%',
          minHeight: 400,
          overflow: 'hidden',
          borderRadius: 8,
          border: '1px solid rgba(201, 168, 76, 0.35)',
          background: '#151711',
        }}
      />
      {editable && (
        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            right: 12,
            height: 52,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            zIndex: 4,
            padding: '4px 8px',
            border: '1px solid rgba(207, 194, 155, 0.28)',
            borderRadius: 3,
            background: 'rgba(38, 40, 35, 0.96)',
            boxShadow: '0 2px 12px rgba(0,0,0,0.38)',
          }}
        >
          <button type="button" style={{ ...toolbarButtonStyle, minHeight: 40 }} onClick={onToggleEditing}>
            {isEditing ? 'Editing' : 'Edit'}
          </button>
          {toolButton('Select', '↖', isEditing && !isAddingPlot && !isAddingRoad && !isResizingPlot, onSelectTool, !isEditing)}
          {toolButton('Move', '✥', false, onSelectTool, !isEditing)}
          {toolButton('Grave', '▭', Boolean(isAddingPlot), onToggleAddingPlot, !isEditing)}
          {toolButton('Road', '╱', Boolean(isAddingRoad), onToggleAddingRoad, !isEditing)}
          {toolButton('Resize', '⇱', Boolean(isResizingPlot), onToggleResizingPlot, !isEditing || !selectedPlot)}
          {toolButton('Rotate L', '↶', false, () => selectedPlot && onRotatePlot?.(selectedPlot, -90), !isEditing || !selectedPlot)}
          {toolButton('Rotate R', '↷', false, () => selectedPlot && onRotatePlot?.(selectedPlot, 90), !isEditing || !selectedPlot)}
          {toolButton('Rename', 'Aa', false, () => selectedPlot && onRenamePlot?.(selectedPlot), !isEditing || !selectedPlot)}
          {toolButton('Front', '⇧', false, () => selectedPlot && onReorderPlot?.(selectedPlot, 'front'), !isEditing || !selectedPlot)}
          {toolButton('Back', '⇩', false, () => selectedPlot && onReorderPlot?.(selectedPlot, 'back'), !isEditing || !selectedPlot)}
          {selectedRoad && (
            <>
              {toolButton('Road −', '−', false, () => onRoadWidthChange?.(selectedRoad.id, selectedRoad.width - 2), !isEditing || selectedRoad.width <= 4)}
              {toolButton('Road +', '+', false, () => onRoadWidthChange?.(selectedRoad.id, selectedRoad.width + 2), !isEditing || selectedRoad.width >= 60)}
              {toolButton('Del Road', '⌫', false, () => onDeleteRoad?.(selectedRoad.id), !isEditing)}
            </>
          )}
          <span style={{ flex: 1 }} />
          {toolButton('Undo', '↶', false, onUndo, !isEditing || !canUndo)}
          {toolButton('Redo', '↷', false, onRedo, !isEditing || !canRedo)}
          {toolButton('Delete', '⌫', false, onDeleteSelected, !isEditing || !selectedPlot)}
          {isEditing && (
            <>
              <button type="button" style={toolbarButtonStyle} onClick={onSaveChanges}>Save</button>
              <button type="button" style={toolbarButtonStyle} onClick={onDiscardChanges}>Discard</button>
            </>
          )}
        </div>
      )}
      <div
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          height: 30,
          display: 'flex',
          alignItems: 'center',
          padding: '0 10px',
          borderRadius: 4,
          border: '1px solid rgba(207, 194, 155, 0.18)',
          background: 'rgba(27, 30, 23, 0.92)',
          color: '#d8d0bd',
          fontFamily: 'monospace',
          fontSize: 11,
          pointerEvents: 'none',
        }}
      >
        {isAddingPlot ? 'Click ground to place grave' : isAddingRoad ? 'Click twice to draw road' : isResizingPlot ? 'Drag selected grave edge to resize' : 'Pan: left-drag  •  Orbit: right-drag  •  Zoom: scroll'}
      </div>
      {editable && (
        <div
          style={{
            position: 'absolute',
            left: 12,
            top: 76,
            width: 54,
            zIndex: 4,
            padding: '5px',
            border: '1px solid rgba(207, 194, 155, 0.22)',
            borderRadius: 3,
            background: 'rgba(38, 40, 35, 0.96)',
            boxShadow: '0 2px 10px rgba(0,0,0,0.28)',
          }}
        >
          {toolButton('Select', '↖', isEditing && !isAddingPlot && !isAddingRoad && !isResizingPlot, onSelectTool, !isEditing)}
          {toolButton('Pan', '✥', false, onSelectTool, !isEditing)}
          {toolButton('Zoom +', '+', false, () => zoomView(0.82), false)}
          {toolButton('Zoom −', '−', false, () => zoomView(1.18), false)}
          {toolButton('Fit', '⌂', false, resetView, false)}
          <button
            type="button"
            title="Fullscreen"
            aria-label="Fullscreen"
            onClick={() => containerRef.current?.requestFullscreen?.()}
            style={{
              width: 44,
              height: 44,
              border: '1px solid transparent',
              borderRadius: 4,
              background: 'transparent',
              color: '#d8d1bc',
              fontSize: 14,
              cursor: 'pointer',
            }}
          >
            ⛶
          </button>
        </div>
      )}
      <div
        style={{
          position: 'absolute',
          right: 14,
          bottom: 14,
          width: 82,
          height: 82,
          zIndex: 4,
          borderRadius: '50%',
          border: '1px solid rgba(207, 194, 155, 0.38)',
          background: 'radial-gradient(circle at 35% 30%, #ebe7d8, #aaa691 58%, #686a60 59%, #3f4238 100%)',
          boxShadow: '0 4px 16px rgba(0,0,0,0.42)',
          pointerEvents: 'none',
        }}
      >
        <div style={{ position: 'absolute', top: 7, left: 36, color: '#5f2f22', fontSize: 10, fontWeight: 700 }}>TOP</div>
        <div style={{ position: 'absolute', bottom: 8, right: 14, color: '#1d4561', fontSize: 10, fontWeight: 700 }}>FRONT</div>
        <div style={{ position: 'absolute', left: 14, bottom: 28, width: 18, height: 18, borderRadius: 2, border: '1px solid rgba(70,72,60,.8)', transform: 'rotate(35deg)' }} />
      </div>
      {boundaryWarning && (
        <div
          role="alert"
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 54,
            transform: 'translateX(-50%)',
            zIndex: 6,
            padding: '8px 12px',
            borderRadius: 4,
            border: '1px solid #a94e43',
            background: 'rgba(74, 34, 29, 0.96)',
            color: '#fff2ee',
            fontSize: 12,
            boxShadow: '0 3px 12px rgba(0,0,0,.35)',
            pointerEvents: 'none',
          }}
        >
          {boundaryWarning}
        </div>
      )}
      {selectedPlot && (
        <div
          style={{
            position: 'absolute',
            top: 76,
            right: 12,
            width: 178,
            padding: 14,
            borderRadius: 3,
            border: '1px solid rgba(201, 168, 76, 0.35)',
            background: 'rgba(38, 40, 35, 0.96)',
            color: '#eee7d4',
            boxShadow: '0 3px 14px rgba(0,0,0,0.34)',
            zIndex: 4,
          }}
        >
          <div style={{ fontSize: 10, letterSpacing: 1, opacity: 0.65, textTransform: 'uppercase' }}>Entity Info</div>
          <strong style={{ display: 'block', fontSize: 22 }}>{selectedPlot.id}</strong>
          <div style={{ marginTop: 8, fontSize: 12 }}>{selectedPlot.status ?? (selectedPlot.occupied ? 'Occupied' : 'Available')}</div>
          {isEditing && (
            <div style={{ marginTop: 12, borderTop: '1px solid rgba(201,168,76,.18)', paddingTop: 10 }}>
              <label style={{ display: 'block', fontSize: 11, marginBottom: 5 }}>
                Thickness: {Number(cemeteryPlots?.find(plot => plot.id === selectedPlot.id)?.position?.thickness ?? 0.18).toFixed(2)}
              </label>
              <input
                type="range"
                min="0.1"
                max="3"
                step="0.05"
                value={cemeteryPlots?.find(plot => plot.id === selectedPlot.id)?.position?.thickness ?? 0.18}
                onChange={event => onPlotThicknessChangeRef.current?.(selectedPlot, Number(event.target.value))}
                style={{ width: '100%' }}
              />
              <label style={{ display: 'block', fontSize: 11, marginTop: 9 }}>
                Add grave vertically
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 4, marginTop: 6 }}>
                <button type="button" onClick={() => onAddGraveRelative?.(selectedPlot, 'top')} style={toolbarButtonStyle}>⬆ Top</button>
                <button type="button" onClick={() => onAddGraveRelative?.(selectedPlot, 'bottom')} style={toolbarButtonStyle}>⬇ Bottom</button>
              </div>
              <div style={{ marginTop: 8, fontSize: 10, opacity: 0.65 }}>
                Column {selectedPlot.column + 1} · Row {selectedPlot.row + 1}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
