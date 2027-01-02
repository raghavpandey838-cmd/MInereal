/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Sliders, RotateCcw, Sparkles, Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import {
  DeviceCapabilities,
  GRAPHICS_PRESET_META,
  GRAPHICS_PRESET_ORDER,
  GraphicsAdvancedOverrides,
  GraphicsPresetId,
  GraphicsRecommendation,
  ParticleQualityLevel,
  SavedGraphicsPreferences,
  ShadowQualityLevel,
  TextureFilteringMode,
  resolveGraphicsConfig,
} from '../game/graphicsManager';

interface GraphicsSelectModalProps {
  mode: 'prejoin' | 'edit';
  prefs: SavedGraphicsPreferences;
  recommendation: GraphicsRecommendation;
  capabilities: DeviceCapabilities;
  onSelectPreset: (preset: GraphicsPresetId) => void;
  onUpdateOverrides: (patch: Partial<GraphicsAdvancedOverrides>) => void;
  onResetToRecommended: () => void;
  onConfirm: () => void;
  onCancel?: () => void;
}

const SHADOW_OPTIONS: { id: ShadowQualityLevel; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

const FILTER_OPTIONS: { id: TextureFilteringMode; label: string }[] = [
  { id: 'nearest', label: 'Nearest' },
  { id: 'mipmapped', label: 'Mipmap' },
  { id: 'aniso_low', label: 'Aniso 4x' },
  { id: 'aniso_high', label: 'Aniso 8x' },
];

const PARTICLE_OPTIONS: { id: ParticleQualityLevel; label: string }[] = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'reduced', label: 'Reduced' },
  { id: 'normal', label: 'Normal' },
  { id: 'full', label: 'Full' },
];

