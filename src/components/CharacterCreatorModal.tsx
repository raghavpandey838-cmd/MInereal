/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  AURA_CATALOG,
  BACK_ACCESSORY_CATALOG,
  BOTTOM_CATALOG,
  COMPANION_CATALOG,
  COSTUME_CATALOG,
  type CosmeticItemDef,
  createDefaultCustomization,
  EMOTE_CATALOG,
  type EmoteId,
  EYE_STYLE_CATALOG,
  FACE_CATALOG,
  FACEWEAR_CATALOG,
  FOOTWEAR_CATALOG,
  GLOVES_CATALOG,
  HAIR_STYLE_CATALOG,
  HEADWEAR_CATALOG,
  IDLE_STYLE_CATALOG,
  isCosmeticUnlocked,
  MODEL_PRESET_CATALOG,
  NECKWEAR_CATALOG,
  PALETTE_SWATCHES,
  type PlayerAccessorySelection,
  type PlayerCustomizationColors,
  type PlayerCustomizationProfile,
  type PlayerOutfitSelection,
  type PlayerUnlockContext,
  RARITY_COLORS,
  SHOULDER_ACCESSORY_CATALOG,
  SKIN_CATALOG,
  SKIN_TONE_PRESETS,
  TOP_CATALOG,
  TRAIL_CATALOG,
  validateDisplayName,
  WAIST_CATALOG,
} from '../game/customization';
import { PlayerModel } from '../game/playerModel';
import {
  Check,
  Lock,
  Palette,
  RotateCcw,
  Shield,
  Shirt,
  Shuffle,
  Smile,
  Sparkles,
  User,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

type MainTab = 'identity' | 'face_hair' | 'outfit' | 'accessories' | 'motion';
type OutfitSlot = keyof PlayerOutfitSelection;
type AccessorySlot = keyof PlayerAccessorySelection;
type ColorField = keyof PlayerCustomizationColors;

export interface CharacterCreatorModalProps {
  open: boolean;
  mandatory?: boolean;
  initialProfile: PlayerCustomizationProfile;
  unlockContext: PlayerUnlockContext;
  accountKey?: string | null;
  saving?: boolean;
  serverError?: string | null;
  onSave: (profile: PlayerCustomizationProfile) => void;
  onClose?: () => void;
}

const OUTFIT_SLOTS: { key: OutfitSlot; label: string; items: CosmeticItemDef<any>[] }[] = [
  { key: 'top', label: 'Top', items: TOP_CATALOG },
  { key: 'bottom', label: 'Bottom', items: BOTTOM_CATALOG },
  { key: 'footwear', label: 'Shoes', items: FOOTWEAR_CATALOG },
  { key: 'gloves', label: 'Gloves', items: GLOVES_CATALOG },
  { key: 'headwear', label: 'Hat', items: HEADWEAR_CATALOG },
  { key: 'facewear', label: 'Glasses', items: FACEWEAR_CATALOG },
  { key: 'neckwear', label: 'Neck', items: NECKWEAR_CATALOG },
  { key: 'waist', label: 'Belt', items: WAIST_CATALOG },
  { key: 'costume', label: 'Set', items: COSTUME_CATALOG },
];

const ACCESSORY_SLOTS: { key: AccessorySlot; label: string; items: CosmeticItemDef<any>[] }[] = [
  { key: 'back', label: 'Back', items: BACK_ACCESSORY_CATALOG },
  { key: 'shoulder', label: 'Shoulder', items: SHOULDER_ACCESSORY_CATALOG },
  { key: 'companion', label: 'Pet', items: COMPANION_CATALOG },
  { key: 'aura', label: 'Aura', items: AURA_CATALOG },
  { key: 'trail', label: 'Trail', items: TRAIL_CATALOG },
];

const COLOR_FIELDS: { key: ColorField; label: string }[] = [
  { key: 'skinTone', label: 'Skin' },
  { key: 'hairColor', label: 'Hair' },
  { key: 'eyeColor', label: 'Eyes' },
  { key: 'primaryColor', label: 'Primary' },
  { key: 'secondaryColor', label: 'Secondary' },
  { key: 'accentColor', label: 'Accent' },
];

function pickRandomUnlocked<T extends string>(items: CosmeticItemDef<T>[], ctx: PlayerUnlockContext): T {
  const unlocked = items.filter((i) => isCosmeticUnlocked(i, ctx));
  return unlocked[Math.floor(Math.random() * unlocked.length)]?.id ?? items[0].id;
}

function maskAccountKey(key?: string | null): string {
  if (!key) return 'Local Profile';
  if (key.length <= 10) return key;
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

export const CharacterCreatorModal: React.FC<CharacterCreatorModalProps> = ({
  open,
  mandatory = false,
  initialProfile,
  unlockContext,
  accountKey,
  saving = false,
  serverError = null,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<PlayerCustomizationProfile>(initialProfile);
  const [activeTab, setActiveTab] = useState<MainTab>('identity');
  const [outfitSlot, setOutfitSlot] = useState<OutfitSlot>('top');
  const [accessorySlot, setAccessorySlot] = useState<AccessorySlot>('back');
  const [colorField, setColorField] = useState<ColorField>('primaryColor');
  const [previewPose, setPreviewPose] = useState<'idle' | 'walk' | 'sprint'>('idle');
  const [localError, setLocalError] = useState<string | null>(null);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const modelRef = useRef<PlayerModel | null>(null);
  const draftRef = useRef<PlayerCustomizationProfile>(draft);
  const previewPoseRef = useRef<'idle' | 'walk' | 'sprint'>(previewPose);
  const cameraYawRef = useRef<number>(0.28);
  const cameraZoomRef = useRef<number>(4.25);
  const dragStateRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });

  draftRef.current = draft;
  previewPoseRef.current = previewPose;

  // Reset draft whenever modal opens
  useEffect(() => {
    if (open) {
      setDraft({
        ...initialProfile,
        colors: { ...initialProfile.colors },
        outfit: { ...initialProfile.outfit },
        accessories: { ...initialProfile.accessories },
      });
      setLocalError(null);
      cameraYawRef.current = 0.28;
      cameraZoomRef.current = 4.25;
      setPreviewPose('idle');
    }
  }, [open, initialProfile]);

  // Mount Three.js preview scene
  useEffect(() => {
    if (!open) return;
    const host = canvasHostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let rafId = 0;
    const scene = new THREE.Scene();

    const width = Math.max(180, host.clientWidth || 320);
    const height = Math.max(180, host.clientHeight || 320);
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
    camera.position.set(0, 1.4, cameraZoomRef.current);

    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = false;
      host.innerHTML = '';
      host.appendChild(renderer.domElement);
    } catch {
      return;
    }

    // Lighting
    const ambient = new THREE.AmbientLight(0xf8fafc, 0.92);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.15);
    keyLight.position.set(3.2, 5.2, 4.5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    rimLight.position.set(-3.5, 2.8, -3.5);
    scene.add(rimLight);
    const fillLight = new THREE.DirectionalLight(0x34d399, 0.35);
    fillLight.position.set(2.5, 1.2, -2.8);
    scene.add(fillLight);

    // Pedestal
    const pedGeom = new THREE.CylinderGeometry(0.95, 1.08, 0.16, 24);
    const pedMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.2 });
    const pedestal = new THREE.Mesh(pedGeom, pedMat);
    pedestal.position.set(0, -0.08, 0);
    scene.add(pedestal);

    const ringGeom = new THREE.RingGeometry(0.84, 0.93, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.55 });
    const ring = new THREE.Mesh(ringGeom, ringMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.set(0, 0.005, 0);
    scene.add(ring);

    const playerModel = new PlayerModel(scene, {
      nickname: undefined,
      role: unlockContext.role,
      customization: draftRef.current,
    });
    modelRef.current = playerModel;

    const resizeObserver = new ResizeObserver(() => {
      if (!renderer || !host) return;
      const w = Math.max(120, host.clientWidth);
      const h = Math.max(120, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(host);

    let lastTime = performance.now();
    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) * 0.001);
      lastTime = now;

      const yaw = cameraYawRef.current;
      const dist = cameraZoomRef.current;
      camera.position.set(Math.sin(yaw) * dist, 1.28, Math.cos(yaw) * dist);
      camera.lookAt(0, 0.96, 0);

      playerModel.updatePreview(dt, now, previewPoseRef.current);
      renderer?.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      playerModel.dispose();
      modelRef.current = null;
      pedGeom.dispose();
      pedMat.dispose();
      ringGeom.dispose();
      ringMat.dispose();
      renderer?.dispose();
      if (host.firstChild) host.innerHTML = '';
    };
  }, [open, unlockContext.role]);

  // Apply live customization updates to the 3D preview model
  useEffect(() => {
    if (!open || !modelRef.current) return;
    modelRef.current.applyCustomization(draft);
  }, [open, draft]);

  const nameValidation = useMemo(() => validateDisplayName(draft.displayName), [draft.displayName]);

  if (!open) return null;

  const updateColors = (patch: Partial<PlayerCustomizationColors>) => {
    setDraft((prev) => ({ ...prev, colors: { ...prev.colors, ...patch } }));
  };

  const updateOutfit = <K extends OutfitSlot>(slot: K, value: PlayerOutfitSelection[K]) => {
    setDraft((prev) => ({ ...prev, outfit: { ...prev.outfit, [slot]: value } }));
  };

  const updateAccessory = <K extends AccessorySlot>(slot: K, value: PlayerAccessorySelection[K]) => {
    setDraft((prev) => ({ ...prev, accessories: { ...prev.accessories, [slot]: value } }));
  };

  const applySkinPreset = (skinId: PlayerCustomizationProfile['skinId']) => {
    const def = SKIN_CATALOG.find((s) => s.id === skinId);
    if (!def || !isCosmeticUnlocked(def, unlockContext)) return;
    setDraft((prev) => ({
      ...prev,
      skinId: def.id,
      colors: {
        ...prev.colors,
        ...(def.colors || {}),
      },
    }));
  };

  const triggerPreviewEmote = (emote: EmoteId) => {
    setPreviewPose('idle');
    setDraft((prev) => ({ ...prev, defaultEmote: emote }));
    modelRef.current?.triggerEmote(emote);
  };

  const handleRandomize = () => {
    const skin = SKIN_CATALOG.filter((s) => isCosmeticUnlocked(s, unlockContext));
    const chosenSkin = skin[Math.floor(Math.random() * skin.length)] ?? SKIN_CATALOG[0];
    setDraft((prev) => ({
      ...prev,
      modelPreset: pickRandomUnlocked(MODEL_PRESET_CATALOG, unlockContext),
      skinId: chosenSkin.id,
      faceId: pickRandomUnlocked(FACE_CATALOG, unlockContext),
      eyeStyle: pickRandomUnlocked(EYE_STYLE_CATALOG, unlockContext),
      hairStyle: pickRandomUnlocked(HAIR_STYLE_CATALOG, unlockContext),
      colors: {
        skinTone: SKIN_TONE_PRESETS[Math.floor(Math.random() * 7)].hex,
        hairColor: PALETTE_SWATCHES[Math.floor(Math.random() * PALETTE_SWATCHES.length)],
        eyeColor: PALETTE_SWATCHES[Math.floor(Math.random() * PALETTE_SWATCHES.length)],
        primaryColor: chosenSkin.colors?.primaryColor ?? PALETTE_SWATCHES[Math.floor(Math.random() * PALETTE_SWATCHES.length)],
        secondaryColor: chosenSkin.colors?.secondaryColor ?? '#1e293b',
        accentColor: chosenSkin.colors?.accentColor ?? '#f59e0b',
      },
      outfit: {
        top: pickRandomUnlocked(TOP_CATALOG, unlockContext),
        bottom: pickRandomUnlocked(BOTTOM_CATALOG, unlockContext),
        footwear: pickRandomUnlocked(FOOTWEAR_CATALOG, unlockContext),
        gloves: Math.random() < 0.5 ? 'none' : pickRandomUnlocked(GLOVES_CATALOG, unlockContext),
        headwear: Math.random() < 0.4 ? 'none' : pickRandomUnlocked(HEADWEAR_CATALOG, unlockContext),
        facewear: Math.random() < 0.55 ? 'none' : pickRandomUnlocked(FACEWEAR_CATALOG, unlockContext),
        neckwear: Math.random() < 0.5 ? 'none' : pickRandomUnlocked(NECKWEAR_CATALOG, unlockContext),
        waist: Math.random() < 0.35 ? 'none' : pickRandomUnlocked(WAIST_CATALOG, unlockContext),
        costume: 'none',
      },
      accessories: {
        back: Math.random() < 0.45 ? 'none' : pickRandomUnlocked(BACK_ACCESSORY_CATALOG, unlockContext),
        shoulder: Math.random() < 0.65 ? 'none' : pickRandomUnlocked(SHOULDER_ACCESSORY_CATALOG, unlockContext),
        companion: Math.random() < 0.55 ? 'none' : pickRandomUnlocked(COMPANION_CATALOG, unlockContext),
        aura: Math.random() < 0.6 ? 'none' : pickRandomUnlocked(AURA_CATALOG, unlockContext),
        trail: Math.random() < 0.6 ? 'none' : pickRandomUnlocked(TRAIL_CATALOG, unlockContext),
      },
      idleStyle: pickRandomUnlocked(IDLE_STYLE_CATALOG, unlockContext),
      defaultEmote: pickRandomUnlocked(EMOTE_CATALOG, unlockContext),
    }));
  };

  const handleReset = () => {
    const def = createDefaultCustomization(draft.displayName || 'Explorer', unlockContext.role);
    setDraft(def);
    setLocalError(null);
    modelRef.current?.triggerEmote('');
  };

  const handleSave = () => {
    const check = validateDisplayName(draft.displayName);
    if (!check.ok) {
      setLocalError(check.reason);
      return;
    }
    setLocalError(null);
    onSave({
      ...draft,
      displayName: check.value,
      updatedAt: Date.now(),
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStateRef.current = { active: true, lastX: e.clientX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active) return;
    const dx = e.clientX - dragStateRef.current.lastX;
    dragStateRef.current.lastX = e.clientX;
    cameraYawRef.current -= dx * 0.014;
  };
  const handlePointerUp = () => {
    dragStateRef.current.active = false;
  };

  const activeError = serverError || localError || (!nameValidation.ok && draft.displayName.length > 0 ? nameValidation.reason : null);
  const currentOutfitConfig = OUTFIT_SLOTS.find((s) => s.key === outfitSlot) ?? OUTFIT_SLOTS[0];
  const currentAccConfig = ACCESSORY_SLOTS.find((s) => s.key === accessorySlot) ?? ACCESSORY_SLOTS[0];

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-1.5 sm:p-3 landscape:p-2"
      style={{
        paddingTop: 'max(0.375rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.375rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.375rem, env(safe-area-inset-right))',
      }}
    >
      <div className="w-full max-w-5xl h-full max-h-[96dvh] bg-stone-900/95 border border-stone-700/80 rounded-xl shadow-2xl flex flex-col overflow-hidden text-stone-100">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-stone-800 bg-stone-950/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
              <h2 className="text-sm sm:text-base font-bold tracking-wide text-white truncate">
                {mandatory ? 'Create Your Character' : 'Character Studio'}
              </h2>
            </div>
            {mandatory && (
              <p className="text-[10px] sm:text-xs text-amber-300/90 truncate">
                First-time setup — save your display name &amp; look to enter the global world.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-800/90 border border-stone-700 text-[10px] font-mono text-stone-300">
              <Shield className="w-3 h-3 text-sky-400" />
              ID {maskAccountKey(accountKey)}
            </span>
            {!mandatory && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 transition-colors cursor-pointer"
                aria-label="Close Character Studio"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Body: stacked on mobile portrait, side-by-side on landscape & desktop */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row landscape:flex-row overflow-hidden">
          {/* Left: 3D Preview */}
          <div className="shrink-0 md:w-[40%] landscape:w-[36%] h-[34dvh] md:h-auto landscape:h-auto relative flex flex-col bg-gradient-to-b from-slate-900 via-stone-900 to-emerald-950/40 border-b md:border-b-0 md:border-r landscape:border-b-0 landscape:border-r border-stone-800">
            <div
              ref={canvasHostRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="flex-1 min-h-0 w-full cursor-grab active:cursor-grabbing select-none touch-none"
            />
            <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none">
              <span className="px-2 py-0.5 rounded bg-stone-950/75 border border-stone-700/70 text-[10px] text-stone-300 font-mono">
                Drag to rotate
              </span>
              <span className="px-2 py-0.5 rounded bg-stone-950/75 border border-emerald-700/60 text-[10px] text-emerald-300 font-mono">
                Lv {unlockContext.level}
              </span>
            </div>

            {/* Preview Controls */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 bg-stone-950/70 border-t border-stone-800/80">
              <div className="flex items-center gap-1">
                {(['idle', 'walk', 'sprint'] as const).map((pose) => (
                  <button
                    key={pose}
                    type="button"
                    onClick={() => {
                      setPreviewPose(pose);
                      modelRef.current?.triggerEmote('');
                    }}
                    className={`px-2 py-1 rounded text-[10px] font-semibold uppercase tracking-wide cursor-pointer ${
                      previewPose === pose
                        ? 'bg-emerald-600 text-white'
                        : 'bg-stone-800 text-stone-300 hover:bg-stone-700'
                    }`}
                  >
                    {pose}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => { cameraZoomRef.current = Math.max(2.9, cameraZoomRef.current - 0.4); }}
                  className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => { cameraZoomRef.current = Math.min(6.4, cameraZoomRef.current + 0.4); }}
                  className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => { cameraYawRef.current += Math.PI; }}
                  className="px-1.5 py-1 rounded bg-stone-800 hover:bg-stone-700 text-[10px] font-semibold text-stone-200 cursor-pointer"
                >
                  Flip
                </button>
              </div>
            </div>
          </div>

          {/* Right: Customization Controls */}
          <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
            {/* Display Name Row */}
            <div className="shrink-0 px-3 py-2 border-b border-stone-800 bg-stone-900/80">
              <div className="flex items-center gap-2">
                <label htmlFor="char-display-name" className="text-[10px] uppercase tracking-wider text-stone-400 font-bold shrink-0">
                  Name
                </label>
                <input
                  id="char-display-name"
                  type="text"
                  maxLength={18}
                  value={draft.displayName}
                  onChange={(e) => {
                    setLocalError(null);
                    setDraft((prev) => ({ ...prev, displayName: e.target.value }));
                  }}
                  placeholder="Enter display name (2–18 chars)"
                  className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-stone-950 border border-stone-700 text-xs sm:text-sm font-semibold text-white focus:outline-none focus:border-emerald-500"
                />
                <span className="text-[10px] font-mono text-stone-500 shrink-0">
                  {draft.displayName.length}/18
                </span>
              </div>
              {activeError && (
                <p className="mt-1 text-[10px] sm:text-xs text-rose-400 font-medium">{activeError}</p>
              )}
            </div>

            {/* Category Tabs */}
            <div className="shrink-0 flex items-center gap-1 px-2 py-1.5 border-b border-stone-800 bg-stone-950/60 overflow-x-auto no-scrollbar">
              {[
                { id: 'identity' as MainTab, label: 'Identity', icon: User },
                { id: 'face_hair' as MainTab, label: 'Face & Hair', icon: Smile },
                { id: 'outfit' as MainTab, label: 'Outfit', icon: Shirt },
                { id: 'accessories' as MainTab, label: 'Gear & FX', icon: Sparkles },
                { id: 'motion' as MainTab, label: 'Motion', icon: Palette },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white shadow'
                        : 'bg-stone-800/80 text-stone-300 hover:bg-stone-700'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Tab Panel */}
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-3 space-y-3">
              {activeTab === 'identity' && (
                <>
                  {/* Model Presets */}
                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">
                      Body Preset (Cosmetic Only)
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {MODEL_PRESET_CATALOG.map((item) => {
                        const selected = draft.modelPreset === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setDraft((p) => ({ ...p, modelPreset: item.id }))}
                            className={`px-2 py-1.5 rounded-lg border text-left text-[11px] font-semibold cursor-pointer transition-colors ${
                              selected
                                ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                                : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:border-stone-500'
                            }`}
                          >
                            {item.name}
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Colors */}
                  <section className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400">Colors</h3>
                      <div className="flex flex-wrap gap-1">
                        {COLOR_FIELDS.map((cf) => (
                          <button
                            key={cf.key}
                            type="button"
                            onClick={() => setColorField(cf.key)}
                            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                              colorField === cf.key
                                ? 'border-sky-400 bg-sky-950/70 text-white'
                                : 'border-stone-700 bg-stone-800/70 text-stone-300'
                            }`}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-sm border border-white/30"
                              style={{ backgroundColor: draft.colors[cf.key] }}
                            />
                            {cf.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="color"
                        value={draft.colors[colorField]}
                        onChange={(e) => updateColors({ [colorField]: e.target.value })}
                        className="w-9 h-7 rounded cursor-pointer border border-stone-600 bg-stone-950"
                        aria-label={`Pick ${colorField}`}
                      />
                      <div className="flex flex-wrap gap-1 flex-1 min-w-0">
                        {(colorField === 'skinTone' ? SKIN_TONE_PRESETS.map((s) => s.hex) : PALETTE_SWATCHES).map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => updateColors({ [colorField]: hex })}
                            className={`w-6 h-6 rounded border cursor-pointer ${
                              draft.colors[colorField].toLowerCase() === hex.toLowerCase()
                                ? 'border-white scale-110'
                                : 'border-stone-700 hover:border-stone-400'
                            }`}
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                      </div>
                    </div>
                  </section>

                  {/* Skin Presets */}
                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">
                      Original Skins ({SKIN_CATALOG.length})
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {SKIN_CATALOG.map((skin) => {
                        const unlocked = isCosmeticUnlocked(skin, unlockContext);
                        const selected = draft.skinId === skin.id;
                        return (
                          <button
                            key={skin.id}
                            type="button"
                            disabled={!unlocked}
                            onClick={() => applySkinPreset(skin.id)}
                            className={`p-2 rounded-lg border text-left transition-colors ${
                              selected
                                ? 'border-emerald-400 bg-emerald-950/60'
                                : unlocked
                                ? 'border-stone-700 bg-stone-800/60 hover:border-stone-500 cursor-pointer'
                                : 'border-stone-800 bg-stone-900/60 opacity-55 cursor-not-allowed'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-bold text-white truncate">{skin.name}</span>
                              {selected ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : !unlocked ? (
                                <Lock className="w-3 h-3 text-stone-400 shrink-0" />
                              ) : null}
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-1">
                              <div className="flex items-center gap-1">
                                <span className="w-2.5 h-2.5 rounded-sm border border-white/20" style={{ backgroundColor: skin.colors?.primaryColor }} />
                                <span className="w-2.5 h-2.5 rounded-sm border border-white/20" style={{ backgroundColor: skin.colors?.secondaryColor }} />
                                <span className="w-2.5 h-2.5 rounded-sm border border-white/20" style={{ backgroundColor: skin.colors?.accentColor }} />
                              </div>
                              <span className={`px-1 rounded text-[9px] uppercase font-bold border ${RARITY_COLORS[skin.rarity]}`}>
                                {skin.rarity}
                              </span>
                            </div>
                            {!unlocked && (
                              <p className="mt-1 text-[9px] text-amber-300/80 truncate">{skin.unlockHint}</p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </>
              )}

              {activeTab === 'face_hair' && (
                <>
                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">Face Expression</h3>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                      {FACE_CATALOG.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setDraft((p) => ({ ...p, faceId: item.id }))}
                          className={`px-2 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            draft.faceId === item.id
                              ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                              : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:border-stone-500'
                          }`}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">Eye Style</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                      {EYE_STYLE_CATALOG.map((item) => {
                        const unlocked = isCosmeticUnlocked(item, unlockContext);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={!unlocked}
                            onClick={() => setDraft((p) => ({ ...p, eyeStyle: item.id }))}
                            className={`px-2 py-2 rounded-lg border text-[11px] font-semibold flex flex-col items-start gap-0.5 ${
                              draft.eyeStyle === item.id
                                ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                                : unlocked
                                ? 'border-stone-700 bg-stone-800/60 text-stone-300 hover:border-stone-500 cursor-pointer'
                                : 'border-stone-800 bg-stone-900/60 text-stone-500 opacity-60 cursor-not-allowed'
                            }`}
                          >
                            <span className="flex items-center gap-1">{item.name}{!unlocked && <Lock className="w-3 h-3" />}</span>
                            {!unlocked && <span className="text-[9px] text-amber-300/80">{item.unlockHint}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">Hair Style</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {HAIR_STYLE_CATALOG.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setDraft((p) => ({ ...p, hairStyle: item.id }))}
                          className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            draft.hairStyle === item.id
                              ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                              : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:border-stone-500'
                          }`}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              )}

              {activeTab === 'outfit' && (
                <>
                  <div className="flex flex-wrap gap-1">
                    {OUTFIT_SLOTS.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setOutfitSlot(s.key)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          outfitSlot === s.key
                            ? 'border-sky-400 bg-sky-950/70 text-sky-200'
                            : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:bg-stone-700'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {currentOutfitConfig.items.map((item) => {
                      const unlocked = isCosmeticUnlocked(item, unlockContext);
                      const selected = draft.outfit[outfitSlot] === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!unlocked}
                          onClick={() => updateOutfit(outfitSlot, item.id)}
                          className={`p-2 rounded-lg border text-left transition-colors ${
                            selected
                              ? 'border-emerald-400 bg-emerald-950/60'
                              : unlocked
                              ? 'border-stone-700 bg-stone-800/60 hover:border-stone-500 cursor-pointer'
                              : 'border-stone-800 bg-stone-900/60 opacity-55 cursor-not-allowed'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold text-white truncate">{item.name}</span>
                            {selected ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : !unlocked ? (
                              <Lock className="w-3 h-3 text-stone-400 shrink-0" />
                            ) : null}
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-1">
                            <span className={`px-1 rounded text-[9px] uppercase font-bold border ${RARITY_COLORS[item.rarity]}`}>
                              {item.rarity}
                            </span>
                            {!unlocked && <span className="text-[9px] text-amber-300/80 truncate">{item.unlockHint}</span>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {activeTab === 'accessories' && (
                <>
                  <div className="flex flex-wrap gap-1">
                    {ACCESSORY_SLOTS.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => setAccessorySlot(s.key)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          accessorySlot === s.key
                            ? 'border-sky-400 bg-sky-950/70 text-sky-200'
                            : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:bg-stone-700'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {currentAccConfig.items.map((item) => {
                      const unlocked = isCosmeticUnlocked(item, unlockContext);
                      const selected = draft.accessories[accessorySlot] === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!unlocked}
                          onClick={() => updateAccessory(accessorySlot, item.id)}
                          className={`p-2 rounded-lg border text-left transition-colors ${
                            selected
                              ? 'border-emerald-400 bg-emerald-950/60'
                              : unlocked
                              ? 'border-stone-700 bg-stone-800/60 hover:border-stone-500 cursor-pointer'
                              : 'border-stone-800 bg-stone-900/60 opacity-55 cursor-not-allowed'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold text-white truncate">{item.name}</span>
                            {selected ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : !unlocked ? (
                              <Lock className="w-3 h-3 text-stone-400 shrink-0" />
                            ) : null}
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-1">
                            <span className={`px-1 rounded text-[9px] uppercase font-bold border ${RARITY_COLORS[item.rarity]}`}>
                              {item.rarity}
                            </span>
                            {!unlocked && <span className="text-[9px] text-amber-300/80 truncate">{item.unlockHint}</span>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {activeTab === 'motion' && (
                <>
                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">Idle Stance</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {IDLE_STYLE_CATALOG.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setDraft((p) => ({ ...p, idleStyle: item.id }));
                            setPreviewPose('idle');
                            modelRef.current?.triggerEmote('');
                          }}
                          className={`px-2.5 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                            draft.idleStyle === item.id
                              ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                              : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:border-stone-500'
                          }`}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1.5">
                      Emotes (Tap to Preview &amp; Set Default [K])
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {EMOTE_CATALOG.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => triggerPreviewEmote(item.id)}
                          className={`px-3 py-2 rounded-lg border text-left text-[11px] font-bold cursor-pointer flex items-center justify-between ${
                            draft.defaultEmote === item.id
                              ? 'border-emerald-400 bg-emerald-950/70 text-emerald-200'
                              : 'border-stone-700 bg-stone-800/60 text-stone-300 hover:border-stone-500'
                          }`}
                        >
                          <span>{item.name}</span>
                          {draft.defaultEmote === item.id && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-stone-800 bg-stone-950/85">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRandomize}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Random</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            {!mandatory && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-bold cursor-pointer"
              >
                Back
              </button>
            )}
            <button
              type="button"
              disabled={saving || !nameValidation.ok}
              onClick={handleSave}
              className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-stone-700 disabled:text-stone-400 text-white text-xs sm:text-sm font-bold shadow cursor-pointer disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Saving…' : mandatory ? 'Save & Enter World' : 'Save Look'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
