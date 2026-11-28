import React, { useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckSquare,
  Compass,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Info,
  Lock,
  MapPin,
  Navigation,
  Package,
  PlayCircle,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  Trees,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AoiContributionRecord,
  ProtectedAreaFeature,
  ProtectedFeatureCategory,
} from '../types/grmas.ts';
import {
  computePolygonAreaKm2,
  computePolygonCentroid,
  computePolygonPerimeterKm,
  formatCoordinateAsDms,
  haversineDistanceKm,
  wgs84ToUtm,
} from '../gis/spatialMath.ts';
import { exportPolygonsAsShapefileZip, triggerDownload } from '../gis/importers.ts';
import { OfficialShapefileSyncPanel } from './OfficialShapefileSyncPanel.tsx';

import mountainsImg from '../assets/images/tanzania_mountains_1795759991748.jpg';
import evergreenImg from '../assets/images/evergreen_forest_1795759994056.jpg';
import waterImg from '../assets/images/tanzania_water_bodies_1795759994149.jpg';
import miomboImg from '../assets/images/miombo_woodlands_1795759996631.jpg';
import nationalParkImg from '../assets/images/tanzania_national_park_1795761655906.jpg';
import marineParkImg from '../assets/images/tanzania_marine_park_1795761657769.jpg';
import gameReserveElephantsImg from '../assets/images/tanzania_game_reserve_elephants_1795773436433.jpg';
import mangroveDeltaImg from '../assets/images/tanzania_mangrove_delta_1795773436317.jpg';
import ramsarWetlandImg from '../assets/images/tanzania_ramsar_wetland_1795773436027.jpg';
import cloudForestCanopyImg from '../assets/images/tanzania_cloud_forest_canopy_1795773437042.jpg';
import craterConservationImg from '../assets/images/tanzania_crater_conservation_1795773435018.jpg';

interface AreasOfInterestViewProps {
  protectedAreas: ProtectedAreaFeature[];
  onNavigateToMap: (lat: number, lon: number, label: string) => void;
  onlineMode?: boolean;
  canExport?: boolean;
  token?: string;
  aoiContributions?: AoiContributionRecord[];
  onContributionsChanged?: () => Promise<void>;
  onOfficialLayersSynced?: () => Promise<void>;
  currentUsername?: string;
  isAdmin?: boolean;
}

interface AreaPhotoItem {
  id: string;
  src: string;
  title: string;
  caption: string;
  tag: string;
  isUserUploaded?: boolean;
  file?: File;
}

interface AreaVideoItem {
  id: string;
  title: string;
  description: string;
  duration: string;
  sourceLabel: string;
  embedUrl?: string;
  watchUrl?: string;
  thumbnailUrl?: string;
  localObjectUrl?: string;
  isUserUploaded?: boolean;
  file?: File;
}

interface EcologicalProfile {
  authority: string;
  legalMandate: string;
  biome: string;
  flagshipSpecies: string;
  climateHydrology: string;
  bufferDirective: string;
  conservationPriority: string;
}

interface DownloadSelection {
  dossierHtml: boolean;
  geojson: boolean;
  kml: boolean;
  gpx: boolean;
  shapefile: boolean;
  csvAttributes: boolean;
  photos: boolean;
  videoManifest: boolean;
  userMedia: boolean;
}

const DEFAULT_DOWNLOAD_SELECTION: DownloadSelection = {
  dossierHtml: true,
  geojson: true,
  kml: true,
  gpx: true,
  shapefile: true,
  csvAttributes: true,
  photos: true,
  videoManifest: true,
  userMedia: true,
};

const CATEGORY_PHOTOS: Record<
  ProtectedFeatureCategory,
  { image: string; caption: string; sectorTag: string; gallery: Array<{ src: string; title: string; caption: string; tag: string }> }
> = {
  'National Park': {
    image: nationalParkImg,
    caption: 'Tanzania Savanna & Wildlife National Park Ecosystem',
    sectorTag: 'Conservation · Tourism · Wildlife',
    gallery: [
      {
        src: nationalParkImg,
        title: 'Core Savanna & Wildlife Plains',
        caption: 'Primary Tanzania National Park grassland and acacia woodland corridor managed under TANAPA.',
        tag: 'Core Habitat',
      },
      {
        src: gameReserveElephantsImg,
        title: 'Savanna Megafauna & Migration Corridor',
        caption: 'Elephant herds and seasonal dispersal corridors spanning acacia savanna and river valleys.',
        tag: 'Wildlife Corridor',
      },
      {
        src: craterConservationImg,
        title: 'Highland Rim & Volcanic Escarpment',
        caption: 'Highland ridges and crater slopes feeding dry-season springs across northern and southern parks.',
        tag: 'Escarpment',
      },
      {
        src: miomboImg,
        title: 'Transitional Woodland Buffer Zone',
        caption: 'Surrounding seasonal miombo and acacia dispersal corridors supporting wildlife migration.',
        tag: 'Buffer Corridor',
      },
      {
        src: mountainsImg,
        title: 'Highland Catchment & Escarpment View',
        caption: 'Rift Valley and highland topography feeding dry-season springs and rivers.',
        tag: 'Topography',
      },
      {
        src: waterImg,
        title: 'Seasonal River & Watering Basin',
        caption: 'Critical dry-season riparian habitats monitored for hydrological stress.',
        tag: 'Hydrology',
      },
    ],
  },
  'Forest Reserve': {
    image: cloudForestCanopyImg,
    caption: 'Evergreen Montane & Closed-Canopy Forest Reserve',
    sectorTag: 'Forestry · Carbon · Watershed',
    gallery: [
      {
        src: cloudForestCanopyImg,
        title: 'Eastern Arc Montane Cloud Forest Canopy',
        caption: 'Misty high-altitude closed-canopy rainforest storing dense biomass carbon and endemic biodiversity.',
        tag: 'Cloud Forest',
      },
      {
        src: evergreenImg,
        title: 'Closed-Canopy Montane Forest',
        caption: 'High-biodiversity evergreen forest canopy protecting municipal watersheds and carbon stocks.',
        tag: 'Canopy Cover',
      },
      {
        src: mountainsImg,
        title: 'Eastern Arc / Highland Ridge Catchments',
        caption: 'Steep cloud-forest catchments vulnerable to encroachment and slope erosion.',
        tag: 'Watershed',
      },
      {
        src: miomboImg,
        title: 'Lower-Slope Miombo Forest Fringe',
        caption: 'Woodland boundary audited for timber extraction, charcoal kilns, and fire lines.',
        tag: 'Boundary Audit',
      },
      {
        src: mangroveDeltaImg,
        title: 'Coastal Mangrove Forest Reserve Belt',
        caption: 'Tidal mangrove reserve protecting coastal fisheries, blue carbon, and shoreline stability.',
        tag: 'Blue Carbon',
      },
    ],
  },
  'Game Reserve': {
    image: gameReserveElephantsImg,
    caption: 'Miombo Woodlands & Protected Wildlife Corridor',
    sectorTag: 'Wildlife · Forestry · Buffer Audit',
    gallery: [
      {
        src: gameReserveElephantsImg,
        title: 'Miombo Savanna Elephant Corridor',
        caption: 'Flagship Tanzania Game Reserve wildlife plains managed by TAWA under strict corridor monitoring.',
        tag: 'Flagship Habitat',
      },
      {
        src: miomboImg,
        title: 'Brachystegia Miombo Woodland',
        caption: 'Vast miombo woodland ecosystem managed by TAWA for sustainable wildlife conservation.',
        tag: 'Miombo Core',
      },
      {
        src: nationalParkImg,
        title: 'Open Woodland Glades & Corridor',
        caption: 'Key wildlife movement routes connecting adjacent protected areas and river valleys.',
        tag: 'Wildlife Corridor',
      },
      {
        src: ramsarWetlandImg,
        title: 'Seasonal Floodplain & Waterhole Belt',
        caption: 'Wet-season floodplain pastures sustaining migratory herds and riverine fauna.',
        tag: 'Floodplain',
      },
      {
        src: waterImg,
        title: 'Floodplain & Riparian Gallery Forest',
        caption: 'Riverine gallery belts sustaining dry-season megafauna populations.',
        tag: 'Riparian Zone',
      },
    ],
  },
  'Conservation Area': {
    image: craterConservationImg,
    caption: 'Highland Crater & Eastern Arc Conservation Landscape',
    sectorTag: 'Multi-Use Conservation · Highlands',
    gallery: [
      {
        src: craterConservationImg,
        title: 'Ngorongoro & Highland Volcanic Caldera',
        caption: 'Iconic Tanzanian highland crater floor and rim conservation landscape balancing heritage and ecology.',
        tag: 'Caldera Core',
      },
      {
        src: mountainsImg,
        title: 'Highland Caldera & Montane Escarpment',
        caption: 'Multiple land-use landscape balancing indigenous pastoralism and strict ecological preservation.',
        tag: 'Highland Landscape',
      },
      {
        src: cloudForestCanopyImg,
        title: 'Crater Rim Montane Cloud Forest',
        caption: 'Dense highland rim catchment forest regulating crater floor springs and regional hydrology.',
        tag: 'Catchment Forest',
      },
      {
        src: evergreenImg,
        title: 'Highland Rim Catchment Forest',
        caption: 'Cloud-trapping forest belt regulating crater floor streams and regional water supply.',
        tag: 'Watershed Belt',
      },
      {
        src: nationalParkImg,
        title: 'Grassland Grazing & Wildlife Basin',
        caption: 'High-density savanna wildlife floor under continuous aerial and ground patrol.',
        tag: 'Core Basin',
      },
    ],
  },
  'Ramsar Wetland': {
    image: ramsarWetlandImg,
    caption: 'Ramsar Floodplain, Riparian Basin & Wetland Sanctuary',
    sectorTag: 'Hydrology · Agriculture · Climate',
    gallery: [
      {
        src: ramsarWetlandImg,
        title: 'Kilombero / Malagarasi Floodplain Marshes',
        caption: 'Internationally designated Ramsar floodplain marshland supporting waterfowl, fisheries, and flood control.',
        tag: 'Ramsar Sanctuary',
      },
      {
        src: waterImg,
        title: 'Seasonal Floodplain & Wetland Channels',
        caption: 'Internationally designated Ramsar wetland regulating downstream floods and fisheries.',
        tag: 'Ramsar Core',
      },
      {
        src: mangroveDeltaImg,
        title: 'Estuarine Delta & Mangrove Channels',
        caption: 'Rufiji-Mafia estuarine mangrove channels buffering storm surge and trapping river sediment.',
        tag: 'Estuarine Delta',
      },
      {
        src: evergreenImg,
        title: 'Riverine Forest & Riparian Fringe',
        caption: 'Vegetated riverbanks stabilizing silt deposition and sheltering aquatic nurseries.',
        tag: 'Riparian Buffer',
      },
      {
        src: miomboImg,
        title: 'Upper Basin Woodland Catchment',
        caption: 'Surrounding basin slopes where agricultural runoff and deforestation are closely tracked.',
        tag: 'Catchment',
      },
    ],
  },
  'Marine Park': {
    image: marineParkImg,
    caption: 'Indian Ocean Coral Reef & Coastal Marine Park',
    sectorTag: 'Marine · Coastal Forestry · Mangroves',
    gallery: [
      {
        src: marineParkImg,
        title: 'Indian Ocean Coral Reef & Lagoon',
        caption: 'Protected marine biodiversity sanctuary managed under MPRU for coral and pelagic species.',
        tag: 'Marine Core',
      },
      {
        src: mangroveDeltaImg,
        title: 'Coastal Mangrove Estuary & Seagrass Belt',
        caption: 'High-resolution intertidal mangrove canopy shielding Mafia and coastal reefs from terrestrial siltation.',
        tag: 'Blue Carbon',
      },
      {
        src: ramsarWetlandImg,
        title: 'Coastal Wetland & Migratory Bird Lagoon',
        caption: 'Tidal marshes and shallow coastal lagoons serving as fish nurseries and migratory stopovers.',
        tag: 'Coastal Lagoon',
      },
      {
        src: waterImg,
        title: 'Estuarine Outflow & Shoreline Buffer',
        caption: 'Coastal riparian zones monitored for marine water quality and coral bleaching resilience.',
        tag: 'Shoreline Buffer',
      },
    ],
  },
};

