/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { X, Sun, Moon, RotateCcw, ChevronDown, ChevronUp, Sliders } from 'lucide-react';
import { GameSettings, WeatherType, FlightConfig, BuildConfig } from '../game/types';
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
  normalizePresetId,
  resolveGraphicsConfig,
} from '../game/graphicsManager';

interface SettingsModalProps {
  settings: GameSettings;
  onUpdateSettings: (newSettings: Partial<GameSettings>) => void;
  graphicsPrefs?: SavedGraphicsPreferences;
  graphicsRecommendation?: GraphicsRecommendation;
  deviceCapabilities?: DeviceCapabilities;
  onSelectGraphicsPreset?: (preset: GraphicsPresetId) => void;
  onUpdateGraphicsOverrides?: (patch: Partial<GraphicsAdvancedOverrides>) => void;
  onResetGraphics?: () => void;
  flightConfig?: FlightConfig;
  onUpdateFlightConfig?: (patch: Partial<FlightConfig>) => void;
  buildConfig?: BuildConfig;
  onUpdateBuildConfig?: (patch: Partial<BuildConfig>) => void;
  onClose: () => void;
  onSetTime: (t: number) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onUpdateSettings,
  graphicsPrefs,
  graphicsRecommendation,
  deviceCapabilities,
  onSelectGraphicsPreset,
  onUpdateGraphicsOverrides,
  onResetGraphics,
  flightConfig,
  onUpdateFlightConfig,
  buildConfig,
  onUpdateBuildConfig,
  onClose,
  onSetTime,
}) => {
  const [showAdvancedGraphics, setShowAdvancedGraphics] = React.useState(false);
  const activePreset = graphicsPrefs
    ? graphicsPrefs.selectedPreset
    : normalizePresetId(settings.graphicsPreset, 'medium');
  const resolved = React.useMemo(
    () =>
      resolveGraphicsConfig(
        activePreset,
        graphicsPrefs?.overrides,
        deviceCapabilities
      ),
    [activePreset, graphicsPrefs?.overrides, deviceCapabilities]
  );
  const isSwGl = Boolean(deviceCapabilities?.isSoftwareGl);
  const maxDprSlider = isSwGl
    ? 1.0
    : Math.min(2.0, Math.max(1.0, Math.round((deviceCapabilities?.devicePixelRatio || 1) * 20) / 20));
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:p-4 pointer-events-auto"
      onClick={onClose}
    >
      <div
        className="w-[440px] max-w-full sm:max-w-[96vw] max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto bg-stone-900 border-2 border-stone-700 rounded-lg shadow-2xl p-3.5 sm:p-5 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center gap-2 mb-3 sm:mb-4 border-b border-stone-800 pb-2">
          <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-stone-100">World, Flight & Graphics Settings</h2>
          <button
            onClick={onClose}
            className="p-2 sm:p-1 hover:bg-stone-800 rounded cursor-pointer shrink-0"
            aria-label="Close settings"
          >
            <X className="w-5 h-5 text-stone-400" />
          </button>
        </div>

        <div className="space-y-3.5 sm:space-y-4 text-xs">
          {/* Day / Night Control */}
          <div>
            <label className="text-stone-300 font-bold block mb-1.5 uppercase">Celestial Time</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {[
                { label: 'Sunrise', time: 0.25, icon: <Sun className="w-3.5 h-3.5 text-amber-400" /> },
                { label: 'Noon', time: 0.5, icon: <Sun className="w-3.5 h-3.5 text-yellow-300" /> },
                { label: 'Sunset', time: 0.75, icon: <Sun className="w-3.5 h-3.5 text-orange-500" /> },
                { label: 'Night', time: 0.0, icon: <Moon className="w-3.5 h-3.5 text-blue-300" /> },
              ].map((item) => (
                <button
                  key={item.label}
                  onClick={() => onSetTime(item.time)}
                  className="p-1.5 bg-stone-800 border border-stone-700 rounded flex flex-col items-center gap-1 hover:border-emerald-400 cursor-pointer"
                >
                  {item.icon}
                  <span className="text-[10px]">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Weather Selector */}
          <div>
            <label className="text-stone-300 font-bold block mb-1.5 uppercase">Weather System</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(['clear', 'rain', 'thunder', 'snow'] as WeatherType[]).map((w) => (
                <button
                  key={w}
                  onClick={() => onUpdateSettings({ weather: w })}
                  className={`p-1.5 border rounded uppercase text-[10px] font-bold cursor-pointer ${
                    settings.weather === w
                      ? 'border-emerald-400 bg-emerald-950/60 text-white'
                      : 'border-stone-700 bg-stone-800 text-stone-400 hover:border-stone-500'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          {/* Graphics Preset */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <label className="text-stone-300 font-bold uppercase">Graphics Quality</label>
              <div className="flex items-center gap-2">
                {graphicsRecommendation && (
                  <span className="text-[10px] text-amber-300 font-semibold">
                    Rec: {GRAPHICS_PRESET_META[graphicsRecommendation.preset].label}
                  </span>
                )}
                {onResetGraphics && (
                  <button
                    type="button"
                    onClick={onResetGraphics}
                    className="text-[10px] text-sky-300 hover:text-sky-200 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {GRAPHICS_PRESET_ORDER.map((preset) => {
                const isActive = activePreset === preset;
                const isRec = graphicsRecommendation?.preset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      if (onSelectGraphicsPreset) onSelectGraphicsPreset(preset);
                      else onUpdateSettings({ graphicsPreset: preset });
                    }}
                    className={`min-h-[38px] p-1.5 border rounded uppercase text-[10px] font-bold cursor-pointer flex flex-col items-center justify-center ${
                      isActive
                        ? 'border-emerald-400 bg-emerald-950/60 text-white'
                        : 'border-stone-700 bg-stone-800 text-stone-300 hover:border-stone-500'
                    }`}
                  >
                    <span>{GRAPHICS_PRESET_META[preset].label}</span>
                    {isRec && <span className="text-[8px] text-amber-300 leading-none mt-0.5">REC</span>}
                  </button>
                );
              })}
            </div>

            {onUpdateGraphicsOverrides && (
              <div className="border border-stone-700 rounded bg-stone-950/50">
                <button
                  type="button"
                  onClick={() => setShowAdvancedGraphics((v) => !v)}
                  className="w-full px-2.5 py-2 flex items-center justify-between text-[11px] font-bold uppercase text-stone-300 hover:text-white cursor-pointer"
                >
                  <span className="flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-sky-400" />
                    Advanced Graphics
                  </span>
                  {showAdvancedGraphics ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showAdvancedGraphics && (
                  <div className="px-2.5 pb-2.5 pt-2 border-t border-stone-800 space-y-2.5 text-[11px]">
                    <div>
                      <div className="flex justify-between text-stone-300 font-semibold mb-1">
                        <span>Resolution Scale</span>
                        <span>{Math.round(resolved.resolutionScale * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.65}
                        max={maxDprSlider}
                        step={0.05}
                        disabled={isSwGl}
                        value={resolved.resolutionScale}
                        onChange={(e) => onUpdateGraphicsOverrides({ resolutionScale: parseFloat(e.target.value) })}
                        className="w-full accent-emerald-500 disabled:opacity-40"
                      />
                    </div>

                    <div>
                      <span className="text-stone-300 font-semibold block mb-1">Shadows</span>
                      <div className="grid grid-cols-4 gap-1">
                        {(['off', 'low', 'medium', 'high'] as ShadowQualityLevel[]).map((sq) => (
                          <button
                            key={sq}
                            type="button"
                            disabled={isSwGl && sq !== 'off'}
                            onClick={() => onUpdateGraphicsOverrides({ shadowQuality: sq })}
                            className={`min-h-[30px] rounded border uppercase text-[10px] font-bold cursor-pointer disabled:opacity-40 ${
                              resolved.shadowQuality === sq
                                ? 'border-emerald-400 bg-emerald-950/60 text-white'
                                : 'border-stone-700 bg-stone-800 text-stone-300'
                            }`}
                          >
                            {sq}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="text-stone-300 font-semibold block mb-1">Texture Filtering</span>
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'nearest', label: 'Near' },
                            { id: 'mipmapped', label: 'Mip' },
                            { id: 'aniso_low', label: '4x' },
                            { id: 'aniso_high', label: '8x' },
                          ] as { id: TextureFilteringMode; label: string }[]
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            disabled={
                              (f.id === 'aniso_low' || f.id === 'aniso_high') &&
                              (isSwGl || (deviceCapabilities?.maxAnisotropy ?? 1) < 2)
                            }
                            onClick={() => onUpdateGraphicsOverrides({ textureFiltering: f.id })}
                            className={`min-h-[30px] rounded border text-[10px] font-bold cursor-pointer disabled:opacity-40 ${
                              resolved.textureFiltering === f.id
                                ? 'border-emerald-400 bg-emerald-950/60 text-white'
                                : 'border-stone-700 bg-stone-800 text-stone-300'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="text-stone-300 font-semibold block mb-1">Particles</span>
                      <div className="grid grid-cols-4 gap-1">
                        {(['minimal', 'reduced', 'normal', 'full'] as ParticleQualityLevel[]).map((pq) => (
                          <button
                            key={pq}
                            type="button"
                            onClick={() => onUpdateGraphicsOverrides({ particleQuality: pq })}
                            className={`min-h-[30px] rounded border capitalize text-[10px] font-bold cursor-pointer ${
                              resolved.particleQuality === pq
                                ? 'border-emerald-400 bg-emerald-950/60 text-white'
                                : 'border-stone-700 bg-stone-800 text-stone-300'
                            }`}
                          >
                            {pq}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 pt-1">
                      {[
                        { key: 'ambientEffects' as const, label: 'Ambient FX', val: resolved.ambientEffects, disabled: false },
                        { key: 'fogEnabled' as const, label: 'Fog', val: resolved.fogEnabled, disabled: false },
                        { key: 'weatherEffects' as const, label: 'Weather FX', val: resolved.weatherEffects, disabled: false },
                        { key: 'cloudsEnabled' as const, label: 'Clouds', val: resolved.cloudsEnabled, disabled: false },
                        { key: 'bloomEnabled' as const, label: 'Bloom', val: resolved.bloomEnabled, disabled: isSwGl },
                      ].map((t) => (
                        <label
                          key={t.key}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded border border-stone-700 bg-stone-800/80 ${
                            t.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
                          }`}
                        >
                          <span className="text-[10px] font-semibold text-stone-200">{t.label}</span>
                          <input
                            type="checkbox"
                            disabled={t.disabled}
                            checked={t.val}
                            onChange={(e) => onUpdateGraphicsOverrides({ [t.key]: e.target.checked })}
                            className="w-4 h-4 accent-emerald-500"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Flight Speed Preset */}
          {flightConfig && onUpdateFlightConfig && (
            <div>
              <label className="text-stone-300 font-bold block mb-1.5 uppercase">Flight Speed Multiplier</label>
              <div className="grid grid-cols-4 gap-1.5">
                {([0.5, 1, 2, 4] as const).map((mult) => (
                  <button
                    key={mult}
                    onClick={() => onUpdateFlightConfig({ speedMultiplier: mult })}
                    className={`p-1.5 border rounded text-[10px] font-bold cursor-pointer ${
                      flightConfig.speedMultiplier === mult
                        ? 'border-cyan-400 bg-cyan-950/60 text-white'
                        : 'border-stone-700 bg-stone-800 text-stone-400 hover:border-stone-500'
                    }`}
                  >
                    {mult}x
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Field of View (FOV) */}
          <div>
            <div className="flex justify-between text-stone-300 font-bold mb-1">
              <span>FIELD OF VIEW (FOV)</span>
              <span>{settings.fov}°</span>
            </div>
            <input
              type="range"
              min="50"
              max="110"
              value={settings.fov}
              onChange={(e) => onUpdateSettings({ fov: parseInt(e.target.value, 10) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Render Distance */}
          <div>
            <div className="flex justify-between text-stone-300 font-bold mb-1">
              <span>RENDER DISTANCE</span>
              <span>{settings.renderDistance} Chunks</span>
            </div>
            <input
              type="range"
              min="2"
              max="6"
              value={settings.renderDistance}
              onChange={(e) => onUpdateSettings({ renderDistance: parseInt(e.target.value, 10) })}
              className="w-full accent-emerald-500"
            />
          </div>

          {/* Build Reach Distance */}
          {buildConfig && onUpdateBuildConfig && (
            <div>
              <div className="flex justify-between text-stone-300 font-bold mb-1">
                <span>BUILD REACH</span>
                <span>{buildConfig.reachDistance}m</span>
              </div>
              <input
                type="range"
                min="5"
                max="24"
                value={buildConfig.reachDistance}
                onChange={(e) => onUpdateBuildConfig({ reachDistance: parseInt(e.target.value, 10) })}
                className="w-full accent-emerald-500"
              />
            </div>
          )}

          {/* Sound Volume & Sensitivity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex justify-between text-stone-300 font-bold mb-1">
                <span>SOUND</span>
                <span>{Math.round(settings.soundVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={Math.round(settings.soundVolume * 100)}
                onChange={(e) => onUpdateSettings({ soundVolume: parseInt(e.target.value, 10) / 100 })}
                className="w-full accent-emerald-500"
              />
            </div>
            <div>
              <div className="flex justify-between text-stone-300 font-bold mb-1">
                <span>SENSITIVITY</span>
                <span>{Math.round((settings.mouseSensitivity / 0.0022) * 100)}%</span>
              </div>
              <input
                type="range"
                min="30"
                max="200"
                value={Math.round((settings.mouseSensitivity / 0.0022) * 100)}
                onChange={(e) =>
                  onUpdateSettings({ mouseSensitivity: (parseInt(e.target.value, 10) / 100) * 0.0022 })
                }
                className="w-full accent-emerald-500"
              />
            </div>
          </div>

          {/* Auto Day/Night Cycle Toggle */}
          <div className="flex items-center justify-between pt-2 border-t border-stone-800">
            <span className="text-stone-300 font-bold uppercase">Dynamic Day/Night Cycle</span>
            <input
              type="checkbox"
              checked={settings.isAutoDayNight}
              onChange={(e) => onUpdateSettings({ isAutoDayNight: e.target.checked })}
              className="w-5 h-5 sm:w-4 sm:h-4 accent-emerald-500 rounded"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
