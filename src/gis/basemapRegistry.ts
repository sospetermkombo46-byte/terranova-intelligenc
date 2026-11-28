export interface BasemapProviderInfo {
  id: string;
  label: string;
  category: 'Street' | 'Satellite' | 'Topographic' | 'Dark' | 'Custom';
  requiresKey: boolean;
  keyEnvVar: string | null;
  configured: boolean;
  ready: boolean;
  attribution: string;
  maxZoom: number;
  tileUrl: string;
}

/**
 * Default zero-key basemaps served through our same-origin server-side inbound tile proxy
 * (/api/tiles/:provider/:z/:x/:y.png) so tiles load with zero API keys and zero CORS blocks.
 */
export const DEFAULT_ZERO_KEY_BASEMAPS: BasemapProviderInfo[] = [
  {
    id: 'voyager',
    label: 'Voyager Street Map (No Key Required)',
    category: 'Street',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: '&copy; CARTO · OpenMap Data',
    maxZoom: 19,
    tileUrl: '/api/tiles/voyager/{z}/{x}/{y}.png',
  },
  {
    id: 'satellite',
    label: 'Satellite World Imagery (Esri · No Key)',
    category: 'Satellite',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: 'Tiles &copy; Esri World Imagery',
    maxZoom: 19,
    tileUrl: '/api/tiles/satellite/{z}/{x}/{y}.png',
  },
  {
    id: 'topo',
    label: 'Topographic Terrain (Esri · No Key)',
    category: 'Topographic',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: 'Tiles &copy; Esri World Topo',
    maxZoom: 19,
    tileUrl: '/api/tiles/topo/{z}/{x}/{y}.png',
  },
  {
    id: 'esri_street',
    label: 'World Street Atlas (Esri · No Key)',
    category: 'Street',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: 'Tiles &copy; Esri World Street Map',
    maxZoom: 19,
    tileUrl: '/api/tiles/esri_street/{z}/{x}/{y}.png',
  },
  {
    id: 'natgeo',
    label: 'National Geographic Relief (Esri · No Key)',
    category: 'Topographic',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: 'Tiles &copy; National Geographic / Esri',
    maxZoom: 16,
    tileUrl: '/api/tiles/natgeo/{z}/{x}/{y}.png',
  },
  {
    id: 'positron',
    label: 'Light Cartographic Base (CARTO · No Key)',
    category: 'Street',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: '&copy; CARTO Positron',
    maxZoom: 19,
    tileUrl: '/api/tiles/positron/{z}/{x}/{y}.png',
  },
  {
    id: 'dark',
    label: 'Dark Tactical GIS (CARTO · No Key)',
    category: 'Dark',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: '&copy; CARTO Dark Matter',
    maxZoom: 19,
    tileUrl: '/api/tiles/dark/{z}/{x}/{y}.png',
  },
  {
    id: 'esri_physical',
    label: 'Physical Earth Relief (Esri · Free)',
    category: 'Topographic',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: 'Tiles &copy; Esri World Physical Map',
    maxZoom: 8,
    tileUrl: '/api/tiles/esri_physical/{z}/{x}/{y}.png',
  },
  {
    id: 'esri_shaded_relief',
    label: 'Shaded Topographic Relief (Esri · Free)',
    category: 'Topographic',
    requiresKey: false,
    keyEnvVar: null,
    configured: true,
    ready: true,
    attribution: 'Tiles &copy; Esri World Shaded Relief',
    maxZoom: 13,
    tileUrl: '/api/tiles/esri_shaded_relief/{z}/{x}/{y}.png',
  },
];

export async function fetchServerBasemapProviders(): Promise<BasemapProviderInfo[]> {
  try {
    const resp = await fetch('/api/tiles/providers', {
      method: 'GET',
      credentials: 'same-origin',
    });
    if (!resp.ok) return DEFAULT_ZERO_KEY_BASEMAPS;
    const data = (await resp.json()) as { providers?: BasemapProviderInfo[] };
    if (Array.isArray(data.providers) && data.providers.length > 0) {
      return data.providers;
    }
    return DEFAULT_ZERO_KEY_BASEMAPS;
  } catch {
    return DEFAULT_ZERO_KEY_BASEMAPS;
  }
}