function makeVerifiedYouTubeVideo(
  id: string,
  youtubeId: string,
  title: string,
  description: string,
  duration: string,
  sourceLabel: string
): AreaVideoItem {
  return {
    id,
    title,
    description,
    duration,
    sourceLabel,
    embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&modestbranding=1`,
    watchUrl: `https://www.youtube.com/watch?v=${youtubeId}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
  };
}

const CATEGORY_VIDEOS: Record<ProtectedFeatureCategory, AreaVideoItem[]> = {
  'National Park': [
    makeVerifiedYouTubeVideo(
      'vid-np-serengeti-4k',
      'IfxoZ_tiE0g',
      'Serengeti National Park, Tanzania — 4K UNESCO Ecosystem Tour',
      'Verified 4K aerial and ground footage across Tanzania’s Serengeti National Park plains, acacia savannas, and wildlife corridors.',
      '06:35',
      'Amazing Places on Our Planet'
    ),
    makeVerifiedYouTubeVideo(
      'vid-np-serengeti-doc',
      'APNoKsQj7Ao',
      'Serengeti National Park — Full Wildlife & Ecosystem Documentary',
      'Full-length conservation documentary examining predator-prey dynamics, seasonal rainfall, and Great Migration corridors across Serengeti.',
      '50:12',
      'Planet Doc Full Documentaries'
    ),
    makeVerifiedYouTubeVideo(
      'vid-np-kilimanjaro-4k',
      'DvO_-Gd_wSY',
      'Kilimanjaro National Park, Tanzania — Montane Forest & Wildlife Film',
      'Scenic 4K wildlife and habitat film highlighting Kilimanjaro’s montane forest belt, alpine moorlands, and surrounding savanna buffer.',
      '12:40',
      '4K African Wildlife'
    ),
  ],
  'Forest Reserve': [
    makeVerifiedYouTubeVideo(
      'vid-fr-amani-tfs',
      '070rABTxXjU',
      'Amani Nature Forest Reserve — Eastern Arc Biodiversity Hotspot',
      'Official Tanzania Forest briefing on Amani Nature Forest Reserve in the East Usambara Mountains, showcasing endemic flora and cloud-forest canopy.',
      '05:45',
      'Tanzania Forest'
    ),
    makeVerifiedYouTubeVideo(
      'vid-fr-amani-ttb',
      'vWr9PcMFOtg',
      'Amani Nature Forest Reserve — Tanzania Tourism Board (TTB)',
      'Visual field overview of Tanzania’s Eastern Arc montane forest reserve, catchment streams, and community conservation buffers.',
      '04:50',
      'Tanzania Tourism Board / Stuworks Media'
    ),
    makeVerifiedYouTubeVideo(
      'vid-fr-amani-botanical',
      'G_8z945qUiM',
      'Amani Nature Forest in Tanzania — Historic Botanical & Canopy Reserve',
      'Field tour of Africa’s oldest botanical forest reserve in Tanga Region, highlighting closed-canopy conservation and watershed protection.',
      '09:20',
      'Eastern Arc Field Dispatch'
    ),
  ],
  'Game Reserve': [
    makeVerifiedYouTubeVideo(
      'vid-gr-selous-tz',
      '1xKcJdlT3IA',
      'Nyerere National Park: Inside Tanzania’s Wild Selous Ecosystem',
      'Official documentary profiling the vast Selous / Nyerere miombo woodlands, Great Rufiji River channels, and protected megafauna corridors.',
      '14:18',
      'United Republic of Tanzania'
    ),
    makeVerifiedYouTubeVideo(
      'vid-gr-selous-safari',
      'wVGAJz6GMp4',
      'Explore Selous Game Reserve & Nyerere Miombo Corridors',
      'Field conservation showcase covering Brachystegia miombo woodlands, riverine gallery forests, and dry-season wildlife watering basins.',
      '07:05',
      'Conservation Safari Company'
    ),
  ],
  'Conservation Area': [
    makeVerifiedYouTubeVideo(
      'vid-ca-ngorongoro-4k',
      '45eddk-pMuY',
      'Ngorongoro Crater & Conservation Area, Tanzania (4K)',
      'High-resolution exploration of the UNESCO World Heritage Ngorongoro volcanic caldera, highland rim cloud forest, and Empakaai Crater.',
      '08:25',
      'Amazing Places on Our Planet'
    ),
    makeVerifiedYouTubeVideo(
      'vid-ca-ngorongoro-doc',
      'vcS_mt8sx08',
      'Ngorongoro Wildlife, Tanzania — Full Conservation Documentary',
      'Comprehensive documentary detailing caldera ecology, black rhino sanctuary protection, and multi-use highland conservation.',
      '49:30',
      'Planet Doc Full Documentaries'
    ),
    makeVerifiedYouTubeVideo(
      'vid-ca-ngorongoro-eden',
      'eSUuVpnKQIE',
      'Africa’s Eden: Ngorongoro Crater, Tanzania',
      'Visual landscape overview of Ngorongoro’s crater floor grasslands, permanent springs, and highland escarpment.',
      '06:15',
      'Conservation Field Film'
    ),
  ],
  'Ramsar Wetland': [
    makeVerifiedYouTubeVideo(
      'vid-rw-rufiji-delta',
      'uvAm6rkTXpg',
      'Rufiji Delta, Tanzania — Mangrove & Ramsar Wetland Restoration',
      'Wetlands International documentary examining the Rufiji-Mafia-Kilwa Ramsar mangrove delta, migratory birds, and community restoration.',
      '06:40',
      'Wetlands International'
    ),
    makeVerifiedYouTubeVideo(
      'vid-rw-kilombero',
      'UyYo8CauQbQ',
      'Kilombero Valley Ramsar Wetland, Tanzania — Conservation Patrols',
      'Field patrol dispatches from the Ramsar-listed Kilombero Valley floodplain within the Rufiji River Basin, highlighting wetland biodiversity.',
      '08:50',
      'Patrol Dispatches'
    ),
  ],
  'Marine Park': [
    makeVerifiedYouTubeVideo(
      'vid-mp-mafia-film',
      'F9kNSC0uug4',
      'Enchanting Mafia Island, Tanzania — Marine Park Film',
      'Cinematic field film of Mafia Island Marine Park’s Indian Ocean coral reefs, seagrass beds, coastal mangroves, and whale shark feeding waters.',
      '05:55',
      'Tanzania Marine Film'
    ),
    makeVerifiedYouTubeVideo(
      'vid-mp-mafia-reef',
      'wtDg_SvjDM0',
      'Exploring Mafia Island Marine Park — Coral Gardens & Sanctuary',
      'Marine sanctuary tour across Mafia Island’s protected coral gardens, sandbanks, and coastal lagoon nurseries.',
      '10:15',
      'Marine Field Exploration'
    ),
  ],
};

function getCuratedVideosForArea(pa: ProtectedAreaFeature): AreaVideoItem[] {
  const base = [...(CATEGORY_VIDEOS[pa.properties.featureCategory] ?? [])];
  const n = pa.properties.name.toLowerCase();
  if (n.includes('kilimanjaro') || n.includes('arusha') || n.includes('udzungwa')) {
    base.sort((a, b) => (a.id.includes('kilimanjaro') ? -1 : b.id.includes('kilimanjaro') ? 1 : 0));
  } else if (n.includes('kilombero') || n.includes('malagarasi')) {
    base.sort((a, b) => (a.id.includes('kilombero') ? -1 : b.id.includes('kilombero') ? 1 : 0));
  }
  return base;
}

function getEcologicalProfile(pa: ProtectedAreaFeature): EcologicalProfile {
  const cat = pa.properties.featureCategory;
  const nameLower = pa.properties.name.toLowerCase();

  if (cat === 'National Park') {
    return {
      authority: 'Tanzania National Parks Authority (TANAPA)',
      legalMandate: 'National Parks Act (Cap 282) — Strict non-extractive protection; zero permanent settlement or agricultural clearing inside boundary.',
      biome: nameLower.includes('kilimanjaro') || nameLower.includes('arusha') || nameLower.includes('udzungwa')
        ? 'Afro-Alpine, Montane Cloud Forest & Highland Moorland'
        : 'Acacia-Commiphora Savanna, Riverine Gallery Forest & Miombo Woodland',
      flagshipSpecies: 'African elephant, lion, black rhino, giraffe, wild dog, endemic primates & migratory avifauna.',
      climateHydrology: 'Bimodal/unimodal East African rainfall regime (650–1,400 mm/yr); headwater springs & seasonal river basins.',
      bufferDirective: '0–5 km High Risk Buffer: strict encroachment, firebreak & grower-sourcing exclusion checks; >5–10 km Medium Risk: environmental impact & pesticide drift monitoring.',
      conservationPriority: 'Tier-1 Core Biodiversity Sanctuary',
    };
  }
  if (cat === 'Forest Reserve') {
    return {
      authority: 'Tanzania Forest Services Agency (TFS)',
      legalMandate: 'Forest Act No. 14 of 2002 — Catchment, biodiversity & sustainable forest reserve protection against illegal logging or charcoal clearance.',
      biome: 'Evergreen Sub-Montane / Closed-Canopy Catchment Forest & Miombo Woodland',
      flagshipSpecies: 'Endemic Eastern Arc trees, colobus monkeys, forest hornbills, medicinal flora & high-density carbon stands.',
      climateHydrology: 'High orographic rainfall (1,100–2,200 mm/yr); primary municipal and agricultural watershed recharge zone.',
      bufferDirective: '0–5 km High Risk Buffer: mandatory deforestation-free sourcing verification (EUDR/ESG audit) & beacon inspection; >5–10 km Medium Risk: woodfuel & agroforestry compliance.',
      conservationPriority: 'Tier-1 Watershed & Carbon Reserve',
    };
  }
  if (cat === 'Game Reserve') {
    return {
      authority: 'Tanzania Wildlife Management Authority (TAWA)',
      legalMandate: 'Wildlife Conservation Act No. 5 of 2009 — Protected wildlife corridor & controlled buffer management.',
      biome: 'Brachystegia-Julbernardia Miombo Woodland, Floodplain Grasslands & Woodland Savanna',
      flagshipSpecies: 'Elephant herds, sable antelope, African wild dog, buffalo, hippo & large raptors.',
      climateHydrology: 'Seasonal tropical savanna climate (750–1,100 mm/yr) with major wet-season wetland inundation.',
      bufferDirective: '0–5 km High Risk Buffer: human-wildlife conflict mitigation, livestock & farm boundary audit; >5–10 km Medium Risk: corridor connectivity check.',
      conservationPriority: 'Tier-1 Wildlife Corridor & Miombo Ecosystem',
    };
  }
  if (cat === 'Conservation Area') {
    return {
      authority: 'Ngorongoro Conservation Area Authority (NCAA) / Regional Conservation Trust',
      legalMandate: 'Conservation Area Ordinance (Cap 284) — Integrated multiple land-use conservation balancing ecological integrity & heritage.',
      biome: 'Volcanic Caldera Grasslands, Highland Montane Forest & Short-Grass Plains',
      flagshipSpecies: 'Black rhinoceros, wildebeest, cheetah, crowned crane & highland forest endemics.',
      climateHydrology: 'Cool highland climate (800–1,300 mm/yr); crater rim forests recharge perennial springs.',
      bufferDirective: '0–5 km High Risk Buffer: strict zoning, invasive plant control & pasture/cultivation separation.',
      conservationPriority: 'UNESCO Heritage & Multi-Use Biosphere',
    };
  }
  if (cat === 'Ramsar Wetland') {
    return {
      authority: 'Ministry of Natural Resources & Tourism / National Basin Water Boards',
      legalMandate: 'Ramsar Convention on Wetlands & Water Resources Management Act — Protection of wetland hydrology, flood attenuation & aquatic biodiversity.',
      biome: 'Alluvial Floodplain, Papyrus Marsh, Mangrove Delta & Riparian Woodland',
      flagshipSpecies: 'Puku antelope, shoebill stork, Nile crocodile, hippopotamus, migratory waterfowl & commercial fish nurseries.',
      climateHydrology: 'High seasonal river discharge & flood-pulse dynamics; extreme sensitivity to upstream siltation and abstraction.',
      bufferDirective: '0–5 km High Risk Buffer: zero chemical runoff, riparian setback (60m+ statutory), flood-risk farm screening; >5–10 km Medium Risk: basin water-quality checks.',
      conservationPriority: 'International Ramsar Hydrological Asset',
    };
  }
  return {
    authority: 'Marine Parks and Reserves Unit (MPRU)',
    legalMandate: 'Marine Parks and Reserves Act No. 29 of 1994 — Zoned protection of coral reefs, seagrass beds & coastal mangroves.',
    biome: 'Tropical Indian Ocean Coral Reef, Seagrass Meadow & Intertidal Mangrove Forest',
    flagshipSpecies: 'Whale shark, green & hawksbill sea turtles, dugong, reef fishes & coastal mangrove avian colonies.',
    climateHydrology: 'Coastal monsoon currents (NE Kaskazi / SE Kusi); high sensitivity to coral bleaching and terrestrial sediment runoff.',
    bufferDirective: '0–5 km High Risk Buffer: coastal mangrove protection, aquaculture & runoff screening.',
    conservationPriority: 'Tier-1 Marine & Blue-Carbon Sanctuary',
  };
}