export const GraphicsSelectModal: React.FC<GraphicsSelectModalProps> = ({
  mode,
  prefs,
  recommendation,
  capabilities,
  onSelectPreset,
  onUpdateOverrides,
  onResetToRecommended,
  onConfirm,
  onCancel,
}) => {
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const resolved = React.useMemo(
    () => resolveGraphicsConfig(prefs.selectedPreset, prefs.overrides, capabilities),
    [prefs.selectedPreset, prefs.overrides, capabilities]
  );

  const recMeta = GRAPHICS_PRESET_META[recommendation.preset];
  const hasCustomOverrides = Object.keys(prefs.overrides).length > 0;
  const maxDprSlider = capabilities.isSoftwareGl
    ? 1.0
    : Math.min(2.0, Math.max(1.0, Math.round(capabilities.devicePixelRatio * 20) / 20));

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:p-4 overflow-y-auto"
      onClick={(e) => {
        e.stopPropagation();
        if (mode === 'edit' && onCancel) onCancel();
      }}
    >
      <div
        className="w-full max-w-xl max-h-[94dvh] overflow-y-auto bg-stone-900 border-4 border-stone-700 rounded-lg shadow-2xl p-4 sm:p-6 text-white my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-3 border-b border-stone-800 pb-3">
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold tracking-wider text-emerald-400 uppercase flex items-center gap-2">
              <Sparkles className="w-5 h-5 shrink-0" />
              {mode === 'prejoin' ? 'Choose Graphics Quality' : 'Graphics Quality'}
            </h2>
            <p className="text-xs text-stone-300 mt-1">
              Recommended for your device:{' '}
              <span className="font-extrabold text-amber-300">{recMeta.label}</span>
            </p>
            <p className="text-[11px] text-stone-400 mt-0.5">{recommendation.reason}</p>
          </div>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close graphics selector"
              className="p-2 rounded bg-stone-800 hover:bg-stone-700 text-stone-300 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {capabilities.isSoftwareGl && (
          <div className="mb-3 rounded border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-[11px] text-amber-200">
            Software rendering is active on this browser. Shadows, HDR bloom, and supersampling are safely disabled to prevent stalls.
          </div>
        )}

        {/* 4 Primary Preset Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-4">
          {GRAPHICS_PRESET_ORDER.map((id) => {
            const meta = GRAPHICS_PRESET_META[id];
            const isSelected = prefs.selectedPreset === id;
            const isRec = recommendation.preset === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectPreset(id)}
                className={`relative p-3 rounded-md border-2 text-left transition-colors cursor-pointer min-h-[96px] ${
                  isSelected
                    ? 'border-emerald-400 bg-emerald-950/50 text-white'
                    : 'border-stone-700 bg-stone-800/80 text-stone-200 hover:border-stone-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-sm font-extrabold tracking-widest uppercase flex items-center gap-1.5">
                    {meta.label}
                    {isSelected && <Check className="w-4 h-4 text-emerald-400" />}
                  </span>
                  {isRec && (
                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200">
                      Recommended
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-stone-300 leading-snug mb-1.5">{meta.shortDesc}</p>
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-stone-400">
                  {meta.highlights.map((h) => (
                    <span key={h}>• {h}</span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>

        {/* Advanced Overrides Accordion */}
        <div className="border border-stone-700 rounded-md bg-stone-950/50 mb-4">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-stone-200 hover:text-white cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-sky-400" />
              Advanced Settings
              {hasCustomOverrides && (
                <span className="text-[10px] normal-case text-sky-300 font-semibold">(Customized)</span>
              )}
            </span>
            {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showAdvanced && (
            <div className="px-3 pb-3 pt-2 border-t border-stone-800 space-y-3 text-xs">
              {/* Render Distance */}
              <div>
                <div className="flex justify-between font-bold text-stone-200 mb-1">
                  <span>Render Distance</span>
                  <span>{resolved.renderDistance} chunks</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={6}
                  step={1}
                  value={resolved.renderDistance}
                  onChange={(e) => onUpdateOverrides({ renderDistance: parseInt(e.target.value, 10) })}
                  className="w-full accent-emerald-500"
                />
              </div>

              {/* Resolution Scale */}
              <div>
                <div className="flex justify-between font-bold text-stone-200 mb-1">
                  <span>Resolution Scale</span>
                  <span>{Math.round(resolved.resolutionScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.65}
                  max={maxDprSlider}
                  step={0.05}
                  disabled={capabilities.isSoftwareGl}
                  value={resolved.resolutionScale}
                  onChange={(e) => onUpdateOverrides({ resolutionScale: parseFloat(e.target.value) })}
                  className="w-full accent-emerald-500 disabled:opacity-40"
                />
              </div>

              {/* Shadow Quality */}
              <div>
                <label className="font-bold text-stone-200 block mb-1">Shadow Quality</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {SHADOW_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={capabilities.isSoftwareGl && opt.id !== 'off'}
                      onClick={() => onUpdateOverrides({ shadowQuality: opt.id })}
                      className={`min-h-[36px] px-2 rounded border text-[11px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        resolved.shadowQuality === opt.id
                          ? 'border-emerald-400 bg-emerald-950/60 text-white'
                          : 'border-stone-700 bg-stone-800 text-stone-300 hover:border-stone-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Texture Filtering */}
              <div>
                <label className="font-bold text-stone-200 block mb-1">Texture Filtering</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {FILTER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={
                        (opt.id === 'aniso_low' || opt.id === 'aniso_high') &&
                        (capabilities.isSoftwareGl || capabilities.maxAnisotropy < 2)
                      }
                      onClick={() => onUpdateOverrides({ textureFiltering: opt.id })}
                      className={`min-h-[36px] px-2 rounded border text-[11px] font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        resolved.textureFiltering === opt.id
                          ? 'border-emerald-400 bg-emerald-950/60 text-white'
                          : 'border-stone-700 bg-stone-800 text-stone-300 hover:border-stone-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Particle Quality */}
              <div>
                <label className="font-bold text-stone-200 block mb-1">Particles</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {PARTICLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateOverrides({ particleQuality: opt.id })}
                      className={`min-h-[36px] px-2 rounded border text-[11px] font-bold cursor-pointer ${
                        resolved.particleQuality === opt.id
                          ? 'border-emerald-400 bg-emerald-950/60 text-white'
                          : 'border-stone-700 bg-stone-800 text-stone-300 hover:border-stone-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                {[
                  { key: 'ambientEffects' as const, label: 'Ambient FX', val: resolved.ambientEffects, disabled: false },
                  { key: 'fogEnabled' as const, label: 'Distance Fog', val: resolved.fogEnabled, disabled: false },
                  { key: 'weatherEffects' as const, label: 'Weather FX', val: resolved.weatherEffects, disabled: false },
                  { key: 'cloudsEnabled' as const, label: 'Clouds', val: resolved.cloudsEnabled, disabled: false },
                  { key: 'bloomEnabled' as const, label: 'HDR Glow', val: resolved.bloomEnabled, disabled: capabilities.isSoftwareGl },
                ].map((item) => (
                  <label
                    key={item.key}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded border border-stone-700 bg-stone-800/80 ${
                      item.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer hover:border-stone-500'
                    }`}
                  >
                    <span className="text-[11px] font-semibold text-stone-200">{item.label}</span>
                    <input
                      type="checkbox"
                      disabled={item.disabled}
                      checked={item.val}
                      onChange={(e) => onUpdateOverrides({ [item.key]: e.target.checked })}
                      className="w-4 h-4 accent-emerald-500"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2">
          <button
            type="button"
            onClick={onResetToRecommended}
            className="min-h-[42px] px-3 py-2 rounded border border-stone-600 bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Recommended
          </button>

          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[44px] px-5 py-2.5 rounded border-2 border-emerald-400 bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-sm font-extrabold uppercase tracking-wider shadow-lg cursor-pointer"
          >
            {mode === 'prejoin' ? 'Confirm & Join World' : 'Apply & Done'}
          </button>
        </div>

        <p className="text-[10px] text-stone-400 text-center mt-2.5">
          Saved locally on this device. You can change graphics anytime in Settings.
        </p>
      </div>
    </div>
  );
};
