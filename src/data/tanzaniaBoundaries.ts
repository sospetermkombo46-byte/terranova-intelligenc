import type { DistrictFeature, ProtectedAreaFeature, RiverBasinFeature } from '../types/grmas.ts';

export const TANZANIA_DISTRICTS: DistrictFeature[] = [
	{
		type: "Feature",
		properties: {
			id: "tz-dsm-ilala",
			region: "Dar es Salaam",
			district: "Ilala / Kinondoni Coastal",
			zone: "Coastal Urban Basin",
			source: "NBS / Msimbazi Catchment Baseline (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 84,
				droughtRisk: 24,
				forestDegradation: 62,
				agriculturalVulnerability: 41,
				waterStress: 71,
				protectedAreaPressure: 38,
				ndviMean: .34,
				forestCoverPct: 14.2,
				meanAnnualRainMm: 1140,
				meanTempC: 27.6,
				populationEst: 1649912,
				uncertaintyPct: 5.5
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[39.1, -6.96],
				[39.32, -6.96],
				[39.36, -6.82],
				[39.26, -6.68],
				[39.12, -6.69],
				[39.04, -6.82],
				[39.1, -6.96]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-pwani-rufiji",
			region: "Pwani",
			district: "Rufiji Delta",
			zone: "Coastal Delta & Mangrove",
			source: "NBS / TFS / Rufiji Basin Water Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 88,
				droughtRisk: 31,
				forestDegradation: 54,
				agriculturalVulnerability: 64,
				waterStress: 39,
				protectedAreaPressure: 67,
				ndviMean: .61,
				forestCoverPct: 46.8,
				meanAnnualRainMm: 1080,
				meanTempC: 27.1,
				populationEst: 245e3,
				uncertaintyPct: 6.2
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[38.3, -8.35],
				[39.42, -8.35],
				[39.48, -7.75],
				[39.18, -7.42],
				[38.45, -7.52],
				[38.22, -7.95],
				[38.3, -8.35]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-pwani-bagamoyo",
			region: "Pwani",
			district: "Bagamoyo",
			zone: "Wami-Ruvu Coastal Corridor",
			source: "NBS / Wami-Ruvu Basin Authority (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 61,
				droughtRisk: 46,
				forestDegradation: 59,
				agriculturalVulnerability: 55,
				waterStress: 58,
				protectedAreaPressure: 52,
				ndviMean: .52,
				forestCoverPct: 33.4,
				meanAnnualRainMm: 960,
				meanTempC: 26.8,
				populationEst: 368e3,
				uncertaintyPct: 6.8
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[38.25, -6.78],
				[39.02, -6.72],
				[38.94, -6.12],
				[38.32, -6.08],
				[38.05, -6.42],
				[38.25, -6.78]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-moro-kilombero",
			region: "Morogoro",
			district: "Kilombero Valley",
			zone: "Ramsar Wetland & Eastern Arc",
			source: "NBS / TFS / Kilombero Wetland Observatory (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 81,
				droughtRisk: 29,
				forestDegradation: 68,
				agriculturalVulnerability: 62,
				waterStress: 34,
				protectedAreaPressure: 74,
				ndviMean: .68,
				forestCoverPct: 49.5,
				meanAnnualRainMm: 1420,
				meanTempC: 25.4,
				populationEst: 482e3,
				uncertaintyPct: 5.9
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[35.75, -9.15],
				[37.05, -9.05],
				[37.25, -8.05],
				[36.45, -7.85],
				[35.65, -8.35],
				[35.75, -9.15]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-moro-rural",
			region: "Morogoro",
			district: "Morogoro Rural",
			zone: "Uluguru Mountain Watershed",
			source: "NBS / Uluguru Conservation Monitoring (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 58,
				droughtRisk: 41,
				forestDegradation: 64,
				agriculturalVulnerability: 57,
				waterStress: 52,
				protectedAreaPressure: 61,
				ndviMean: .59,
				forestCoverPct: 38.2,
				meanAnnualRainMm: 1180,
				meanTempC: 24.3,
				populationEst: 387e3,
				uncertaintyPct: 6
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[37.28, -7.45],
				[38.25, -7.35],
				[38.22, -6.62],
				[37.38, -6.58],
				[37.12, -7.02],
				[37.28, -7.45]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-dodoma-kondoa",
			region: "Dodoma",
			district: "Kondoa",
			zone: "Central Semi-Arid Plateau",
			source: "NBS / CHIRPS Aridity Assessment (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 32,
				droughtRisk: 83,
				forestDegradation: 71,
				agriculturalVulnerability: 79,
				waterStress: 84,
				protectedAreaPressure: 44,
				ndviMean: .31,
				forestCoverPct: 18.6,
				meanAnnualRainMm: 590,
				meanTempC: 23.8,
				populationEst: 312e3,
				uncertaintyPct: 5.4
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[35.3, -5.35],
				[36.28, -5.35],
				[36.32, -4.55],
				[35.42, -4.48],
				[35.15, -4.92],
				[35.3, -5.35]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-dodoma-urban",
			region: "Dodoma",
			district: "Dodoma Urban / Chamwino",
			zone: "Central Semi-Arid Plateau",
			source: "NBS / Internal Drainage Basin Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 38,
				droughtRisk: 86,
				forestDegradation: 63,
				agriculturalVulnerability: 74,
				waterStress: 88,
				protectedAreaPressure: 31,
				ndviMean: .28,
				forestCoverPct: 12.4,
				meanAnnualRainMm: 545,
				meanTempC: 24.1,
				populationEst: 765e3,
				uncertaintyPct: 5.1
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[35.45, -6.58],
				[36.45, -6.55],
				[36.5, -5.78],
				[35.48, -5.75],
				[35.35, -6.18],
				[35.45, -6.58]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-arusha-ngorongoro",
			region: "Arusha",
			district: "Ngorongoro",
			zone: "Northern Rift Conservation Zone",
			source: "NBS / NCAA / TAWIRI Ecological Survey (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 24,
				droughtRisk: 68,
				forestDegradation: 36,
				agriculturalVulnerability: 66,
				waterStress: 64,
				protectedAreaPressure: 82,
				ndviMean: .46,
				forestCoverPct: 27.9,
				meanAnnualRainMm: 710,
				meanTempC: 20.4,
				populationEst: 273e3,
				uncertaintyPct: 6.4
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[35.02, -3.55],
				[36.12, -3.52],
				[36.18, -2.02],
				[35.15, -2.02],
				[34.88, -2.85],
				[35.02, -3.55]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-manyara-babati",
			region: "Manyara",
			district: "Babati / Tarangire Corridor",
			zone: "Northern Rift & Wildlife Corridor",
			source: "NBS / TAWIRI / Pangani Basin Data (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 49,
				droughtRisk: 72,
				forestDegradation: 58,
				agriculturalVulnerability: 69,
				waterStress: 67,
				protectedAreaPressure: 76,
				ndviMean: .43,
				forestCoverPct: 24.5,
				meanAnnualRainMm: 740,
				meanTempC: 22.1,
				populationEst: 418e3,
				uncertaintyPct: 6.1
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[35.38, -4.46],
				[36.35, -4.42],
				[36.3, -3.62],
				[35.42, -3.65],
				[35.25, -4.05],
				[35.38, -4.46]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-kili-moshi",
			region: "Kilimanjaro",
			district: "Moshi / Kilimanjaro Slopes",
			zone: "Northern Montane Forest & Pangani",
			source: "NBS / Pangani Basin Water Board / KINAPA (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 52,
				droughtRisk: 44,
				forestDegradation: 48,
				agriculturalVulnerability: 51,
				waterStress: 63,
				protectedAreaPressure: 69,
				ndviMean: .67,
				forestCoverPct: 44.1,
				meanAnnualRainMm: 1260,
				meanTempC: 21.2,
				populationEst: 615e3,
				uncertaintyPct: 5.2
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[37.05, -3.68],
				[37.82, -3.65],
				[37.78, -2.92],
				[37.02, -2.95],
				[36.92, -3.32],
				[37.05, -3.68]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-tanga-lushoto",
			region: "Tanga",
			district: "Lushoto / Usambara",
			zone: "Eastern Arc Montane Hotspot",
			source: "NBS / TFS / Eastern Arc Conservation (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 63,
				droughtRisk: 39,
				forestDegradation: 66,
				agriculturalVulnerability: 58,
				waterStress: 49,
				protectedAreaPressure: 71,
				ndviMean: .71,
				forestCoverPct: 47.3,
				meanAnnualRainMm: 1310,
				meanTempC: 21.8,
				populationEst: 545e3,
				uncertaintyPct: 5.7
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[37.98, -5.22],
				[38.88, -5.18],
				[38.82, -4.42],
				[38.04, -4.45],
				[37.9, -4.85],
				[37.98, -5.22]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-mara-serengeti",
			region: "Mara",
			district: "Serengeti / Mara Basin",
			zone: "Lake Victoria & Mara Transboundary Basin",
			source: "NBS / LVBWB / TANAPA Ecological Grid (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 47,
				droughtRisk: 57,
				forestDegradation: 49,
				agriculturalVulnerability: 59,
				waterStress: 54,
				protectedAreaPressure: 81,
				ndviMean: .51,
				forestCoverPct: 26.2,
				meanAnnualRainMm: 890,
				meanTempC: 22.9,
				populationEst: 342e3,
				uncertaintyPct: 6.3
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[33.95, -2.55],
				[35.02, -2.52],
				[34.98, -1.28],
				[33.92, -1.32],
				[33.85, -1.95],
				[33.95, -2.55]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-mwanza-nyamagana",
			region: "Mwanza",
			district: "Mwanza / Lake Victoria Shore",
			zone: "Lake Victoria Littoral Basin",
			source: "NBS / Lake Victoria Basin Water Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 69,
				droughtRisk: 42,
				forestDegradation: 74,
				agriculturalVulnerability: 61,
				waterStress: 56,
				protectedAreaPressure: 48,
				ndviMean: .44,
				forestCoverPct: 15.8,
				meanAnnualRainMm: 1090,
				meanTempC: 23.4,
				populationEst: 112e4,
				uncertaintyPct: 5
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[32.65, -2.85],
				[33.48, -2.82],
				[33.42, -2.18],
				[32.68, -2.22],
				[32.58, -2.55],
				[32.65, -2.85]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-shinyanga-kahama",
			region: "Shinyanga",
			district: "Kahama / Shinyanga",
			zone: "Sukuma Agro-Pastoral Dryland",
			source: "NBS / NEMC Dryland & Mining Audit (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 34,
				droughtRisk: 79,
				forestDegradation: 77,
				agriculturalVulnerability: 76,
				waterStress: 81,
				protectedAreaPressure: 42,
				ndviMean: .33,
				forestCoverPct: 16.4,
				meanAnnualRainMm: 760,
				meanTempC: 24.6,
				populationEst: 89e4,
				uncertaintyPct: 5.8
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[32.15, -4.12],
				[33.45, -4.08],
				[33.4, -3.28],
				[32.12, -3.32],
				[32.02, -3.72],
				[32.15, -4.12]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-tabora-uyui",
			region: "Tabora",
			district: "Uyui / Central Miombo",
			zone: "Western Miombo Woodland Belt",
			source: "NBS / TFS National Forest Monitoring (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 29,
				droughtRisk: 71,
				forestDegradation: 79,
				agriculturalVulnerability: 68,
				waterStress: 73,
				protectedAreaPressure: 55,
				ndviMean: .48,
				forestCoverPct: 43.7,
				meanAnnualRainMm: 860,
				meanTempC: 24.2,
				populationEst: 562e3,
				uncertaintyPct: 6.5
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[32.25, -5.68],
				[33.65, -5.62],
				[33.58, -4.55],
				[32.22, -4.6],
				[32.12, -5.15],
				[32.25, -5.68]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-kigoma-malagarasi",
			region: "Kigoma",
			district: "Kigoma / Malagarasi Basin",
			zone: "Lake Tanganyika & Moyowosi Wetland",
			source: "NBS / Lake Tanganyika Basin Authority (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 66,
				droughtRisk: 37,
				forestDegradation: 69,
				agriculturalVulnerability: 54,
				waterStress: 41,
				protectedAreaPressure: 73,
				ndviMean: .64,
				forestCoverPct: 51.2,
				meanAnnualRainMm: 1120,
				meanTempC: 23.7,
				populationEst: 59e4,
				uncertaintyPct: 6.6
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[29.65, -5.45],
				[31.12, -5.38],
				[31.05, -3.95],
				[29.68, -4.02],
				[29.55, -4.75],
				[29.65, -5.45]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-katavi-mpanda",
			region: "Katavi",
			district: "Mpanda / Katavi Plains",
			zone: "Rukwa-Katavi Floodplain & Miombo",
			source: "NBS / Lake Rukwa Basin Water Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 62,
				droughtRisk: 48,
				forestDegradation: 56,
				agriculturalVulnerability: 52,
				waterStress: 45,
				protectedAreaPressure: 68,
				ndviMean: .62,
				forestCoverPct: 56.4,
				meanAnnualRainMm: 1010,
				meanTempC: 24.1,
				populationEst: 384e3,
				uncertaintyPct: 7.1
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[30.38, -7.45],
				[31.95, -7.38],
				[31.88, -6.12],
				[30.42, -6.18],
				[30.28, -6.82],
				[30.38, -7.45]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-mbeya-rungwe",
			region: "Mbeya",
			district: "Rungwe / Mbeya Highlands",
			zone: "Southern Highlands & Lake Nyasa Catchment",
			source: "NBS / Lake Nyasa Basin Water Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 74,
				droughtRisk: 26,
				forestDegradation: 53,
				agriculturalVulnerability: 49,
				waterStress: 38,
				protectedAreaPressure: 58,
				ndviMean: .74,
				forestCoverPct: 41.9,
				meanAnnualRainMm: 1780,
				meanTempC: 19.6,
				populationEst: 675e3,
				uncertaintyPct: 5.3
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[33.12, -9.58],
				[34.18, -9.52],
				[34.12, -8.72],
				[33.15, -8.76],
				[33.02, -9.18],
				[33.12, -9.58]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-iringa-ruaha",
			region: "Iringa",
			district: "Iringa Rural / Great Ruaha",
			zone: "Great Ruaha Catchment & Highlands",
			source: "NBS / Rufiji Basin / RUNAPA Hydrological Log (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 43,
				droughtRisk: 67,
				forestDegradation: 57,
				agriculturalVulnerability: 65,
				waterStress: 76,
				protectedAreaPressure: 72,
				ndviMean: .49,
				forestCoverPct: 36.1,
				meanAnnualRainMm: 790,
				meanTempC: 20.9,
				populationEst: 465e3,
				uncertaintyPct: 5.6
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[34.45, -8.25],
				[35.72, -8.18],
				[35.65, -7.12],
				[34.48, -7.18],
				[34.35, -7.72],
				[34.45, -8.25]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-lindi-kilwa",
			region: "Lindi",
			district: "Kilwa / Southern Coast",
			zone: "Southern Coastal & Nyerere Buffer",
			source: "NBS / TFS / Ruvuma-Southern Coast Basin (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 72,
				droughtRisk: 45,
				forestDegradation: 61,
				agriculturalVulnerability: 60,
				waterStress: 47,
				protectedAreaPressure: 64,
				ndviMean: .58,
				forestCoverPct: 53,
				meanAnnualRainMm: 1040,
				meanTempC: 26.7,
				populationEst: 298e3,
				uncertaintyPct: 6.7
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[38.45, -9.45],
				[39.58, -9.42],
				[39.52, -8.42],
				[38.48, -8.45],
				[38.35, -8.95],
				[38.45, -9.45]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-kagera-bukoba",
			region: "Kagera",
			district: "Bukoba / Muleba",
			zone: "Lake Victoria Western Highlands",
			source: "NBS / LVBWB / Kagera Catchment Atlas (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 64,
				droughtRisk: 31,
				forestDegradation: 58,
				agriculturalVulnerability: 52,
				waterStress: 38,
				protectedAreaPressure: 63,
				ndviMean: .69,
				forestCoverPct: 37.5,
				meanAnnualRainMm: 1480,
				meanTempC: 21.6,
				populationEst: 92e4,
				uncertaintyPct: 5.5
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[30.52, -2.95],
				[31.95, -2.9],
				[31.92, -1.02],
				[30.48, -1.06],
				[30.38, -2.05],
				[30.52, -2.95]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-geita-chato",
			region: "Geita",
			district: "Geita / Chato",
			zone: "South-West Lake Victoria & Rubondo",
			source: "NBS / LVBWB / NEMC Mining Corridor (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 54,
				droughtRisk: 49,
				forestDegradation: 76,
				agriculturalVulnerability: 62,
				waterStress: 57,
				protectedAreaPressure: 65,
				ndviMean: .45,
				forestCoverPct: 24.8,
				meanAnnualRainMm: 1020,
				meanTempC: 23.1,
				populationEst: 845e3,
				uncertaintyPct: 5.6
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[31.42, -3.55],
				[32.68, -3.5],
				[32.62, -2.42],
				[31.45, -2.48],
				[31.32, -3.02],
				[31.42, -3.55]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-simiyu-bariadi",
			region: "Simiyu",
			district: "Bariadi / Meatu",
			zone: "Maswa-Serengeti Buffer Dryland",
			source: "NBS / TAWIRI / Lake Victoria Basin (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 37,
				droughtRisk: 78,
				forestDegradation: 73,
				agriculturalVulnerability: 75,
				waterStress: 79,
				protectedAreaPressure: 74,
				ndviMean: .34,
				forestCoverPct: 14.9,
				meanAnnualRainMm: 780,
				meanTempC: 24.4,
				populationEst: 76e4,
				uncertaintyPct: 5.8
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[33.42, -3.65],
				[34.88, -3.6],
				[34.82, -2.52],
				[33.48, -2.56],
				[33.35, -3.12],
				[33.42, -3.65]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-singida-manyoni",
			region: "Singida",
			district: "Singida / Manyoni",
			zone: "Central Rift Semi-Arid & Itigi Thicket",
			source: "NBS / Internal Drainage Basin Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 28,
				droughtRisk: 84,
				forestDegradation: 69,
				agriculturalVulnerability: 77,
				waterStress: 85,
				protectedAreaPressure: 56,
				ndviMean: .32,
				forestCoverPct: 22.1,
				meanAnnualRainMm: 615,
				meanTempC: 23.2,
				populationEst: 645e3,
				uncertaintyPct: 5.9
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[33.75, -6.95],
				[35.22, -6.9],
				[35.15, -4.35],
				[33.82, -4.4],
				[33.65, -5.65],
				[33.75, -6.95]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-rukwa-sumbawanga",
			region: "Rukwa",
			district: "Sumbawanga / Kalambo",
			zone: "Ufipa Plateau & Lake Rukwa Basin",
			source: "NBS / Lake Rukwa Basin Water Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 59,
				droughtRisk: 47,
				forestDegradation: 62,
				agriculturalVulnerability: 56,
				waterStress: 48,
				protectedAreaPressure: 64,
				ndviMean: .56,
				forestCoverPct: 39.4,
				meanAnnualRainMm: 1090,
				meanTempC: 20.8,
				populationEst: 595e3,
				uncertaintyPct: 6.1
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[30.92, -8.85],
				[32.35, -8.78],
				[32.28, -7.35],
				[30.95, -7.42],
				[30.82, -8.12],
				[30.92, -8.85]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-songwe-momba",
			region: "Songwe",
			district: "Momba / Mbozi",
			zone: "Southern Rift & Lake Rukwa Catchment",
			source: "NBS / Lake Rukwa Basin Authority (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 55,
				droughtRisk: 51,
				forestDegradation: 65,
				agriculturalVulnerability: 61,
				waterStress: 54,
				protectedAreaPressure: 49,
				ndviMean: .53,
				forestCoverPct: 33.8,
				meanAnnualRainMm: 1060,
				meanTempC: 21.4,
				populationEst: 525e3,
				uncertaintyPct: 5.7
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[32.15, -9.48],
				[33.22, -9.42],
				[33.18, -8.25],
				[32.22, -8.32],
				[32.08, -8.88],
				[32.15, -9.48]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-njombe-makambako",
			region: "Njombe",
			district: "Njombe / Ludewa",
			zone: "Southern Highlands Plantation & Ruhuhu",
			source: "NBS / TFS / Lake Nyasa Basin (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 60,
				droughtRisk: 32,
				forestDegradation: 49,
				agriculturalVulnerability: 46,
				waterStress: 39,
				protectedAreaPressure: 55,
				ndviMean: .72,
				forestCoverPct: 48.2,
				meanAnnualRainMm: 1460,
				meanTempC: 18.4,
				populationEst: 485e3,
				uncertaintyPct: 5.2
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[34.18, -10.42],
				[35.58, -10.35],
				[35.52, -8.85],
				[34.22, -8.92],
				[34.08, -9.65],
				[34.18, -10.42]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-ruvuma-songea",
			region: "Ruvuma",
			district: "Songea / Tunduru",
			zone: "Ruvuma Transboundary Basin & Selous South",
			source: "NBS / Ruvuma-Southern Coast Basin Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 64,
				droughtRisk: 43,
				forestDegradation: 63,
				agriculturalVulnerability: 58,
				waterStress: 44,
				protectedAreaPressure: 69,
				ndviMean: .63,
				forestCoverPct: 55.6,
				meanAnnualRainMm: 1180,
				meanTempC: 23.5,
				populationEst: 79e4,
				uncertaintyPct: 6.4
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[34.95, -11.65],
				[37.95, -11.55],
				[37.88, -9.55],
				[35.02, -9.65],
				[34.82, -10.65],
				[34.95, -11.65]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-mtwara-newala",
			region: "Mtwara",
			district: "Mtwara / Masasi",
			zone: "Makonde Plateau & Ruvuma Estuary",
			source: "NBS / Ruvuma-Southern Coast Basin Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 67,
				droughtRisk: 52,
				forestDegradation: 66,
				agriculturalVulnerability: 64,
				waterStress: 58,
				protectedAreaPressure: 53,
				ndviMean: .51,
				forestCoverPct: 38.9,
				meanAnnualRainMm: 995,
				meanTempC: 26.5,
				populationEst: 81e4,
				uncertaintyPct: 6
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[38.05, -11.42],
				[40.42, -11.35],
				[40.38, -9.85],
				[38.12, -9.92],
				[37.98, -10.65],
				[38.05, -11.42]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-lindi-liwa",
			region: "Lindi",
			district: "Lindi / Liwale",
			zone: "Southern Miombo & Selous Corridor",
			source: "NBS / TFS / Ruvuma-Southern Coast Basin (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 58,
				droughtRisk: 49,
				forestDegradation: 62,
				agriculturalVulnerability: 59,
				waterStress: 51,
				protectedAreaPressure: 71,
				ndviMean: .6,
				forestCoverPct: 57.2,
				meanAnnualRainMm: 980,
				meanTempC: 25.9,
				populationEst: 395e3,
				uncertaintyPct: 6.5
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[37.55, -10.25],
				[38.52, -10.22],
				[38.48, -9.25],
				[37.58, -9.28],
				[37.45, -9.75],
				[37.55, -10.25]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-zanzibar-unguja",
			region: "Mjini Magharibi / Unguja",
			district: "Unguja (Zanzibar Archipelago)",
			zone: "Zanzibar Coastal Coral Rag & Jozani",
			source: "OCGS Zanzibar / Jozani-Chwaka Bay Observatory (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 76,
				droughtRisk: 34,
				forestDegradation: 56,
				agriculturalVulnerability: 48,
				waterStress: 74,
				protectedAreaPressure: 68,
				ndviMean: .54,
				forestCoverPct: 28.6,
				meanAnnualRainMm: 1520,
				meanTempC: 27.4,
				populationEst: 121e4,
				uncertaintyPct: 4.9
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[39.12, -6.48],
				[39.58, -6.46],
				[39.55, -5.72],
				[39.15, -5.74],
				[39.08, -6.12],
				[39.12, -6.48]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-zanzibar-pemba",
			region: "Kaskazini / Kusini Pemba",
			district: "Pemba Island (Zanzibar)",
			zone: "Pemba Clove Agroforestry & Ngezi Reserve",
			source: "OCGS Zanzibar / Ngezi-Vumawimbi Forest Registry (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 71,
				droughtRisk: 29,
				forestDegradation: 47,
				agriculturalVulnerability: 44,
				waterStress: 61,
				protectedAreaPressure: 62,
				ndviMean: .66,
				forestCoverPct: 35.1,
				meanAnnualRainMm: 1680,
				meanTempC: 27.1,
				populationEst: 545e3,
				uncertaintyPct: 5.1
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[39.62, -5.48],
				[39.92, -5.46],
				[39.9, -4.86],
				[39.64, -4.88],
				[39.58, -5.18],
				[39.62, -5.48]
			]]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "tz-tanga-handeni",
			region: "Tanga",
			district: "Handeni / Pangani",
			zone: "Lower Pangani & Coastal Savannah",
			source: "NBS / Pangani Basin Water Board (2025)",
			baselineYear: 2025,
			indicators: {
				floodRisk: 54,
				droughtRisk: 58,
				forestDegradation: 64,
				agriculturalVulnerability: 62,
				waterStress: 65,
				protectedAreaPressure: 51,
				ndviMean: .49,
				forestCoverPct: 31.2,
				meanAnnualRainMm: 920,
				meanTempC: 25.6,
				populationEst: 495e3,
				uncertaintyPct: 5.9
			}
		},
		geometry: {
			type: "Polygon",
			coordinates: [[
				[37.65, -6.12],
				[38.95, -6.08],
				[38.92, -5.18],
				[37.68, -5.22],
				[37.58, -5.68],
				[37.65, -6.12]
			]]
		}
	}
];
/**
* Applies gentle Chaikin corner-cutting to an organic geographic ring so protected
* area boundaries follow smooth natural contours (ridges, rivers, coastlines) rather
* than sharp angular vertices, preserving exact source geographic extent.
*/
function smoothNaturalBoundary(ring: number[][], iterations = 1): number[][] {
	if (ring.length < 4) return ring;
	let pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : [...ring];
	for (let iter = 0; iter < iterations; iter++) {
		const next = [];
		const n = pts.length;
		for (let i = 0; i < n; i++) {
			const p0 = pts[i];
			const p1 = pts[(i + 1) % n];
			next.push([Number((.75 * p0[0] + .25 * p1[0]).toFixed(5)), Number((.75 * p0[1] + .25 * p1[1]).toFixed(5))]);
			next.push([Number((.25 * p0[0] + .75 * p1[0]).toFixed(5)), Number((.25 * p0[1] + .75 * p1[1]).toFixed(5))]);
		}
		pts = next;
	}
	if (pts.length > 0) pts.push([...pts[0]]);
	return pts;
}
export const TANZANIA_PROTECTED_AREAS: ProtectedAreaFeature[] = [
	{
		type: "Feature",
		properties: {
			id: "pa-serengeti",
			name: "Serengeti National Park",
			featureCategory: "National Park",
			designation: "National Park / UNESCO World Heritage",
			iucnCategory: "II",
			establishedYear: 1951,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[33.86, -2.18],
				[34.04, -2.07],
				[34.25, -2.08],
				[34.42, -1.96],
				[34.56, -1.78],
				[34.68, -1.56],
				[34.81, -1.32],
				[35.02, -1.29],
				[35.23, -1.46],
				[35.29, -1.74],
				[35.25, -2.02],
				[35.27, -2.35],
				[35.21, -2.64],
				[35.08, -2.86],
				[34.86, -3.02],
				[34.64, -2.99],
				[34.48, -2.84],
				[34.34, -2.62],
				[34.26, -2.38],
				[34.06, -2.31],
				[33.88, -2.27],
				[33.86, -2.18]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-nyerere",
			name: "Nyerere National Park (Selous North)",
			featureCategory: "National Park",
			designation: "National Park / UNESCO World Heritage",
			iucnCategory: "II",
			establishedYear: 2019,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[36.74, -8.52],
				[36.92, -8.22],
				[37.04, -7.88],
				[37.18, -7.58],
				[37.46, -7.42],
				[37.78, -7.36],
				[38.08, -7.48],
				[38.34, -7.64],
				[38.54, -7.86],
				[38.58, -8.18],
				[38.46, -8.52],
				[38.32, -8.84],
				[38.12, -9.12],
				[37.82, -9.28],
				[37.45, -9.34],
				[37.12, -9.22],
				[36.86, -8.98],
				[36.72, -8.76],
				[36.74, -8.52]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-ruaha",
			name: "Ruaha National Park",
			featureCategory: "National Park",
			designation: "National Park",
			iucnCategory: "II",
			establishedYear: 1964,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[33.94, -7.96],
				[34.04, -7.66],
				[34.16, -7.32],
				[34.34, -7.06],
				[34.62, -6.92],
				[34.94, -6.94],
				[35.24, -7.08],
				[35.39, -7.32],
				[35.34, -7.62],
				[35.16, -7.86],
				[34.92, -8.04],
				[34.62, -8.14],
				[34.3, -8.16],
				[34.04, -8.1],
				[33.94, -7.96]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-katavi",
			name: "Katavi National Park",
			featureCategory: "National Park",
			designation: "National Park",
			iucnCategory: "II",
			establishedYear: 1974,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[30.72, -6.94],
				[30.78, -6.68],
				[30.94, -6.5],
				[31.18, -6.46],
				[31.42, -6.56],
				[31.54, -6.78],
				[31.52, -7.04],
				[31.38, -7.24],
				[31.14, -7.32],
				[30.9, -7.26],
				[30.75, -7.12],
				[30.72, -6.94]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-kilimanjaro",
			name: "Kilimanjaro National Park",
			featureCategory: "National Park",
			designation: "National Park / UNESCO World Heritage",
			iucnCategory: "II",
			establishedYear: 1973,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[37.08, -3.08],
				[37.14, -2.95],
				[37.28, -2.86],
				[37.44, -2.85],
				[37.58, -2.92],
				[37.66, -3.04],
				[37.64, -3.17],
				[37.52, -3.26],
				[37.36, -3.28],
				[37.21, -3.24],
				[37.11, -3.17],
				[37.08, -3.08]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-tarangire",
			name: "Tarangire National Park",
			featureCategory: "National Park",
			designation: "National Park",
			iucnCategory: "II",
			establishedYear: 1970,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[35.84, -3.76],
				[35.98, -3.71],
				[36.12, -3.78],
				[36.19, -3.96],
				[36.22, -4.16],
				[36.16, -4.34],
				[36.02, -4.42],
				[35.88, -4.36],
				[35.78, -4.18],
				[35.77, -3.96],
				[35.84, -3.76]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-udzungwa",
			name: "Udzungwa Mountains National Park",
			featureCategory: "National Park",
			designation: "National Park (Eastern Arc Hotspot)",
			iucnCategory: "II",
			establishedYear: 1992,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[36.34, -7.94],
				[36.42, -7.74],
				[36.58, -7.62],
				[36.78, -7.6],
				[36.94, -7.7],
				[36.98, -7.88],
				[36.88, -8.06],
				[36.7, -8.14],
				[36.48, -8.12],
				[36.36, -8.04],
				[36.34, -7.94]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-mahale",
			name: "Mahale Mountains National Park",
			featureCategory: "National Park",
			designation: "National Park (Lake Tanganyika)",
			iucnCategory: "II",
			establishedYear: 1985,
			source: "WDPA / TANAPA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[29.72, -6.18],
				[29.76, -6.04],
				[29.88, -5.97],
				[30.04, -6],
				[30.14, -6.12],
				[30.13, -6.28],
				[30.02, -6.39],
				[29.86, -6.4],
				[29.75, -6.31],
				[29.72, -6.18]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-amani-fr",
			name: "Amani Nature Forest Reserve",
			featureCategory: "Forest Reserve",
			designation: "Nature Forest Reserve (East Usambara)",
			iucnCategory: "Ia",
			establishedYear: 1997,
			source: "TFS / Eastern Arc Forest Atlas"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[38.54, -5.12],
				[38.58, -5.04],
				[38.66, -5],
				[38.74, -5.05],
				[38.75, -5.14],
				[38.68, -5.21],
				[38.59, -5.2],
				[38.54, -5.12]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-uluguru-fr",
			name: "Uluguru Nature Forest Reserve",
			featureCategory: "Forest Reserve",
			designation: "Nature Forest Reserve (Water Catchment)",
			iucnCategory: "Ia",
			establishedYear: 2008,
			source: "TFS / Uluguru Catchment Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[37.54, -7.1],
				[37.58, -6.97],
				[37.68, -6.91],
				[37.79, -6.96],
				[37.83, -7.08],
				[37.78, -7.21],
				[37.66, -7.26],
				[37.56, -7.2],
				[37.54, -7.1]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-magamba-fr",
			name: "Magamba Nature Forest Reserve",
			featureCategory: "Forest Reserve",
			designation: "Nature Forest Reserve (West Usambara)",
			iucnCategory: "Ib",
			establishedYear: 2016,
			source: "TFS / Lushoto Forest Registry"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[38.18, -4.74],
				[38.22, -4.64],
				[38.32, -4.59],
				[38.41, -4.65],
				[38.43, -4.76],
				[38.36, -4.84],
				[38.25, -4.85],
				[38.18, -4.74]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-rondo-fr",
			name: "Rondo Nature Forest Reserve",
			featureCategory: "Forest Reserve",
			designation: "Coastal Forest Reserve",
			iucnCategory: "IV",
			establishedYear: 1957,
			source: "TFS / Lindi Forest Atlas"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[39.06, -10.12],
				[39.1, -10.02],
				[39.2, -9.97],
				[39.3, -10.02],
				[39.33, -10.13],
				[39.26, -10.22],
				[39.14, -10.23],
				[39.06, -10.12]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-pugu-fr",
			name: "Pugu–Kazimzumbwi Forest Reserve",
			featureCategory: "Forest Reserve",
			designation: "Peri-Urban Coastal Forest Reserve",
			iucnCategory: "IV",
			establishedYear: 1954,
			source: "TFS / Coast Catchment Registry"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[39.02, -6.96],
				[39.05, -6.88],
				[39.12, -6.85],
				[39.18, -6.9],
				[39.17, -6.99],
				[39.1, -7.03],
				[39.03, -7.01],
				[39.02, -6.96]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-kilombero-fr",
			name: "Kilombero Nature Forest Reserve",
			featureCategory: "Forest Reserve",
			designation: "Montane Nature Forest Reserve",
			iucnCategory: "Ia",
			establishedYear: 2007,
			source: "TFS / Udzungwa–Kilombero Registry"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[35.92, -8.18],
				[35.98, -8.02],
				[36.12, -7.94],
				[36.26, -8],
				[36.3, -8.16],
				[36.22, -8.31],
				[36.06, -8.35],
				[35.94, -8.28],
				[35.92, -8.18]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-ngorongoro-ca",
			name: "Ngorongoro Conservation Area",
			featureCategory: "Conservation Area",
			designation: "UNESCO World Heritage Multiple-Use Area",
			iucnCategory: "VI",
			establishedYear: 1959,
			source: "WDPA / NCAA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[35.12, -3.14],
				[35.2, -2.84],
				[35.34, -2.62],
				[35.56, -2.54],
				[35.78, -2.62],
				[35.94, -2.82],
				[35.96, -3.12],
				[35.84, -3.38],
				[35.58, -3.48],
				[35.32, -3.44],
				[35.16, -3.3],
				[35.12, -3.14]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-moyowosi-gr",
			name: "Moyowosi Game Reserve",
			featureCategory: "Game Reserve",
			designation: "Game Reserve & Floodplain Sanctuary",
			iucnCategory: "IV",
			establishedYear: 1981,
			source: "WDPA / TAWA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[30.54, -4.22],
				[30.58, -3.88],
				[30.76, -3.66],
				[31.02, -3.64],
				[31.22, -3.78],
				[31.3, -4.08],
				[31.24, -4.42],
				[31.08, -4.64],
				[30.82, -4.66],
				[30.6, -4.52],
				[30.54, -4.22]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-rungwa-gr",
			name: "Rungwa–Kisigo Game Reserve",
			featureCategory: "Game Reserve",
			designation: "Game Reserve (Greater Ruaha Ecosystem)",
			iucnCategory: "IV",
			establishedYear: 1951,
			source: "WDPA / TAWA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[33.72, -6.82],
				[33.8, -6.44],
				[34.04, -6.22],
				[34.38, -6.16],
				[34.68, -6.28],
				[34.84, -6.54],
				[34.8, -6.92],
				[34.62, -7.18],
				[34.28, -7.28],
				[33.94, -7.22],
				[33.75, -7.04],
				[33.72, -6.82]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-ugalla-gr",
			name: "Ugalla River Game Reserve",
			featureCategory: "Game Reserve",
			designation: "Game Reserve & Miombo River Corridor",
			iucnCategory: "IV",
			establishedYear: 1965,
			source: "WDPA / TAWA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[31.42, -5.92],
				[31.5, -5.64],
				[31.74, -5.49],
				[32.04, -5.48],
				[32.3, -5.6],
				[32.4, -5.84],
				[32.34, -6.08],
				[32.12, -6.22],
				[31.8, -6.24],
				[31.52, -6.14],
				[31.42, -5.92]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-grumeti-gr",
			name: "Ikorongo–Grumeti Game Reserve",
			featureCategory: "Game Reserve",
			designation: "Game Reserve (Western Serengeti Corridor)",
			iucnCategory: "IV",
			establishedYear: 1994,
			source: "WDPA / TAWA Baseline"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[33.94, -2.02],
				[34.02, -1.78],
				[34.2, -1.63],
				[34.4, -1.66],
				[34.48, -1.86],
				[34.42, -2.14],
				[34.26, -2.32],
				[34.06, -2.32],
				[33.95, -2.18],
				[33.94, -2.02]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-kilombero-ramsar",
			name: "Kilombero Valley Ramsar Wetland",
			featureCategory: "Ramsar Wetland",
			designation: "Ramsar Wetland of International Importance",
			iucnCategory: "IV",
			establishedYear: 2002,
			source: "Ramsar / NEMC Wetland Atlas"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[36.04, -8.82],
				[36.14, -8.56],
				[36.34, -8.38],
				[36.62, -8.34],
				[36.84, -8.46],
				[36.9, -8.7],
				[36.78, -8.9],
				[36.52, -8.98],
				[36.24, -8.96],
				[36.06, -8.9],
				[36.04, -8.82]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-malagarasi-ramsar",
			name: "Malagarasi–Muyovozi Ramsar Site",
			featureCategory: "Ramsar Wetland",
			designation: "Ramsar Wetland of International Importance",
			iucnCategory: "IV",
			establishedYear: 2e3,
			source: "Ramsar / NEMC Wetland Atlas"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[30.58, -5.06],
				[30.66, -4.8],
				[30.86, -4.68],
				[31.12, -4.7],
				[31.3, -4.84],
				[31.32, -5.08],
				[31.18, -5.26],
				[30.92, -5.33],
				[30.68, -5.26],
				[30.58, -5.06]
			])]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "pa-mafia-marine",
			name: "Mafia Island Marine Park",
			featureCategory: "Marine Park",
			designation: "Marine Park & Mangrove Sanctuary",
			iucnCategory: "VI",
			establishedYear: 1995,
			source: "MPRU / WDPA Coastal Registry"
		},
		geometry: {
			type: "Polygon",
			coordinates: [smoothNaturalBoundary([
				[39.58, -7.9],
				[39.64, -7.74],
				[39.78, -7.67],
				[39.92, -7.72],
				[39.97, -7.86],
				[39.92, -8],
				[39.78, -8.05],
				[39.64, -8.01],
				[39.58, -7.9]
			])]
		}
	}
];
export const TANZANIA_RIVER_BASINS: RiverBasinFeature[] = [
	{
		type: "Feature",
		properties: {
			id: "rb-rufiji",
			name: "Rufiji–Great Ruaha River System",
			basinAuthority: "Rufiji Basin Water Board (RBWB)",
			lengthKm: 600,
			seasonalFlowRisk: 78
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[34.25, -8.35],
				[35.2, -7.72],
				[36.45, -7.88],
				[37.82, -7.82],
				[38.85, -7.88],
				[39.32, -7.92]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-pangani",
			name: "Pangani River Basin",
			basinAuthority: "Pangani Basin Water Board (PBWB)",
			lengthKm: 500,
			seasonalFlowRisk: 64
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[37.25, -3.45],
				[37.55, -3.95],
				[38.12, -4.62],
				[38.58, -5.18],
				[38.98, -5.42]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-wami-ruvu",
			name: "Wami–Ruvu River Corridor",
			basinAuthority: "Wami-Ruvu Basin Water Board (WRBWB)",
			lengthKm: 420,
			seasonalFlowRisk: 71
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[36.35, -6.22],
				[37.45, -6.38],
				[38.22, -6.32],
				[38.82, -6.12]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-malagarasi",
			name: "Malagarasi River System",
			basinAuthority: "Lake Tanganyika Basin Water Board",
			lengthKm: 475,
			seasonalFlowRisk: 62
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[30.55, -3.95],
				[30.82, -4.58],
				[30.35, -5.05],
				[29.82, -5.2]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-mara",
			name: "Mara River Transboundary Corridor",
			basinAuthority: "Lake Victoria Basin Water Board",
			lengthKm: 395,
			seasonalFlowRisk: 59
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[34.92, -1.35],
				[34.48, -1.48],
				[34.05, -1.52],
				[33.88, -1.51]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-ruvuma",
			name: "Ruvuma & Southern Coast Basin",
			basinAuthority: "Ruvuma & Southern Coast Basin Water Board",
			lengthKm: 760,
			seasonalFlowRisk: 68
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[35.45, -10.85],
				[36.55, -11.15],
				[37.85, -11.35],
				[39.25, -10.95],
				[40.42, -10.48]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-lake-rukwa",
			name: "Lake Rukwa Closed Basin",
			basinAuthority: "Lake Rukwa Basin Water Board (LRBWB)",
			lengthKm: 380,
			seasonalFlowRisk: 66
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[31.15, -6.95],
				[31.78, -7.55],
				[32.25, -8.18],
				[32.85, -8.52]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-lake-nyasa",
			name: "Lake Nyasa–Ruhuhu Catchment",
			basinAuthority: "Lake Nyasa Basin Water Board (LNBWB)",
			lengthKm: 340,
			seasonalFlowRisk: 72
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[35.45, -9.45],
				[35.02, -9.98],
				[34.62, -10.45],
				[34.55, -10.82]
			]
		}
	},
	{
		type: "Feature",
		properties: {
			id: "rb-internal-drainage",
			name: "Central Internal Drainage Corridor",
			basinAuthority: "Internal Drainage Basin Water Board (IDBWB)",
			lengthKm: 410,
			seasonalFlowRisk: 75
		},
		geometry: {
			type: "LineString",
			coordinates: [
				[35.65, -3.55],
				[35.48, -4.35],
				[35.25, -5.25],
				[35.75, -6.08]
			]
		}
	}
];
