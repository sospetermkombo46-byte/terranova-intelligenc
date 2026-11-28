import React, { useState } from 'react';
import {
  BookmarkPlus,
  Compass,
  Image as ImageIcon,
  PenTool,
  Ruler,
  Stamp,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import type {
  CartographicBrandingOptions,
  CartographicTemplatePreset,
  MapGenerationConfig,
  NorthArrowStyle,
  ScaleBarUnits,
} from '../types/grmas.ts';

interface CartographicBrandingPanelProps {
  branding: CartographicBrandingOptions;
  onChange: (next: CartographicBrandingOptions) => void;
  templates?: CartographicTemplatePreset[];
  mapConfig?: MapGenerationConfig;
  onMapConfigChange?: (next: MapGenerationConfig) => void;
  onSaveTemplate?: (tpl: {
    name: string;
    description: string;
    branding: CartographicBrandingOptions;
    mapConfig?: Partial<MapGenerationConfig>;
  }) => Promise<void>;
  onDeleteTemplate?: (id: string) => Promise<void>;
  compact?: boolean;
}

export const CartographicBrandingPanel: React.FC<CartographicBrandingPanelProps> = ({
  branding,
  onChange,
  templates = [],
  mapConfig,
  onMapConfigChange,
  onSaveTemplate,
  onDeleteTemplate,
  compact = false,
}) => {
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);

  const update = (patch: Partial<CartographicBrandingOptions>) => {
    onChange({ ...branding, ...patch });
  };

  const handleLogoUpload = (file: File | undefined) => {
    if (!file) return;
    setLogoError(null);
    if (!/^image\/(png|jpeg|jpg|svg\+xml|webp)$/i.test(file.type)) {
      setLogoError('Please upload a PNG, JPG, WebP, or SVG logo image.');
      return;
    }
    if (file.size > 400 * 1024) {
      setLogoError('Logo must be under 400 KB for fast high-res map & PDF rendering.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        update({ logoDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyTemplate = (tpl: CartographicTemplatePreset) => {
    onChange({
      ...branding,
      ...tpl.branding,
      // Keep uploaded logo if template doesn't define one
      logoDataUrl: tpl.branding.logoDataUrl ?? branding.logoDataUrl,
    });
    if (tpl.mapConfig && mapConfig && onMapConfigChange) {
      onMapConfigChange({
        ...mapConfig,
        ...tpl.mapConfig,
      });
    }
  };

  const handleSavePreset = async () => {
    if (!tplName.trim() || !onSaveTemplate) return;
    setSavingTpl(true);
    try {
      await onSaveTemplate({
        name: tplName.trim(),
        description: tplDesc.trim() || 'Saved institutional cartographic preset',
        branding,
        mapConfig,
      });
      setTplName('');
      setTplDesc('');
      setShowSavePrompt(false);
    } finally {
      setSavingTpl(false);
    }
  };

  return (
    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
          <Type className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
          <span>Institutional Branding, Logo, Map Templates &amp; Signature</span>
        </div>
        <div className="flex items-center gap-2">
          {onSaveTemplate && (
            <button
              type="button"
              onClick={() => setShowSavePrompt((v) => !v)}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1 cursor-pointer"
            >
              <BookmarkPlus className="w-3 h-3" />
              <span>Save as Template</span>
            </button>
          )}
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 hidden md:inline">
            Stamped onto 2880×1980 PNG, PPTX &amp; PDF Map Books
          </span>
        </div>
      </div>

      {/* Saved Cartographic Templates Strip */}
      {templates.length > 0 && (
        <div className="p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Saved Cartographic Templates ({templates.length}) — One-Click Apply
            </span>
            <span className="text-slate-400 font-mono">Presets include titles, north arrow, scale &amp; disclaimer</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="inline-flex items-center rounded-lg border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/60 dark:bg-emerald-950/40 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => handleApplyTemplate(tpl)}
                  title={tpl.description}
                  className="px-2.5 py-1 text-[11px] font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
                >
                  {tpl.name}
                </button>
                {!tpl.isSystemDefault && onDeleteTemplate && (
                  <button
                    type="button"
                    onClick={() => void onDeleteTemplate(tpl.id)}
                    title="Delete custom template"
                    className="px-1.5 py-1 text-slate-400 hover:text-rose-600 border-l border-emerald-200 dark:border-emerald-800 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Save New Template Form */}
      {showSavePrompt && onSaveTemplate && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/30 grid grid-cols-1 md:grid-cols-12 gap-2 items-end text-xs">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-medium mb-1">Template Preset Name</label>
            <input
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="e.g. TFS Forestry Brief"
              className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-[11px] font-medium mb-1">Description</label>
            <input
              type="text"
              value={tplDesc}
              onChange={(e) => setTplDesc(e.target.value)}
              placeholder="Preset scope, colors & disclaimer note"
              className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="md:col-span-3 flex items-center gap-1.5">
            <button
              type="button"
              disabled={!tplName.trim() || savingTpl}
              onClick={() => void handleSavePreset()}
              className="flex-1 px-3 py-1.5 rounded-md bg-emerald-800 hover:bg-emerald-900 text-white font-medium cursor-pointer disabled:opacity-50"
            >
              {savingTpl ? 'Saving...' : 'Save Preset'}
            </button>
            <button
              type="button"
              onClick={() => setShowSavePrompt(false)}
              className="p-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Official Organization Logo Upload */}
      <div className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          {branding.logoDataUrl ? (
            <img
              src={branding.logoDataUrl}
              alt="Organization Logo"
              className="w-11 h-11 rounded-md object-contain border border-slate-200 dark:border-slate-700 bg-white p-1"
            />
          ) : (
            <div className="w-11 h-11 rounded-md border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-400">
              <ImageIcon className="w-4 h-4" />
            </div>
          )}
          <div>
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Official Institutional Logo (PNG / SVG / JPG)
            </div>
            <div className="text-[11px] text-slate-500">
              {branding.logoDataUrl
                ? 'Active — automatically embedded on map headers, PDF covers & compliance certificates.'
                : 'Upload your ministry, agency, or company crest to brand all exported maps & decks.'}
            </div>
            {logoError && <div className="text-[11px] text-rose-600 mt-0.5">{logoError}</div>}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="px-3 py-1.5 rounded-md bg-slate-900 dark:bg-emerald-800 hover:bg-slate-800 text-white text-[11px] font-medium flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3 h-3" />
            <span>{branding.logoDataUrl ? 'Replace Logo' : 'Upload Logo'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                handleLogoUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {branding.logoDataUrl && (
            <button
              type="button"
              onClick={() => update({ logoDataUrl: undefined })}
              className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Main Branding Inputs */}
      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-3' : 'md:grid-cols-2 lg:grid-cols-4'} gap-3 text-xs`}>
        <div className={compact ? '' : 'lg:col-span-2'}>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Map Name / Presentation Title
          </label>
          <input
            type="text"
            value={branding.title}
            onChange={(e) => update({ title: e.target.value })}
            placeholder="e.g. Tabora District Grower Risk & Reserve Buffer Map"
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Author Name (Displayed on Map &amp; PPT)
          </label>
          <input
            type="text"
            value={branding.authorName}
            onChange={(e) => update({ authorName: e.target.value })}
            placeholder="e.g. Sospeter Mkombo"
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Subtitle / Project Scope Note
          </label>
          <input
            type="text"
            value={branding.subtitle}
            onChange={(e) => update({ subtitle: e.target.value })}
            placeholder="e.g. Dry-Season Buffer Audit · WGS84 EPSG:4326"
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Ownership / Organization
          </label>
          <input
            type="text"
            value={branding.ownership}
            onChange={(e) => update({ ownership: e.target.value })}
            placeholder="e.g. TerraNova Intelligence™"
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <PenTool className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
            <span>Authorized Signature Name</span>
          </label>
          <input
            type="text"
            value={branding.signatureName}
            onChange={(e) => update({ signatureName: e.target.value })}
            placeholder="e.g. Sospeter Mkombo"
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Signatory Role / Title
          </label>
          <input
            type="text"
            value={branding.signatureTitle}
            onChange={(e) => update({ signatureTitle: e.target.value })}
            placeholder="e.g. Founder & Principal GIS Analyst"
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Authorization Date
          </label>
          <input
            type="date"
            value={branding.signatureDate}
            onChange={(e) => update({ signatureDate: e.target.value })}
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
          />
        </div>
      </div>

      {/* Cartographic Elements: North Arrow Style, Scale Units & Disclaimer Footer */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="md:col-span-3">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <Compass className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
            <span>North Arrow Style</span>
          </label>
          <select
            value={branding.northArrowStyle ?? 'classic'}
            onChange={(e) => update({ northArrowStyle: e.target.value as NorthArrowStyle })}
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="classic">Classic Cartographic Arrow</option>
            <option value="compass">8-Point Compass Rose</option>
            <option value="minimal">Minimal Technical Pointer</option>
          </select>
        </div>

        <div className="md:col-span-3">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
            <Ruler className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
            <span>Scale Bar Units</span>
          </label>
          <select
            value={branding.scaleUnits ?? 'km'}
            onChange={(e) => update({ scaleUnits: e.target.value as ScaleBarUnits })}
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="km">Metric Only (km)</option>
            <option value="km+mi">Dual Scale (km + miles)</option>
          </select>
        </div>

        <div className="md:col-span-6">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
            Map Disclaimer / Publication Footer
          </label>
          <input
            type="text"
            value={branding.disclaimerFooter ?? ''}
            onChange={(e) => update({ disclaimerFooter: e.target.value })}
            placeholder="e.g. Official GIS output produced by TerraNova Intelligence™ (WGS84 EPSG:4326)."
            className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
      </div>

      {/* Ownership Watermark Controls */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4 text-xs">
        <label className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={branding.watermarkEnabled}
            onChange={(e) => update({ watermarkEnabled: e.target.checked })}
            className="rounded accent-emerald-700"
          />
          <Stamp className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
          <span>Stamp Ownership Watermark</span>
        </label>

        {branding.watermarkEnabled && (
          <>
            <input
              type="text"
              value={branding.watermarkText}
              onChange={(e) => update({ watermarkText: e.target.value })}
              placeholder="Watermark text (e.g. TERRANOVA INTELLIGENCE™)"
              className="flex-1 min-w-[200px] px-2.5 py-1 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
            <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <span>Opacity</span>
              <input
                type="range"
                min={0.05}
                max={0.35}
                step={0.01}
                value={branding.watermarkOpacity}
                onChange={(e) => update({ watermarkOpacity: Number(e.target.value) })}
                className="w-24 accent-emerald-700"
              />
              <span className="font-mono tabular-nums w-8">
                {Math.round(branding.watermarkOpacity * 100)}%
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