const ALL_TABS: Array<'All' | ProtectedFeatureCategory> = [
  'All',
  'National Park',
  'Forest Reserve',
  'Game Reserve',
  'Conservation Area',
  'Ramsar Wetland',
  'Marine Park',
];

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): { deg: number; cardinal: string } {
  const toRad = Math.PI / 180;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(lat2 * toRad);
  const x =
    Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
    Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos(dLon);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinal = dirs[Math.round(deg / 45) % 8];
  return { deg: Math.round(deg), cardinal };
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildAoiGeoPackageJson(areas: ProtectedAreaFeature[]) {
  return {
    type: 'FeatureCollection',
    name: 'TerraNova_Tanzania_Areas_Of_Interest_GeoPackage',
    crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
    gpkg_metadata: {
      standard: 'OGC GeoPackage Spatial Layer Bundle (WGS84 EPSG:4326)',
      provider: 'TerraNova Intelligence™ — Founded by Sospeter Mkombo',
      exportedAt: new Date().toISOString(),
      featureCount: areas.length,
    },
    features: areas.map((pa) => {
      const [cLat, cLon] = computePolygonCentroid(pa.geometry);
      const areaKm2 = Number(computePolygonAreaKm2(pa.geometry).toFixed(2));
      const perimKm = Number(computePolygonPerimeterKm(pa.geometry).toFixed(2));
      const dms = formatCoordinateAsDms(cLat, cLon);
      const utm = wgs84ToUtm(cLat, cLon);
      return {
        type: 'Feature',
        properties: {
          ...pa.properties,
          area_km2: areaKm2,
          area_ha: Math.round(areaKm2 * 100),
          perimeter_km: perimKm,
          centroid_lat: Number(cLat.toFixed(6)),
          centroid_lon: Number(cLon.toFixed(6)),
          centroid_dms: dms.dmsPair,
          utm_epsg: utm.epsg,
          utm_easting: Math.round(utm.easting),
          utm_northing: Math.round(utm.northing),
        },
        geometry: pa.geometry,
      };
    }),
  };
}

function buildAoiKml(areas: ProtectedAreaFeature[]): string {
  const placemarks = areas
    .map((pa) => {
      const ring = pa.geometry.coordinates[0] ?? [];
      const coords = ring.map(([lon, lat]) => `${lon},${lat},0`).join(' ');
      return `<Placemark><name>${escapeHtml(pa.properties.name)}</name><description>${escapeHtml(pa.properties.featureCategory)} · ${escapeHtml(pa.properties.designation)} (${escapeHtml(pa.properties.iucnCategory)})</description><Polygon><outerBoundaryIs><LinearRing><coordinates>${coords}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>TerraNova Tanzania Areas of Interest</name>${placemarks}</Document></kml>`;
}

function buildAoiGpxWaypoints(areas: ProtectedAreaFeature[]): string {
  const wpts = areas
    .map((pa) => {
      const [lat, lon] = computePolygonCentroid(pa.geometry);
      return `<wpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><name>${escapeHtml(pa.properties.name)}</name><desc>${escapeHtml(pa.properties.featureCategory)} · Est. ${pa.properties.establishedYear}</desc></wpt>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="TerraNova Intelligence"><metadata><name>Tanzania Areas of Interest Navigation Waypoints</name></metadata>${wpts}</gpx>`;
}

function buildSingleAreaCsv(
  pa: ProtectedAreaFeature,
  meta: {
    lat: number;
    lon: number;
    areaKm2: number;
    perimeterKm: number;
    dmsPair: string;
    utmEpsg: string;
    utmEasting: number;
    utmNorthing: number;
    distDodomaKm: number;
    bearing: string;
    profile: EcologicalProfile;
    fieldNote: string;
  }
): string {
  const ring = pa.geometry.coordinates[0] ?? [];
  const rows: string[][] = [
    ['Field', 'Value'],
    ['Area Name', pa.properties.name],
    ['Category', pa.properties.featureCategory],
    ['Legal Designation', pa.properties.designation],
    ['IUCN Category', pa.properties.iucnCategory],
    ['Established Year', String(pa.properties.establishedYear)],
    ['Managing Authority', meta.profile.authority],
    ['Biome', meta.profile.biome],
    ['Flagship Species', meta.profile.flagshipSpecies],
    ['Climate & Hydrology', meta.profile.climateHydrology],
    ['Buffer Directive', meta.profile.bufferDirective],
    ['Area (km2)', meta.areaKm2.toFixed(2)],
    ['Area (hectares)', String(Math.round(meta.areaKm2 * 100))],
    ['Perimeter (km)', meta.perimeterKm.toFixed(2)],
    ['Centroid Latitude (WGS84)', meta.lat.toFixed(6)],
    ['Centroid Longitude (WGS84)', meta.lon.toFixed(6)],
    ['Centroid DMS', meta.dmsPair],
    ['UTM Projection', `${meta.utmEpsg} E:${Math.round(meta.utmEasting)} N:${Math.round(meta.utmNorthing)}`],
    ['Distance from Dodoma', `${Math.round(meta.distDodomaKm)} km ${meta.bearing}`],
    ['Boundary Vertex Count', String(ring.length)],
    ['Officer Field Notes', meta.fieldNote || 'None recorded'],
    ['', ''],
    ['Boundary Vertex #', 'Latitude (WGS84)', 'Longitude (WGS84)'],
    ...ring.map(([lon, lat], i) => [String(i + 1), lat.toFixed(6), lon.toFixed(6)]),
  ];
  return rows
    .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

function buildDossierHtmlReport(
  pa: ProtectedAreaFeature,
  meta: {
    lat: number;
    lon: number;
    areaKm2: number;
    perimeterKm: number;
    dmsPair: string;
    utmLabel: string;
    bbox: { minLat: number; maxLat: number; minLon: number; maxLon: number };
    distDodomaKm: number;
    bearing: string;
    profile: EcologicalProfile;
    videos: AreaVideoItem[];
    fieldNote: string;
  }
): string {
  const videoListHtml = meta.videos
    .map(
      (v) =>
        `<li><strong>${escapeHtml(v.title)}</strong> (${escapeHtml(v.sourceLabel)} · ${escapeHtml(v.duration)}) — ${escapeHtml(v.description)}${v.watchUrl ? ` [<a href="${escapeHtml(v.watchUrl)}">${escapeHtml(v.watchUrl)}</a>]` : ' [Local Attached Video]'}</li>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(pa.properties.name)} — TerraNova Area of Interest Dossier</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; max-width: 960px; margin: 32px auto; padding: 0 20px; line-height: 1.55; }
  header { background: #072620; color: #fff; padding: 24px 28px; border-radius: 12px; }
  header h1 { margin: 0 0 6px; font-size: 24px; }
  header p { margin: 0; color: #a7f3d0; font-size: 13px; }
  h2 { color: #065f46; border-bottom: 2px solid #d1fae5; padding-bottom: 6px; margin-top: 26px; font-size: 17px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-top: 14px; }
  .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; }
  .label { font-size: 11px; text-transform: uppercase; color: #64748b; }
  .val { font-weight: 700; font-size: 14px; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; width: 220px; }
  footer { margin-top: 36px; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 12px; }
</style>
</head>
<body>
  <header>
    <h1>${escapeHtml(pa.properties.name)}</h1>
    <p>${escapeHtml(pa.properties.featureCategory)} · ${escapeHtml(pa.properties.designation)} · IUCN ${escapeHtml(pa.properties.iucnCategory)} · Established ${pa.properties.establishedYear}</p>
  </header>

  <div class="grid">
    <div class="card"><div class="label">Total Area</div><div class="val">${meta.areaKm2.toFixed(2)} km² (${Math.round(meta.areaKm2 * 100).toLocaleString()} ha)</div></div>
    <div class="card"><div class="label">Boundary Perimeter</div><div class="val">${meta.perimeterKm.toFixed(2)} km</div></div>
    <div class="card"><div class="label">Centroid (WGS84)</div><div class="val">${meta.lat.toFixed(5)}, ${meta.lon.toFixed(5)}</div></div>
    <div class="card"><div class="label">From Dodoma Capital</div><div class="val">${Math.round(meta.distDodomaKm)} km ${escapeHtml(meta.bearing)}</div></div>
  </div>

  <h2>Ecological & Legal Profile</h2>
  <table>
    <tr><th>Managing Authority</th><td>${escapeHtml(meta.profile.authority)}</td></tr>
    <tr><th>Legal Mandate</th><td>${escapeHtml(meta.profile.legalMandate)}</td></tr>
    <tr><th>Conservation Priority</th><td>${escapeHtml(meta.profile.conservationPriority)}</td></tr>
    <tr><th>Dominant Biome</th><td>${escapeHtml(meta.profile.biome)}</td></tr>
    <tr><th>Flagship Wildlife & Flora</th><td>${escapeHtml(meta.profile.flagshipSpecies)}</td></tr>
    <tr><th>Climate & Hydrology</th><td>${escapeHtml(meta.profile.climateHydrology)}</td></tr>
    <tr><th>QGIS Buffer Directive</th><td>${escapeHtml(meta.profile.bufferDirective)}</td></tr>
  </table>

  <h2>Geospatial Coordinates & Extent</h2>
  <table>
    <tr><th>DMS Coordinates</th><td>${escapeHtml(meta.dmsPair)}</td></tr>
    <tr><th>UTM Projection</th><td>${escapeHtml(meta.utmLabel)}</td></tr>
    <tr><th>Bounding Box (WGS84)</th><td>Lat ${meta.bbox.minLat.toFixed(5)} to ${meta.bbox.maxLat.toFixed(5)} · Lon ${meta.bbox.minLon.toFixed(5)} to ${meta.bbox.maxLon.toFixed(5)}</td></tr>
    <tr><th>Boundary Vertices</th><td>${pa.geometry.coordinates[0]?.length ?? 0} coordinate nodes</td></tr>
  </table>

  ${
    meta.fieldNote.trim()
      ? `<h2>Officer Field Notes</h2><p>${escapeHtml(meta.fieldNote).replace(/\n/g, '<br/>')}</p>`
      : ''
  }

  <h2>Relevant Conservation Videos & References</h2>
  <ul>${videoListHtml}</ul>

  <footer>
    Generated by TerraNova Intelligence™ — Founded by Sospeter Mkombo · Exported ${new Date().toISOString()}
  </footer>
</body>
</html>`;
}

export const AreasOfInterestView: React.FC<AreasOfInterestViewProps> = ({
  protectedAreas,
  onNavigateToMap,
  onlineMode = true,
  canExport = true,
  token,
  aoiContributions = [],
  onContributionsChanged,
  onOfficialLayersSynced,
  currentUsername,
  isAdmin = false,
}) => {
  const [activeTab, setActiveTab] = useState<'All' | ProtectedFeatureCategory>('All');
  const [search, setSearch] = useState('');
  const [selectedNavArea, setSelectedNavArea] = useState<ProtectedAreaFeature | null>(
    protectedAreas[0] ?? null
  );
  // Direct entry into full Area Dossier & Media Hub
  const [enteredAreaId, setEnteredAreaId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'photos' | 'videos' | 'docs' | 'downloads'>('overview');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportingAll, setExportingAll] = useState(false);
  const [exportingCustom, setExportingCustom] = useState(false);

  // Per-area local fallback uploads & field notes
  const [userPhotosByArea, setUserPhotosByArea] = useState<Record<string, AreaPhotoItem[]>>({});
  const [userVideosByArea, setUserVideosByArea] = useState<Record<string, AreaVideoItem[]>>({});
  const [fieldNotesByArea, setFieldNotesByArea] = useState<Record<string, string>>({});
  const [downloadSelection, setDownloadSelection] = useState<DownloadSelection>(
    DEFAULT_DOWNLOAD_SELECTION
  );
  const [lightboxPhotoIndex, setLightboxPhotoIndex] = useState<number | null>(null);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Persistent Server Contribution Form state (Photos, Videos & Documentation)
  const [contribKind, setContribKind] = useState<'photo' | 'video' | 'document'>('document');
  const [contribTitle, setContribTitle] = useState('');
  const [contribCaption, setContribCaption] = useState('');
  const [contribCategory, setContribCategory] = useState('Field Survey Report');
  const [contribFile, setContribFile] = useState<File | null>(null);
  const [uploadingContrib, setUploadingContrib] = useState(false);
  const [contribError, setContribError] = useState<string | null>(null);

  // Live-validated external photo / video link form state
  const [showPhotoLinkForm, setShowPhotoLinkForm] = useState(false);
  const [showVideoLinkForm, setShowVideoLinkForm] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkTitleInput, setLinkTitleInput] = useState('');
  const [linkCaptionInput, setLinkCaptionInput] = useState('');
  const [validatingLink, setValidatingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const enrichedAreas = useMemo(() => {
    return protectedAreas.map((pa) => {
      const [lat, lon] = computePolygonCentroid(pa.geometry);
      const areaKm2 = computePolygonAreaKm2(pa.geometry);
      const perimeterKm = computePolygonPerimeterKm(pa.geometry);
      const dms = formatCoordinateAsDms(lat, lon);
      const utm = wgs84ToUtm(lat, lon);
      const distDodomaKm = haversineDistanceKm(-6.163, 35.7516, lat, lon);
      const bearingDodoma = computeBearingDeg(-6.163, 35.7516, lat, lon);
      const photo = CATEGORY_PHOTOS[pa.properties.featureCategory] ?? CATEGORY_PHOTOS['Forest Reserve'];
      const profile = getEcologicalProfile(pa);
      const ring = pa.geometry.coordinates[0] ?? [];
      let minLat = lat;
      let maxLat = lat;
      let minLon = lon;
      let maxLon = lon;
      ring.forEach(([rLon, rLat]) => {
        if (rLat < minLat) minLat = rLat;
        if (rLat > maxLat) maxLat = rLat;
        if (rLon < minLon) minLon = rLon;
        if (rLon > maxLon) maxLon = rLon;
      });
      return {
        pa,
        lat,
        lon,
        areaKm2,
        perimeterKm,
        dms,
        utm,
        distDodomaKm,
        bearingDodoma,
        photo,
        profile,
        bbox: { minLat, maxLat, minLon, maxLon },
      };
    });
  }, [protectedAreas]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedAreas.filter((item) => {
      if (activeTab !== 'All' && item.pa.properties.featureCategory !== activeTab) return false;
      if (
        q &&
        !item.pa.properties.name.toLowerCase().includes(q) &&
        !item.pa.properties.featureCategory.toLowerCase().includes(q) &&
        !item.pa.properties.designation.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [enrichedAreas, activeTab, search]);

  const enteredItem = useMemo(
    () => (enteredAreaId ? enrichedAreas.find((e) => e.pa.properties.id === enteredAreaId) ?? null : null),
    [enrichedAreas, enteredAreaId]
  );

  const activeNavItem = useMemo(
    () =>
      enrichedAreas.find((e) => e.pa.properties.id === selectedNavArea?.properties.id) ??
      filtered[0] ??
      enrichedAreas[0] ??
      null,
    [enrichedAreas, selectedNavArea, filtered]
  );

  const enterAreaDirectly = (
    item: (typeof enrichedAreas)[number],
    initialTab: 'overview' | 'photos' | 'videos' | 'docs' | 'downloads' = 'overview'
  ) => {
    setSelectedNavArea(item.pa);
    setEnteredAreaId(item.pa.properties.id);
    setDetailTab(initialTab);
    setLightboxPhotoIndex(null);
    const defaultVids = getCuratedVideosForArea(item.pa);
    setActiveVideoId(defaultVids[0]?.id ?? null);
    setStatusNotice(null);
    setContribError(null);
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsDataURL(file);
    });

  const persistContributionToServer = async (params: {
    areaId: string;
    areaName: string;
    kind: 'photo' | 'video' | 'document';
    title: string;
    caption: string;
    category: string;
    file: File;
  }): Promise<boolean> => {
    if (!token) return false;
    if (params.file.size > 28 * 1024 * 1024) {
      setContribError('File exceeds the 28 MB server upload limit.');
      return false;
    }
    const base64Data = await readFileAsDataUrl(params.file);
    const res = await fetch('/api/aoi-contributions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        areaId: params.areaId,
        areaName: params.areaName,
        kind: params.kind,
        title: params.title,
        caption: params.caption,
        category: params.category,
        fileName: params.file.name,
        mimeType: params.file.type || 'application/octet-stream',
        base64Data,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setContribError(data.error || 'Failed to save contribution to server.');
      return false;
    }
    if (onContributionsChanged) await onContributionsChanged();
    return true;
  };

  const handleSubmitContribution = async (
    e: React.FormEvent,
    areaId: string,
    areaName: string
  ) => {
    e.preventDefault();
    if (!contribFile) {
      setContribError('Choose a photo, video, or document file to contribute.');
      return;
    }
    const cleanTitle = contribTitle.trim() || contribFile.name.replace(/\.[^.]+$/, '');
    setContribError(null);
    setUploadingContrib(true);
    try {
      const saved = await persistContributionToServer({
        areaId,
        areaName,
        kind: contribKind,
        title: cleanTitle,
        caption: contribCaption.trim() || `Contributed ${contribKind} for ${areaName}`,
        category: contribCategory,
        file: contribFile,
      });
      if (saved) {
        setContribTitle('');
        setContribCaption('');
        setContribFile(null);
        setStatusNotice(
          `Saved "${cleanTitle}" (${contribKind}) permanently to ${areaName} archive.`
        );
      }
    } catch (err) {
      setContribError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingContrib(false);
    }
  };

  const handleDeleteContribution = async (id: string, title: string) => {
    if (!token) return;
    const res = await fetch(`/api/aoi-contributions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      if (onContributionsChanged) await onContributionsChanged();
      setStatusNotice(`Removed contribution "${title}".`);
    }
  };

  const handleSubmitVerifiedMediaLink = async (
    e: React.FormEvent,
    kind: 'photo' | 'video',
    areaId: string,
    areaName: string
  ) => {
    e.preventDefault();
    if (!token) {
      setLinkError('Sign in to save verified media links.');
      return;
    }
    const cleanUrl = linkUrlInput.trim();
    if (!cleanUrl) {
      setLinkError(`Paste a public HTTPS ${kind === 'video' ? 'YouTube / Vimeo / MP4' : 'image'} URL.`);
      return;
    }
    setValidatingLink(true);
    setLinkError(null);
    try {
      const res = await fetch('/api/aoi-contributions/link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          areaId,
          areaName,
          kind,
          url: cleanUrl,
          title: linkTitleInput.trim(),
          caption: linkCaptionInput.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLinkError(data.error || 'Link validation failed.');
        return;
      }
      setLinkUrlInput('');
      setLinkTitleInput('');
      setLinkCaptionInput('');
      if (kind === 'photo') setShowPhotoLinkForm(false);
      else {
        setShowVideoLinkForm(false);
        if (data.contribution?.id) setActiveVideoId(String(data.contribution.id));
      }
      if (onContributionsChanged) await onContributionsChanged();
      setStatusNotice(
        `Verified & saved ${kind} link "${data.contribution?.title || cleanUrl}" to ${areaName}.`
      );
    } catch {
      setLinkError('Network error while validating link.');
    } finally {
      setValidatingLink(false);
    }
  };

  const handleUploadFieldPhotos = async (areaId: string, areaName: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (token) {
      setUploadingContrib(true);
      let savedCount = 0;
      try {
        for (const file of Array.from(files)) {
          const ok = await persistContributionToServer({
            areaId,
            areaName,
            kind: 'photo',
            title: file.name.replace(/\.[^.]+$/, ''),
            caption: `Contributed high-resolution field photo (${(file.size / 1024).toFixed(0)} KB)`,
            category: 'Field Photo Contribution',
            file,
          });
          if (ok) savedCount++;
        }
        if (savedCount > 0) {
          setStatusNotice(`Uploaded and permanently saved ${savedCount} field photo(s) to ${areaName}.`);
          return;
        }
      } finally {
        setUploadingContrib(false);
      }
    }
    const added: AreaPhotoItem[] = Array.from(files).map((file, idx) => ({
      id: `user-photo-${Date.now()}-${idx}`,
      src: URL.createObjectURL(file),
      title: file.name.replace(/\.[^.]+$/, ''),
      caption: `Field survey photo attached (${(file.size / 1024).toFixed(0)} KB)`,
      tag: 'Field Upload',
      isUserUploaded: true,
      file,
    }));
    setUserPhotosByArea((prev) => ({
      ...prev,
      [areaId]: [...added, ...(prev[areaId] ?? [])],
    }));
    setStatusNotice(`Added ${added.length} field photo(s) to this Area of Interest.`);
  };

  const handleUploadFieldVideos = async (areaId: string, areaName: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (token) {
      setUploadingContrib(true);
      let savedCount = 0;
      try {
        for (const file of Array.from(files)) {
          const ok = await persistContributionToServer({
            areaId,
            areaName,
            kind: 'video',
            title: file.name.replace(/\.[^.]+$/, ''),
            caption: `Contributed field inspection video (${(file.size / (1024 * 1024)).toFixed(2)} MB)`,
            category: 'Field Video Contribution',
            file,
          });
          if (ok) savedCount++;
        }
        if (savedCount > 0) {
          setStatusNotice(`Uploaded and permanently saved ${savedCount} field video(s) to ${areaName}.`);
          return;
        }
      } finally {
        setUploadingContrib(false);
      }
    }
    const added: AreaVideoItem[] = Array.from(files).map((file, idx) => ({
      id: `user-video-${Date.now()}-${idx}`,
      title: file.name.replace(/\.[^.]+$/, ''),
      description: `Local field inspection video attached (${(file.size / (1024 * 1024)).toFixed(2)} MB). Plays offline & included in ZIP download.`,
      duration: 'Local Clip',
      sourceLabel: 'Field Video Upload',
      localObjectUrl: URL.createObjectURL(file),
      isUserUploaded: true,
      file,
    }));
    setUserVideosByArea((prev) => ({
      ...prev,
      [areaId]: [...added, ...(prev[areaId] ?? [])],
    }));
    setActiveVideoId(added[0].id);
    setStatusNotice(`Added ${added.length} local field video(s) for direct viewing & download.`);
  };

  const packageAreasAsGeoPackageZip = async (
    items: typeof enrichedAreas,
    slug: string
  ): Promise<Blob> => {
    const zip = new JSZip();
    const rawAreas = items.map((i) => i.pa);

    zip.file(`${slug}.gpkg.geojson`, JSON.stringify(buildAoiGeoPackageJson(rawAreas), null, 2));
    zip.file(`${slug}_google_earth.kml`, buildAoiKml(rawAreas));
    zip.file(`${slug}_gps_navigation.gpx`, buildAoiGpxWaypoints(rawAreas));
    const shpBlob = await exportPolygonsAsShapefileZip(
      slug,
      items.map((item) => ({
        name: item.pa.properties.name,
        kind: item.pa.properties.featureCategory,
        ring: item.pa.geometry.coordinates[0] ?? [],
        areaKm2: Number(item.areaKm2.toFixed(2)),
        perimeterKm: Number(item.perimeterKm.toFixed(2)),
        pointCount: item.pa.geometry.coordinates[0]?.length ?? 0,
      }))
    );
    zip.file(`${slug}_shapefile_wgs84.zip`, shpBlob);

    const seenCategories = new Set<ProtectedFeatureCategory>();
    for (const item of items) {
      const cat = item.pa.properties.featureCategory;
      if (seenCategories.has(cat)) continue;
      seenCategories.add(cat);
      try {
        const resp = await fetch(item.photo.image);
        if (resp.ok) {
          const imgBlob = await resp.blob();
          const catSlug = cat.toLowerCase().replace(/[^a-z0-9]+/g, '_');
          zip.file(`photos/${catSlug}_highres.jpg`, imgBlob);
        }
      } catch {
        // ignore if fetch unavailable
      }
    }

    zip.file(
      'README_TERRANOVA_GEOPACKAGE.txt',
      [
        'TerraNova Intelligence™ — Tanzania Areas of Interest GeoPackage & High-Res Photo Archive',
        'Founded by Sospeter Mkombo',
        `Exported: ${new Date().toISOString()}`,
        `Total Areas Included: ${items.length}`,
        'CRS: EPSG:4326 (WGS84) & UTM Zone 36S–37S',
      ].join('\n')
    );

    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  };

  const handleDownloadSingle = async (item: (typeof enrichedAreas)[number]) => {
    if (!canExport) return;
    setExportingId(item.pa.properties.id);
    try {
      const slug = item.pa.properties.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const blob = await packageAreasAsGeoPackageZip([item], slug);
      triggerDownload(blob, `${slug}_geopackage_photo_bundle.zip`);
    } finally {
      setExportingId(null);
    }
  };

  const handleExportAllFiltered = async () => {
    if (!canExport || filtered.length === 0) return;
    setExportingAll(true);
    try {
      const slug =
        activeTab === 'All'
          ? 'tanzania_all_areas_of_interest'
          : `tanzania_${activeTab.toLowerCase().replace(/\s+/g, '_')}`;
      const blob = await packageAreasAsGeoPackageZip(filtered, slug);
      triggerDownload(blob, `TerraNova_${slug}_GeoPackages.zip`);
    } finally {
      setExportingAll(false);
    }
  };

  const handleDownloadSelectedForEnteredArea = async (item: (typeof enrichedAreas)[number]) => {
    if (!canExport) return;
    const anySelected = Object.values(downloadSelection).some(Boolean);
    if (!anySelected) {
      setStatusNotice('Select at least one information package to download.');
      return;
    }

    setExportingCustom(true);
    try {
      const zip = new JSZip();
      const slug = item.pa.properties.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const areaId = item.pa.properties.id;
      const curatedVids = getCuratedVideosForArea(item.pa);
      const localVids = userVideosByArea[areaId] ?? [];
      const allVids = [...localVids, ...curatedVids];
      const fieldNote = fieldNotesByArea[areaId] ?? '';
      const utmLabel = `${item.utm.epsg} (Zone ${item.utm.zone}${item.utm.hemisphere}) E:${Math.round(item.utm.easting)} N:${Math.round(item.utm.northing)}`;

      if (downloadSelection.dossierHtml) {
        const html = buildDossierHtmlReport(item.pa, {
          lat: item.lat,
          lon: item.lon,
          areaKm2: item.areaKm2,
          perimeterKm: item.perimeterKm,
          dmsPair: item.dms.dmsPair,
          utmLabel,
          bbox: item.bbox,
          distDodomaKm: item.distDodomaKm,
          bearing: item.bearingDodoma.cardinal,
          profile: item.profile,
          videos: allVids,
          fieldNote,
        });
        zip.file(`${slug}_full_dossier_report.html`, html);
      }

      if (downloadSelection.geojson) {
        zip.file(`${slug}.gpkg.geojson`, JSON.stringify(buildAoiGeoPackageJson([item.pa]), null, 2));
      }

      if (downloadSelection.kml) {
        zip.file(`${slug}_google_earth.kml`, buildAoiKml([item.pa]));
      }

      if (downloadSelection.gpx) {
        zip.file(`${slug}_gps_navigation.gpx`, buildAoiGpxWaypoints([item.pa]));
      }

      if (downloadSelection.shapefile) {
        const shpBlob = await exportPolygonsAsShapefileZip(slug, [
          {
            name: item.pa.properties.name,
            kind: item.pa.properties.featureCategory,
            ring: item.pa.geometry.coordinates[0] ?? [],
            areaKm2: Number(item.areaKm2.toFixed(2)),
            perimeterKm: Number(item.perimeterKm.toFixed(2)),
            pointCount: item.pa.geometry.coordinates[0]?.length ?? 0,
          },
        ]);
        zip.file(`${slug}_shapefile_wgs84.zip`, shpBlob);
      }

      if (downloadSelection.csvAttributes) {
        const csv = buildSingleAreaCsv(item.pa, {
          lat: item.lat,
          lon: item.lon,
          areaKm2: item.areaKm2,
          perimeterKm: item.perimeterKm,
          dmsPair: item.dms.dmsPair,
          utmEpsg: item.utm.epsg,
          utmEasting: item.utm.easting,
          utmNorthing: item.utm.northing,
          distDodomaKm: item.distDodomaKm,
          bearing: item.bearingDodoma.cardinal,
          profile: item.profile,
          fieldNote,
        });
        zip.file(`${slug}_coordinates_and_info.csv`, csv);
      }

      if (downloadSelection.photos) {
        const curatedGallery = item.photo.gallery;
        for (let i = 0; i < curatedGallery.length; i++) {
          const g = curatedGallery[i];
          try {
            const resp = await fetch(g.src);
            if (resp.ok) {
              const blob = await resp.blob();
              const pSlug = g.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
              zip.file(`photos/${i + 1}_${pSlug}.jpg`, blob);
            }
          } catch {
            // continue
          }
        }
      }

      if (downloadSelection.videoManifest) {
        zip.file(
          `${slug}_videos_and_references.json`,
          JSON.stringify(
            {
              area: item.pa.properties.name,
              category: item.pa.properties.featureCategory,
              authority: item.profile.authority,
              exportedAt: new Date().toISOString(),
              videos: allVids.map((v) => ({
                title: v.title,
                description: v.description,
                duration: v.duration,
                source: v.sourceLabel,
                watchUrl: v.watchUrl ?? 'Attached local video file',
              })),
            },
            null,
            2
          )
        );
      }

      if (downloadSelection.userMedia) {
        const uPhotos = userPhotosByArea[areaId] ?? [];
        for (const up of uPhotos) {
          if (up.file) zip.file(`field_uploads/photos/${up.file.name}`, up.file);
        }
        const uVideos = userVideosByArea[areaId] ?? [];
        for (const uv of uVideos) {
          if (uv.file) zip.file(`field_uploads/videos/${uv.file.name}`, uv.file);
        }
      }

      const finalBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      triggerDownload(finalBlob, `TerraNova_${slug}_Information_Package.zip`);
      setStatusNotice(`Downloaded custom information package for ${item.pa.properties.name}.`);
    } finally {
      setExportingCustom(false);
    }
  };

  // =========================================================================
  // DIRECT AREA OF INTEREST DOSSIER & MEDIA HUB VIEW (WHEN ENTERED)
  // =========================================================================
  if (enteredItem) {
    const areaId = enteredItem.pa.properties.id;
    const areaServerContribs = aoiContributions.filter((c) => c.areaId === areaId);
    const serverContribPhotos: AreaPhotoItem[] = areaServerContribs
      .filter((c) => c.kind === 'photo')
      .map((c) => ({
        id: c.id,
        src: c.externalUrl || c.downloadUrl,
        title: c.title,
        caption: `${c.caption} · Contributed by @${c.uploadedBy}`,
        tag: c.verifiedMedia ? 'Verified Link' : c.category || 'User Contribution',
        isUserUploaded: true,
      }));
    const serverContribVideos: AreaVideoItem[] = areaServerContribs
      .filter((c) => c.kind === 'video')
      .map((c) => ({
        id: c.id,
        title: c.title,
        description: c.externalUrl
          ? `${c.caption} · Verified link added by @${c.uploadedBy}`
          : `${c.caption} · Contributed by @${c.uploadedBy} (${(c.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`,
        duration: c.verifiedMedia ? 'Verified Link' : 'Contributed Video',
        sourceLabel: `@${c.uploadedBy} · ${c.category}`,
        embedUrl: c.embedUrl,
        watchUrl: c.externalUrl,
        thumbnailUrl: c.thumbnailUrl,
        localObjectUrl: c.embedUrl ? undefined : c.downloadUrl,
        isUserUploaded: true,
      }));
    const areaDocuments = areaServerContribs.filter((c) => c.kind === 'document');

    const curatedPhotos: AreaPhotoItem[] = enteredItem.photo.gallery.map((g, idx) => ({
      id: `curated-${areaId}-${idx}`,
      src: g.src,
      title: g.title,
      caption: g.caption,
      tag: g.tag,
    }));
    const userPhotos = userPhotosByArea[areaId] ?? [];
    const allPhotos = [...serverContribPhotos, ...userPhotos, ...curatedPhotos];

    const curatedVideos = getCuratedVideosForArea(enteredItem.pa);
    const userVideos = userVideosByArea[areaId] ?? [];
    const allVideos = [...serverContribVideos, ...userVideos, ...curatedVideos];
    const selectedVideo = allVideos.find((v) => v.id === activeVideoId) ?? allVideos[0] ?? null;
    const fieldNote = fieldNotesByArea[areaId] ?? '';
    const slug = enteredItem.pa.properties.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const utmLabel = `${enteredItem.utm.epsg} (Zone ${enteredItem.utm.zone}${enteredItem.utm.hemisphere}) E:${Math.round(enteredItem.utm.easting)} N:${Math.round(enteredItem.utm.northing)}`;

    return (
      <div className="space-y-5">
        {/* Sticky Direct Entry Top Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEnteredAreaId(null);
                setLightboxPhotoIndex(null);
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Areas of Interest</span>
            </button>

            <select
              value={areaId}
              onChange={(e) => {
                const next = enrichedAreas.find((a) => a.pa.properties.id === e.target.value);
                if (next) enterAreaDirectly(next, detailTab);
              }}
              aria-label="Switch Area of Interest"
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white max-w-[260px]"
            >
              {enrichedAreas.map((a) => (
                <option key={a.pa.properties.id} value={a.pa.properties.id}>
                  {a.pa.properties.name} ({a.pa.properties.featureCategory})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onNavigateToMap(enteredItem.lat, enteredItem.lon, enteredItem.pa.properties.name)
              }
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Open on GIS Map</span>
            </button>
            <button
              type="button"
              disabled={!canExport || exportingCustom}
              onClick={() => {
                setDetailTab('downloads');
                void handleDownloadSelectedForEnteredArea(enteredItem);
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-sky-700 hover:bg-sky-800 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingCustom ? 'Packaging...' : 'Download All Selected (.zip)'}</span>
            </button>
          </div>
        </div>

        {/* Hero Visual Banner */}
        <div className="relative rounded-2xl overflow-hidden border border-emerald-900/30 min-h-[220px] sm:min-h-[260px] flex flex-col justify-end">
          <img
            src={enteredItem.photo.image}
            alt={enteredItem.pa.properties.name}
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/55 to-slate-950/20" />
          <div className="relative p-5 sm:p-6 text-white space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="px-2.5 py-0.5 rounded bg-emerald-600/90 text-white font-semibold">
                {enteredItem.pa.properties.featureCategory}
              </span>
              <span className="px-2.5 py-0.5 rounded bg-slate-900/80 border border-white/20 text-sky-200">
                IUCN {enteredItem.pa.properties.iucnCategory}
              </span>
              <span className="px-2.5 py-0.5 rounded bg-slate-900/80 border border-white/20 text-amber-200">
                Est. {enteredItem.pa.properties.establishedYear}
              </span>
              <span className="px-2.5 py-0.5 rounded bg-slate-900/80 border border-white/20 text-emerald-200">
                {enteredItem.profile.conservationPriority}
              </span>
            </div>

            <div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                {enteredItem.pa.properties.name}
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 mt-1 max-w-3xl">
                {enteredItem.pa.properties.designation} · Managed by {enteredItem.profile.authority}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 font-mono text-xs">
              <div className="p-2.5 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15">
                <div className="text-[10px] text-slate-300 uppercase">Total Area</div>
                <div className="font-bold">
                  {Math.round(enteredItem.areaKm2).toLocaleString()} km²
                </div>
                <div className="text-[10px] text-emerald-200">
                  {Math.round(enteredItem.areaKm2 * 100).toLocaleString()} ha
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15">
                <div className="text-[10px] text-slate-300 uppercase">Perimeter</div>
                <div className="font-bold">{enteredItem.perimeterKm.toFixed(1)} km</div>
                <div className="text-[10px] text-slate-300">
                  {enteredItem.pa.geometry.coordinates[0]?.length ?? 0} boundary nodes
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15">
                <div className="text-[10px] text-slate-300 uppercase">WGS84 Centroid</div>
                <div className="font-bold truncate">
                  {enteredItem.lat.toFixed(4)}, {enteredItem.lon.toFixed(4)}
                </div>
                <div className="text-[10px] text-sky-200 truncate">{enteredItem.dms.dmsPair}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15">
                <div className="text-[10px] text-slate-300 uppercase">From Dodoma</div>
                <div className="font-bold">
                  {Math.round(enteredItem.distDodomaKm)} km {enteredItem.bearingDodoma.cardinal}
                </div>
                <div className="text-[10px] text-slate-300">{enteredItem.utm.epsg}</div>
              </div>
            </div>
          </div>
        </div>

        {statusNotice && (
          <div className="px-4 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
            <span>{statusNotice}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-emerald-700 dark:text-emerald-300 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Section Tabs Inside Direct Area View */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          {[
            { id: 'overview' as const, label: 'Ecological & Spatial Info', icon: Info },
            { id: 'photos' as const, label: `Photos Gallery (${allPhotos.length})`, icon: ImageIcon },
            { id: 'videos' as const, label: `Relevant Videos (${allVideos.length})`, icon: Film },
            { id: 'docs' as const, label: `Contribute & Documentation (${areaServerContribs.length})`, icon: FileText },
            { id: 'downloads' as const, label: 'Download Information Wanted', icon: Download },
          ].map((t) => {
            const Icon = t.icon;
            const active = detailTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setDetailTab(t.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-800 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: COMPLETE ECOLOGICAL, LEGAL & GEOSPATIAL INFORMATION */}
        {detailTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-4">
              <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <BookOpen className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Ecological & Conservation Intelligence Profile</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      Managing Authority
                    </div>
                    <div className="font-semibold text-slate-900 dark:text-white mt-1">
                      {enteredItem.profile.authority}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      Dominant Biome & Habitat
                    </div>
                    <div className="font-medium text-slate-800 dark:text-slate-200 mt-1">
                      {enteredItem.profile.biome}
                    </div>
                  </div>
                </div>

                <div className="space-y-3 text-xs text-slate-700 dark:text-slate-300">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white mb-0.5">
                      Legal Protection Mandate
                    </div>
                    <p>{enteredItem.profile.legalMandate}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white mb-0.5">
                      Flagship Wildlife, Flora & Biodiversity
                    </div>
                    <p>{enteredItem.profile.flagshipSpecies}</p>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white mb-0.5">
                      Climate & Watershed Hydrology
                    </div>
                    <p>{enteredItem.profile.climateHydrology}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70">
                    <div className="font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5 mb-1">
                      <ShieldCheck className="w-4 h-4" />
                      <span>QGIS 0–5 / &gt;5–10 / &gt;10–15 km Buffer Compliance Directive</span>
                    </div>
                    <p className="text-amber-900/90 dark:text-amber-200/90">
                      {enteredItem.profile.bufferDirective}
                    </p>
                  </div>
                </div>
              </div>

              {/* Officer Field Notes (Saved into Dossier Export) */}
              <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Field Officer Notes & Local Observations
                  </div>
                  <span className="text-[11px] text-slate-500">Included in HTML & CSV exports</span>
                </div>
                <textarea
                  rows={3}
                  value={fieldNote}
                  onChange={(e) =>
                    setFieldNotesByArea((prev) => ({ ...prev, [areaId]: e.target.value }))
                  }
                  placeholder={`Record access roads, ranger contacts, encroachment alerts, or survey notes for ${enteredItem.pa.properties.name}...`}
                  className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            {/* Spatial Telemetry & Quick Preview Card */}
            <div className="lg:col-span-5 space-y-4">
              <div className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-3">
                <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Compass className="w-4 h-4 text-sky-600" />
                  <span>Geospatial Reference Coordinates</span>
                </div>

                <div className="space-y-2 font-mono text-xs">
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">WGS84 Decimal</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {enteredItem.lat.toFixed(6)}, {enteredItem.lon.toFixed(6)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">DMS</span>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {enteredItem.dms.dmsPair}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">UTM Grid</span>
                    <span className="font-semibold text-slate-900 dark:text-white text-right">
                      {utmLabel}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">Latitude Span</span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {enteredItem.bbox.minLat.toFixed(4)}° to {enteredItem.bbox.maxLat.toFixed(4)}°
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">Longitude Span</span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {enteredItem.bbox.minLon.toFixed(4)}° to {enteredItem.bbox.maxLon.toFixed(4)}°
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5">
                    <span className="text-slate-500">Dodoma Bearing</span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {Math.round(enteredItem.distDodomaKm)} km · {enteredItem.bearingDodoma.deg}° ({enteredItem.bearingDodoma.cardinal})
                    </span>
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailTab('photos')}
                    className="flex-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>View {allPhotos.length} Photos</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab('videos')}
                    className="flex-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>Watch {allVideos.length} Videos</span>
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2.5">
                <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Quick Single-File Exports
                </div>
                {!canExport ? (
                  <div className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Export permission is restricted for your account role.</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const html = buildDossierHtmlReport(enteredItem.pa, {
                          lat: enteredItem.lat,
                          lon: enteredItem.lon,
                          areaKm2: enteredItem.areaKm2,
                          perimeterKm: enteredItem.perimeterKm,
                          dmsPair: enteredItem.dms.dmsPair,
                          utmLabel,
                          bbox: enteredItem.bbox,
                          distDodomaKm: enteredItem.distDodomaKm,
                          bearing: enteredItem.bearingDodoma.cardinal,
                          profile: enteredItem.profile,
                          videos: allVideos,
                          fieldNote,
                        });
                        triggerDownload(new Blob([html], { type: 'text/html' }), `${slug}_dossier.html`);
                      }}
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Dossier HTML</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          new Blob([JSON.stringify(buildAoiGeoPackageJson([enteredItem.pa]), null, 2)], {
                            type: 'application/geo+json',
                          }),
                          `${slug}.gpkg.geojson`
                        )
                      }
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>GeoJSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerDownload(
                          new Blob([buildAoiGpxWaypoints([enteredItem.pa])], {
                            type: 'application/gpx+xml',
                          }),
                          `${slug}_nav.gpx`
                        )
                      }
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5" />
                      <span>GPX Route</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailTab('downloads')}
                      className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>All Downloads →</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: HIGH-RES PHOTOS GALLERY + LOCAL FIELD PHOTO UPLOAD */}
        {detailTab === 'photos' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  High-Resolution Ecosystem & Field Survey Photos
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any photo to view full-screen, download individual images, or attach your own field survey photos for {enteredItem.pa.properties.name}.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {token && onlineMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowPhotoLinkForm((v) => !v);
                      setLinkError(null);
                    }}
                    className="px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{showPhotoLinkForm ? 'Close Link Form' : 'Add Photo URL'}</span>
                  </button>
                )}
                <label className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Attach Field Photos</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadFieldPhotos(areaId, enteredItem.pa.properties.name, e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {showPhotoLinkForm && (
              <form
                onSubmit={(e) => void handleSubmitVerifiedMediaLink(e, 'photo', areaId, enteredItem.pa.properties.name)}
                className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3"
              >
                <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Add Live-Verified HTTPS Photo Link (Checked automatically before saving)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    type="url"
                    required
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://example.org/photo.jpg"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={linkTitleInput}
                    onChange={(e) => setLinkTitleInput(e.target.value)}
                    placeholder="Photo title (optional)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={linkCaptionInput}
                    onChange={(e) => setLinkCaptionInput(e.target.value)}
                    placeholder="Field observation caption (optional)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                {linkError && (
                  <div className="text-xs text-rose-700 dark:text-rose-300">{linkError}</div>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="submit"
                    disabled={validatingLink}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white cursor-pointer disabled:opacity-60"
                  >
                    {validatingLink ? 'Verifying Image URL...' : 'Verify & Save Photo Link'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {allPhotos.map((photo, idx) => (
                <div
                  key={photo.id}
                  className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between group"
                >
                  <div
                    onClick={() => setLightboxPhotoIndex(idx)}
                    className="relative h-52 bg-slate-900 overflow-hidden cursor-pointer"
                  >
                    <img
                      src={photo.src}
                      alt={photo.title}
                      loading="lazy"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.dataset.fallbackApplied) return;
                        img.dataset.fallbackApplied = '1';
                        img.src = enteredItem.photo.image;
                      }}
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-slate-950/80 text-emerald-200 text-[10px] font-mono">
                      {photo.tag}
                    </span>
                  </div>
                  <div className="p-3.5 space-y-2">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {photo.title}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {photo.caption}
                    </p>
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setLightboxPhotoIndex(idx)}
                        className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        Full View
                      </button>
                      <div className="flex items-center gap-1.5">
                        {canExport && (
                          <a
                            href={photo.src}
                            download={`${slug}_${photo.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.jpg`}
                            className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </a>
                        )}
                        {photo.isUserUploaded && (
                          <button
                            type="button"
                            onClick={() => {
                              if (photo.id.startsWith('aoi-contrib-')) {
                                void handleDeleteContribution(photo.id, photo.title);
                              } else {
                                setUserPhotosByArea((prev) => ({
                                  ...prev,
                                  [areaId]: (prev[areaId] ?? []).filter((p) => p.id !== photo.id),
                                }));
                              }
                            }}
                            className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded cursor-pointer"
                            title="Remove attached photo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Lightbox Modal */}
            {lightboxPhotoIndex !== null && allPhotos[lightboxPhotoIndex] && (
              <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4">
                <div className="max-w-4xl w-full bg-slate-900 rounded-2xl border border-slate-700 overflow-hidden shadow-2xl">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 text-white">
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate">
                        {allPhotos[lightboxPhotoIndex].title}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {enteredItem.pa.properties.name} · Photo {lightboxPhotoIndex + 1} of {allPhotos.length}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {canExport && (
                        <a
                          href={allPhotos[lightboxPhotoIndex].src}
                          download={`${slug}_photo_${lightboxPhotoIndex + 1}.jpg`}
                          className="px-2.5 py-1 text-xs rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white flex items-center gap-1"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setLightboxPhotoIndex(null)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="relative bg-black flex items-center justify-center max-h-[70vh]">
                    <img
                      src={allPhotos[lightboxPhotoIndex].src}
                      alt={allPhotos[lightboxPhotoIndex].title}
                      className="max-h-[70vh] w-auto object-contain"
                    />
                  </div>
                  <div className="px-4 py-3 flex items-center justify-between gap-3 text-xs text-slate-300">
                    <p className="truncate">{allPhotos[lightboxPhotoIndex].caption}</p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxPhotoIndex((i) =>
                            i === null ? 0 : (i - 1 + allPhotos.length) % allPhotos.length
                          )
                        }
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxPhotoIndex((i) => (i === null ? 0 : (i + 1) % allPhotos.length))
                        }
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: RELEVANT CONSERVATION VIDEOS + LOCAL FIELD VIDEO PLAYER */}
        {detailTab === 'videos' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Relevant Ecosystem Videos & Field Drone/Inspection Clips
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Watch curated Tanzania conservation documentaries online or attach & play local MP4/WebM field survey videos completely offline.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {token && onlineMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowVideoLinkForm((v) => !v);
                      setLinkError(null);
                    }}
                    className="px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{showVideoLinkForm ? 'Close Link Form' : 'Add YouTube / Video URL'}</span>
                  </button>
                )}
                <label className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer shrink-0">
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Field Video (.mp4/.webm)</span>
                  <input
                    type="file"
                    accept="video/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadFieldVideos(areaId, enteredItem.pa.properties.name, e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {showVideoLinkForm && (
              <form
                onSubmit={(e) => void handleSubmitVerifiedMediaLink(e, 'video', areaId, enteredItem.pa.properties.name)}
                className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-3"
              >
                <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  Add Live-Verified YouTube, Vimeo, or Direct MP4 Link (Embed &amp; status verified live before saving)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    type="url"
                    required
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={linkTitleInput}
                    onChange={(e) => setLinkTitleInput(e.target.value)}
                    placeholder="Title (auto-filled from YouTube if blank)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <input
                    type="text"
                    value={linkCaptionInput}
                    onChange={(e) => setLinkCaptionInput(e.target.value)}
                    placeholder="Brief description (optional)"
                    className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                {linkError && (
                  <div className="text-xs text-rose-700 dark:text-rose-300">{linkError}</div>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="submit"
                    disabled={validatingLink}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white cursor-pointer disabled:opacity-60"
                  >
                    {validatingLink ? 'Validating Video Link...' : 'Verify & Add Video'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Primary Video Player */}
              <div className="lg:col-span-8 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 text-white flex flex-col">
                {selectedVideo ? (
                  <>
                    <div className="aspect-video w-full bg-black flex items-center justify-center">
                      {selectedVideo.localObjectUrl ? (
                        <video
                          key={selectedVideo.id}
                          src={selectedVideo.localObjectUrl}
                          controls
                          className="w-full h-full object-contain"
                        />
                      ) : onlineMode && selectedVideo.embedUrl ? (
                        <iframe
                          key={selectedVideo.id}
                          src={selectedVideo.embedUrl}
                          title={selectedVideo.title}
                          referrerPolicy="strict-origin-when-cross-origin"
                          className="w-full h-full border-0"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                        />
                      ) : (
                        <div className="p-6 text-center space-y-2 max-w-md">
                          <WifiOff className="w-8 h-8 text-amber-400 mx-auto" />
                          <div className="text-sm font-semibold">
                            Offline Mode Active — Online Video Stream Paused
                          </div>
                          <p className="text-xs text-slate-400">
                            Switch to Online Mode to stream verified Tanzania conservation documentaries, or attach a local MP4/WebM field video above for immediate offline playback.
                          </p>
                        </div>
                      )}
                    </div>
                    <div className="p-4 bg-slate-900 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm font-bold">{selectedVideo.title}</div>
                        <div className="flex items-center gap-2">
                          {selectedVideo.localObjectUrl && canExport && (
                            <a
                              href={selectedVideo.localObjectUrl}
                              download={selectedVideo.file?.name || `${slug}_field_video.mp4`}
                              className="px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-700 hover:bg-emerald-600 text-white flex items-center gap-1"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download Clip</span>
                            </a>
                          )}
                          {selectedVideo.watchUrl && onlineMode && (
                            <a
                              href={selectedVideo.watchUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1 text-[11px] font-medium rounded bg-slate-800 hover:bg-slate-700 text-sky-300 flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Watch on YouTube</span>
                            </a>
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-slate-300">{selectedVideo.description}</p>
                    </div>
                  </>
                ) : (
                  <div className="p-10 text-center text-xs text-slate-400">
                    No video selected.
                  </div>
                )}
              </div>

              {/* Video Playlist */}
              <div className="lg:col-span-4 space-y-2.5">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Relevant Videos ({allVideos.length})
                </div>
                {allVideos.map((vid) => {
                  const isCurrent = selectedVideo?.id === vid.id;
                  return (
                    <div
                      key={vid.id}
                      onClick={() => setActiveVideoId(vid.id)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer space-y-1 ${
                        isCurrent
                          ? 'border-emerald-600 bg-emerald-50/80 dark:bg-emerald-950/40'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-400'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {vid.thumbnailUrl && onlineMode ? (
                            <img
                              src={vid.thumbnailUrl}
                              alt={vid.title}
                              loading="lazy"
                              onError={(e) => {
                                const img = e.currentTarget;
                                if (img.dataset.fallbackApplied) return;
                                img.dataset.fallbackApplied = '1';
                                img.src = enteredItem.photo.image;
                              }}
                              className="w-16 h-10 rounded object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                            />
                          ) : (
                            <PlayCircle className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                          )}
                          <span className="text-xs font-semibold text-slate-900 dark:text-white line-clamp-2">
                            {vid.title}
                          </span>
                        </div>
                        {vid.isUserUploaded && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (vid.id.startsWith('aoi-contrib-')) {
                                void handleDeleteContribution(vid.id, vid.title);
                              } else {
                                setUserVideosByArea((prev) => ({
                                  ...prev,
                                  [areaId]: (prev[areaId] ?? []).filter((v) => v.id !== vid.id),
                                }));
                              }
                            }}
                            className="text-rose-600 hover:text-rose-700 cursor-pointer"
                            title="Remove video"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                        <span>{vid.sourceLabel}</span>
                        <span>{vid.duration}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: CONTRIBUTE PHOTOS, VIDEOS & DOCUMENTATION (PERSISTENT ARCHIVE) */}
        {detailTab === 'docs' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Contribution Upload Form */}
            <form
              onSubmit={(e) => void handleSubmitContribution(e, areaId, enteredItem.pa.properties.name)}
              className="lg:col-span-5 p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white/95 dark:bg-slate-900/95 space-y-3.5 text-xs"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>Contribute Media or Documentation</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Upload high-resolution photos, field videos, management plans, EIA reports, gazettement PDFs, or spatial layers for {enteredItem.pa.properties.name}. Files are stored permanently on the server (up to 28 MB).
                </p>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { id: 'photo', label: 'Photo' },
                  { id: 'video', label: 'Video' },
                  { id: 'document', label: 'Document' },
                ] as const).map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setContribKind(k.id)}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                      contribKind === k.id
                        ? 'bg-emerald-800 text-white border-emerald-800'
                        : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Title *
                </label>
                <input
                  type="text"
                  required
                  value={contribTitle}
                  onChange={(e) => setContribTitle(e.target.value)}
                  placeholder={
                    contribKind === 'photo'
                      ? 'e.g. Northern Boundary Beacon Photo'
                      : contribKind === 'video'
                        ? 'e.g. Drone Canopy Inspection Clip'
                        : 'e.g. 2026 Management Plan / Gazettement Notice'
                  }
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Classification / Category
                </label>
                <select
                  value={contribCategory}
                  onChange={(e) => setContribCategory(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Field Survey Report">Field Survey Report</option>
                  <option value="Gazettement / Legal Document">Gazettement / Legal Document</option>
                  <option value="EIA / Biodiversity Study">EIA / Biodiversity Study</option>
                  <option value="Management Plan">Management Plan</option>
                  <option value="High-Res Field Photography">High-Res Field Photography</option>
                  <option value="Drone / Inspection Video">Drone / Inspection Video</option>
                  <option value="GIS Spatial Dataset">GIS Spatial Dataset</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Caption / Field Notes
                </label>
                <textarea
                  rows={2}
                  value={contribCaption}
                  onChange={(e) => setContribCaption(e.target.value)}
                  placeholder="Describe survey date, GPS context, authorship, or key observations..."
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Select File *
                </label>
                <label className="block p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-center cursor-pointer hover:border-emerald-600">
                  <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {contribFile
                      ? `${contribFile.name} (${(contribFile.size / 1024).toFixed(0)} KB)`
                      : contribKind === 'photo'
                        ? 'Choose JPG / PNG / WebP High-Res Image'
                        : contribKind === 'video'
                          ? 'Choose MP4 / WebM / MOV Video Clip'
                          : 'Choose PDF, DOCX, XLSX, CSV, GeoJSON, KML, ZIP or TXT'}
                  </div>
                  <input
                    type="file"
                    accept={
                      contribKind === 'photo'
                        ? 'image/*'
                        : contribKind === 'video'
                          ? 'video/*'
                          : '.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.geojson,.json,.kml,.kmz,.zip,.pptx'
                    }
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setContribFile(f);
                      if (f && !contribTitle.trim()) {
                        setContribTitle(f.name.replace(/\.[^.]+$/, ''));
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {contribError && (
                <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
                  {contribError}
                </div>
              )}

              <button
                type="submit"
                disabled={uploadingContrib || !contribFile || !token}
                className="w-full py-2 px-4 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingContrib ? 'Uploading to Archive...' : 'Save Contribution to Area Archive'}</span>
              </button>
            </form>

            {/* Saved Contributions & Documentation Repository */}
            <div className="lg:col-span-7 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Contributed Documentation, Photos &amp; Videos ({areaServerContribs.length})
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {areaDocuments.length} Document(s) · {serverContribPhotos.length} Photo(s) · {serverContribVideos.length} Video(s) stored for {enteredItem.pa.properties.name}
                  </div>
                </div>
              </div>

              {areaServerContribs.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 space-y-1">
                  <FileText className="w-6 h-6 mx-auto text-slate-400" />
                  <div className="font-medium text-slate-700 dark:text-slate-300">
                    No contributed files uploaded for {enteredItem.pa.properties.name} yet
                  </div>
                  <p>
                    Use the upload form on the left to attach high-resolution field photos, videos, management plans, EIA reports, or official documents.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                  {areaServerContribs.map((c) => {
                    const canDelete = isAdmin || (currentUsername && c.uploadedBy === currentUsername);
                    return (
                      <div
                        key={c.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          {c.kind === 'photo' ? (
                            <img
                              src={c.downloadUrl}
                              alt={c.title}
                              className="w-16 h-12 rounded-lg object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-lg bg-emerald-900/10 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center shrink-0 text-emerald-700 dark:text-emerald-400">
                              {c.kind === 'video' ? <Film className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                            </div>
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">
                              {c.title}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                              {c.caption}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500 flex flex-wrap items-center gap-2">
                              <span className="uppercase text-emerald-700 dark:text-emerald-400 font-semibold">
                                {c.kind}
                              </span>
                              <span>{c.category}</span>
                              <span>{c.fileName}</span>
                              <span>{(c.sizeBytes / 1024).toFixed(0)} KB</span>
                              <span>by @{c.uploadedBy}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={c.downloadUrl}
                            download={c.fileName}
                            className="px-2.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-semibold flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </a>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteContribution(c.id, c.title)}
                              className="p-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              title="Remove contribution"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: SELECTIVE "DOWNLOAD ALL INFORMATION WANTED" CENTER */}
        {detailTab === 'downloads' && (
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Download All Information Wanted — {enteredItem.pa.properties.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose any combination of ecological dossiers, GIS layers, GPS navigation files, spreadsheets, photos, and videos — or download individual files immediately.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDownloadSelection(DEFAULT_DOWNLOAD_SELECTION)}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDownloadSelection({
                      dossierHtml: false,
                      geojson: false,
                      kml: false,
                      gpx: false,
                      shapefile: false,
                      csvAttributes: false,
                      photos: false,
                      videoManifest: false,
                      userMedia: false,
                    })
                  }
                  className="px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Clear All
                </button>
              </div>
            </div>

            {!canExport && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" />
                <span>Your current account access level does not include report & spatial package downloads. Contact your administrator to enable export access.</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                {
                  key: 'dossierHtml' as const,
                  title: 'Full Ecological & Legal Dossier (.html)',
                  desc: 'Complete printable profile, IUCN status, managing authority, buffer compliance, UTM/DMS coordinates & officer notes.',
                  singleAction: () => {
                    const html = buildDossierHtmlReport(enteredItem.pa, {
                      lat: enteredItem.lat,
                      lon: enteredItem.lon,
                      areaKm2: enteredItem.areaKm2,
                      perimeterKm: enteredItem.perimeterKm,
                      dmsPair: enteredItem.dms.dmsPair,
                      utmLabel,
                      bbox: enteredItem.bbox,
                      distDodomaKm: enteredItem.distDodomaKm,
                      bearing: enteredItem.bearingDodoma.cardinal,
                      profile: enteredItem.profile,
                      videos: allVideos,
                      fieldNote,
                    });
                    triggerDownload(new Blob([html], { type: 'text/html' }), `${slug}_full_dossier.html`);
                  },
                },
                {
                  key: 'geojson' as const,
                  title: 'GeoPackage / GeoJSON Polygon (.gpkg.geojson)',
                  desc: 'Exact WGS84 EPSG:4326 polygon boundary with all ecological & spatial metadata properties.',
                  singleAction: () =>
                    triggerDownload(
                      new Blob([JSON.stringify(buildAoiGeoPackageJson([enteredItem.pa]), null, 2)], {
                        type: 'application/geo+json',
                      }),
                      `${slug}.gpkg.geojson`
                    ),
                },
                {
                  key: 'shapefile' as const,
                  title: 'ESRI Shapefile (.shp/.shx/.dbf/.prj)',
                  desc: 'QGIS & ArcGIS ready WGS84 polygon shapefile bundle with computed area & perimeter.',
                  singleAction: async () => {
                    const shpBlob = await exportPolygonsAsShapefileZip(slug, [
                      {
                        name: enteredItem.pa.properties.name,
                        kind: enteredItem.pa.properties.featureCategory,
                        ring: enteredItem.pa.geometry.coordinates[0] ?? [],
                        areaKm2: Number(enteredItem.areaKm2.toFixed(2)),
                        perimeterKm: Number(enteredItem.perimeterKm.toFixed(2)),
                        pointCount: enteredItem.pa.geometry.coordinates[0]?.length ?? 0,
                      },
                    ]);
                    triggerDownload(shpBlob, `${slug}_shapefile_wgs84.zip`);
                  },
                },
                {
                  key: 'kml' as const,
                  title: 'Google Earth Overlay (.kml)',
                  desc: 'Direct KML boundary polygon for Google Earth Pro, mobile GIS viewers & presentations.',
                  singleAction: () =>
                    triggerDownload(
                      new Blob([buildAoiKml([enteredItem.pa])], { type: 'application/vnd.google-earth.kml+xml' }),
                      `${slug}_google_earth.kml`
                    ),
                },
                {
                  key: 'gpx' as const,
                  title: 'GPS Navigation Waypoint (.gpx)',
                  desc: 'Garmin, handheld GPS & field mobile navigation waypoint for the protected area centroid.',
                  singleAction: () =>
                    triggerDownload(
                      new Blob([buildAoiGpxWaypoints([enteredItem.pa])], { type: 'application/gpx+xml' }),
                      `${slug}_gps_navigation.gpx`
                    ),
                },
                {
                  key: 'csvAttributes' as const,
                  title: 'Attributes & Boundary Vertices (.csv)',
                  desc: 'Excel-ready spreadsheet listing all ecological attributes, coordinates & every boundary vertex.',
                  singleAction: () => {
                    const csv = buildSingleAreaCsv(enteredItem.pa, {
                      lat: enteredItem.lat,
                      lon: enteredItem.lon,
                      areaKm2: enteredItem.areaKm2,
                      perimeterKm: enteredItem.perimeterKm,
                      dmsPair: enteredItem.dms.dmsPair,
                      utmEpsg: enteredItem.utm.epsg,
                      utmEasting: enteredItem.utm.easting,
                      utmNorthing: enteredItem.utm.northing,
                      distDodomaKm: enteredItem.distDodomaKm,
                      bearing: enteredItem.bearingDodoma.cardinal,
                      profile: enteredItem.profile,
                      fieldNote,
                    });
                    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `${slug}_info_and_vertices.csv`);
                  },
                },
                {
                  key: 'photos' as const,
                  title: `Curated High-Res Photos (${curatedPhotos.length} images)`,
                  desc: 'All high-resolution ecosystem reference photographs for reports & field briefings.',
                },
                {
                  key: 'videoManifest' as const,
                  title: `Videos & Reference Manifest (${allVideos.length} videos)`,
                  desc: 'Structured JSON manifest of all relevant documentary & field video links and descriptions.',
                  singleAction: () =>
                    triggerDownload(
                      new Blob(
                        [
                          JSON.stringify(
                            {
                              area: enteredItem.pa.properties.name,
                              videos: allVideos.map((v) => ({
                                title: v.title,
                                source: v.sourceLabel,
                                duration: v.duration,
                                watchUrl: v.watchUrl ?? 'Local uploaded video',
                              })),
                            },
                            null,
                            2
                          ),
                        ],
                        { type: 'application/json' }
                      ),
                      `${slug}_videos_manifest.json`
                    ),
                },
                {
                  key: 'userMedia' as const,
                  title: `Attached Field Photos & Videos (${userPhotos.length + userVideos.length})`,
                  desc: 'Any local field survey photos or video clips you attached inside this Area of Interest.',
                },
              ].map((opt) => {
                const checked = downloadSelection[opt.key];
                return (
                  <div
                    key={opt.key}
                    onClick={() =>
                      setDownloadSelection((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }))
                    }
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                      checked
                        ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {opt.title}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                          {opt.desc}
                        </p>
                      </div>
                    </div>

                    {opt.singleAction && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!canExport}
                          onClick={(e) => {
                            e.stopPropagation();
                            void opt.singleAction?.();
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download Only This</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>
                  {Object.values(downloadSelection).filter(Boolean).length} of{' '}
                  {Object.keys(downloadSelection).length} information packages selected
                </span>
              </div>

              <button
                type="button"
                disabled={!canExport || exportingCustom}
                onClick={() => void handleDownloadSelectedForEnteredArea(enteredItem)}
                className="px-5 py-2.5 text-xs font-bold rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Package className="w-4 h-4" />
                <span>
                  {exportingCustom
                    ? 'Building Custom Information ZIP...'
                    : 'Download Selected Information Package (.zip)'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // DIRECTORY & BROWSE VIEW (CLICK ANY CARD OR BUTTON TO ENTER DIRECTLY)
  // =========================================================================
  return (
    <div className="space-y-6">
      {/* Header & Master ZIP Export */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Trees className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
            <span>Tanzania Areas of Interest — Direct Dossier, Photos, Videos &amp; Downloads</span>
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Click any National Park, Forest Reserve, Game Reserve, Conservation Area, Ramsar Wetland, or Marine Park to enter directly, view relevant videos &amp; high-res photos, inspect full ecological information, and download exactly what you need.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleExportAllFiltered()}
          disabled={!canExport || exportingAll || filtered.length === 0}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
        >
          <Package className="w-4 h-4" />
          <span>
            {exportingAll
              ? 'Bundling GeoPackages ZIP...'
              : `Export ${activeTab === 'All' ? 'All' : activeTab} (${filtered.length}) as GeoPackage ZIP`}
          </span>
        </button>
      </div>

      {/* Official Tanzania Live Shapefile Sync & Immutable Locked Archive Vault */}
      {token && (
        <OfficialShapefileSyncPanel
          token={token}
          onlineMode={onlineMode}
          onOfficialLayersSynced={onOfficialLayersSynced ?? (async () => {})}
        />
      )}

      {/* Category Tabs + Search Filter */}
      <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {ALL_TABS.map((tab) => {
            const count =
              tab === 'All'
                ? protectedAreas.length
                : protectedAreas.filter((p) => p.properties.featureCategory === tab).length;
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-800 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab} ({count})
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search park, forest or reserve..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
        </div>
      </div>

      {/* Live Navigation & Direct Entry Bar for Selected AOI */}
      {activeNavItem && (
        <div className="p-4 rounded-xl border border-emerald-800/30 bg-gradient-to-r from-[#072620]/95 via-[#0B352D]/92 to-[#0B2545]/95 text-white grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-5 flex items-center gap-3">
            <img
              src={activeNavItem.photo.image}
              alt={activeNavItem.pa.properties.name}
              className="w-20 h-14 rounded-lg object-cover border border-white/25 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-[10px] font-mono text-emerald-300 uppercase">
                Featured Area of Interest · {activeNavItem.pa.properties.featureCategory}
              </div>
              <div className="text-sm font-bold truncate">{activeNavItem.pa.properties.name}</div>
              <div className="text-[11px] font-mono text-sky-200 truncate">
                {activeNavItem.dms.dmsPair} · {activeNavItem.utm.epsg}
              </div>
            </div>
          </div>

          <div className="lg:col-span-3 grid grid-cols-2 gap-2 text-center font-mono text-[11px]">
            <div className="p-2 rounded-lg bg-white/10">
              <div className="text-[10px] text-slate-300">Area</div>
              <div className="font-bold">{Math.round(activeNavItem.areaKm2).toLocaleString()} km²</div>
            </div>
            <div className="p-2 rounded-lg bg-white/10">
              <div className="text-[10px] text-slate-300">From Dodoma</div>
              <div className="font-bold">
                {Math.round(activeNavItem.distDodomaKm)} km {activeNavItem.bearingDodoma.cardinal}
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 flex flex-wrap lg:justify-end gap-2">
            <button
              type="button"
              onClick={() => enterAreaDirectly(activeNavItem, 'overview')}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>Enter Area &amp; Media</span>
            </button>
            <button
              type="button"
              onClick={() => enterAreaDirectly(activeNavItem, 'videos')}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Film className="w-3.5 h-3.5" />
              <span>Videos</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigateToMap(activeNavItem.lat, activeNavItem.lon, activeNavItem.pa.properties.name)
              }
              className="px-3 py-2 text-xs font-medium rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>GIS Map</span>
            </button>
          </div>
        </div>
      )}

      {/* High-Resolution Photo & Direct-Entry Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((item) => {
          const isSelected = activeNavItem?.pa.properties.id === item.pa.properties.id;
          const vidCount =
            (CATEGORY_VIDEOS[item.pa.properties.featureCategory]?.length ?? 0) +
            (userVideosByArea[item.pa.properties.id]?.length ?? 0);
          const photoCount =
            item.photo.gallery.length + (userPhotosByArea[item.pa.properties.id]?.length ?? 0);
          return (
            <div
              key={item.pa.properties.id}
              onClick={() => enterAreaDirectly(item, 'overview')}
              className={`rounded-xl overflow-hidden border bg-white/95 dark:bg-slate-900/95 flex flex-col justify-between transition-all cursor-pointer group ${
                isSelected
                  ? 'border-emerald-600 ring-2 ring-emerald-500/20 shadow-md'
                  : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500 hover:shadow-md'
              }`}
            >
              <div>
                {/* High-Res Photo Header */}
                <div className="relative h-44 overflow-hidden bg-slate-900">
                  <img
                    src={item.photo.image}
                    alt={item.pa.properties.name}
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/25 to-transparent" />
                  <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-emerald-950/85 text-emerald-200 text-[10px] font-mono border border-emerald-500/30">
                    {item.pa.properties.featureCategory}
                  </div>
                  <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-slate-950/80 text-sky-200 text-[10px] font-mono">
                    IUCN {item.pa.properties.iucnCategory}
                  </div>
                  <div className="absolute bottom-2.5 left-3 right-3 text-white">
                    <div className="text-sm font-bold leading-snug truncate">
                      {item.pa.properties.name}
                    </div>
                    <div className="text-[11px] text-slate-200/90 truncate">
                      {item.pa.properties.designation} · Est. {item.pa.properties.establishedYear}
                    </div>
                  </div>
                </div>

                {/* Spatial Telemetry & Media Counts */}
                <div className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>{item.photo.sectorTag}</span>
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {Math.round(item.areaKm2).toLocaleString()} km²
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[10.5px] space-y-0.5 text-slate-700 dark:text-slate-300">
                    <div className="truncate">DMS: {item.dms.dmsPair}</div>
                    <div className="truncate">
                      DD: {item.lat.toFixed(4)}, {item.lon.toFixed(4)} · {item.utm.epsg}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="flex items-center gap-1">
                      <ImageIcon className="w-3 h-3 text-emerald-600" /> {photoCount} Photos
                    </span>
                    <span className="flex items-center gap-1">
                      <Film className="w-3 h-3 text-sky-600" /> {vidCount} Videos
                    </span>
                    <span className="ml-auto text-emerald-700 dark:text-emerald-400 font-semibold">
                      Click to enter →
                    </span>
                  </div>
                </div>
              </div>

              {/* Card Action Footer */}
              <div className="px-3.5 pb-3.5 pt-1 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    enterAreaDirectly(item, 'overview');
                  }}
                  className="flex-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ArrowRight className="w-3 h-3" />
                  <span>Enter Area</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    enterAreaDirectly(item, 'videos');
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
                  title="Watch Relevant Videos"
                >
                  <Film className="w-3 h-3" />
                  <span>Videos</span>
                </button>
                <button
                  type="button"
                  disabled={!canExport || exportingId === item.pa.properties.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownloadSingle(item);
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg bg-sky-700 hover:bg-sky-800 text-white flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                  title="Download GeoPackage & Photos ZIP"
                >
                  <Download className="w-3 h-3" />
                  <span>{exportingId === item.pa.properties.id ? '...' : 'Download'}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigateToMap(item.lat, item.lon, item.pa.properties.name);
                  }}
                  title="Locate on GIS Map"
                  className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
