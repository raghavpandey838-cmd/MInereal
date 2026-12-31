/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { X, Sun, Moon } from 'lucide-react';
import { GameSettings, WeatherType, FlightConfig, BuildConfig } from '../game/types';

interface SettingsModalProps {
  settings: GameSettings;
  onUpdateSettings: (newSettings: Partial<GameSettings>) => void;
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
  flightConfig,
  onUpdateFlightConfig,
  buildConfig,
  onUpdateBuildConfig,
  onClose,
  onSetTime,
}) => {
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
          <div>
            <label className="text-stone-300 font-bold block mb-1.5 uppercase">Graphics Quality</label>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              {(['low', 'medium', 'high', 'ultra', 'cinematic'] as const).map((preset) => (
                <button
                  key={preset}
                  onClick={() => onUpdateSettings({ graphicsPreset: preset })}
                  className={`p-1.5 border rounded uppercase text-[10px] font-bold cursor-pointer ${
                    settings.graphicsPreset === preset
                      ? 'border-emerald-400 bg-emerald-950/60 text-white'
                      : 'border-stone-700 bg-stone-800 text-stone-400 hover:border-stone-500'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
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
